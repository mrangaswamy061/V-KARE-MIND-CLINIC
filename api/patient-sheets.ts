import { randomBytes } from "node:crypto";
import {
  getSql,
  ensureDatabaseReady,
  jsonResponse,
  errorResponse,
  isStaffAuthorized,
} from "./_db.js";
import { getWhatsAppGatewayStatus } from "./_whatsapp.js";
import {
  compareSheetPeriodsDesc,
  getCurrentSheetPeriod,
  getSheetPeriodInfo,
  getTodayIST,
  isValidIsoDate,
  isValidSheetPeriod,
} from "../src/utils/patientSheet.js";
import type {
  PatientSheetEntry,
  PatientSheetReminderLog,
  PatientSheetReminderStatus,
} from "../src/types/index.js";

function toIsoString(val: unknown): string {
  if (!val) return "";
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function digitsOnly(phone?: string | null): string {
  return String(phone || "").replace(/[^0-9]/g, "");
}

function normalizeName(name?: string | null): string {
  return String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function mapSheetRow(r: Record<string, any>): PatientSheetEntry {
  return {
    id: String(r.id || ""),
    sheetPeriod: String(r.sheet_period || ""),
    patientId: String(r.patient_id || ""),
    patientName: String(r.patient_name || ""),
    age: String(r.age || ""),
    gender: String(r.gender || ""),
    parentName: String(r.parent_name || ""),
    address: String(r.address || ""),
    phone: String(r.phone || ""),
    email: String(r.email || ""),
    reference: String(r.reference || ""),
    department: String(r.department || ""),
    consultantDoctor: String(r.consultant_doctor || ""),
    lastVisitDate: String(r.last_visit_date || ""),
    nextAppointmentDate: String(r.next_appointment_date || ""),
    nextAppointmentTime: String(r.next_appointment_time || ""),
    notes: String(r.notes || ""),
    reminderEnabled: Boolean(r.reminder_enabled),
    reminderSentForDate: String(r.reminder_sent_for_date || ""),
    reminderSentAt: r.reminder_sent_at ? toIsoString(r.reminder_sent_at) : null,
    reminderStatus: (r.reminder_status || "No Date") as PatientSheetReminderStatus,
    reminderChannel: String(r.reminder_channel || ""),
    reminderDetail: String(r.reminder_detail || ""),
    createdAt: toIsoString(r.created_at),
    updatedAt: toIsoString(r.updated_at),
  };
}

function mapReminderLogRow(r: Record<string, any>): PatientSheetReminderLog {
  return {
    id: String(r.id || ""),
    sheetEntryId: String(r.sheet_entry_id || ""),
    sheetPeriod: String(r.sheet_period || ""),
    patientName: String(r.patient_name || ""),
    appointmentDate: String(r.appointment_date || ""),
    phone: String(r.phone || ""),
    channel: String(r.channel || ""),
    status: String(r.status || ""),
    detail: String(r.detail || ""),
    messageText: String(r.message_text || ""),
    sentAt: toIsoString(r.sent_at),
  };
}

function computeNextSerial(existingIds: string[], period: string): number {
  let maxSerial = 0;
  const regex = new RegExp(`^PS-${period}-(\\d+)`, "i");
  for (const id of existingIds) {
    const m = String(id || "").match(regex);
    if (m && m[1]) {
      const n = parseInt(m[1], 10);
      if (!isNaN(n) && n > maxSerial) maxSerial = n;
    }
  }
  return maxSerial + 1;
}

function formatSheetEntryId(period: string, serial: number, suffix?: string): string {
  const base = `PS-${period}-${String(serial).padStart(4, "0")}`;
  return suffix ? `${base}-${suffix}` : base;
}

function deriveInitialReminderStatus(nextDate: string, reminderEnabled: boolean): PatientSheetReminderStatus {
  if (!nextDate) return "No Date";
  return reminderEnabled ? "Pending" : "Skipped";
}

function sortEntriesForDisplay(entries: PatientSheetEntry[], todayIst: string): PatientSheetEntry[] {
  return [...entries].sort((a, b) => {
    const aDue = a.nextAppointmentDate === todayIst ? 0 : 1;
    const bDue = b.nextAppointmentDate === todayIst ? 0 : 1;
    if (aDue !== bDue) return aDue - bDue;

    const aHasFuture = a.nextAppointmentDate && a.nextAppointmentDate > todayIst ? 0 : 1;
    const bHasFuture = b.nextAppointmentDate && b.nextAppointmentDate > todayIst ? 0 : 1;
    if (aHasFuture !== bHasFuture) return aHasFuture - bHasFuture;

    if (aHasFuture === 0 && bHasFuture === 0 && a.nextAppointmentDate !== b.nextAppointmentDate) {
      return a.nextAppointmentDate.localeCompare(b.nextAppointmentDate);
    }

    if (a.nextAppointmentDate && b.nextAppointmentDate && a.nextAppointmentDate !== b.nextAppointmentDate) {
      return b.nextAppointmentDate.localeCompare(a.nextAppointmentDate);
    }

    if (a.nextAppointmentDate && !b.nextAppointmentDate) return -1;
    if (!a.nextAppointmentDate && b.nextAppointmentDate) return 1;

    return b.updatedAt.localeCompare(a.updatedAt);
  });
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export async function GET(request: Request) {
  if (!isStaffAuthorized(request)) {
    return errorResponse("Unauthorized. Please sign in to the Admin Portal.", 401);
  }

  try {
    await ensureDatabaseReady();
    const sql = getSql();
    const url = new URL(request.url);
    const todayIst = getTodayIST();
    const weekEndIst = addDaysIso(todayIst, 7);
    const currentPeriod = getCurrentSheetPeriod();
    const currentInfo = getSheetPeriodInfo(currentPeriod);
    const requestedPeriod = (url.searchParams.get("period") || "").trim();
    const scope = (url.searchParams.get("scope") || "period").trim();

    const selectedPeriod = isValidSheetPeriod(requestedPeriod)
      ? requestedPeriod
      : currentPeriod;

    const [periodRows, entryRows, readyRows, statsRows, logRows] = await Promise.all([
      sql`SELECT DISTINCT sheet_period FROM clinic_patient_sheets ORDER BY sheet_period DESC`,
      scope === "all"
        ? sql`SELECT * FROM clinic_patient_sheets ORDER BY updated_at DESC`
        : sql`SELECT * FROM clinic_patient_sheets WHERE sheet_period = ${selectedPeriod} ORDER BY updated_at DESC`,
      sql`
        SELECT * FROM clinic_patient_sheets
        WHERE next_appointment_date <> ''
          AND next_appointment_date >= ${todayIst}
          AND next_appointment_date <= ${weekEndIst}
        ORDER BY next_appointment_date ASC, next_appointment_time ASC, patient_name ASC
      `,
      sql`
        SELECT
          COUNT(*) FILTER (WHERE next_appointment_date <> '' AND next_appointment_date >= ${todayIst})::int AS upcoming_all,
          COUNT(*) FILTER (WHERE next_appointment_date = ${todayIst})::int AS due_today_all,
          COUNT(*) FILTER (
            WHERE next_appointment_date = ${todayIst}
              AND reminder_enabled = TRUE
              AND reminder_sent_for_date <> ${todayIst}
          )::int AS due_today_pending_all
        FROM clinic_patient_sheets
      `,
      sql`SELECT * FROM clinic_patient_sheet_reminders ORDER BY sent_at DESC LIMIT 50`,
    ]);

    const periodSet = new Set<string>([
      currentInfo.nextPeriod,
      currentPeriod,
      currentInfo.prevPeriod,
      selectedPeriod,
      ...periodRows.map((r) => String(r.sheet_period || "")).filter(isValidSheetPeriod),
    ]);

    const periods = Array.from(periodSet).sort(compareSheetPeriodsDesc);
    const entries = sortEntriesForDisplay(entryRows.map(mapSheetRow), todayIst);
    const readyQueue = readyRows.map(mapSheetRow);
    const stats = statsRows[0] || {};

    return jsonResponse({
      ok: true,
      todayIst,
      currentPeriod,
      selectedPeriod,
      scope: scope === "all" ? "all" : "period",
      periods,
      entries,
      readyQueue,
      allUpcomingCount: Number(stats.upcoming_all || 0),
      dueTodayAllCount: Number(stats.due_today_all || 0),
      dueTodayPendingAllCount: Number(stats.due_today_pending_all || 0),
      reminderLogs: logRows.map(mapReminderLogRow),
      gateway: getWhatsAppGatewayStatus(),
    });
  } catch (err) {
    console.error("GET /api/patient-sheets failed:", err);
    return errorResponse("Failed to load patient sheet records.", 500);
  }
}

export async function POST(request: Request) {
  if (!isStaffAuthorized(request)) {
    return errorResponse("Unauthorized. Admin sign-in required.", 401);
  }

  try {
    await ensureDatabaseReady();
    const sql = getSql();
    const body = await request.json();
    const action = String(body?.action || "create").trim();
    const todayIst = getTodayIST();
    const currentPeriod = getCurrentSheetPeriod();

    if (action === "mark_manual_sent") {
      const id = String(body?.id || "").trim();
      const messageText = String(body?.messageText || "").trim();
      if (!id) return errorResponse("Patient sheet entry id is required.", 400);

      const rows = await sql`
        SELECT * FROM clinic_patient_sheets WHERE id = ${id} LIMIT 1
      `;
      if (rows.length === 0) return errorResponse("Patient sheet entry not found.", 404);
      const current = rows[0];
      const apptDate = String(current.next_appointment_date || todayIst).trim();

      const updatedRows = await sql`
        UPDATE clinic_patient_sheets
        SET
          reminder_status = 'Sent',
          reminder_sent_for_date = ${apptDate},
          reminder_sent_at = NOW(),
          reminder_channel = 'whatsapp_1click',
          reminder_detail = 'Sent via 1-click WhatsApp by Admin',
          updated_at = NOW()
        WHERE id = ${id}
        RETURNING *
      `;

      const logId = `REM-${Date.now()}-${randomBytes(3).toString("hex").toUpperCase()}`;
      await sql`
        INSERT INTO clinic_patient_sheet_reminders (
          id, sheet_entry_id, sheet_period, patient_name, appointment_date,
          phone, channel, status, detail, message_text
        )
        VALUES (
          ${logId},
          ${id},
          ${String(current.sheet_period || "")},
          ${String(current.patient_name || "")},
          ${apptDate},
          ${String(current.phone || "")},
          'whatsapp_1click',
          'sent',
          'Opened & marked sent via 1-click WhatsApp by Admin',
          ${messageText}
        )
      `;

      return jsonResponse({ ok: true, entry: mapSheetRow(updatedRows[0]) });
    }

    if (action === "reset_reminder") {
      const id = String(body?.id || "").trim();
      if (!id) return errorResponse("Patient sheet entry id is required.", 400);

      const rows = await sql`
        SELECT id, next_appointment_date, reminder_enabled FROM clinic_patient_sheets WHERE id = ${id} LIMIT 1
      `;
      if (rows.length === 0) return errorResponse("Patient sheet entry not found.", 404);
      const current = rows[0];
      const nextStatus = deriveInitialReminderStatus(
        String(current.next_appointment_date || ""),
        Boolean(current.reminder_enabled)
      );

      const updatedRows = await sql`
        UPDATE clinic_patient_sheets
        SET
          reminder_status = ${nextStatus},
          reminder_sent_for_date = '',
          reminder_sent_at = NULL,
          reminder_channel = '',
          reminder_detail = '',
          updated_at = NOW()
        WHERE id = ${id}
        RETURNING *
      `;
      return jsonResponse({ ok: true, entry: mapSheetRow(updatedRows[0]) });
    }

    if (action === "sync_approved") {
      const targetPeriod = isValidSheetPeriod(body?.sheetPeriod)
        ? String(body.sheetPeriod).trim()
        : currentPeriod;

      const [existingRows, patRows] = await Promise.all([
        sql`SELECT id, patient_id, patient_name, phone FROM clinic_patient_sheets WHERE sheet_period = ${targetPeriod}`,
        sql`SELECT reg_id, name, phone, service, last_visit, data FROM clinic_patients ORDER BY reg_id ASC`,
      ]);

      const existingIds = existingRows.map((r) => String(r.id || ""));
      let nextSerial = computeNextSerial(existingIds, targetPeriod);
      const seenPid = new Set<string>(
        existingRows.map((r) => String(r.patient_id || "").trim().toUpperCase()).filter(Boolean)
      );
      const seenPhoneName = new Set<string>(
        existingRows.map((r) => `${digitsOnly(r.phone)}|${normalizeName(r.patient_name)}`)
      );

      const ops: ReturnType<typeof sql>[] = [];
      let addedCount = 0;

      for (const row of patRows) {
        const p = (row.data || {}) as Record<string, any>;
        const regId = String(row.reg_id || p.regId || "").trim();
        const name = String(row.name || p.name || "").trim();
        const phone = String(row.phone || p.phone || "").trim();
        if (!name || !phone) continue;

        const pidKey = regId.toUpperCase();
        const pnKey = `${digitsOnly(phone)}|${normalizeName(name)}`;
        if ((pidKey && seenPid.has(pidKey)) || seenPhoneName.has(pnKey)) {
          continue;
        }

        const rawNext = String(p.nextAppointment || "").trim();
        const nextDate = isValidIsoDate(rawNext) ? rawNext : "";
        const baseNotes = String(p.notes || "").trim();
        const notes =
          rawNext && !nextDate && !baseNotes.includes(rawNext)
            ? [baseNotes, `Legacy Next Appt: ${rawNext}`].filter(Boolean).join(" | ")
            : baseNotes;
        const reminderStatus = deriveInitialReminderStatus(nextDate, true);
        const newId = formatSheetEntryId(targetPeriod, nextSerial++);

        if (pidKey) seenPid.add(pidKey);
        seenPhoneName.add(pnKey);
        addedCount++;

        ops.push(sql`
          INSERT INTO clinic_patient_sheets (
            id, sheet_period, patient_id, patient_name, age, gender, parent_name, address,
            phone, email, reference, department, consultant_doctor, last_visit_date,
            next_appointment_date, next_appointment_time, notes, reminder_enabled,
            reminder_status
          )
          VALUES (
            ${newId},
            ${targetPeriod},
            ${regId},
            ${name},
            ${String(p.age && p.age !== "—" ? p.age : "")},
            ${String(p.gender && p.gender !== "—" ? p.gender : "")},
            ${String(p.parent && p.parent !== "—" ? p.parent : "")},
            ${String(p.address || "Tumkur")},
            ${phone},
            ${String(p.email || "")},
            ${String(p.reference || "")},
            ${String(row.service || p.service || "")},
            ${String(p.consultantDoctor || "")},
            ${String(row.last_visit || p.lastVisit || "")},
            ${nextDate},
            ${""},
            ${notes},
            ${true},
            ${reminderStatus}
          )
        `);
      }

      if (ops.length > 0) {
        await sql.transaction(ops);
      }

      return jsonResponse({
        ok: true,
        sheetPeriod: targetPeriod,
        addedCount,
      });
    }

    if (action === "carry_over") {
      const targetPeriod = isValidSheetPeriod(body?.targetPeriod)
        ? String(body.targetPeriod).trim()
        : currentPeriod;
      const targetInfo = getSheetPeriodInfo(targetPeriod);
      const sourcePeriod = isValidSheetPeriod(body?.sourcePeriod)
        ? String(body.sourcePeriod).trim()
        : targetInfo.prevPeriod;

      if (sourcePeriod === targetPeriod) {
        return errorResponse("Source and target sheet periods must be different.", 400);
      }

      const [sourceRows, targetRows] = await Promise.all([
        sql`
          SELECT * FROM clinic_patient_sheets
          WHERE sheet_period = ${sourcePeriod}
            AND next_appointment_date <> ''
            AND next_appointment_date >= ${todayIst}
          ORDER BY next_appointment_date ASC
        `,
        sql`
          SELECT id, patient_id, patient_name, phone FROM clinic_patient_sheets
          WHERE sheet_period = ${targetPeriod}
        `,
      ]);

      let nextSerial = computeNextSerial(
        targetRows.map((r) => String(r.id || "")),
        targetPeriod
      );
      const seenPid = new Set<string>(
        targetRows.map((r) => String(r.patient_id || "").trim().toUpperCase()).filter(Boolean)
      );
      const seenPhoneName = new Set<string>(
        targetRows.map((r) => `${digitsOnly(r.phone)}|${normalizeName(r.patient_name)}`)
      );

      const ops: ReturnType<typeof sql>[] = [];
      let carriedCount = 0;

      for (const s of sourceRows) {
        const pidKey = String(s.patient_id || "").trim().toUpperCase();
        const pnKey = `${digitsOnly(s.phone)}|${normalizeName(s.patient_name)}`;
        if ((pidKey && seenPid.has(pidKey)) || seenPhoneName.has(pnKey)) {
          continue;
        }

        const newId = formatSheetEntryId(targetPeriod, nextSerial++);
        if (pidKey) seenPid.add(pidKey);
        seenPhoneName.add(pnKey);
        carriedCount++;

        ops.push(sql`
          INSERT INTO clinic_patient_sheets (
            id, sheet_period, patient_id, patient_name, age, gender, parent_name, address,
            phone, email, reference, department, consultant_doctor, last_visit_date,
            next_appointment_date, next_appointment_time, notes, reminder_enabled,
            reminder_sent_for_date, reminder_sent_at, reminder_status, reminder_channel, reminder_detail
          )
          VALUES (
            ${newId},
            ${targetPeriod},
            ${String(s.patient_id || "")},
            ${String(s.patient_name || "")},
            ${String(s.age || "")},
            ${String(s.gender || "")},
            ${String(s.parent_name || "")},
            ${String(s.address || "Tumkur")},
            ${String(s.phone || "")},
            ${String(s.email || "")},
            ${String(s.reference || "")},
            ${String(s.department || "")},
            ${String(s.consultant_doctor || "")},
            ${String(s.last_visit_date || "")},
            ${String(s.next_appointment_date || "")},
            ${String(s.next_appointment_time || "")},
            ${String(s.notes || "")},
            ${Boolean(s.reminder_enabled)},
            ${String(s.reminder_sent_for_date || "")},
            ${s.reminder_sent_at || null},
            ${String(s.reminder_status || "Pending")},
            ${String(s.reminder_channel || "")},
            ${String(s.reminder_detail || "")}
          )
        `);
      }

      if (ops.length > 0) {
        await sql.transaction(ops);
      }

      return jsonResponse({
        ok: true,
        sourcePeriod,
        targetPeriod,
        carriedCount,
      });
    }

    // Default action: create single patient sheet entry
    const sheetPeriod = isValidSheetPeriod(body?.sheetPeriod)
      ? String(body.sheetPeriod).trim()
      : currentPeriod;
    const patientName = String(body?.patientName || "").trim();
    const phone = String(body?.phone || "").trim();
    const nextAppointmentDate = String(body?.nextAppointmentDate || "").trim();

    if (!patientName || !phone) {
      return errorResponse("Patient name and phone number are required.", 400);
    }
    if (nextAppointmentDate && !isValidIsoDate(nextAppointmentDate)) {
      return errorResponse("Next appointment date must be a valid YYYY-MM-DD date.", 400);
    }

    const lastVisitDate = String(body?.lastVisitDate || "").trim();
    if (lastVisitDate && !isValidIsoDate(lastVisitDate)) {
      return errorResponse("Last visit date must be a valid YYYY-MM-DD date.", 400);
    }

    const reminderEnabled = body?.reminderEnabled !== false;
    const reminderStatus = deriveInitialReminderStatus(nextAppointmentDate, reminderEnabled);
    const patientId = String(body?.patientId || "").trim();

    const existingRows = await sql`
      SELECT id FROM clinic_patient_sheets WHERE sheet_period = ${sheetPeriod}
    `;
    const serial = computeNextSerial(
      existingRows.map((r) => String(r.id || "")),
      sheetPeriod
    );
    let newId = formatSheetEntryId(sheetPeriod, serial);

    const insertRow = async (idToUse: string) => {
      const rows = await sql`
        INSERT INTO clinic_patient_sheets (
          id, sheet_period, patient_id, patient_name, age, gender, parent_name, address,
          phone, email, reference, department, consultant_doctor, last_visit_date,
          next_appointment_date, next_appointment_time, notes, reminder_enabled,
          reminder_status
        )
        VALUES (
          ${idToUse},
          ${sheetPeriod},
          ${patientId},
          ${patientName},
          ${String(body?.age || "").trim()},
          ${String(body?.gender || "").trim()},
          ${String(body?.parentName || "").trim()},
          ${String(body?.address || "Tumkur").trim() || "Tumkur"},
          ${phone},
          ${String(body?.email || "").trim()},
          ${String(body?.reference || "").trim()},
          ${String(body?.department || "").trim()},
          ${String(body?.consultantDoctor || "").trim()},
          ${lastVisitDate || todayIst},
          ${nextAppointmentDate},
          ${String(body?.nextAppointmentTime || "").trim()},
          ${String(body?.notes || "").trim()},
          ${reminderEnabled},
          ${reminderStatus}
        )
        RETURNING *
      `;
      return rows[0];
    };

    let inserted: Record<string, any>;
    try {
      inserted = await insertRow(newId);
    } catch (err: any) {
      if (err?.code === "23505") {
        newId = formatSheetEntryId(sheetPeriod, serial, randomBytes(2).toString("hex").toUpperCase());
        inserted = await insertRow(newId);
      } else {
        throw err;
      }
    }

    if (patientId && nextAppointmentDate) {
      await sql`
        UPDATE clinic_patients
        SET data = jsonb_set(data, '{nextAppointment}', to_jsonb(${nextAppointmentDate}::text), true),
            updated_at = NOW()
        WHERE UPPER(reg_id) = UPPER(${patientId})
      `;
    }

    return jsonResponse({
      ok: true,
      entry: mapSheetRow(inserted),
    }, 201);
  } catch (err) {
    console.error("POST /api/patient-sheets failed:", err);
    return errorResponse("Failed to save patient sheet entry.", 500);
  }
}

export async function PATCH(request: Request) {
  if (!isStaffAuthorized(request)) {
    return errorResponse("Unauthorized. Admin sign-in required.", 401);
  }

  try {
    await ensureDatabaseReady();
    const sql = getSql();
    const body = await request.json();
    const id = String(body?.id || "").trim();
    const updates = (body?.updates || {}) as Record<string, any>;

    if (!id) {
      return errorResponse("Patient sheet entry id is required.", 400);
    }

    const existingRows = await sql`
      SELECT * FROM clinic_patient_sheets WHERE id = ${id} LIMIT 1
    `;
    if (existingRows.length === 0) {
      return errorResponse("Patient sheet entry not found.", 404);
    }

    const current = existingRows[0];
    const nextPatientName =
      updates.patientName !== undefined
        ? String(updates.patientName).trim()
        : String(current.patient_name || "");
    const nextPhone =
      updates.phone !== undefined
        ? String(updates.phone).trim()
        : String(current.phone || "");

    if (!nextPatientName || !nextPhone) {
      return errorResponse("Patient name and phone number cannot be empty.", 400);
    }

    const nextApptDate =
      updates.nextAppointmentDate !== undefined
        ? String(updates.nextAppointmentDate || "").trim()
        : String(current.next_appointment_date || "");
    if (nextApptDate && !isValidIsoDate(nextApptDate)) {
      return errorResponse("Next appointment date must be a valid YYYY-MM-DD date.", 400);
    }

    const nextLastVisitDate =
      updates.lastVisitDate !== undefined
        ? String(updates.lastVisitDate || "").trim()
        : String(current.last_visit_date || "");
    if (nextLastVisitDate && !isValidIsoDate(nextLastVisitDate)) {
      return errorResponse("Last visit date must be a valid YYYY-MM-DD date.", 400);
    }

    const nextReminderEnabled =
      updates.reminderEnabled !== undefined
        ? Boolean(updates.reminderEnabled)
        : Boolean(current.reminder_enabled);

    const prevApptDate = String(current.next_appointment_date || "");
    const dateChanged = nextApptDate !== prevApptDate;

    let reminderSentForDate = String(current.reminder_sent_for_date || "");
    let reminderSentAt = current.reminder_sent_at || null;
    let reminderStatus = String(current.reminder_status || "No Date");
    let reminderChannel = String(current.reminder_channel || "");
    let reminderDetail = String(current.reminder_detail || "");

    if (dateChanged) {
      reminderSentForDate = "";
      reminderSentAt = null;
      reminderChannel = "";
      reminderDetail = "";
      reminderStatus = deriveInitialReminderStatus(nextApptDate, nextReminderEnabled);
    } else if (!nextApptDate) {
      reminderStatus = "No Date";
    } else if (reminderSentForDate !== nextApptDate) {
      if (updates.reminderEnabled !== undefined) {
        reminderStatus = nextReminderEnabled ? "Pending" : "Skipped";
      } else if (!nextReminderEnabled && reminderStatus === "Pending") {
        reminderStatus = "Skipped";
      } else if (nextReminderEnabled && reminderStatus === "Skipped") {
        reminderStatus = "Pending";
      }
    }

    const nextPatientId =
      updates.patientId !== undefined
        ? String(updates.patientId || "").trim()
        : String(current.patient_id || "");

    const updatedRows = await sql`
      UPDATE clinic_patient_sheets
      SET
        patient_id = ${nextPatientId},
        patient_name = ${nextPatientName},
        age = ${updates.age !== undefined ? String(updates.age || "").trim() : String(current.age || "")},
        gender = ${updates.gender !== undefined ? String(updates.gender || "").trim() : String(current.gender || "")},
        parent_name = ${updates.parentName !== undefined ? String(updates.parentName || "").trim() : String(current.parent_name || "")},
        address = ${updates.address !== undefined ? String(updates.address || "").trim() : String(current.address || "")},
        phone = ${nextPhone},
        email = ${updates.email !== undefined ? String(updates.email || "").trim() : String(current.email || "")},
        reference = ${updates.reference !== undefined ? String(updates.reference || "").trim() : String(current.reference || "")},
        department = ${updates.department !== undefined ? String(updates.department || "").trim() : String(current.department || "")},
        consultant_doctor = ${updates.consultantDoctor !== undefined ? String(updates.consultantDoctor || "").trim() : String(current.consultant_doctor || "")},
        last_visit_date = ${nextLastVisitDate},
        next_appointment_date = ${nextApptDate},
        next_appointment_time = ${updates.nextAppointmentTime !== undefined ? String(updates.nextAppointmentTime || "").trim() : String(current.next_appointment_time || "")},
        notes = ${updates.notes !== undefined ? String(updates.notes || "").trim() : String(current.notes || "")},
        reminder_enabled = ${nextReminderEnabled},
        reminder_sent_for_date = ${reminderSentForDate},
        reminder_sent_at = ${reminderSentAt},
        reminder_status = ${reminderStatus},
        reminder_channel = ${reminderChannel},
        reminder_detail = ${reminderDetail},
        updated_at = NOW()
      WHERE id = ${id}
      RETURNING *
    `;

    if (dateChanged && nextPatientId) {
      await sql`
        UPDATE clinic_patients
        SET data = jsonb_set(data, '{nextAppointment}', to_jsonb(${nextApptDate}::text), true),
            updated_at = NOW()
        WHERE UPPER(reg_id) = UPPER(${nextPatientId})
      `;
    }

    return jsonResponse({
      ok: true,
      entry: mapSheetRow(updatedRows[0]),
    });
  } catch (err) {
    console.error("PATCH /api/patient-sheets failed:", err);
    return errorResponse("Failed to update patient sheet entry.", 500);
  }
}

export async function DELETE(request: Request) {
  if (!isStaffAuthorized(request)) {
    return errorResponse("Unauthorized. Admin sign-in required.", 401);
  }

  try {
    await ensureDatabaseReady();
    const sql = getSql();
    const url = new URL(request.url);
    let id = (url.searchParams.get("id") || "").trim();
    if (!id) {
      const body = await request.json().catch(() => ({}));
      id = String(body?.id || "").trim();
    }

    if (!id) {
      return errorResponse("Patient sheet entry id is required.", 400);
    }

    const deleted = await sql`
      DELETE FROM clinic_patient_sheets WHERE id = ${id} RETURNING id
    `;
    if (deleted.length === 0) {
      return errorResponse("Patient sheet entry not found.", 404);
    }

    return jsonResponse({ ok: true, id });
  } catch (err) {
    console.error("DELETE /api/patient-sheets failed:", err);
    return errorResponse("Failed to delete patient sheet entry.", 500);
  }
}
