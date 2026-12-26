import { randomBytes } from "node:crypto";
import {
  getSql,
  ensureDatabaseReady,
  jsonResponse,
  errorResponse,
  isStaffAuthorized,
} from "./_db.js";
import {
  getCurrentSheetPeriod,
  isValidIsoDate,
} from "../src/utils/patientSheet.js";

export async function GET(request: Request) {
  if (!isStaffAuthorized(request)) {
    return errorResponse("Unauthorized. Please sign in to the staff portal.", 401);
  }

  try {
    await ensureDatabaseReady();
    const sql = getSql();
    const [patRows, aptRows] = await Promise.all([
      sql`SELECT data FROM clinic_patients ORDER BY reg_id ASC`,
      sql`SELECT data FROM clinic_appointments ORDER BY appt_date DESC, created_at DESC`,
    ]);

    return jsonResponse({
      ok: true,
      patients: patRows.map((r) => r.data),
      appointments: aptRows.map((r) => r.data),
    });
  } catch (err) {
    console.error("GET /api/patients failed:", err);
    return errorResponse("Failed to fetch patient directory.", 500);
  }
}

export async function POST(request: Request) {
  if (!isStaffAuthorized(request)) {
    return errorResponse("Unauthorized. Admin sign-in required to import patients.", 401);
  }

  try {
    await ensureDatabaseReady();
    const body = await request.json();
    const patients = Array.isArray(body?.patients) ? body.patients : [];
    const appointments = Array.isArray(body?.appointments) ? body.appointments : [];

    if (patients.length === 0 && appointments.length === 0) {
      return errorResponse("No patient or visit records provided.", 400);
    }

    const sql = getSql();
    const ops: ReturnType<typeof sql>[] = [];

    for (const p of patients) {
      const regId = String(p?.regId || "").trim();
      const name = String(p?.name || "").trim();
      if (!regId || !name) continue;
      const phone = String(p?.phone || "").trim();
      const service = String(p?.service || "Mind & Brain Care").trim();
      const lastVisit = String(p?.lastVisit || "").trim();

      ops.push(sql`
        INSERT INTO clinic_patients (reg_id, name, phone, service, last_visit, data)
        VALUES (${regId}, ${name}, ${phone}, ${service}, ${lastVisit}, ${JSON.stringify(p)}::jsonb)
        ON CONFLICT (reg_id) DO UPDATE SET
          name = EXCLUDED.name,
          phone = EXCLUDED.phone,
          service = EXCLUDED.service,
          last_visit = EXCLUDED.last_visit,
          data = EXCLUDED.data,
          updated_at = NOW()
      `);
    }

    for (const a of appointments) {
      const id = String(a?.id || a?.refId || "").trim();
      const patientName = String(a?.patientName || "").trim();
      if (!id || !patientName) continue;
      const refId = String(a?.refId || id).trim();
      const patientId = String(a?.patientId || "").trim();
      const phone = String(a?.phone || "").trim();
      const doctor = String(a?.doctor || "").trim();
      const department = String(a?.department || "").trim();
      const apptDate = String(a?.date || "").trim();
      const status = String(a?.status || "Completed").trim();
      const createdAt = String(a?.createdAt || new Date().toISOString()).trim();

      ops.push(sql`
        INSERT INTO clinic_appointments (
          id, ref_id, patient_id, patient_name, phone, doctor, department, appt_date, status, created_at, data
        )
        VALUES (
          ${id}, ${refId}, ${patientId}, ${patientName}, ${phone}, ${doctor}, ${department}, ${apptDate}, ${status}, ${createdAt}, ${JSON.stringify(a)}::jsonb
        )
        ON CONFLICT (id) DO UPDATE SET
          ref_id = EXCLUDED.ref_id,
          patient_id = EXCLUDED.patient_id,
          patient_name = EXCLUDED.patient_name,
          phone = EXCLUDED.phone,
          doctor = EXCLUDED.doctor,
          department = EXCLUDED.department,
          appt_date = EXCLUDED.appt_date,
          status = EXCLUDED.status,
          data = EXCLUDED.data,
          updated_at = NOW()
      `);
    }

    if (ops.length > 0) {
      await sql.transaction(ops);
    }

    const [patRows, aptRows] = await Promise.all([
      sql`SELECT data FROM clinic_patients ORDER BY reg_id ASC`,
      sql`SELECT data FROM clinic_appointments ORDER BY created_at DESC`,
    ]);

    return jsonResponse({
      ok: true,
      importedPatients: patients.length,
      importedAppointments: appointments.length,
      patients: patRows.map((r) => r.data),
      appointments: aptRows.map((r) => r.data),
    });
  } catch (err) {
    console.error("POST /api/patients failed:", err);
    return errorResponse("Failed to import patient records into database.", 500);
  }
}

