// Centralized Clinical Appointment & Patient ID Service for V-KARE Clinic

export const APPOINTMENTS_STORAGE_KEY = "vkare_appointments";
export const REGISTERED_PATIENTS_KEY = "vkare_registered_patients";
export const REMEMBERED_PATIENTS_KEY = "vkare_remembered_patients";
export const NOTIFICATION_PHONE = "8317399068";
export const NOTIFICATION_PHONES = ["8317399068", "9980999068"] as const;

export interface RememberedPatientProfile {
  patientId: string;
  patientName: string;
  fatherName: string;
  age: string;
  gender?: string;
  phone: string;
  address?: string;
  reference?: string;
  doctor?: string;
  department?: string;
  visitCount: number;
  lastDate?: string;
  lastTimeSlot?: string;
  updatedAt: string;
}

export function normalizePatientIdInput(raw?: string): string {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

export function normalizeTenDigitPhone(raw?: string): string {
  const digits = String(raw || "").replace(/[^0-9]/g, "");
  if (digits.length > 10 && digits.startsWith("91")) {
    return digits.slice(-10);
  }
  if (digits.length === 11 && digits.startsWith("0")) {
    return digits.slice(1);
  }
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function getRememberedPatients(): RememberedPatientProfile[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(REMEMBERED_PATIENTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: RememberedPatientProfile[] = [];
    for (const item of parsed) {
      const pid = normalizePatientIdInput(item?.patientId);
      if (!pid || seen.has(pid)) continue;
      seen.add(pid);
      out.push({
        patientId: pid,
        patientName: String(item?.patientName || "").trim(),
        fatherName: String(item?.fatherName || "").trim(),
        age: String(item?.age || "").trim(),
        gender: String(item?.gender || "").trim(),
        phone: String(item?.phone || "").trim(),
        address: String(item?.address || "").trim(),
        reference: String(item?.reference || "").trim(),
        doctor: String(item?.doctor || "").trim(),
        department: String(item?.department || "").trim(),
        visitCount: Math.max(1, Number(item?.visitCount) || 1),
        lastDate: String(item?.lastDate || "").trim(),
        lastTimeSlot: String(item?.lastTimeSlot || "").trim(),
        updatedAt: String(item?.updatedAt || ""),
      });
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
}

export function saveRememberedPatient(
  profile: Omit<RememberedPatientProfile, "updatedAt">
): RememberedPatientProfile[] {
  if (typeof localStorage === "undefined") return [];
  const pid = normalizePatientIdInput(profile.patientId);
  if (!pid) return getRememberedPatients();
  const existing = getRememberedPatients();
  const prev = existing.find((p) => p.patientId === pid);
  const merged: RememberedPatientProfile = {
    patientId: pid,
    patientName: (profile.patientName || prev?.patientName || "").trim(),
    fatherName: (profile.fatherName || prev?.fatherName || "").trim(),
    age: (profile.age || prev?.age || "").trim(),
    gender: (profile.gender || prev?.gender || "").trim(),
    phone: (profile.phone || prev?.phone || "").trim(),
    address: (profile.address !== undefined ? profile.address : prev?.address || "").trim(),
    reference: (profile.reference !== undefined ? profile.reference : prev?.reference || "").trim(),
    doctor: (profile.doctor || prev?.doctor || "").trim(),
    department: (profile.department || prev?.department || "").trim(),
    visitCount: Math.max(Number(profile.visitCount) || 0, prev?.visitCount || 0, 1),
    lastDate: (profile.lastDate || prev?.lastDate || "").trim(),
    lastTimeSlot: (profile.lastTimeSlot || prev?.lastTimeSlot || "").trim(),
    updatedAt: new Date().toISOString(),
  };
  const next = [merged, ...existing.filter((p) => p.patientId !== pid)].slice(0, 10);
  try {
    localStorage.setItem(REMEMBERED_PATIENTS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function removeRememberedPatient(patientId: string): RememberedPatientProfile[] {
  if (typeof localStorage === "undefined") return [];
  const pid = normalizePatientIdInput(patientId);
  const next = getRememberedPatients().filter((p) => p.patientId !== pid);
  try {
    localStorage.setItem(REMEMBERED_PATIENTS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export const REFERENCE_BY_OPTIONS = ["Self", "Doctor", "Social Media", "Others"] as const;
export type ReferenceByOption = (typeof REFERENCE_BY_OPTIONS)[number];

export function formatReferenceValue(option: string, customText?: string): string {
  const cleanOption = (option || "").trim();
  if (!cleanOption) return "";
  if (cleanOption === "Others") {
    const detail = (customText || "").trim();
    return detail ? `Others: ${detail}` : "Others";
  }
  return cleanOption;
}

export function splitReferenceValue(value?: string): { option: string; customText: string } {
  const raw = (value || "").trim();
  if (!raw) return { option: "", customText: "" };
  if (raw === "Self" || raw === "Doctor" || raw === "Social Media") {
    return { option: raw, customText: "" };
  }
  if (/^others\s*:\s*/i.test(raw)) {
    return { option: "Others", customText: raw.replace(/^others\s*:\s*/i, "").trim() };
  }
  if (raw.toLowerCase() === "others") {
    return { option: "Others", customText: "" };
  }
  return { option: "Others", customText: raw };
}

export interface BookingAlertPayload {
  refId: string;
  patientId?: string;
  visitNumber?: number;
  patientName: string;
  age?: string;
  gender?: string;
  parentName?: string;
  father?: string;
  phone: string;
  address?: string;
  email?: string;
  reference?: string;
  doctor: string;
  department: string;
  date: string;
  timeSlot: string;
  consultationType: string;
  message?: string;
}

export function buildBookingAlertWhatsAppText(data: BookingAlertPayload): string {
  const displayPatientId = data.patientId || "VK-P001";
  const fatherDisplay = data.father || data.parentName || "";
  const visitLine =
    data.visitNumber && data.visitNumber >= 1
      ? `• *Visit #:* Visit #${data.visitNumber}${data.visitNumber >= 2 ? " (Returning Patient)" : ""}\n`
      : "";
  return (
    `🚨 *NEW APPOINTMENT BOOKING - PENDING ADMIN APPROVAL*\n\n` +
    `• *Patient ID:* ${displayPatientId}\n` +
    visitLine +
    `• *Appt Ref:* ${data.refId}\n` +
    `• *Status:* 🟡 Pending Admin Approval\n` +
    `• *Patient Name:* ${data.patientName}\n` +
    (fatherDisplay ? `• *Father Name:* ${fatherDisplay}\n` : "") +
    (data.age ? `• *Age:* ${data.age} yrs\n` : "") +
    (data.gender ? `• *Gender:* ${data.gender}\n` : "") +
    `• *Phone:* ${data.phone}\n` +
    (data.address ? `• *Address:* ${data.address}\n` : "") +
    (data.email ? `• *Email:* ${data.email}\n` : "") +
    (data.reference ? `• *Reference By:* ${data.reference}\n` : "") +
    `• *Doctor:* ${data.doctor}\n` +
    `• *Department:* ${data.department}\n` +
    `• *Date:* ${data.date}\n` +
    `• *Time Slot:* ${data.timeSlot}\n` +
    `• *Mode:* ${data.consultationType}\n` +
    (data.message ? `• *Notes:* ${data.message}\n` : "") +
    `\nPlease review and approve in V-KARE Admin Portal: https://www.vkaremindclinic.com/#admin`
  );
}

export function buildBookingAlertSmsText(data: BookingAlertPayload): string {
  const displayPatientId = data.patientId || "VK-P001";
  const fatherDisplay = data.father || data.parentName || "";
  const visitPart = data.visitNumber && data.visitNumber >= 2 ? ` [Visit #${data.visitNumber}]` : "";
  const fatherPart = fatherDisplay ? `, Father: ${fatherDisplay}` : "";
  const agePart = data.age ? `, Age: ${data.age}` : "";
  const addrPart = data.address ? `, Address: ${data.address}` : "";
  const refPart = data.reference ? `, Ref By: ${data.reference}` : "";
  return `V-KARE ALERT: New booking pending approval. Ref: ${data.refId}, Patient ID: ${displayPatientId}${visitPart}, Patient: ${data.patientName}${fatherPart}${agePart} (${data.phone})${addrPart}, Doctor: ${data.doctor}, Date: ${data.date} (${data.timeSlot}), Mode: ${data.consultationType}${refPart}. Notes: ${data.message || "None"}.`;
}

const MONTH_ABBRS = [
  "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
  "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
];

/**
 * Format appointment reference following the date:
 * Pattern: VK-{YEAR}-{MONTH}-{SERIAL:0001}
 * e.g. VK-2026-NOV-0001
 */
export function formatApptRef(dateStr?: string, serial: number = 1): string {
  let year = 2026;
  let month = "NOV";

  if (dateStr && typeof dateStr === "string" && dateStr.trim()) {
    const trimmed = dateStr.trim();
    // Parse YYYY-MM-DD
    const parts = trimmed.split("-");
    if (parts.length >= 2 && !isNaN(parseInt(parts[0], 10)) && !isNaN(parseInt(parts[1], 10))) {
      year = parseInt(parts[0], 10);
      const mIdx = parseInt(parts[1], 10) - 1;
      if (mIdx >= 0 && mIdx < 12) {
        month = MONTH_ABBRS[mIdx];
      }
    } else {
      const d = new Date(trimmed);
      if (!isNaN(d.getTime())) {
        year = d.getFullYear();
        month = MONTH_ABBRS[d.getMonth()] || "NOV";
      }
    }
  } else {
    const now = new Date();
    year = now.getFullYear();
    month = MONTH_ABBRS[now.getMonth()] || "NOV";
  }

  const paddedSerial = String(serial).padStart(4, "0");
  return `VK-${year}-${month}-${paddedSerial}`;
}

/**
 * Scan all stored appointments to determine the next continuous serial number
 * and return the new continuous reference code (e.g. VK-2026-NOV-0001, VK-2026-NOV-0002...)
 */
export function getNextApptRef(dateStr?: string): { refId: string; serial: number } {
  try {
    const raw = localStorage.getItem(APPOINTMENTS_STORAGE_KEY);
    const existing = raw ? JSON.parse(raw) : [];
    let maxSerial = 0;

    if (Array.isArray(existing)) {
      existing.forEach((a: any) => {
        const id = a.id || a.refId || "";
        // Match VK-YYYY-MMM-XXXX or trailing digits
        const match = id.match(/VK-\d{4}-[A-Z]{3}-(\d+)/i) || id.match(/-(\d{4})$/);
        if (match && match[1]) {
          const num = parseInt(match[1], 10);
          if (!isNaN(num) && num > maxSerial) {
            maxSerial = num;
          }
        }
      });
      if (existing.length > maxSerial) {
        maxSerial = existing.length;
      }
    }

    const nextSerial = maxSerial + 1;
    return {
      serial: nextSerial,
      refId: formatApptRef(dateStr, nextSerial),
    };
  } catch {
    return {
      serial: 1,
      refId: formatApptRef(dateStr, 1),
    };
  }
}

/**
 * Format patient ID in serial up-to-down sequence (e.g. VK-P001, VK-P002...)
 */
export function formatPatientId(num: number): string {
  return `VK-P${String(num).padStart(3, "0")}`;
}

export function isExistingPatientId(id?: string): boolean {
  return Boolean(id && /^VK(?:-P)?\d+(?:-[A-Z0-9]+)?$/i.test(id.trim()));
}

export function getNextPatientNumber(existingIds: Array<string | undefined>): number {
  let maxNum = 0;
  for (const rawId of existingIds) {
    if (!rawId) continue;
    const match = rawId.trim().match(/^VK(?:-P)?(\d+)/i);
    if (match && match[1]) {
      const n = parseInt(match[1], 10);
      if (!isNaN(n) && n > maxNum) {
        maxNum = n;
      }
    }
  }
  return Math.max(maxNum, existingIds.length) + 1;
}

/**
 * Retrieve or allocate persistent patient ID from registered patients
 */
export async function copyToClipboardSafe(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }
}

/**
 * Intercepts `sms:` links on desktop browsers so tabs are never trapped by
 * disallowed protocol navigations, copying the SMS body instead while letting mobile launch natively.
 */
export function handleDesktopSmsClick(
  e: { preventDefault: () => void },
  smsBody: string,
  onDesktopCopied?: () => void
): void {
  const isMobile =
    typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  if (!isMobile) {
    e.preventDefault();
    void copyToClipboardSafe(smsBody).then(() => {
      onDesktopCopied?.();
    });
  }
}

export function isSamePatientName(a?: string, b?: string): boolean {
  const na = (a || "").trim().toLowerCase().replace(/\s+/g, " ");
  const nb = (b || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!na || !nb) return false;
  if (na === nb) return true;

  const compactA = na.replace(/[^a-z0-9]/g, "");
  const compactB = nb.replace(/[^a-z0-9]/g, "");
  if (!compactA || !compactB) return false;
  if (compactA === compactB) return true;

  const shorter = compactA.length <= compactB.length ? compactA : compactB;
  const longer = compactA.length <= compactB.length ? compactB : compactA;
  if (shorter.length >= 4 && (longer.startsWith(shorter) || longer.includes(shorter))) {
    return true;
  }

  // Handle minor spelling/vowel variations on the same patient record (e.g. "P Ramkrishna" vs "Ramakrishna")
  const tokensA = na.split(/[^a-z0-9]+/).filter((t) => t.length >= 4);
  const tokensB = nb.split(/[^a-z0-9]+/).filter((t) => t.length >= 4);
  const stripVowels = (s: string) => s.replace(/[aeiou]/g, "");
  for (const ta of tokensA) {
    for (const tb of tokensB) {
      if (ta === tb) return true;
      const ca = stripVowels(ta);
      const cb = stripVowels(tb);
      if (ca.length >= 4 && ca === cb) return true;
    }
  }
  return false;
}

export function getOrRegisterPatientId(
  patientName: string,
  phone: string,
  extra?: {
    patientId?: string;
    address?: string;
    email?: string;
    message?: string;
    service?: string;
    date?: string;
    age?: string;
    gender?: string;
    parentName?: string;
    father?: string;
    reference?: string;
    register?: boolean;
  }
): string {
  const cleanPhone = normalizeTenDigitPhone(phone);
  const cleanName = (patientName || "").trim();
  const requestedPid = normalizePatientIdInput(extra?.patientId);
  const shouldRegister = extra?.register !== false;
  const fatherVal = (extra?.father || extra?.parentName || "").trim();

  if (typeof localStorage === "undefined") {
    return requestedPid || "VK-P001";
  }

  try {
    const regRaw = localStorage.getItem(REGISTERED_PATIENTS_KEY);
    const regList = regRaw ? JSON.parse(regRaw) : [];
    const aptRaw = localStorage.getItem(APPOINTMENTS_STORAGE_KEY);
    const aptList = aptRaw ? JSON.parse(aptRaw) : [];

    if (Array.isArray(regList)) {
      // Find existing by explicit Patient ID first, then phone + matching name, or exact name when phone is missing
      const existingIdx = regList.findIndex((p: any) => {
        if (requestedPid && normalizePatientIdInput(p.regId) === requestedPid) {
          return true;
        }
        const pPhone = normalizeTenDigitPhone(p.phone);
        if (cleanPhone && pPhone) {
          return pPhone === cleanPhone && isSamePatientName(p.name, cleanName);
        }
        return isSamePatientName(p.name, cleanName);
      });

      if (existingIdx >= 0) {
        const existing = regList[existingIdx];
        const pId = isExistingPatientId(existing.regId)
          ? existing.regId
          : formatPatientId(existingIdx + 1);
        if (shouldRegister) {
          existing.regId = pId;
          if (extra?.date) existing.lastVisit = extra.date;
          if (extra?.service) existing.service = extra.service;
          if (extra?.address) existing.address = extra.address;
          if (extra?.email) existing.email = extra.email;
          if (extra?.message) existing.notes = extra.message;
          if (extra?.age) existing.age = extra.age;
          if (extra?.gender) existing.gender = extra.gender;
          if (fatherVal) {
            existing.parent = fatherVal;
            existing.father = fatherVal;
          }
          if (extra?.reference) existing.reference = extra.reference;
          localStorage.setItem(REGISTERED_PATIENTS_KEY, JSON.stringify(regList));
        }
        return pId;
      }

      if (!shouldRegister && Array.isArray(aptList)) {
        const existingApt = aptList.find((a: any) => {
          if (requestedPid && normalizePatientIdInput(a?.patientId) === requestedPid) {
            return true;
          }
          const aPhone = normalizeTenDigitPhone(a?.phone);
          if (cleanPhone && aPhone) {
            return aPhone === cleanPhone && isSamePatientName(a?.patientName, cleanName);
          }
          return isSamePatientName(a?.patientName, cleanName);
        });
        if (existingApt && isExistingPatientId(existingApt.patientId)) {
          return existingApt.patientId;
        }
      }

      if (requestedPid) {
        return requestedPid;
      }

      // New patient ID allocation
      const allIds = [
        ...regList.map((p: any) => p?.regId),
        ...(Array.isArray(aptList) ? aptList.map((a: any) => a?.patientId) : []),
      ];
      const nextNum = getNextPatientNumber(allIds);
      const patientId = formatPatientId(nextNum);
      if (shouldRegister) {
        regList.push({
          regId: patientId,
          name: cleanName || `Patient ${nextNum}`,
          age: extra?.age || "—",
          gender: extra?.gender || "—",
          parent: fatherVal || "—",
          father: fatherVal || "",
          address: extra?.address?.trim() || "Tumkur",
          phone: cleanPhone || phone,
          email: extra?.email || "",
          reference: extra?.reference || "",
          service: extra?.service || "Mind & Brain Care",
          lastVisit: extra?.date || new Date().toISOString().split("T")[0],
          notes: extra?.message || "Clinic Consultation Booking",
        });
        localStorage.setItem(REGISTERED_PATIENTS_KEY, JSON.stringify(regList));
      }
      return patientId;
    }
  } catch {}

  return requestedPid || "VK-P001";
}
