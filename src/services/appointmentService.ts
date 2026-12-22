// Centralized Clinical Appointment & Patient ID Service for V-KARE Clinic

export const APPOINTMENTS_STORAGE_KEY = "vkare_appointments";
export const REGISTERED_PATIENTS_KEY = "vkare_registered_patients";
export const NOTIFICATION_PHONE = "8317399068";
export const NOTIFICATION_PHONES = ["8317399068", "9980999068"] as const;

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
  patientName: string;
  age?: string;
  gender?: string;
  parentName?: string;
  phone: string;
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
  return (
    `🚨 *NEW APPOINTMENT BOOKING - PENDING ADMIN APPROVAL*\n\n` +
    `• *Patient ID:* ${displayPatientId}\n` +
    `• *Appt Ref:* ${data.refId}\n` +
    `• *Status:* 🟡 Pending Admin Approval\n` +
    `• *Patient Name:* ${data.patientName}\n` +
    (data.age ? `• *Age:* ${data.age} yrs\n` : "") +
    (data.gender ? `• *Gender:* ${data.gender}\n` : "") +
    (data.parentName ? `• *Parent/Guardian:* ${data.parentName}\n` : "") +
    `• *Phone:* ${data.phone}\n` +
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
  const refPart = data.reference ? `, Ref By: ${data.reference}` : "";
  return `V-KARE ALERT: New booking pending approval. Ref: ${data.refId}, Patient ID: ${displayPatientId}, Patient: ${data.patientName} (${data.phone}), Doctor: ${data.doctor}, Date: ${data.date} (${data.timeSlot}), Mode: ${data.consultationType}${refPart}. Notes: ${data.message || "None"}.`;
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
    email?: string;
    message?: string;
    service?: string;
    date?: string;
    age?: string;
    gender?: string;
    parentName?: string;
    reference?: string;
    register?: boolean;
  }
): string {
  const cleanPhone = (phone || "").trim().replace(/[^0-9]/g, "");
  const cleanName = (patientName || "").trim();
  const shouldRegister = extra?.register !== false;

  try {
    const regRaw = localStorage.getItem(REGISTERED_PATIENTS_KEY);
    const regList = regRaw ? JSON.parse(regRaw) : [];
    const aptRaw = localStorage.getItem(APPOINTMENTS_STORAGE_KEY);
    const aptList = aptRaw ? JSON.parse(aptRaw) : [];

    if (Array.isArray(regList)) {
      // Find existing by phone + matching name, or exact name when phone is missing
      const existingIdx = regList.findIndex((p: any) => {
        const pPhone = (p.phone || "").replace(/[^0-9]/g, "");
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
          if (extra?.email) existing.email = extra.email;
          if (extra?.message) existing.notes = extra.message;
          if (extra?.age) existing.age = extra.age;
          if (extra?.gender) existing.gender = extra.gender;
          if (extra?.parentName) existing.parent = extra.parentName;
          if (extra?.reference) existing.reference = extra.reference;
          localStorage.setItem(REGISTERED_PATIENTS_KEY, JSON.stringify(regList));
        }
        return pId;
      }

      if (!shouldRegister && Array.isArray(aptList)) {
        const existingApt = aptList.find((a: any) => {
          const aPhone = String(a?.phone || "").replace(/[^0-9]/g, "");
          if (cleanPhone && aPhone) {
            return aPhone === cleanPhone && isSamePatientName(a?.patientName, cleanName);
          }
          return isSamePatientName(a?.patientName, cleanName);
        });
        if (existingApt && isExistingPatientId(existingApt.patientId)) {
          return existingApt.patientId;
        }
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
          parent: extra?.parentName || "—",
          address: "Tumkur",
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

  return "VK-P001";
}
