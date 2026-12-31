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
  normalizePatientIdInput,
  normalizeTenDigitPhone,
  NOTIFICATION_PHONES,
} from "../src/services/appointmentService.js";
import { dispatchNewBookingNotification } from "./_notify.js";
import {
  getSheetPeriodForDate,
  getTodayIST,
  isValidIsoDate,
} from "../src/utils/patientSheet.js";

function computeNextVisitNumber(
  appointments: Array<Record<string, any>>,
  patientId: string,
  extraKnownVisits: number = 0
): number {
  const normPid = normalizePatientIdInput(patientId);
  let nonCancelledCount = 0;
  let maxVisitNum = 0;
  for (const row of appointments) {
    if (normalizePatientIdInput(row.patient_id || row.data?.patientId) !== normPid) continue;
    if (String(row.status || row.data?.status || "") === "Cancelled") continue;
    nonCancelledCount++;
    const v = Number(row.data?.visitNumber);
    if (Number.isFinite(v) && v > maxVisitNum) {
      maxVisitNum = v;
    }
  }
  return Math.max(nonCancelledCount, maxVisitNum, extraKnownVisits) + 1;
}

async function syncApprovedPatientToSheet(
  sql: ReturnType<typeof getSql>,
  patient: Record<string, any>,
  options?: { autoSetNextDate?: boolean }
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
      SELECT id, last_visit_date, next_appointment_date, next_appointment_time, reminder_enabled, reminder_status, reminder_sent_for_date, reminder_sent_at, reminder_channel, reminder_detail
      FROM clinic_patient_sheets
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
      const existingNextDate = String(existing.next_appointment_date || "");
      const existingNextTime = String(existing.next_appointment_time || "");
      const candidateNextDate = isValidIsoDate(patient?.nextAppointment)
        ? String(patient.nextAppointment).trim()
        : "";
      const candidateNextTime = String(patient?.nextAppointmentTime || "").trim();

      const shouldUpdateNextDate = Boolean(
        options?.autoSetNextDate &&
          candidateNextDate &&
          (!existingNextDate || candidateNextDate > existingNextDate)
      );
      const nextDateToSave = shouldUpdateNextDate ? candidateNextDate : existingNextDate;
      const nextTimeToSave = shouldUpdateNextDate ? candidateNextTime : existingNextTime;
      const nextReminderStatus = shouldUpdateNextDate
        ? Boolean(existing.reminder_enabled)
          ? "Pending"
          : "Skipped"
        : String(existing.reminder_status || (existingNextDate ? "Pending" : "No Date"));

      const nextLastVisit =
        visitDate && (!existingLastVisit || visitDate >= existingLastVisit)
          ? visitDate
          : existingLastVisit;
      // Preserve admin-edited next_appointment_date unless auto-promoting a newer 2nd+ appointment date!
      await sql`
        UPDATE clinic_patient_sheets
        SET
          last_visit_date = ${nextLastVisit},
          next_appointment_date = ${nextDateToSave},
          next_appointment_time = ${nextTimeToSave},
          reminder_sent_for_date = ${shouldUpdateNextDate ? "" : String(existing.reminder_sent_for_date || "")},
          reminder_sent_at = ${shouldUpdateNextDate ? null : existing.reminder_sent_at || null},
          reminder_channel = ${shouldUpdateNextDate ? "" : String(existing.reminder_channel || "")},
          reminder_detail = ${shouldUpdateNextDate ? "" : String(existing.reminder_detail || "")},
          reminder_status = ${nextReminderStatus},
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
  const url = new URL(request.url);
  const action = (url.searchParams.get("action") || "").trim();

  // Privacy-safe returning patient verification: requires BOTH exact Patient ID AND exact 10-digit phone number
  if (action === "verify_patient") {
    const requestedPid = normalizePatientIdInput(url.searchParams.get("patientId") || "");
    const requestedPhone = normalizeTenDigitPhone(url.searchParams.get("phone") || "");

    if (!requestedPid || requestedPhone.length !== 10) {
      return errorResponse(
        "Please enter both your Patient ID and 10-digit registered mobile number.",
        400
      );
    }

    try {
      await ensureDatabaseReady();
      const sql = getSql();

      const [patRows, aptRows] = await Promise.all([
        sql`SELECT reg_id, name, phone, data FROM clinic_patients WHERE UPPER(reg_id) = ${requestedPid}`,
        sql`SELECT id, ref_id, patient_id, patient_name, phone, status, appt_date, created_at, data FROM clinic_appointments WHERE UPPER(patient_id) = ${requestedPid} ORDER BY created_at DESC`,
      ]);

      const matchedPat = patRows.find(
        (r) => normalizeTenDigitPhone(String(r.phone || "")) === requestedPhone
      );
      const matchedApts = aptRows.filter(
        (r) => normalizeTenDigitPhone(String(r.phone || "")) === requestedPhone
      );

      if (!matchedPat && matchedApts.length === 0) {
        return errorResponse(
          "No matching patient record found for that Patient ID and mobile number.",
          404
        );
      }

      const patData = (matchedPat?.data || {}) as Record<string, any>;
      const latestApt = (matchedApts[0]?.data || {}) as Record<string, any>;
      const canonicalPid = String(matchedPat?.reg_id || matchedApts[0]?.patient_id || requestedPid);
      const nextVisitNumber = computeNextVisitNumber(
        matchedApts as Array<Record<string, any>>,
        canonicalPid,
        Number(patData.visitCount || 0) || 0
      );
      const visitCount = Math.max(0, nextVisitNumber - 1);

      const cleanField = (val: unknown) => {
        const s = String(val || "").trim();
        return s === "—" ? "" : s;
      };

      const fatherName =
        cleanField(patData.father) ||
        cleanField(latestApt.father) ||
        cleanField(latestApt.parentName) ||
        cleanField(patData.parent);

      return jsonResponse({
        ok: true,
        patient: {
          patientId: canonicalPid,
          patientName: cleanField(patData.name || latestApt.patientName),
          fatherName,
          age: cleanField(patData.age || latestApt.age),
          gender: cleanField(patData.gender || latestApt.gender),
          address: cleanField(patData.address || latestApt.address),
          phone: requestedPhone,
          reference: cleanField(patData.reference || latestApt.reference),
          doctor: cleanField(latestApt.doctor || patData.consultantDoctor),
          department: cleanField(latestApt.department || patData.service),
          visitCount,
          nextVisitNumber,
          lastVisit: cleanField(latestApt.date || patData.lastVisit),
          lastTimeSlot: cleanField(latestApt.timeSlot),
          recentAppointments: matchedApts.slice(0, 5).map((r) => {
            const d = (r.data || {}) as Record<string, any>;
            return {
              refId: String(r.ref_id || r.id || ""),
              date: String(d.date || r.appt_date || ""),
              timeSlot: String(d.timeSlot || ""),
              doctor: String(d.doctor || ""),
              status: String(r.status || d.status || "Pending"),
              visitNumber: Number(d.visitNumber) || undefined,
            };
          }),
        },
      });
    } catch (err) {
      console.error("GET /api/appointments?action=verify_patient failed:", err);
      return errorResponse("Failed to verify patient ID.", 500);
    }
  }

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
    const staffAuthorized = isStaffAuthorized(request);

    const sql = getSql();
    const [existingApts, existingPatients] = await Promise.all([
      sql`SELECT id, ref_id, patient_id, patient_name, phone, status, created_at, data FROM clinic_appointments ORDER BY created_at DESC`,
      sql`SELECT reg_id, name, phone, data FROM clinic_patients ORDER BY reg_id ASC`,
    ]);

    const requestedPatientId = normalizePatientIdInput(body?.patientId);
    const submittedName = String(body?.patientName || "").trim();
    const submittedPhone = String(body?.phone || "").trim();
    const submittedPhone10 = normalizeTenDigitPhone(submittedPhone);

    let matchedPatient: any = null;
    let matchedAptFallbackId = "";
    let matchedAptData: any = null;

    if (requestedPatientId) {
      const pRow = existingPatients.find(
        (p: any) => normalizePatientIdInput(p.reg_id) === requestedPatientId
      );
      const matchingApts = existingApts.filter(
        (a: any) => normalizePatientIdInput(a.patient_id) === requestedPatientId
      );

      if (!pRow && matchingApts.length === 0) {
        return errorResponse(
          `Patient ID "${requestedPatientId}" was not found. Please check the Patient ID or book as a New Patient.`,
          404
        );
      }

      const referenceData = (pRow?.data || matchingApts[0]?.data || {}) as Record<string, any>;
      const storedPhone10 = normalizeTenDigitPhone(
        String(pRow?.phone || matchingApts[0]?.phone || referenceData.phone || "")
      );
      const storedName = String(
        pRow?.name || matchingApts[0]?.patient_name || referenceData.patientName || ""
      ).trim();

      // Verify ownership for unauthenticated public submissions so typos cannot attach to another patient's record
      if (!staffAuthorized) {
        if (storedPhone10) {
          if (submittedPhone10 !== storedPhone10) {
            return errorResponse(
              "This Patient ID does not match the mobile number entered. Please verify your Patient ID and registered mobile number, or contact the clinic desk (+91 8317399068).",
              400
            );
          }
        } else if (!isSamePatientName(storedName, submittedName)) {
          return errorResponse(
            "This Patient ID does not match the patient name entered.",
            400
          );
        }
      }

      if (pRow) {
        matchedPatient = pRow.data;
      } else {
        matchedAptFallbackId = String(matchingApts[0].patient_id);
        matchedAptData = matchingApts[0].data;
      }
    } else {
      // Auto-match existing patient by phone + name (or name when phone is absent)
      for (const pRow of existingPatients) {
        const pPhone10 = normalizeTenDigitPhone(String(pRow.phone || ""));
        const pName = String(pRow.name || "").trim();
        if (submittedPhone10 && pPhone10) {
          if (pPhone10 === submittedPhone10 && isSamePatientName(pName, submittedName)) {
            matchedPatient = pRow.data;
            break;
          }
        } else if (isSamePatientName(pName, submittedName)) {
          matchedPatient = pRow.data;
          break;
        }
      }

      if (!matchedPatient) {
        for (const aRow of existingApts) {
          const aPhone10 = normalizeTenDigitPhone(String(aRow.phone || ""));
          const aName = String(aRow.patient_name || "").trim();
          if (submittedPhone10 && aPhone10) {
            if (aPhone10 === submittedPhone10 && isSamePatientName(aName, submittedName) && aRow.patient_id) {
              matchedAptFallbackId = String(aRow.patient_id);
              matchedAptData = aRow.data;
              break;
            }
          } else if (isSamePatientName(aName, submittedName) && aRow.patient_id) {
            matchedAptFallbackId = String(aRow.patient_id);
            matchedAptData = aRow.data;
            break;
          }
        }
      }
    }

    const cleanField = (val: unknown) => {
      const s = String(val ?? "").trim();
      return s === "—" ? "" : s;
    };

    const patientName = submittedName || cleanField(matchedPatient?.name || matchedAptData?.patientName);
    const phone = submittedPhone || cleanField(matchedPatient?.phone || matchedAptData?.phone);
    const phone10 = normalizeTenDigitPhone(phone);
    const fatherVal =
      cleanField(body?.father) ||
      cleanField(body?.parentName) ||
      cleanField(matchedPatient?.father) ||
      cleanField(matchedAptData?.father) ||
      cleanField(matchedAptData?.parentName) ||
      cleanField(matchedPatient?.parent);
    const ageVal = cleanField(body?.age) || cleanField(matchedPatient?.age || matchedAptData?.age);
    const genderVal = cleanField(body?.gender) || cleanField(matchedPatient?.gender || matchedAptData?.gender);
    const addressVal = cleanField(body?.address) || cleanField(matchedPatient?.address || matchedAptData?.address);
    const emailVal = cleanField(body?.email) || cleanField(matchedPatient?.email || matchedAptData?.email);
    const referenceVal = cleanField(body?.reference) || cleanField(matchedPatient?.reference || matchedAptData?.reference);
    const doctorVal = cleanField(body?.doctor) || cleanField(matchedPatient?.consultantDoctor || matchedAptData?.doctor);
    const departmentVal = cleanField(body?.department) || cleanField(matchedPatient?.service || matchedAptData?.department);
    const dateVal = cleanField(body?.date);
    const timeSlotVal = cleanField(body?.timeSlot);

    const missingErrors: string[] = [];
    if (!patientName) missingErrors.push("Patient name is required");
    if (!phone) {
      missingErrors.push("Phone number is required");
    } else if (!staffAuthorized && phone10.length !== 10) {
      missingErrors.push("Please enter a valid 10-digit mobile number");
    }
    if (!fatherVal) missingErrors.push("Father name is required");
    const parsedAge = Number(ageVal);
    if (!ageVal || !Number.isFinite(parsedAge) || parsedAge < 1 || parsedAge > 120) {
      missingErrors.push("Valid age (1–120 years) is required");
    }
    if (!dateVal) missingErrors.push("Preferred date is required");

    if (missingErrors.length > 0) {
      return errorResponse(missingErrors.join(". ") + ".", 400);
    }

    let maxSerial = existingApts.length;
    for (const row of existingApts) {
      const idStr = String(row.id || row.ref_id || "");
      const m = idStr.match(/VK-\d{4}-[A-Z]{3}-(\d+)/i) || idStr.match(/-(\d{4})$/);
      if (m && m[1]) {
        const n = parseInt(m[1], 10);
        if (!isNaN(n) && n > maxSerial) maxSerial = n;
      }
    }
    const refId = formatApptRef(dateVal, maxSerial + 1);

    const allKnownIds = [
      ...existingPatients.map((p: any) => String(p.reg_id || "")),
      ...existingApts.map((a: any) => String(a.patient_id || "")),
    ];
    const nextNum = getNextPatientNumber(allKnownIds);
    const patientId = matchedPatient?.regId || matchedAptFallbackId || formatPatientId(nextNum);

    const visitNumber = computeNextVisitNumber(
      existingApts as Array<Record<string, any>>,
      patientId,
      Number(matchedPatient?.visitCount || 0) || 0
    );
    const todayIst = getTodayIST();
    const explicitNextDate = isValidIsoDate(body?.nextAppointment)
      ? String(body.nextAppointment).trim()
      : "";
    const autoFollowUpDate =
      !explicitNextDate && visitNumber >= 2 && isValidIsoDate(dateVal) && dateVal >= todayIst
        ? dateVal
        : "";
    const prevNextDate = isValidIsoDate(matchedPatient?.nextAppointment)
      ? String(matchedPatient.nextAppointment).trim()
      : "";
    const resolvedNextDate =
      explicitNextDate ||
      (autoFollowUpDate && (!prevNextDate || autoFollowUpDate >= prevNextDate)
        ? autoFollowUpDate
        : prevNextDate);
    const resolvedNextTime = explicitNextDate
      ? String(body?.nextAppointmentTime || "").trim()
      : autoFollowUpDate && (!prevNextDate || autoFollowUpDate >= prevNextDate)
      ? timeSlotVal
      : String(matchedPatient?.nextAppointmentTime || "").trim();

    const patientRecord = {
      regId: patientId,
      name: matchedPatient?.name || patientName,
      age: ageVal,
      gender: genderVal || "—",
      parent: fatherVal,
      father: fatherVal,
      mother: cleanField(body?.mother || matchedPatient?.mother),
      address: addressVal || "Tumkur",
      phone: phone10 || phone,
      email: emailVal,
      reference: referenceVal,
      service: departmentVal || "Mind & Brain Care",
      consultantDoctor: doctorVal,
      visitCount: Math.max(visitNumber, Number(matchedPatient?.visitCount || 0) || 1),
      lastVisit: dateVal || todayIst,
      nextAppointment: resolvedNextDate,
      nextAppointmentTime: resolvedNextDate ? resolvedNextTime : "",
      notes: cleanField(body?.message) || matchedPatient?.notes || "Clinic Consultation Booking",
    };

    const createdAt = new Date().toISOString();
    const status = staffAuthorized && body?.status ? String(body.status) : "Pending";
    const isApprovedStatus = status === "Confirmed" || status === "Completed";
    const appointmentRecord = {
      patientName,
      age: ageVal,
      gender: genderVal,
      parentName: fatherVal,
      father: fatherVal,
      phone: phone10 || phone,
      address: addressVal,
      email: emailVal,
      reference: referenceVal,
      visitNumber,
      doctor: doctorVal,
      department: departmentVal,
      date: dateVal,
      timeSlot: timeSlotVal,
      consultationType: String(body?.consultationType || "In-Person (Clinic Visit)"),
      nextAppointment: explicitNextDate,
      nextAppointmentTime: explicitNextDate ? String(body?.nextAppointmentTime || "").trim() : "",
      message: String(body?.message || ""),
      id: refId,
      refId,
      patientId,
      status,
      createdAt,
    };

    const ops: ReturnType<typeof sql>[] = [
      sql`
        INSERT INTO clinic_appointments (id, ref_id, patient_id, patient_name, phone, doctor, department, appt_date, status, created_at, data)
        VALUES (${refId}, ${refId}, ${patientId}, ${patientName}, ${phone10 || phone}, ${appointmentRecord.doctor}, ${appointmentRecord.department}, ${appointmentRecord.date}, ${status}, ${createdAt}, ${JSON.stringify(appointmentRecord)}::jsonb)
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
      await syncApprovedPatientToSheet(sql, patientRecord, {
        autoSetNextDate: Boolean(explicitNextDate || autoFollowUpDate),
      });
    }

    const notificationDispatch = await dispatchNewBookingNotification(sql, {
      refId,
      patientId,
      visitNumber,
      patientName,
      age: ageVal,
      gender: genderVal,
      parentName: fatherVal,
      father: fatherVal,
      phone: phone10 || phone,
      address: addressVal,
      email: emailVal,
      reference: referenceVal,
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
      visitNumber,
      isReturningPatient: visitNumber >= 2,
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

    let autoSetNextDate = false;
    if (isApprovedStatus) {
      const cleanPhone = normalizeTenDigitPhone(String(merged.phone || ""));
      const patientName = String(merged.patientName || "").trim();
      const existingPatients = await sql`SELECT reg_id, name, phone, data FROM clinic_patients ORDER BY reg_id ASC`;

      let matchedPatient: any = null;
      let aptPidOwnedByOther = false;
      const aptPid = normalizePatientIdInput(String(merged.patientId || ""));

      for (const pRow of existingPatients) {
        const rowRegId = normalizePatientIdInput(String(pRow.reg_id || ""));
        const pPhone = normalizeTenDigitPhone(String(pRow.phone || ""));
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
        WHERE (
          UPPER(patient_id) = UPPER(${patientId})
          OR (
            COALESCE(TRIM(patient_id), '') = ''
            AND ${cleanPhone} <> ''
            AND regexp_replace(phone, '[^0-9]', '', 'g') = ${cleanPhone}
            AND LOWER(TRIM(patient_name)) = LOWER(TRIM(${patientName}))
          )
        )
          AND status IN ('Confirmed', 'Completed')
          AND id <> ${String(rows[0].id)}
      `;
      const priorVisits = Number(approvedVisitCountRows[0]?.cnt || 0);
      const visitCount = Math.max(
        priorVisits + 1,
        Number(merged.visitNumber || 0) || 0,
        Number(matchedPatient?.visitCount || 0) || 1
      );
      if (!merged.visitNumber) {
        merged.visitNumber = visitCount;
      }

      const fatherVal =
        String(merged.father || merged.parentName || "").trim() ||
        String(matchedPatient?.father || (matchedPatient?.parent !== "—" ? matchedPatient?.parent : "") || "").trim();
      const todayIst = getTodayIST();
      const aptDate = isValidIsoDate(merged.date) ? String(merged.date).trim() : "";
      const existingNext = isValidIsoDate(matchedPatient?.nextAppointment)
        ? String(matchedPatient.nextAppointment).trim()
        : "";
      const shouldPromoteFollowUp = Boolean(
        !merged.nextAppointment &&
          visitCount >= 2 &&
          aptDate &&
          aptDate >= todayIst &&
          (!existingNext || aptDate >= existingNext)
      );
      const resolvedNextDate =
        (isValidIsoDate(merged.nextAppointment) ? String(merged.nextAppointment).trim() : "") ||
        (shouldPromoteFollowUp ? aptDate : existingNext);
      const resolvedNextTime = isValidIsoDate(merged.nextAppointment)
        ? String(merged.nextAppointmentTime || "").trim()
        : shouldPromoteFollowUp
        ? String(merged.timeSlot || "").trim()
        : String(matchedPatient?.nextAppointmentTime || "").trim();
      autoSetNextDate = Boolean(isValidIsoDate(merged.nextAppointment) || shouldPromoteFollowUp);

      savedPatient = {
        regId: patientId,
        name: patientName || matchedPatient?.name || "Patient",
        age: merged.age || matchedPatient?.age || "—",
        gender: merged.gender || matchedPatient?.gender || "—",
        parent: fatherVal || "—",
        father: fatherVal,
        mother: merged.mother || matchedPatient?.mother || "",
        address: String(merged.address || "").trim() || matchedPatient?.address || "Tumkur",
        phone: cleanPhone || String(merged.phone || "") || matchedPatient?.phone || "",
        email: merged.email || matchedPatient?.email || "",
        reference: merged.reference || matchedPatient?.reference || "",
        service: merged.department || matchedPatient?.service || "Mind & Brain Care",
        consultantDoctor: merged.doctor || matchedPatient?.consultantDoctor || "",
        visitCount,
        lastVisit: merged.date || matchedPatient?.lastVisit || todayIst,
        nextAppointment: resolvedNextDate,
        nextAppointmentTime: resolvedNextDate ? resolvedNextTime : "",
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
      await syncApprovedPatientToSheet(sql, savedPatient, { autoSetNextDate });
    }

    return jsonResponse({ ok: true, appointment: merged, patient: savedPatient });
  } catch (err) {
    console.error("PATCH /api/appointments failed:", err);
    return errorResponse("Failed to update appointment.", 500);
  }
}
