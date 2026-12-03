import {
  getSql,
  ensureDatabaseReady,
  jsonResponse,
  errorResponse,
  isStaffAuthorized,
} from "./_db.js";
import { formatApptRef, formatPatientId } from "../src/services/appointmentService.js";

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
    const existingApts = await sql`SELECT id, ref_id FROM clinic_appointments`;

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
      const pName = String(pRow.name || "").trim().toLowerCase();
      if ((cleanPhone && pPhone === cleanPhone) || pName === patientName.toLowerCase()) {
        matchedPatient = pRow.data;
        break;
      }
    }

    const patientId = matchedPatient?.regId || formatPatientId(existingPatients.length + 1);
    const patientRecord = {
      regId: patientId,
      name: matchedPatient?.name || patientName,
      age: body?.age || matchedPatient?.age || "—",
      gender: body?.gender || matchedPatient?.gender || "—",
      parent: body?.parentName || matchedPatient?.parent || "—",
      address: matchedPatient?.address || "Tumkur",
      phone: cleanPhone || phone,
      email: body?.email || matchedPatient?.email || "",
      service: body?.department || matchedPatient?.service || "Mind & Brain Care",
      lastVisit: body?.date || new Date().toISOString().split("T")[0],
      notes: body?.message || matchedPatient?.notes || "Clinic Consultation Booking",
    };

    const createdAt = new Date().toISOString();
    const status = isStaffAuthorized(request) && body?.status ? String(body.status) : "Pending";
    const appointmentRecord = {
      patientName,
      age: body?.age || "",
      gender: body?.gender || "",
      parentName: body?.parentName || "",
      phone,
      email: body?.email || "",
      doctor: String(body?.doctor || ""),
      department: String(body?.department || ""),
      date: String(body?.date || ""),
      timeSlot: String(body?.timeSlot || ""),
      consultationType: String(body?.consultationType || "In-Person (Clinic Visit)"),
      message: body?.message || "",
      id: refId,
      refId,
      patientId,
      status,
      createdAt,
    };

    await sql.transaction([
      sql`
        INSERT INTO clinic_patients (reg_id, name, phone, service, last_visit, data)
        VALUES (${patientRecord.regId}, ${patientRecord.name}, ${patientRecord.phone}, ${patientRecord.service}, ${patientRecord.lastVisit}, ${JSON.stringify(patientRecord)}::jsonb)
        ON CONFLICT (reg_id) DO UPDATE SET
          name = EXCLUDED.name,
          phone = EXCLUDED.phone,
          service = EXCLUDED.service,
          last_visit = EXCLUDED.last_visit,
          data = EXCLUDED.data,
          updated_at = NOW()
      `,
      sql`
        INSERT INTO clinic_appointments (id, ref_id, patient_id, patient_name, phone, doctor, department, appt_date, status, created_at, data)
        VALUES (${refId}, ${refId}, ${patientId}, ${patientName}, ${phone}, ${appointmentRecord.doctor}, ${appointmentRecord.department}, ${appointmentRecord.date}, ${status}, ${createdAt}, ${JSON.stringify(appointmentRecord)}::jsonb)
      `,
    ]);

    return jsonResponse({
      ok: true,
      refId,
      patientId,
      appointment: appointmentRecord,
      patient: patientRecord,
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
    };

    await sql`
      UPDATE clinic_appointments
      SET
        status = ${String(merged.status || "Pending")},
        data = ${JSON.stringify(merged)}::jsonb,
        updated_at = NOW()
      WHERE id = ${String(rows[0].id)}
    `;

    return jsonResponse({ ok: true, appointment: merged });
  } catch (err) {
    console.error("PATCH /api/appointments failed:", err);
    return errorResponse("Failed to update appointment.", 500);
  }
}
