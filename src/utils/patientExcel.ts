import type * as XLSXTypes from "xlsx";
import { formatApptRef, formatPatientId, isSamePatientName } from "../services/appointmentService";

let xlsxModulePromise: Promise<typeof XLSXTypes> | null = null;
async function loadXlsx(): Promise<typeof XLSXTypes> {
  if (!xlsxModulePromise) {
    xlsxModulePromise = import("xlsx");
  }
  return xlsxModulePromise;
}

export interface ExcelPatientRecord {
  regId: string;
  name: string;
  age: string;
  gender: string;
  parent?: string;
  father?: string;
  mother?: string;
  address: string;
  phone: string;
  email?: string;
  reference?: string;
  service: string;
  consultantDoctor?: string;
  visitCount?: number;
  lastVisit: string;
  nextAppointment?: string;
  paymentStatus?: string;
  notes?: string;
}

export interface ExcelAppointmentRecord {
  id: string;
  refId?: string;
  patientId?: string;
  patientName: string;
  age?: string;
  gender?: string;
  parentName?: string;
  father?: string;
  mother?: string;
  address?: string;
  phone: string;
  email?: string;
  reference?: string;
  visitNumber?: string | number;
  doctor: string;
  department: string;
  date: string;
  timeSlot: string;
  consultationType: string;
  nextAppointment?: string;
  paymentStatus?: string;
  message?: string;
  status: "Pending" | "Confirmed" | "Completed" | "Cancelled";
  createdAt: string;
}

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return "";
  return String(val).trim();
}

function normalizePhone(val: unknown): string {
  const s = cleanStr(val).replace(/\.0+$/, "");
  return s;
}

