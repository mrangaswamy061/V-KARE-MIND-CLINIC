import {
  getSql,
  ensureDatabaseReady,
  jsonResponse,
  errorResponse,
  isStaffAuthorized,
} from "./_db.js";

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
