import {
  getSql,
  ensureDatabaseReady,
  jsonResponse,
  errorResponse,
  isCronOrStaffAuthorized,
  isStaffAuthorized,
} from "./_db.js";
import { getWhatsAppGatewayStatus, sendPatientWhatsAppReminder } from "./_whatsapp.js";
import { getTodayIST, isValidIsoDate } from "../src/utils/patientSheet.js";

interface RunReminderOptions {
  targetDate: string;
  entryId?: string;
  force?: boolean;
  triggeredBy: "cron" | "staff";
}

async function recordReminderLog(
  sql: ReturnType<typeof getSql>,
  entry: Record<string, any>,
  appointmentDate: string,
  channel: string,
  status: string,
  detail: string,
  messageText: string
) {
  const logId = `REM-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  try {
    await sql`
      INSERT INTO clinic_patient_sheet_reminders (
        id, sheet_entry_id, sheet_period, patient_name, appointment_date,
        phone, channel, status, detail, message_text
      )
      VALUES (
        ${logId},
        ${String(entry.id || "")},
        ${String(entry.sheet_period || "")},
        ${String(entry.patient_name || "")},
        ${appointmentDate},
        ${String(entry.phone || "")},
        ${channel},
        ${status},
        ${detail.slice(0, 500)},
        ${messageText}
      )
    `;
  } catch (err) {
    console.error("Failed to insert reminder log:", err);
  }
}

async function runAppointmentReminders(options: RunReminderOptions) {
  const sql = getSql();
  const gateway = getWhatsAppGatewayStatus();

  const dueRows = options.entryId
    ? await sql`
        SELECT * FROM clinic_patient_sheets
        WHERE id = ${options.entryId}
        LIMIT 1
      `
    : await sql`
        SELECT * FROM clinic_patient_sheets
        WHERE next_appointment_date = ${options.targetDate}
          AND reminder_enabled = TRUE
          AND (
            ${Boolean(options.force)}::boolean = TRUE
            OR reminder_sent_for_date <> ${options.targetDate}
          )
          AND (
            reminder_status <> 'Sending'
            OR updated_at < NOW() - INTERVAL '10 minutes'
          )
        ORDER BY created_at ASC
      `;

  if (options.entryId && dueRows.length === 0) {
    return {
      ok: false,
      notFound: true,
      error: "Patient sheet entry not found.",
    };
  }

  if (options.entryId && !String(dueRows[0].next_appointment_date || "").trim()) {
    return {
      ok: false,
      badRequest: true,
      error: "Set a next appointment date before sending a reminder.",
    };
  }

  // If no WhatsApp gateway is configured yet, do NOT mark rows as Sent!
  if (!gateway.configured) {
    return {
      ok: true,
      configured: false,
      triggeredBy: options.triggeredBy,
      targetDate: options.targetDate,
      gateway,
      dueCount: dueRows.length,
      sentCount: 0,
      failedCount: 0,
      skippedCount: dueRows.length,
      results: [],
      message:
        "No automatic WhatsApp gateway is configured yet. Add Meta WhatsApp Cloud API, Twilio WhatsApp, or Webhook env vars in Vercel (or use the 1-click WhatsApp button per patient row).",
    };
  }

  let sentCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  const results: Array<{
    id: string;
    patientName: string;
    phone: string;
    appointmentDate: string;
    status: "sent" | "failed" | "skipped";
    channel: string;
    detail: string;
  }> = [];

  for (const row of dueRows) {
    const apptDate = String(row.next_appointment_date || options.targetDate).trim();
    const forceThis = Boolean(options.force || options.entryId);

    // Atomic claim prevents double-sending when concurrent cron triggers or admin double-clicks happen
    const claimedRows = await sql`
      UPDATE clinic_patient_sheets
      SET reminder_status = 'Sending', updated_at = NOW()
      WHERE id = ${String(row.id)}
        AND (
          ${forceThis}::boolean = TRUE
          OR reminder_sent_for_date <> ${apptDate}
        )
        AND (
          reminder_status <> 'Sending'
          OR updated_at < NOW() - INTERVAL '10 minutes'
        )
      RETURNING *
    `;

    if (claimedRows.length === 0) {
      skippedCount++;
      results.push({
        id: String(row.id),
        patientName: String(row.patient_name || ""),
        phone: String(row.phone || ""),
        appointmentDate: apptDate,
        status: "skipped",
        channel: "idempotency_guard",
        detail: "Already sent or currently sending.",
      });
      continue;
    }

    const claimed = claimedRows[0];
    const sendRes = await sendPatientWhatsAppReminder({
      id: String(claimed.id),
      sheetPeriod: String(claimed.sheet_period || ""),
      patientId: String(claimed.patient_id || ""),
      patientName: String(claimed.patient_name || ""),
      phone: String(claimed.phone || ""),
      department: String(claimed.department || ""),
      consultantDoctor: String(claimed.consultant_doctor || ""),
      nextAppointmentDate: apptDate,
      nextAppointmentTime: String(claimed.next_appointment_time || ""),
    });

    if (sendRes.status === "sent") {
      sentCount++;
      await sql`
        UPDATE clinic_patient_sheets
        SET
          reminder_status = 'Sent',
          reminder_sent_for_date = ${apptDate},
          reminder_sent_at = NOW(),
          reminder_channel = ${sendRes.channel},
          reminder_detail = ${sendRes.detail.slice(0, 300)},
          updated_at = NOW()
        WHERE id = ${String(claimed.id)}
      `;
    } else if (sendRes.status === "failed") {
      failedCount++;
      await sql`
        UPDATE clinic_patient_sheets
        SET
          reminder_status = 'Failed',
          reminder_channel = ${sendRes.channel},
          reminder_detail = ${sendRes.detail.slice(0, 300)},
          updated_at = NOW()
        WHERE id = ${String(claimed.id)}
      `;
    } else {
      skippedCount++;
      await sql`
        UPDATE clinic_patient_sheets
        SET
          reminder_status = 'Skipped',
          reminder_channel = ${sendRes.channel},
          reminder_detail = ${sendRes.detail.slice(0, 300)},
          updated_at = NOW()
        WHERE id = ${String(claimed.id)}
      `;
    }

    await recordReminderLog(
      sql,
      claimed,
      apptDate,
      sendRes.channel,
      sendRes.status,
      sendRes.detail,
      sendRes.messageText
    );

    results.push({
      id: String(claimed.id),
      patientName: String(claimed.patient_name || ""),
      phone: String(claimed.phone || ""),
      appointmentDate: apptDate,
      status: sendRes.status,
      channel: sendRes.channel,
      detail: sendRes.detail,
    });
  }

  return {
    ok: true,
    configured: true,
    triggeredBy: options.triggeredBy,
    targetDate: options.targetDate,
    gateway,
    dueCount: dueRows.length,
    sentCount,
    failedCount,
    skippedCount,
    results,
  };
}

export async function GET(request: Request) {
  const auth = isCronOrStaffAuthorized(request);
  if (!auth.authorized || !auth.source) {
    return errorResponse("Unauthorized. Provide CRON_SECRET bearer token or staff credentials.", 401);
  }

  try {
    await ensureDatabaseReady();
    const url = new URL(request.url);
    const requestedDate = (url.searchParams.get("date") || "").trim();
    const targetDate = isValidIsoDate(requestedDate) ? requestedDate : getTodayIST();
    const force = url.searchParams.get("force") === "true" && auth.source === "staff";

    const result = await runAppointmentReminders({
      targetDate,
      force,
      triggeredBy: auth.source,
    });

    return jsonResponse(result, result.ok ? 200 : 400);
  } catch (err) {
    console.error("GET /api/send-appointment-reminders failed:", err);
    return errorResponse("Failed to run scheduled WhatsApp reminders.", 500);
  }
}

export async function POST(request: Request) {
  if (!isStaffAuthorized(request)) {
    return errorResponse("Unauthorized. Admin sign-in required.", 401);
  }

  try {
    await ensureDatabaseReady();
    const body = await request.json().catch(() => ({}));
    const entryId = String(body?.entryId || "").trim() || undefined;
    const requestedDate = String(body?.date || "").trim();
    if (requestedDate && !isValidIsoDate(requestedDate)) {
      return errorResponse("date must be a valid YYYY-MM-DD value.", 400);
    }
    const targetDate = requestedDate || getTodayIST();
    const force = Boolean(body?.force);

    const result = await runAppointmentReminders({
      targetDate,
      entryId,
      force,
      triggeredBy: "staff",
    });

    if (!result.ok) {
      return errorResponse(
        result.error || "Failed to send reminder.",
        result.notFound ? 404 : 400
      );
    }

    return jsonResponse(result);
  } catch (err) {
    console.error("POST /api/send-appointment-reminders failed:", err);
    return errorResponse("Failed to send WhatsApp appointment reminders.", 500);
  }
}
