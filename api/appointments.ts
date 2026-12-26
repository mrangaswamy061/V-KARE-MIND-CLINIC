import { randomBytes } from "node:crypto";
import {
  getSql,
  ensureDatabaseReady,
  jsonResponse,
  errorResponse,
  isStaffAuthorized,
} from "./_db.js";
import {
  formatApptRef,
  formatPatientId,
  getNextPatientNumber,
  isSamePatientName,
  NOTIFICATION_PHONES,
} from "../src/services/appointmentService.js";
import { dispatchNewBookingNotification } from "./_notify.js";
import {
  getSheetPeriodForDate,
  isValidIsoDate,
} from "../src/utils/patientSheet.js";

async function syncApprovedPatientToSheet(
  sql: ReturnType<typeof getSql>,
  patient: Record<string, any>
): Promise<void> {
  try {
    const name = String(patient?.name || "").trim();
    const phone = String(patient?.phone || "").trim();
    if (!name || !phone) return;

    const visitDate = isValidIsoDate(patient?.lastVisit) ? String(patient.lastVisit).trim() : "";
    const sheetPeriod = getSheetPeriodForDate(visitDate || undefined);
    const patientId = String(patient?.regId || "").trim();
    const cleanPhone = phone.replace(/[^0-9]/g, "");

    const existingRows = await sql`
      SELECT id, last_visit_date FROM clinic_patient_sheets
      WHERE sheet_period = ${sheetPeriod}
        AND (
          (${patientId} <> '' AND UPPER(patient_id) = UPPER(${patientId}))
          OR (${cleanPhone} <> '' AND regexp_replace(phone, '[^0-9]', '', 'g') = ${cleanPhone} AND LOWER(TRIM(patient_name)) = LOWER(TRIM(${name})))
        )
      LIMIT 1
    `;

    if (existingRows.length > 0) {
      const existing = existingRows[0];
      const existingLastVisit = String(existing.last_visit_date || "");
      const nextLastVisit =
        visitDate && (!existingLastVisit || visitDate >= existingLastVisit)
          ? visitDate
          : existingLastVisit;
      // Preserve admin-edited next_appointment_date and reminder fields!
      await sql`
        UPDATE clinic_patient_sheets
        SET
          last_visit_date = ${nextLastVisit},
          department = COALESCE(NULLIF(${String(patient?.service || "").trim()}, ''), department),
          consultant_doctor = COALESCE(NULLIF(${String(patient?.consultantDoctor || "").trim()}, ''), consultant_doctor),
          age = CASE WHEN ${String(patient?.age || "").trim()} NOT IN ('', '—') THEN ${String(patient?.age || "").trim()} ELSE age END,
          gender = CASE WHEN ${String(patient?.gender || "").trim()} NOT IN ('', '—') THEN ${String(patient?.gender || "").trim()} ELSE gender END,
          parent_name = CASE WHEN ${String(patient?.parent || "").trim()} NOT IN ('', '—') THEN ${String(patient?.parent || "").trim()} ELSE parent_name END,
          address = COALESCE(NULLIF(${String(patient?.address || "").trim()}, ''), address),
          email = COALESCE(NULLIF(${String(patient?.email || "").trim()}, ''), email),
          reference = COALESCE(NULLIF(${String(patient?.reference || "").trim()}, ''), reference),
          updated_at = NOW()
        WHERE id = ${String(existing.id)}
      `;
      return;
    }

    const periodRows = await sql`
      SELECT id FROM clinic_patient_sheets WHERE sheet_period = ${sheetPeriod}
    `;
    let maxSerial = 0;
    const rx = new RegExp(`^PS-${sheetPeriod}-(\\d+)`, "i");
    for (const r of periodRows) {
      const m = String(r.id || "").match(rx);
      if (m && m[1]) {
        const n = parseInt(m[1], 10);
        if (!isNaN(n) && n > maxSerial) maxSerial = n;
      }
    }
    const baseId = `PS-${sheetPeriod}-${String(maxSerial + 1).padStart(4, "0")}`;
    const rawNext = String(patient?.nextAppointment || "").trim();
    const nextApptDate = isValidIsoDate(rawNext) ? rawNext : "";
    const nextApptTime = nextApptDate ? String(patient?.nextAppointmentTime || "").trim() : "";
    const reminderStatus = nextApptDate ? "Pending" : "No Date";

    const doInsert = async (idToUse: string) => {
      await sql`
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
          ${name},
          ${patient?.age && patient.age !== "—" ? String(patient.age) : ""},
          ${patient?.gender && patient.gender !== "—" ? String(patient.gender) : ""},
          ${patient?.parent && patient.parent !== "—" ? String(patient.parent) : ""},
          ${String(patient?.address || "Tumkur")},
          ${phone},
          ${String(patient?.email || "")},
          ${String(patient?.reference || "")},
          ${String(patient?.service || "")},
          ${String(patient?.consultantDoctor || "")},
          ${visitDate},
          ${nextApptDate},
          ${nextApptTime},
          ${String(patient?.notes || "")},
          ${true},
          ${reminderStatus}
        )
      `;
    };

    try {
      await doInsert(baseId);
    } catch (err: any) {
      if (err?.code === "23505") {
        await doInsert(`${baseId}-${randomBytes(2).toString("hex").toUpperCase()}`);
      } else {
        throw err;
      }
    }
  } catch (err) {
    console.error("Auto-sync approved patient to patient sheet failed:", err);
  }
}