export async function PATCH(request: Request) {
  if (!isStaffAuthorized(request)) {
    return errorResponse("Unauthorized. Admin sign-in required.", 401);
  }

  try {
    await ensureDatabaseReady();
    const body = await request.json();

    const regId = String(body?.regId || "").trim();
    const appointmentId = String(body?.appointmentId || "").trim();
    const nextAppointmentDate = String(body?.nextAppointmentDate || "").trim();
    const nextAppointmentTime = String(body?.nextAppointmentTime || "").trim();

    if (nextAppointmentDate && !isValidIsoDate(nextAppointmentDate)) {
      return errorResponse("Next appointment date must be a valid YYYY-MM-DD date.", 400);
    }

    if (!regId && !appointmentId) {
      return errorResponse("Patient regId or appointmentId is required.", 400);
    }

    const sql = getSql();
    let updatedPatient: Record<string, any> | undefined;
    let updatedAppointment: Record<string, any> | undefined;

    if (regId) {
      const pRows = await sql`
        SELECT reg_id, name, phone, service, last_visit, data
        FROM clinic_patients
        WHERE UPPER(reg_id) = UPPER(${regId})
        LIMIT 1
      `;
      if (pRows.length > 0) {
        const currentData = (pRows[0].data || {}) as Record<string, any>;
        updatedPatient = {
          ...currentData,
          regId: String(pRows[0].reg_id),
          nextAppointment: nextAppointmentDate,
          nextAppointmentTime: nextAppointmentDate ? nextAppointmentTime : "",
        };
        await sql`
          UPDATE clinic_patients
          SET data = ${JSON.stringify(updatedPatient)}::jsonb,
              updated_at = NOW()
          WHERE UPPER(reg_id) = UPPER(${regId})
        `;
      }
    }

    if (appointmentId) {
      const aRows = await sql`
        SELECT id, data FROM clinic_appointments
        WHERE id = ${appointmentId} OR ref_id = ${appointmentId}
        LIMIT 1
      `;
      if (aRows.length > 0) {
        const currentApt = (aRows[0].data || {}) as Record<string, any>;
        updatedAppointment = {
          ...currentApt,
          nextAppointment: nextAppointmentDate,
          nextAppointmentTime: nextAppointmentDate ? nextAppointmentTime : "",
        };
        await sql`
          UPDATE clinic_appointments
          SET data = ${JSON.stringify(updatedAppointment)}::jsonb,
              updated_at = NOW()
          WHERE id = ${String(aRows[0].id)}
        `;
      }
    }

    // Also update matching rows in clinic_appointments by patientId when editing from Patient Directory
    if (regId && !appointmentId) {
      await sql`
        UPDATE clinic_appointments
        SET data = jsonb_set(
              jsonb_set(data, '{nextAppointment}', to_jsonb(${nextAppointmentDate}::text), true),
              '{nextAppointmentTime}',
              to_jsonb(${nextAppointmentDate ? nextAppointmentTime : ""}::text),
              true
            ),
            updated_at = NOW()
        WHERE UPPER(patient_id) = UPPER(${regId})
          AND id = (
            SELECT id FROM clinic_appointments
            WHERE UPPER(patient_id) = UPPER(${regId})
            ORDER BY appt_date DESC, created_at DESC
            LIMIT 1
          )
      `;
    }

    // Sync to the yearly patient sheet so Ready WhatsApp Messages stays in sync
    const sheetPatientId = regId || String(updatedAppointment?.patientId || "").trim();
    const sheetName = String(
      updatedPatient?.name || updatedAppointment?.patientName || body?.patientName || ""
    ).trim();
    const sheetPhone = String(
      updatedPatient?.phone || updatedAppointment?.phone || body?.phone || ""
    ).trim();
    const cleanPhone = sheetPhone.replace(/[^0-9]/g, "");
    const currentYear = getCurrentSheetPeriod();
    let sheetEntry: Record<string, any> | undefined;

    const existingSheetRows = await sql`
      SELECT * FROM clinic_patient_sheets
      WHERE (
        (${sheetPatientId} <> '' AND UPPER(patient_id) = UPPER(${sheetPatientId}))
        OR (
          ${cleanPhone} <> ''
          AND regexp_replace(phone, '[^0-9]', '', 'g') = ${cleanPhone}
          AND LOWER(TRIM(patient_name)) = LOWER(TRIM(${sheetName}))
        )
      )
      ORDER BY (sheet_period = ${currentYear}) DESC, updated_at DESC
      LIMIT 1
    `;

    if (existingSheetRows.length > 0) {
      const cur = existingSheetRows[0];
      const prevDate = String(cur.next_appointment_date || "");
      const dateChanged = nextAppointmentDate !== prevDate;
      const reminderEnabled = Boolean(cur.reminder_enabled);
      const nextStatus = dateChanged
        ? nextAppointmentDate
          ? reminderEnabled
            ? "Pending"
            : "Skipped"
          : "No Date"
        : String(cur.reminder_status || (nextAppointmentDate ? "Pending" : "No Date"));

      const updatedSheet = await sql`
        UPDATE clinic_patient_sheets
        SET
          next_appointment_date = ${nextAppointmentDate},
          next_appointment_time = ${nextAppointmentDate ? nextAppointmentTime : ""},
          reminder_sent_for_date = ${dateChanged ? "" : String(cur.reminder_sent_for_date || "")},
          reminder_sent_at = ${dateChanged ? null : cur.reminder_sent_at || null},
          reminder_channel = ${dateChanged ? "" : String(cur.reminder_channel || "")},
          reminder_detail = ${dateChanged ? "" : String(cur.reminder_detail || "")},
          reminder_status = ${nextStatus},
          updated_at = NOW()
        WHERE id = ${String(cur.id)}
        RETURNING *
      `;
      sheetEntry = updatedSheet[0];
    } else if (sheetName && sheetPhone) {
      const yearRows = await sql`
        SELECT id FROM clinic_patient_sheets WHERE sheet_period = ${currentYear}
      `;
      let maxSerial = 0;
      const rx = new RegExp(`^PS-${currentYear}-(\\d+)`, "i");
      for (const r of yearRows) {
        const m = String(r.id || "").match(rx);
        if (m && m[1]) {
          const n = parseInt(m[1], 10);
          if (!isNaN(n) && n > maxSerial) maxSerial = n;
        }
      }
      const baseId = `PS-${currentYear}-${String(maxSerial + 1).padStart(4, "0")}`;
      const status = nextAppointmentDate ? "Pending" : "No Date";

      const insertSheet = async (idToUse: string) => {
        const rows = await sql`
          INSERT INTO clinic_patient_sheets (
            id, sheet_period, patient_id, patient_name, age, gender, parent_name, address,
            phone, email, reference, department, consultant_doctor, last_visit_date,
            next_appointment_date, next_appointment_time, notes, reminder_enabled,
            reminder_status
          )
          VALUES (
            ${idToUse},
            ${currentYear},
            ${sheetPatientId},
            ${sheetName},
            ${String(updatedPatient?.age && updatedPatient.age !== "—" ? updatedPatient.age : body?.age || "")},
            ${String(updatedPatient?.gender && updatedPatient.gender !== "—" ? updatedPatient.gender : body?.gender || "")},
            ${String(updatedPatient?.parent && updatedPatient.parent !== "—" ? updatedPatient.parent : body?.parentName || "")},
            ${String(updatedPatient?.address || body?.address || "Tumkur")},
            ${sheetPhone},
            ${String(updatedPatient?.email || updatedAppointment?.email || body?.email || "")},
            ${String(updatedPatient?.reference || updatedAppointment?.reference || body?.reference || "")},
            ${String(updatedPatient?.service || updatedAppointment?.department || body?.department || "")},
            ${String(updatedPatient?.consultantDoctor || updatedAppointment?.doctor || body?.doctor || "")},
            ${String(updatedPatient?.lastVisit || updatedAppointment?.date || body?.lastVisit || "")},
            ${nextAppointmentDate},
            ${nextAppointmentDate ? nextAppointmentTime : ""},
            ${String(updatedPatient?.notes || updatedAppointment?.message || "")},
            ${true},
            ${status}
          )
          RETURNING *
        `;
        return rows[0];
      };

      try {
        sheetEntry = await insertSheet(baseId);
      } catch (err: any) {
        if (err?.code === "23505") {
          sheetEntry = await insertSheet(`${baseId}-${randomBytes(2).toString("hex").toUpperCase()}`);
        } else {
          throw err;
        }
      }
    }

    return jsonResponse({
      ok: true,
      patient: updatedPatient,
      appointment: updatedAppointment,
      nextAppointmentDate,
      nextAppointmentTime: nextAppointmentDate ? nextAppointmentTime : "",
      sheetEntryId: sheetEntry?.id || "",
    });
  } catch (err) {
    console.error("PATCH /api/patients failed:", err);
    return errorResponse("Failed to save next appointment.", 500);
  }
}
