import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import XLSX from "xlsx";
import { neon } from "@neondatabase/serverless";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

export const DEFAULT_SOURCE_XLSX = path.resolve("C:\\Users\\USER\\Desktop\\V-KARE CLINIC Patient Details.xlsx");
export const DEFAULT_TARGET_XLSX = path.resolve("C:\\Users\\USER\\Desktop\\website patient data.xlsx");

const MONTH_ABBRS = [
  "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
  "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
];

function loadEnvLocal() {
  const envPath = path.join(ROOT_DIR, ".env.local");
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let val = m[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[m[1]]) {
      process.env[m[1]] = val;
    }
  }
}

export function getSqlClient() {
  loadEnvLocal();
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) {
    throw new Error("DATABASE_URL / POSTGRES_URL is not configured in .env.local or environment.");
  }
  return neon(url);
}

function cleanStr(val) {
  if (val === null || val === undefined) return "";
  return String(val).trim();
}

function normalizePhone(val) {
  return cleanStr(val).replace(/\.0+$/, "");
}

function formatIsoDate(year, month, day) {
  const fixedYear = year < 1900 ? year + 1000 : year;
  return `${fixedYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function parseClinicExcelDate(raw, numberFormat) {
  if (!raw) return "";

  if (raw instanceof Date && !isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = raw.getMonth() + 1;
    const d = raw.getDate();
    if (numberFormat && /m\/d/i.test(numberFormat) && m <= 12 && d <= 12) {
      return formatIsoDate(y, d, m);
    }
    return formatIsoDate(y, m, d);
  }

  if (typeof raw === "number" && raw > 20000) {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      if (numberFormat && /m\/d/i.test(numberFormat) && parsed.m <= 12 && parsed.d <= 12) {
        return formatIsoDate(parsed.y, parsed.d, parsed.m);
      }
      return formatIsoDate(parsed.y, parsed.m, parsed.d);
    }
  }

  const s = cleanStr(raw);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;

  const slashMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (slashMatch) {
    const dd = parseInt(slashMatch[1], 10);
    const mm = parseInt(slashMatch[2], 10);
    let yy = parseInt(slashMatch[3], 10);
    if (yy < 100) yy += 2000;
    if (slashMatch[3] === "1016") yy = 2026;
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return formatIsoDate(yy, mm, dd);
    }
  }

  return s;
}

function formatApptRef(dateStr, serial) {
  let year = 2026;
  let month = "NOV";
  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m] = dateStr.split("-").map((x) => parseInt(x, 10));
    year = y;
    month = MONTH_ABBRS[m - 1] || "NOV";
  }
  return `VK-${year}-${month}-${String(serial).padStart(4, "0")}`;
}

function buildParentLabel(father, mother, fallbackParent) {
  const parts = [father, mother].filter((x) => x && x !== "—");
  if (parts.length > 0) return parts.join(" / ");
  return fallbackParent || "—";
}

function normalizeColKey(key) {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function parseExcelFile(filePath) {
  const buf = fs.readFileSync(filePath);
  const wb = XLSX.read(buf, { type: "buffer", cellNF: true });
  const sheetName =
    wb.SheetNames.find((n) => /visit|sheet1|patient/i.test(n)) || wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  if (!ws || !ws["!ref"]) return { patients: [], appointments: [] };

  const range = XLSX.utils.decode_range(ws["!ref"]);
  const headers = [];
  for (let c = range.s.c; c <= range.e.c; c++) {
    const cell = ws[XLSX.utils.encode_cell({ r: range.s.r, c })];
    headers.push(cleanStr(cell?.v));
  }

  const colIndex = (candidates, fallbackIdx) => {
    for (let i = 0; i < headers.length; i++) {
      const norm = normalizeColKey(headers[i]);
      if (candidates.some((cand) => norm === cand)) return i;
    }
    return fallbackIdx !== undefined && fallbackIdx < headers.length ? fallbackIdx : -1;
  };

  const idxDate = colIndex(["date", "visitdate", "lastvisit"], 0);
  const idxPid = colIndex(["patientid", "regid", "id", ""], 1);
  const idxName = colIndex(["name", "patientname"], 2);
  const idxAge = colIndex(["age"], 3);
  const idxSex = colIndex(["sex", "gender"], 4);
  const idxFather = colIndex(["father", "fathername"], 5);
  const idxMother = colIndex(["mother", "mothername"], 6);
  const idxAddress = colIndex(["address"], 7);
  const idxPhone = colIndex(["phoneno", "phone", "mobile"], 8);
  const idxRef = colIndex(["refference", "reference", "ref"], -1);
  const idxVisit = colIndex(["visit", "visitno", "visitnumber"], -1);
  const idxFor = colIndex(["consultantfor", "department", "service", "departmentservice"], -1);
  const idxDoc = colIndex(["consultantdoctor", "doctor"], -1);
  const idxNext = colIndex(["nextappointment2", "nextappointment"], -1);
  const idxPay = colIndex(["paymentstates", "paymentstatus"], -1);

  const patientMap = new Map();
  const pidIdentityMap = new Map();
  const appointments = [];
  let autoSeq = 1;

  for (let r = range.s.r + 1; r <= range.e.r; r++) {
    const getCell = (c) => (c >= 0 ? ws[XLSX.utils.encode_cell({ r, c })] : undefined);
    const name = cleanStr(getCell(idxName)?.v);
    if (!name) continue;

    const dateCell = getCell(idxDate);
    const isoDate = parseClinicExcelDate(dateCell?.v, dateCell?.z);
    let rawPid = cleanStr(getCell(idxPid)?.v).toUpperCase();
    const age = cleanStr(getCell(idxAge)?.v) || "—";
    const gender = cleanStr(getCell(idxSex)?.v) || "—";
    const father = cleanStr(getCell(idxFather)?.v);
    const mother = cleanStr(getCell(idxMother)?.v);
    const address = cleanStr(getCell(idxAddress)?.v) || "Tumkur";
    const phone = normalizePhone(getCell(idxPhone)?.v);
    const reference = cleanStr(getCell(idxRef)?.v);
    const visitVal = cleanStr(getCell(idxVisit)?.v);
    const consultantFor = cleanStr(getCell(idxFor)?.v) || "Consultation";
    const consultantDoctor = cleanStr(getCell(idxDoc)?.v) || "Dr. Keerthi Sundar";
    const nextCell = getCell(idxNext);
    const nextAppointment = nextCell?.v
      ? parseClinicExcelDate(nextCell.v, nextCell.z) || cleanStr(nextCell.v)
      : "";
    const paymentStatus = cleanStr(getCell(idxPay)?.v);

    if (!rawPid) {
      rawPid = `VK-P${String(autoSeq++).padStart(3, "0")}`;
    }

    const identitySig = `${name.toLowerCase().replace(/\s+/g, "")}|${phone.slice(-6)}`;
    let canonicalPid = rawPid;
    if (pidIdentityMap.has(rawPid)) {
      const [exName, exPhone] = pidIdentityMap.get(rawPid).split("|");
      const samePerson =
        (phone && exPhone && phone.slice(-6) === exPhone) ||
        name.toLowerCase().replace(/\s+/g, "").slice(0, 5) === exName.slice(0, 5);
      if (!samePerson) {
        let code = 66;
        while (pidIdentityMap.has(`${rawPid}-${String.fromCharCode(code)}`)) code++;
        canonicalPid = `${rawPid}-${String.fromCharCode(code)}`;
      }
    }
    if (!pidIdentityMap.has(canonicalPid)) {
      pidIdentityMap.set(canonicalPid, identitySig);
    }

    const parent = buildParentLabel(father, mother);
    const existingPat = patientMap.get(canonicalPid);
    const visitNum = parseInt(visitVal, 10);

    if (existingPat) {
      if (isoDate && (!existingPat.lastVisit || isoDate >= existingPat.lastVisit)) {
        existingPat.lastVisit = isoDate;
        if (age !== "—") existingPat.age = age;
        if (phone) existingPat.phone = phone;
        if (address && address !== "Tumkur") existingPat.address = address;
        if (consultantFor) existingPat.service = consultantFor;
        if (consultantDoctor) existingPat.consultantDoctor = consultantDoctor;
        if (nextAppointment) existingPat.nextAppointment = nextAppointment;
        if (paymentStatus) existingPat.paymentStatus = paymentStatus;
      }
      if (reference && !existingPat.reference) existingPat.reference = reference;
      if (father && !existingPat.father) existingPat.father = father;
      if (mother && !existingPat.mother) existingPat.mother = mother;
      existingPat.parent = buildParentLabel(
        existingPat.father || "",
        existingPat.mother || "",
        existingPat.parent
      );
      existingPat.visitCount = Math.max(
        (existingPat.visitCount || 1) + 1,
        !isNaN(visitNum) ? visitNum : 0
      );
    } else {
      patientMap.set(canonicalPid, {
        regId: canonicalPid,
        name,
        age,
        gender,
        parent,
        father,
        mother,
        address,
        phone,
        email: "",
        reference,
        service: consultantFor,
        consultantDoctor,
        visitCount: !isNaN(visitNum) && visitNum > 0 ? visitNum : 1,
        lastVisit: isoDate || new Date().toISOString().split("T")[0],
        nextAppointment,
        paymentStatus,
        notes:
          [
            reference ? `Ref: ${reference}` : "",
            paymentStatus ? `Payment: ${paymentStatus}` : "",
            nextAppointment ? `Next Appt: ${nextAppointment}` : "",
          ]
            .filter(Boolean)
            .join(" | ") || "Clinic Visit Record",
      });
    }

    const refId = formatApptRef(isoDate, appointments.length + 1);
    const createdDate =
      isoDate && /^\d{4}-\d{2}-\d{2}$/.test(isoDate)
        ? `${isoDate}T10:00:00.000Z`
        : new Date().toISOString();

    appointments.push({
      id: refId,
      refId,
      patientId: canonicalPid,
      patientName: name,
      age: age === "—" ? "" : age,
      gender: gender === "—" ? "" : gender,
      parentName: parent === "—" ? "" : parent,
      father,
      mother,
      address,
      phone,
      email: "",
      reference,
      visitNumber: !isNaN(visitNum) ? visitNum : visitVal || 1,
      doctor: consultantDoctor,
      department: consultantFor,
      date: isoDate,
      timeSlot: "Clinic Visit",
      consultationType: "In-Person (Clinic Visit)",
      nextAppointment,
      paymentStatus,
      message: [
        visitVal ? `Visit #${visitVal}` : "",
        reference ? `Ref: ${reference}` : "",
        nextAppointment ? `Next Appt: ${nextAppointment}` : "",
        paymentStatus ? `Payment: ${paymentStatus}` : "",
      ]
        .filter(Boolean)
        .join(" | "),
      status: "Completed",
      createdAt: createdDate,
    });
  }

  return {
    patients: Array.from(patientMap.values()),
    appointments,
  };
}