export async function GET(request: Request) {
  if (!isStaffAuthorized(request)) {
    return errorResponse("Unauthorized. Please sign in to the staff portal.", 401);
  }

  try {
    await ensureDatabaseReady();
    const sql = getSql();

    const [aptRows, patRows] = await Promise.all([
      sql`SELECT data FROM clinic_appointments ORDER BY created_at DESC`,
      sql`SELECT data FROM clinic_patients ORDER BY reg_id ASC`,
    ]);

    return jsonResponse({
      ok: true,
      appointments: aptRows.map((r) => r.data),
      patients: patRows.map((r) => r.data),
    });
  } catch (err) {
    console.error("GET /api/appointments failed:", err);
    return errorResponse("Failed to fetch appointments from database.", 500);
  }
}

export async function POST(request: Request) {
  try {
    await ensureDatabaseReady();
    const body = await request.json();

    const patientName = String(body?.patientName || "").trim();
    const phone = String(body?.phone || "").trim();
    if (!patientName || !phone) {
      return errorResponse("Patient name and phone number are required.", 400);
    }

    const sql = getSql();
    const existingApts = await sql`SELECT id, ref_id, patient_id, patient_name, phone, status FROM clinic_appointments`;

    let maxSerial = existingApts.length;
    for (const row of existingApts) {
      const idStr = String(row.id || row.ref_id || "");
      const m = idStr.match(/VK-\d{4}-[A-Z]{3}-(\d+)/i) || idStr.match(/-(\d{4})$/);
      if (m && m[1]) {
        const n = parseInt(m[1], 10);
        if (!isNaN(n) && n > maxSerial) maxSerial = n;
      }
    }
    const refId = formatApptRef(body?.date, maxSerial + 1);

    const cleanPhone = phone.replace(/[^0-9]/g, "");
    const existingPatients = await sql`SELECT reg_id, name, phone, data FROM clinic_patients ORDER BY reg_id ASC`;

    let matchedPatient: any = null;
    for (const pRow of existingPatients) {
      const pPhone = String(pRow.phone || "").replace(/[^0-9]/g, "");
      const pName = String(pRow.name || "").trim();
      if (cleanPhone && pPhone) {
        if (pPhone === cleanPhone && isSamePatientName(pName, patientName)) {
          matchedPatient = pRow.data;
          break;
        }
      } else if (isSamePatientName(pName, patientName)) {
        matchedPatient = pRow.data;
        break;
      }
    }

    let pendingMatchedPatientId = "";
    if (!matchedPatient) {
      for (const aRow of existingApts) {
        const aPhone = String(aRow.phone || "").replace(/[^0-9]/g, "");
        const aName = String(aRow.patient_name || "").trim();
        if (cleanPhone && aPhone) {
          if (aPhone === cleanPhone && isSamePatientName(aName, patientName) && aRow.patient_id) {
            pendingMatchedPatientId = String(aRow.patient_id);
            break;
          }
        } else if (isSamePatientName(aName, patientName) && aRow.patient_id) {
          pendingMatchedPatientId = String(aRow.patient_id);
          break;
        }
      }
    }

    const allKnownIds = [
      ...existingPatients.map((p: any) => String(p.reg_id || "")),
      ...existingApts.map((a: any) => String(a.patient_id || "")),
    ];
    const nextNum = getNextPatientNumber(allKnownIds);
    const patientId = matchedPatient?.regId || pendingMatchedPatientId || formatPatientId(nextNum);
    const patientRecord = {
      regId: patientId,
      name: matchedPatient?.name || patientName,
      age: body?.age || matchedPatient?.age || "—",
      gender: body?.gender || matchedPatient?.gender || "—",
      parent: body?.parentName || matchedPatient?.parent || "—",
      father: body?.father || matchedPatient?.father || "",
      mother: body?.mother || matchedPatient?.mother || "",
      address: body?.address || matchedPatient?.address || "Tumkur",
      phone: cleanPhone || phone,
      email: body?.email || matchedPatient?.email || "",
      reference: body?.reference || matchedPatient?.reference || "",
      service: body?.department || matchedPatient?.service || "Mind & Brain Care",
      consultantDoctor: body?.doctor || matchedPatient?.consultantDoctor || "",
      lastVisit: body?.date || new Date().toISOString().split("T")[0],
      nextAppointment: isValidIsoDate(body?.nextAppointment) ? String(body.nextAppointment).trim() : matchedPatient?.nextAppointment || "",
      nextAppointmentTime: isValidIsoDate(body?.nextAppointment) ? String(body?.nextAppointmentTime || "").trim() : matchedPatient?.nextAppointmentTime || "",
      notes: body?.message || matchedPatient?.notes || "Clinic Consultation Booking",
    };

    const createdAt = new Date().toISOString();
    const status = isStaffAuthorized(request) && body?.status ? String(body.status) : "Pending";
    const isApprovedStatus = status === "Confirmed" || status === "Completed";
    const reference = String(body?.reference || "").trim();
    const appointmentRecord = {
      patientName,
      age: body?.age || "",
      gender: body?.gender || "",
      parentName: body?.parentName || "",
      phone,
      email: body?.email || "",
      reference,
      doctor: String(body?.doctor || ""),
      department: String(body?.department || ""),
      date: String(body?.date || ""),
      timeSlot: String(body?.timeSlot || ""),
      consultationType: String(body?.consultationType || "In-Person (Clinic Visit)"),
      nextAppointment: isValidIsoDate(body?.nextAppointment) ? String(body.nextAppointment).trim() : "",
      nextAppointmentTime: isValidIsoDate(body?.nextAppointment) ? String(body?.nextAppointmentTime || "").trim() : "",
      message: body?.message || "",
      id: refId,
      refId,
      patientId,
      status,
      createdAt,
    };

    const ops: ReturnType<typeof sql>[] = [
      sql`
        INSERT INTO clinic_appointments (id, ref_id, patient_id, patient_name, phone, doctor, department, appt_date, status, created_at, data)
        VALUES (${refId}, ${refId}, ${patientId}, ${patientName}, ${phone}, ${appointmentRecord.doctor}, ${appointmentRecord.department}, ${appointmentRecord.date}, ${status}, ${createdAt}, ${JSON.stringify(appointmentRecord)}::jsonb)
      `,
    ];

    // Only persist patient details into clinic_patients once approved/confirmed
    if (isApprovedStatus) {
      ops.unshift(sql`
        INSERT INTO clinic_patients (reg_id, name, phone, service, last_visit, data)
        VALUES (${patientRecord.regId}, ${patientRecord.name}, ${patientRecord.phone}, ${patientRecord.service}, ${patientRecord.lastVisit}, ${JSON.stringify(patientRecord)}::jsonb)
        ON CONFLICT (reg_id) DO UPDATE SET
          name = EXCLUDED.name,
          phone = EXCLUDED.phone,
          service = EXCLUDED.service,
          last_visit = EXCLUDED.last_visit,
          data = EXCLUDED.data,
          updated_at = NOW()
      `);
    }

    await sql.transaction(ops);

    if (isApprovedStatus) {
      await syncApprovedPatientToSheet(sql, patientRecord);
    }

    const notificationDispatch = await dispatchNewBookingNotification(sql, {
      refId,
      patientId,
      patientName,
      age: body?.age || "",
      gender: body?.gender || "",
      parentName: body?.parentName || "",
      phone,
      email: body?.email || "",
      reference,
      doctor: appointmentRecord.doctor,
      department: appointmentRecord.department,
      date: appointmentRecord.date,
      timeSlot: appointmentRecord.timeSlot,
      consultationType: appointmentRecord.consultationType,
      message: appointmentRecord.message,
    });

    return jsonResponse({
      ok: true,
      refId,
      patientId,
      appointment: appointmentRecord,
      patient: isApprovedStatus ? patientRecord : undefined,
      notificationTargets: [...NOTIFICATION_PHONES],
      notificationDispatch,
    });
  } catch (err) {
    console.error("POST /api/appointments failed:", err);
    return errorResponse("Failed to save appointment to database.", 500);
  }
}