function formatIsoDate(year: number, month: number, day: number): string {
  const fixedYear = year < 1900 ? year + 1000 : year;
  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${fixedYear}-${mm}-${dd}`;
}

/**
 * Parse clinic Excel cell dates safely.
 * Handles DD/MM/YY strings (including typos like 15/10/1016 -> 2026-10-15)
 * as well as Excel Date objects created under US m/d/yy locale when DD/MM was typed.
 */
export function parseClinicExcelDate(
  raw: unknown,
  numberFormat?: string,
  ssfParseDateCode?: (v: number) => { y?: number; m?: number; d?: number } | null
): string {
  if (!raw) return "";

  if (raw instanceof Date && !isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = raw.getMonth() + 1;
    const d = raw.getDate();
    // Indian clinic sheets typed as DD/MM/YY in m/d/yy cells get parsed with month/day swapped
    if (numberFormat && /m\/d/i.test(numberFormat) && m <= 12 && d <= 12) {
      return formatIsoDate(y, d, m);
    }
    return formatIsoDate(y, m, d);
  }

  if (typeof raw === "number" && raw > 20000 && ssfParseDateCode) {
    const parsed = ssfParseDateCode(raw);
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
    if (yy >= 1000 && yy < 1900) yy += 1000; // e.g., 1016 -> 2016 or 2026? check below
    if (yy === 2016 && slashMatch[3] === "1016") yy = 2026;
    if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
      return formatIsoDate(yy, mm, dd);
    }
  }

  return s;
}

function buildParentLabel(father: string, mother: string, fallbackParent?: string): string {
  const parts = [father, mother].filter((x) => x && x !== "—");
  if (parts.length > 0) return parts.join(" / ");
  return fallbackParent || "—";
}

function normalizeColKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Parse an Excel (.xlsx/.xls/.csv) ArrayBuffer into deduplicated Patients and Visit/Appointment records.
 */
export async function parseClinicExcelBuffer(buffer: ArrayBuffer): Promise<{
  patients: ExcelPatientRecord[];
  appointments: ExcelAppointmentRecord[];
}> {
  const XLSX = await loadXlsx();
  const wb = XLSX.read(buffer, { type: "array", cellNF: true });
  const sheetName =
    wb.SheetNames.find((n) => /visit|sheet1|patient/i.test(n)) || wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  if (!ws || !ws["!ref"]) {
    return { patients: [], appointments: [] };
  }

  const range = XLSX.utils.decode_range(ws["!ref"]);
  const headers: string[] = [];
  for (let c = range.s.c; c <= range.e.c; c++) {
    const cell = ws[XLSX.utils.encode_cell({ r: range.s.r, c })];
    headers.push(cleanStr(cell?.v));
  }

  const colIndex = (candidates: string[], fallbackIdx?: number): number => {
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
  const idxPhone = colIndex(["phoneno", "phone", "mobile", "phoneno"], 8);
  const idxRef = colIndex(["refference", "reference", "ref"], -1);
  const idxVisit = colIndex(["visit", "visitno", "visitnumber"], -1);
  const idxFor = colIndex(["consultantfor", "department", "service", "departmentservice"], -1);
  const idxDoc = colIndex(["consultantdoctor", "doctor"], -1);
  const idxNext = colIndex(["nextappointment2", "nextappointment"], -1);
  const idxPay = colIndex(["paymentstates", "paymentstatus"], -1);
  const idxEmail = colIndex(["email"], -1);
  const idxNotes = colIndex(["notes", "clinicalnotes"], -1);

  const patientMap = new Map<string, ExcelPatientRecord>();
  const pidIdentityMap = new Map<string, string>(); // basePid -> canonical key
  const appointments: ExcelAppointmentRecord[] = [];
  let autoPatSeq = 1;

  for (let r = range.s.r + 1; r <= range.e.r; r++) {
    const getCell = (c: number) => (c >= 0 ? ws[XLSX.utils.encode_cell({ r, c })] : undefined);
    const name = cleanStr(getCell(idxName)?.v);
    if (!name) continue;

    const dateCell = getCell(idxDate);
    const isoDate = parseClinicExcelDate(dateCell?.v, dateCell?.z, XLSX.SSF.parse_date_code);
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
      ? parseClinicExcelDate(nextCell.v, nextCell.z, XLSX.SSF.parse_date_code) || cleanStr(nextCell.v)
      : "";
    const paymentStatus = cleanStr(getCell(idxPay)?.v);
    const email = cleanStr(getCell(idxEmail)?.v);
    const notes = cleanStr(getCell(idxNotes)?.v);

    if (!rawPid) {
      rawPid = formatPatientId(autoPatSeq++);
    }

    // Disambiguate accidental duplicate Patient IDs (e.g., VK016 assigned to two different people)
    const identitySignature = `${name.toLowerCase().replace(/\s+/g, "")}|${phone.slice(-6)}`;
    let canonicalPid = rawPid;
    if (pidIdentityMap.has(rawPid)) {
      const existingSig = pidIdentityMap.get(rawPid)!;
      const [exName, exPhone] = existingSig.split("|");
      const samePerson =
        (phone && exPhone && phone.slice(-6) === exPhone) ||
        name.toLowerCase().replace(/\s+/g, "").slice(0, 5) === exName.slice(0, 5);
      if (!samePerson) {
        let suffixCode = 66; // 'B'
        while (pidIdentityMap.has(`${rawPid}-${String.fromCharCode(suffixCode)}`)) {
          suffixCode++;
        }
        canonicalPid = `${rawPid}-${String.fromCharCode(suffixCode)}`;
      }
    }
    if (!pidIdentityMap.has(canonicalPid)) {
      pidIdentityMap.set(canonicalPid, identitySignature);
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
        email,
        reference,
        service: consultantFor,
        consultantDoctor,
        visitCount: !isNaN(visitNum) && visitNum > 0 ? visitNum : 1,
        lastVisit: isoDate || new Date().toISOString().split("T")[0],
        nextAppointment,
        paymentStatus,
        notes:
          notes ||
          [
            reference ? `Ref: ${reference}` : "",
            paymentStatus ? `Payment: ${paymentStatus}` : "",
            nextAppointment ? `Next Appt: ${nextAppointment}` : "",
          ]
            .filter(Boolean)
            .join(" | ") ||
          "Clinic Visit Record",
      });
    }

    const serial = appointments.length + 1;
    const refId = formatApptRef(isoDate, serial);
    const createdDate = isoDate && /^\d{4}-\d{2}-\d{2}$/.test(isoDate)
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
      email,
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

export function isApprovedAppointmentStatus(status?: string): boolean {
  return status === "Confirmed" || status === "Completed";
}

function normalizeIdentityPhone(phone?: string): string {
  return cleanStr(phone).replace(/[^0-9]/g, "");
}

function normalizeIdentityName(name?: string): string {
  return cleanStr(name).toLowerCase().replace(/\s+/g, " ");
}

/**
 * Filter patients and appointments so ONLY admin-approved / completed records
 * are written to the Excel workbook. Unapproved (Pending / Cancelled) bookings
 * are excluded until an admin approves them.
 */
export function filterApprovedForExcel(
  patients: ExcelPatientRecord[],
  appointments: ExcelAppointmentRecord[]
): {
  patients: ExcelPatientRecord[];
  appointments: ExcelAppointmentRecord[];
} {
  const approvedAppointments = appointments.filter((a) => isApprovedAppointmentStatus(a.status));
  const unapprovedAppointments = appointments.filter((a) => !isApprovedAppointmentStatus(a.status));

  const matchesList = (
    p: { regId?: string; phone?: string; name?: string },
    list: ExcelAppointmentRecord[]
  ) => {
    const id = cleanStr(p.regId).toUpperCase();
    const ph = normalizeIdentityPhone(p.phone);
    return list.some((a) => {
      const aId = cleanStr(a.patientId).toUpperCase();
      const aPh = normalizeIdentityPhone(a.phone);
      if (id && aId && id === aId && isSamePatientName(p.name, a.patientName)) return true;
      if (ph && aPh && ph === aPh && isSamePatientName(p.name, a.patientName)) return true;
      if (!ph && !aPh && isSamePatientName(p.name, a.patientName)) return true;
      return false;
    });
  };

  const approvedPatients: ExcelPatientRecord[] = [];
  const seenKeys = new Set<string>();

  for (const p of patients) {
    const hasApproved = matchesList(p, approvedAppointments);
    const hasUnapproved = matchesList(p, unapprovedAppointments);
    // Keep patients who have an approved visit, or pre-existing directory patients without pending-only bookings
    if (!hasApproved && hasUnapproved) continue;

    const key = `${cleanStr(p.regId).toUpperCase()}|${normalizeIdentityName(p.name)}`;
    if (key && !seenKeys.has(key)) {
      seenKeys.add(key);
      approvedPatients.push(p);
    }
  }

  // Ensure every approved appointment's patient is present in Patients Directory
  for (const apt of approvedAppointments) {
    const exists = approvedPatients.some((p) => {
      const idMatch =
        apt.patientId &&
        p.regId &&
        p.regId.toUpperCase() === apt.patientId.toUpperCase() &&
        isSamePatientName(p.name, apt.patientName);
      if (idMatch) return true;
      const pPh = normalizeIdentityPhone(p.phone);
      const aPh = normalizeIdentityPhone(apt.phone);
      if (pPh && aPh && pPh === aPh && isSamePatientName(p.name, apt.patientName)) return true;
      return !pPh && !aPh && isSamePatientName(p.name, apt.patientName);
    });
    if (!exists) {
      const pidOccupiedByOther =
        apt.patientId &&
        approvedPatients.some(
          (p) =>
            p.regId.toUpperCase() === apt.patientId!.toUpperCase() &&
            !isSamePatientName(p.name, apt.patientName)
        );
      const regId =
        apt.patientId && !pidOccupiedByOther
          ? apt.patientId
          : formatPatientId(approvedPatients.length + 1);
      approvedPatients.push({
        regId,
        name: apt.patientName,
        age: apt.age || "—",
        gender: apt.gender || "—",
        parent: apt.parentName || buildParentLabel(apt.father || "", apt.mother || ""),
        father: apt.father,
        mother: apt.mother,
        address: apt.address || "Tumkur",
        phone: apt.phone || "",
        email: apt.email || "",
        reference: apt.reference || "",
        service: apt.department || "Mind & Brain Care",
        consultantDoctor: apt.doctor || "",
        visitCount: Number(apt.visitNumber) || 1,
        lastVisit: apt.date || new Date().toISOString().split("T")[0],
        nextAppointment: apt.nextAppointment || "",
        paymentStatus: apt.paymentStatus || apt.status,
        notes: apt.message || "Approved Clinic Consultation",
      });
    }
  }

  return {
    patients: approvedPatients,
    appointments: approvedAppointments,
  };
}

/**
 * Build an Excel (.xlsx) workbook containing both:
 * 1) "Patient Visits" (exact clinic register columns)
 * 2) "Patients Directory" (unique registered patients)
 * Only admin-approved / completed records are included.
 */
export async function buildPatientsWorkbook(
  rawPatients: ExcelPatientRecord[],
  rawAppointments: ExcelAppointmentRecord[]
): Promise<XLSXTypes.WorkBook> {
  const XLSX = await loadXlsx();
  const { patients, appointments } = filterApprovedForExcel(rawPatients, rawAppointments);
  const wb = XLSX.utils.book_new();
  const patById = new Map<string, ExcelPatientRecord>();
  for (const p of patients) {
    patById.set(p.regId, p);
  }

  // Sheet 1: Patient Visits (matches V-KARE CLINIC Patient Details.xlsx structure)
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

  const sortedApts = [...appointments].sort((a, b) => {
    const da = a.date || "";
    const db = b.date || "";
    if (da !== db) return da.localeCompare(db);
    return (a.createdAt || "").localeCompare(b.createdAt || "");
  });

  const visitRows: Array<Array<string | number>> = [];
  const coveredPatientIds = new Set<string>();

  for (const apt of sortedApts) {
    const byId = apt.patientId ? patById.get(apt.patientId) : undefined;
    const pat =
      (byId && isSamePatientName(byId.name, apt.patientName) ? byId : undefined) ||
      patients.find(
        (p) =>
          (p.phone && apt.phone && normalizeIdentityPhone(p.phone) === normalizeIdentityPhone(apt.phone) && isSamePatientName(p.name, apt.patientName)) ||
          isSamePatientName(p.name, apt.patientName)
      );
    const pid = pat?.regId || apt.patientId || "";
    if (pid) coveredPatientIds.add(pid);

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

  // Include any patient who has no appointment row yet
  for (const pat of patients) {
    if (coveredPatientIds.has(pat.regId)) continue;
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

  const wsVisits = XLSX.utils.aoa_to_sheet([visitHeaders, ...visitRows]);
  wsVisits["!cols"] = [
    { wch: 13 },
    { wch: 12 },
    { wch: 22 },
    { wch: 7 },
    { wch: 6 },
    { wch: 18 },
    { wch: 18 },
    { wch: 30 },
    { wch: 14 },
    { wch: 16 },
    { wch: 7 },
    { wch: 24 },
    { wch: 22 },
    { wch: 22 },
    { wch: 16 },
  ];
  XLSX.utils.book_append_sheet(wb, wsVisits, "Patient Visits");

  // Sheet 2: Patients Directory (unique patients)
  const dirHeaders = [
    "Reg ID",
    "Patient Name",
    "Age",
    "Sex",
    "Parents / Guardian",
    "Address",
    "Phone",
    "Email",
    "Department / Service",
    "Total Visits",
    "Last Visit",
    "Notes",
  ];
  const extractIdNum = (id: string) => {
    const m = (id || "").match(/(\d+)/);
    return m ? parseInt(m[1], 10) : Number.MAX_SAFE_INTEGER;
  };
  const sortedPatients = [...patients].sort((a, b) => {
    const na = extractIdNum(a.regId);
    const nb = extractIdNum(b.regId);
    if (na !== nb) return na - nb;
    return (a.regId || "").localeCompare(b.regId || "");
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
    p.visitCount || sortedApts.filter((a) => a.patientId === p.regId).length || 1,
    p.lastVisit || "",
    p.notes || "",
  ]);

  const wsDir = XLSX.utils.aoa_to_sheet([dirHeaders, ...dirRows]);
  wsDir["!cols"] = [
    { wch: 12 },
    { wch: 22 },
    { wch: 8 },
    { wch: 8 },
    { wch: 26 },
    { wch: 30 },
    { wch: 14 },
    { wch: 24 },
    { wch: 24 },
    { wch: 12 },
    { wch: 14 },
    { wch: 36 },
  ];
  XLSX.utils.book_append_sheet(wb, wsDir, "Patients Directory");

  return wb;
}

interface FileHandleLike {
  name?: string;
  queryPermission?: (opts?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (opts?: { mode?: "read" | "readwrite" }) => Promise<PermissionState>;
  createWritable: () => Promise<{ write: (data: ArrayBuffer) => Promise<void>; close: () => Promise<void> }>;
}

const IDB_NAME = "vkare_excel_sync";
const IDB_STORE = "handles";
const IDB_HANDLE_KEY = "approved_workbook_handle";
let cachedExcelHandle: FileHandleLike | null = null;

export function isFileSystemAccessSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === "function"
  );
}

function openHandleDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) {
        req.result.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function persistExcelHandle(handle: FileHandleLike | null): Promise<void> {
  cachedExcelHandle = handle;
  try {
    const db = await openHandleDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      if (handle) {
        store.put(handle, IDB_HANDLE_KEY);
      } else {
        store.delete(IDB_HANDLE_KEY);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore IndexedDB storage failures in restricted contexts
  }
}

async function loadPersistedExcelHandle(): Promise<FileHandleLike | null> {
  if (cachedExcelHandle) return cachedExcelHandle;
  try {
    const db = await openHandleDb();
    const handle = await new Promise<FileHandleLike | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(IDB_HANDLE_KEY);
      req.onsuccess = () => resolve((req.result as FileHandleLike) || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (handle) cachedExcelHandle = handle;
    return handle;
  } catch {
    return null;
  }
}

export async function getLinkedExcelFileName(): Promise<string | null> {
  const handle = await loadPersistedExcelHandle();
  return handle?.name || null;
}

export async function unlinkExcelFile(): Promise<void> {
  await persistExcelHandle(null);
}

async function writeWorkbookToHandle(
  handle: FileHandleLike,
  wb: XLSXTypes.WorkBook,
  allowPermissionPrompt: boolean
): Promise<boolean> {
  const XLSX = await loadXlsx();
  if (typeof handle.queryPermission === "function") {
    let perm = await handle.queryPermission({ mode: "readwrite" });
    if (perm !== "granted" && allowPermissionPrompt && typeof handle.requestPermission === "function") {
      perm = await handle.requestPermission({ mode: "readwrite" });
    }
    if (perm !== "granted") {
      return false;
    }
  }
  const buf = XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
  const writable = await handle.createWritable();
  await writable.write(buf);
  await writable.close();
  return true;
}

/**
 * Prompt the user to select/create a local .xlsx file once, save the handle in IndexedDB
 * for future automatic writes on admin approval, and immediately write current approved data.
 */
export async function linkExcelFileForAutoSave(
  patients: ExcelPatientRecord[],
  appointments: ExcelAppointmentRecord[],
  filename: string = "website patient data.xlsx"
): Promise<{ status: "linked" | "cancelled" | "unsupported"; fileName?: string }> {
  const picker = (window as unknown as {
    showSaveFilePicker?: (opts: unknown) => Promise<FileHandleLike>;
  }).showSaveFilePicker;

  if (typeof picker !== "function") {
    return { status: "unsupported" };
  }

  try {
    const handle = await picker({
      suggestedName: filename,
      types: [
        {
          description: "Excel Workbook (*.xlsx)",
          accept: {
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
          },
        },
      ],
    });
    const wb = await buildPatientsWorkbook(patients, appointments);
    await writeWorkbookToHandle(handle, wb, true);
    await persistExcelHandle(handle);
    return { status: "linked", fileName: handle.name || filename };
  } catch (err: any) {
    if (err?.name === "AbortError") {
      return { status: "cancelled" };
    }
    throw err;
  }
}

/**
 * Trigger download (or save directly to a chosen/linked local .xlsx file via File System Access API when supported).
 */
export async function savePatientsWorkbook(
  patients: ExcelPatientRecord[],
  appointments: ExcelAppointmentRecord[],
  options?: {
    filename?: string;
    useFilePicker?: boolean;
    preferLinkedHandle?: boolean;
    linkedHandleOnly?: boolean;
  }
): Promise<"saved_to_file" | "downloaded" | "cancelled" | "no_linked_file"> {
  const XLSX = await loadXlsx();
  const wb = await buildPatientsWorkbook(patients, appointments);
  const filename = options?.filename || "website patient data.xlsx";

  if (options?.preferLinkedHandle || options?.linkedHandleOnly) {
    const linked = await loadPersistedExcelHandle();
    if (linked) {
      try {
        const wrote = await writeWorkbookToHandle(linked, wb, true);
        if (wrote) {
          return "saved_to_file";
        }
      } catch {
        // Fall through to picker or download if linked file was moved/deleted
      }
    }
    if (options?.linkedHandleOnly) {
      return "no_linked_file";
    }
  }

  const picker = (window as unknown as {
    showSaveFilePicker?: (opts: unknown) => Promise<FileHandleLike>;
  }).showSaveFilePicker;

  if (options?.useFilePicker && typeof picker === "function") {
    try {
      const handle = await picker({
        suggestedName: filename,
        types: [
          {
            description: "Excel Workbook (*.xlsx)",
            accept: {
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
            },
          },
        ],
      });
      await writeWorkbookToHandle(handle, wb, true);
      await persistExcelHandle(handle);
      return "saved_to_file";
    } catch (err: any) {
      if (err?.name === "AbortError") {
        return "cancelled";
      }
      // Fall back to standard browser download if File System Access fails
    }
  }

  XLSX.writeFile(wb, filename);
  return "downloaded";
}