async function importToDatabase(sql, sourcePath) {
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Source Excel file not found: ${sourcePath}`);
  }
  const { patients, appointments } = parseExcelFile(sourcePath);

  const ops = [];
  for (const p of patients) {
    ops.push(sql`
      INSERT INTO clinic_patients (reg_id, name, phone, service, last_visit, data)
      VALUES (${p.regId}, ${p.name}, ${p.phone}, ${p.service}, ${p.lastVisit}, ${JSON.stringify(p)}::jsonb)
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
    ops.push(sql`
      INSERT INTO clinic_appointments (
        id, ref_id, patient_id, patient_name, phone, doctor, department, appt_date, status, created_at, data
      )
      VALUES (
        ${a.id}, ${a.refId}, ${a.patientId}, ${a.patientName}, ${a.phone}, ${a.doctor}, ${a.department}, ${a.date}, ${a.status}, ${a.createdAt}, ${JSON.stringify(a)}::jsonb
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

  console.log(`Imported ${patients.length} unique patients and ${appointments.length} visit records into Neon DB.`);
}

export async function exportFromDatabase(sql, targetPath = DEFAULT_TARGET_XLSX, options = {}) {
  const [patRows, aptRows] = await Promise.all([
    sql`SELECT data FROM clinic_patients ORDER BY reg_id ASC`,
    sql`SELECT data FROM clinic_appointments ORDER BY appt_date ASC, created_at ASC`,
  ]);

  const rawPatients = patRows.map((r) => r.data);
  const rawAppointments = aptRows.map((r) => r.data);

  // Only include admin-approved / completed appointments and approved patients in Excel
  const isApproved = (status) => status === "Confirmed" || status === "Completed";
  const appointments = rawAppointments.filter((a) => isApproved(a?.status));
  const unapprovedApts = rawAppointments.filter((a) => !isApproved(a?.status));

  const normPhone = (v) => cleanStr(v).replace(/[^0-9]/g, "");
  const normName = (v) => cleanStr(v).toLowerCase().replace(/\s+/g, " ");
  const isSameName = (a, b) => {
    const na = normName(a);
    const nb = normName(b);
    if (!na || !nb) return false;
    if (na === nb) return true;
    const compactA = na.replace(/[^a-z0-9]/g, "");
    const compactB = nb.replace(/[^a-z0-9]/g, "");
    if (!compactA || !compactB) return false;
    if (compactA === compactB) return true;
    const shorter = compactA.length <= compactB.length ? compactA : compactB;
    const longer = compactA.length <= compactB.length ? compactB : compactA;
    if (shorter.length >= 4 && (longer.startsWith(shorter) || longer.includes(shorter))) return true;
    const tokensA = na.split(/[^a-z0-9]+/).filter((t) => t.length >= 4);
    const tokensB = nb.split(/[^a-z0-9]+/).filter((t) => t.length >= 4);
    const stripVowels = (s) => s.replace(/[aeiou]/g, "");
    for (const ta of tokensA) {
      for (const tb of tokensB) {
        if (ta === tb) return true;
        const ca = stripVowels(ta);
        const cb = stripVowels(tb);
        if (ca.length >= 4 && ca === cb) return true;
      }
    }
    return false;
  };
  const hasMatch = (p, list) =>
    list.some((a) => {
      if (a?.patientId && p?.regId && String(a.patientId).toUpperCase() === String(p.regId).toUpperCase() && isSameName(p?.name, a?.patientName)) return true;
      const pPh = normPhone(p?.phone);
      const aPh = normPhone(a?.phone);
      if (pPh && aPh && pPh === aPh && isSameName(p?.name, a?.patientName)) return true;
      return !pPh && !aPh && isSameName(p?.name, a?.patientName);
    });

  const patients = rawPatients.filter((p) => hasMatch(p, appointments) || !hasMatch(p, unapprovedApts));

  // Ensure every approved appointment's patient is represented even if missing from clinic_patients
  for (const apt of appointments) {
    const exists = patients.some((p) => {
      if (apt.patientId && p.regId && String(p.regId).toUpperCase() === String(apt.patientId).toUpperCase() && isSameName(p.name, apt.patientName)) return true;
      const pPh = normPhone(p.phone);
      const aPh = normPhone(apt.phone);
      if (pPh && aPh && pPh === aPh && isSameName(p.name, apt.patientName)) return true;
      return !pPh && !aPh && isSameName(p.name, apt.patientName);
    });
    if (!exists && apt.patientName) {
      const pidOccupied = apt.patientId && patients.some((p) => String(p.regId).toUpperCase() === String(apt.patientId).toUpperCase() && !isSameName(p.name, apt.patientName));
      patients.push({
        regId: (apt.patientId && !pidOccupied) ? apt.patientId : `VK-P${String(patients.length + 1).padStart(3, "0")}`,
        name: apt.patientName,
        age: apt.age || "—",
        gender: apt.gender || "—",
        parent: apt.parentName || buildParentLabel(apt.father || "", apt.mother || ""),
        father: apt.father || "",
        mother: apt.mother || "",
        address: apt.address || "Tumkur",
        phone: apt.phone || "",
        email: apt.email || "",
        reference: apt.reference || "",
        service: apt.department || "Mind & Brain Care",
        consultantDoctor: apt.doctor || "",
        visitCount: Number(apt.visitNumber) || 1,
        lastVisit: apt.date || new Date().toISOString().split("T")[0],
        nextAppointment: apt.nextAppointment || "",
        paymentStatus: apt.paymentStatus || apt.status || "",
        notes: apt.message || "Approved Clinic Consultation",
      });
    }
  }

  const patById = new Map();
  for (const p of patients) {
    patById.set(p.regId, p);
  }

  const visitHeaders = [
    "Date",
    "Patient ID",
    "Name",
    "Age",
    "Sex",
    "Father",
    "Mother",
    "Address",
    "Phone no",
    "Reference",
    "Visit",
    "Consultant for",
    "Consultant Doctor",
    "Next Appointment",
    "Payment Status",
  ];

  const visitRows = [];
  const coveredPatientKeys = new Set();

  for (const apt of appointments) {
    const byId = apt.patientId ? patById.get(apt.patientId) : undefined;
    const pat =
      (byId && isSameName(byId.name, apt.patientName) ? byId : undefined) ||
      patients.find(
        (p) =>
          (p.phone && apt.phone && normPhone(p.phone) === normPhone(apt.phone) && isSameName(p.name, apt.patientName)) ||
          isSameName(p.name, apt.patientName)
      );
    const pid = pat?.regId || apt.patientId || "";
    if (pat) coveredPatientKeys.add(`${pat.regId}|${normName(pat.name)}`);

    let father = apt.father || pat?.father || "";
    let mother = apt.mother || pat?.mother || "";
    if (!father && !mother) {
      const rawParent = apt.parentName || pat?.parent || "";
      if (rawParent && rawParent !== "—") {
        const split = rawParent.split("/").map((s) => s.trim());
        father = split[0] || "";
        mother = split[1] || "";
      }
    }

    visitRows.push([
      apt.date || "",
      pid,
      apt.patientName || pat?.name || "",
      apt.age || pat?.age || "",
      apt.gender || pat?.gender || "",
      father,
      mother,
      apt.address || pat?.address || "Tumkur",
      apt.phone || pat?.phone || "",
      apt.reference || pat?.reference || "",
      apt.visitNumber ?? 1,
      apt.department || pat?.service || "",
      apt.doctor || pat?.consultantDoctor || "",
      apt.nextAppointment || pat?.nextAppointment || "",
      apt.paymentStatus || pat?.paymentStatus || apt.status || "",
    ]);
  }

  for (const pat of patients) {
    if (coveredPatientKeys.has(`${pat.regId}|${normName(pat.name)}`)) continue;
    let father = pat.father || "";
    let mother = pat.mother || "";
    if (!father && !mother && pat.parent && pat.parent !== "—") {
      const split = pat.parent.split("/").map((s) => s.trim());
      father = split[0] || "";
      mother = split[1] || "";
    }
    visitRows.push([
      pat.lastVisit || "",
      pat.regId,
      pat.name,
      pat.age === "—" ? "" : pat.age,
      pat.gender === "—" ? "" : pat.gender,
      father,
      mother,
      pat.address || "Tumkur",
      pat.phone || "",
      pat.reference || "",
      pat.visitCount || 1,
      pat.service || "",
      pat.consultantDoctor || "",
      pat.nextAppointment || "",
      pat.paymentStatus || "",
    ]);
  }

  const wb = XLSX.utils.book_new();
  const wsVisits = XLSX.utils.aoa_to_sheet([visitHeaders, ...visitRows]);
  wsVisits["!cols"] = [
    { wch: 13 }, { wch: 12 }, { wch: 22 }, { wch: 7 }, { wch: 6 },
    { wch: 18 }, { wch: 18 }, { wch: 30 }, { wch: 14 }, { wch: 16 },
    { wch: 7 }, { wch: 24 }, { wch: 22 }, { wch: 22 }, { wch: 16 },
  ];
  XLSX.utils.book_append_sheet(wb, wsVisits, "Patient Visits");

  const dirHeaders = [
    "Reg ID", "Patient Name", "Age", "Sex", "Parents / Guardian",
    "Address", "Phone", "Email", "Department / Service", "Total Visits",
    "Last Visit", "Notes",
  ];
  const extractIdNum = (id) => {
    const m = String(id || "").match(/(\d+)/);
    return m ? parseInt(m[1], 10) : Number.MAX_SAFE_INTEGER;
  };
  const sortedPatients = [...patients].sort((a, b) => {
    const na = extractIdNum(a.regId);
    const nb = extractIdNum(b.regId);
    if (na !== nb) return na - nb;
    return String(a.regId || "").localeCompare(String(b.regId || ""));
  });

  const dirRows = sortedPatients.map((p) => [
    p.regId,
    p.name,
    p.age || "—",
    p.gender || "—",
    p.parent || buildParentLabel(p.father || "", p.mother || ""),
    p.address || "Tumkur",
    p.phone || "",
    p.email || "",
    p.service || "",
    p.visitCount || appointments.filter((a) => a.patientId === p.regId).length || 1,
    p.lastVisit || "",
    p.notes || "",
  ]);

  const wsDir = XLSX.utils.aoa_to_sheet([dirHeaders, ...dirRows]);
  wsDir["!cols"] = [
    { wch: 12 }, { wch: 22 }, { wch: 8 }, { wch: 8 }, { wch: 26 },
    { wch: 30 }, { wch: 14 }, { wch: 24 }, { wch: 24 }, { wch: 12 },
    { wch: 14 }, { wch: 36 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDir, "Patients Directory");

  try {
    XLSX.writeFile(wb, targetPath);
    if (!options.quiet) {
      console.log(`Synced ${patients.length} patients and ${visitRows.length} visit rows to "${targetPath}".`);
    }
    return {
      ok: true,
      locked: false,
      patientsCount: patients.length,
      visitsCount: visitRows.length,
      targetPath,
    };
  } catch (err) {
    const code = err?.code || "";
    if (code === "EBUSY" || code === "EPERM") {
      const parsedPath = path.parse(targetPath);
      const fallbackPath = path.join(parsedPath.dir, `${parsedPath.name} (latest)${parsedPath.ext}`);
      XLSX.writeFile(wb, fallbackPath);
      if (!options.quiet) {
        console.warn(`"${targetPath}" is open in Excel; wrote latest data to "${fallbackPath}" and will overwrite "${targetPath}" once closed.`);
      }
      if (options.returnLockResult) {
        return {
          ok: true,
          locked: true,
          patientsCount: patients.length,
          visitsCount: visitRows.length,
          targetPath,
          fallbackPath,
        };
      }
    }
    throw err;
  }
}

async function getDatabaseFingerprint(sql) {
  const [pMeta, aMeta] = await Promise.all([
    sql`SELECT COUNT(*)::int AS c, COALESCE(MAX(updated_at)::text, '') AS m FROM clinic_patients`,
    sql`SELECT COUNT(*)::int AS c, COALESCE(MAX(updated_at)::text, '') AS m FROM clinic_appointments`,
  ]);
  return `${pMeta[0]?.c || 0}:${pMeta[0]?.m || ""}|${aMeta[0]?.c || 0}:${aMeta[0]?.m || ""}`;
}

export async function watchDatabase(sql, targetPath = DEFAULT_TARGET_XLSX, intervalMs = 3000) {
  console.log(`Watching Neon DB every ${intervalMs / 1000}s for changes -> "${targetPath}"`);
  let lastSyncedFp = "";
  let lastFallbackFp = "";
  let isCurrentlyLocked = false;

  const tick = async () => {
    try {
      const fp = await getDatabaseFingerprint(sql);
      if (fp === lastSyncedFp) return;

      const res = await exportFromDatabase(sql, targetPath, {
        returnLockResult: true,
        quiet: isCurrentlyLocked && fp === lastFallbackFp,
      });

      if (res.locked) {
        isCurrentlyLocked = true;
        lastFallbackFp = fp;
      } else {
        isCurrentlyLocked = false;
        lastSyncedFp = fp;
        lastFallbackFp = fp;
      }
    } catch (err) {
      console.error(`[${new Date().toLocaleTimeString()}] Sync check error:`, err?.message || err);
    }
  };

  await tick();
  return setInterval(tick, intervalMs);
}

async function main() {
  const args = process.argv.slice(2);
  const doImport = args.includes("--import");
  const doWatch = args.includes("--watch");
  const doExport = args.includes("--export") || (!doImport && !doWatch);

  const sourceIdx = args.indexOf("--source");
  const targetIdx = args.indexOf("--target");
  const sourcePath = sourceIdx >= 0 && args[sourceIdx + 1] ? path.resolve(args[sourceIdx + 1]) : DEFAULT_SOURCE_XLSX;
  const targetPath = targetIdx >= 0 && args[targetIdx + 1] ? path.resolve(args[targetIdx + 1]) : DEFAULT_TARGET_XLSX;

  const sql = getSqlClient();

  if (doImport) {
    await importToDatabase(sql, sourcePath);
  }
  if (doWatch) {
    await watchDatabase(sql, targetPath);
    return;
  }
  if (doExport || args.includes("--both")) {
    await exportFromDatabase(sql, targetPath);
  }
}

const isCliEntry = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isCliEntry) {
  main().catch((err) => {
    console.error("Excel sync failed:", err);
    process.exit(1);
  });
}