export async function PATCH(request: Request) {
  if (!isStaffAuthorized(request)) {
    return errorResponse("Unauthorized. Please sign in to update appointments.", 401);
  }

  try {
    await ensureDatabaseReady();
    const body = await request.json();
    const id = String(body?.id || body?.refId || "").trim();
    if (!id) return errorResponse("Appointment id is required.", 400);

    const sql = getSql();
    const rows = await sql`
      SELECT id, data FROM clinic_appointments WHERE id = ${id} OR ref_id = ${id} LIMIT 1
    `;
    if (rows.length === 0) {
      return errorResponse("Appointment not found.", 404);
    }

    const merged = {
      ...(rows[0].data as Record<string, unknown>),
      ...(body?.updates || {}),
    } as Record<string, any>;

    const nextStatus = String(merged.status || "Pending");
    const isApprovedStatus = nextStatus === "Confirmed" || nextStatus === "Completed";
    let savedPatient: Record<string, any> | undefined;

    const ops: ReturnType<typeof sql>[] = [];

    if (isApprovedStatus) {
      const cleanPhone = String(merged.phone || "").replace(/[^0-9]/g, "");
      const patientName = String(merged.patientName || "").trim();
      const existingPatients = await sql`SELECT reg_id, name, phone, data FROM clinic_patients ORDER BY reg_id ASC`;

      let matchedPatient: any = null;
      let aptPidOwnedByOther = false;
      const aptPid = String(merged.patientId || "").trim().toUpperCase();

      for (const pRow of existingPatients) {
        const rowRegId = String(pRow.reg_id || "").trim().toUpperCase();
        const pPhone = String(pRow.phone || "").replace(/[^0-9]/g, "");
        const pName = String(pRow.name || "").trim();
        if (aptPid && rowRegId === aptPid) {
          if (isSamePatientName(pName, patientName)) {
            matchedPatient = pRow.data;
            break;
          } else {
            aptPidOwnedByOther = true;
          }
        }
        if (cleanPhone && pPhone && pPhone === cleanPhone && isSamePatientName(pName, patientName)) {
          matchedPatient = pRow.data;
          break;
        }
        if (!cleanPhone && patientName && isSamePatientName(pName, patientName)) {
          matchedPatient = pRow.data;
          break;
        }
      }

      const nextNum = getNextPatientNumber(existingPatients.map((p: any) => String(p.reg_id || "")));
      const candidatePid = aptPidOwnedByOther ? "" : String(merged.patientId || "").trim();
      const patientId = matchedPatient?.regId || candidatePid || formatPatientId(nextNum);
      merged.patientId = patientId;

      const approvedVisitCountRows = await sql`
        SELECT COUNT(*)::int AS cnt FROM clinic_appointments
        WHERE (patient_id = ${patientId} OR (${cleanPhone} <> '' AND regexp_replace(phone, '[^0-9]', '', 'g') = ${cleanPhone}))
          AND status IN ('Confirmed', 'Completed')
          AND id <> ${String(rows[0].id)}
      `;
      const priorVisits = Number(approvedVisitCountRows[0]?.cnt || 0);
      const visitCount = Math.max(priorVisits + 1, Number(matchedPatient?.visitCount || 0) || 1);

      savedPatient = {
        regId: patientId,
        name: patientName || matchedPatient?.name || "Patient",
        age: merged.age || matchedPatient?.age || "—",
        gender: merged.gender || matchedPatient?.gender || "—",
        parent: merged.parentName || matchedPatient?.parent || "—",
        father: merged.father || matchedPatient?.father || "",
        mother: merged.mother || matchedPatient?.mother || "",
        address: merged.address || matchedPatient?.address || "Tumkur",
        phone: cleanPhone || String(merged.phone || "") || matchedPatient?.phone || "",
        email: merged.email || matchedPatient?.email || "",
        reference: merged.reference || matchedPatient?.reference || "",
        service: merged.department || matchedPatient?.service || "Mind & Brain Care",
        consultantDoctor: merged.doctor || matchedPatient?.consultantDoctor || "",
        visitCount,
        lastVisit: merged.date || matchedPatient?.lastVisit || new Date().toISOString().split("T")[0],
        nextAppointment: merged.nextAppointment || matchedPatient?.nextAppointment || "",
        nextAppointmentTime: merged.nextAppointmentTime || matchedPatient?.nextAppointmentTime || "",
        paymentStatus: merged.paymentStatus || matchedPatient?.paymentStatus || "",
        notes: merged.message || merged.doctorNotes || matchedPatient?.notes || "Clinic Consultation Booking",
      };

      ops.push(sql`
        INSERT INTO clinic_patients (reg_id, name, phone, service, last_visit, data)
        VALUES (${savedPatient.regId}, ${savedPatient.name}, ${savedPatient.phone}, ${savedPatient.service}, ${savedPatient.lastVisit}, ${JSON.stringify(savedPatient)}::jsonb)
        ON CONFLICT (reg_id) DO UPDATE SET
          name = EXCLUDED.name,
          phone = EXCLUDED.phone,
          service = EXCLUDED.service,
          last_visit = EXCLUDED.last_visit,
          data = EXCLUDED.data,
          updated_at = NOW()
      `);
    }

    ops.unshift(sql`
      UPDATE clinic_appointments
      SET
        patient_id = ${String(merged.patientId || "")},
        status = ${nextStatus},
        data = ${JSON.stringify(merged)}::jsonb,
        updated_at = NOW()
      WHERE id = ${String(rows[0].id)}
    `);

    await sql.transaction(ops);

    if (savedPatient) {
      await syncApprovedPatientToSheet(sql, savedPatient);
    }

    return jsonResponse({ ok: true, appointment: merged, patient: savedPatient });
  } catch (err) {
    console.error("PATCH /api/appointments failed:", err);
    return errorResponse("Failed to update appointment.", 500);
  }
}
