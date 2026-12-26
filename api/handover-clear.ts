import {
  getSql,
  ensureDatabaseReady,
  jsonResponse,
  errorResponse,
  isStaffAuthorized,
} from "./_db.js";

export async function POST(request: Request) {
  if (!isStaffAuthorized(request)) {
    return errorResponse("Unauthorized. Admin login required.", 401);
  }

  try {
    await ensureDatabaseReady();
    const sql = getSql();

    await sql.transaction([
      sql`DELETE FROM clinic_appointments`,
      sql`DELETE FROM clinic_patients`,
      sql`DELETE FROM clinic_patient_sheet_reminders`,
      sql`DELETE FROM clinic_patient_sheets`,
      sql`DELETE FROM clinic_payment_requests`,
      sql`DELETE FROM clinic_payment_transactions`,
      sql`DELETE FROM clinic_notifications`,
    ]);

    return jsonResponse({
      ok: true,
      message: "Patient, appointment, patient sheet, and payment records cleared; services, doctors, and clinic content preserved.",
    });
  } catch (err) {
    console.error("POST /api/handover-clear failed:", err);
    return errorResponse("Failed to clear patient records.", 500);
  }
}
