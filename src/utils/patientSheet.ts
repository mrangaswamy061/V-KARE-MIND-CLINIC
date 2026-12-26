// Shared yearly patient sheet & WhatsApp reminder helpers.
// Pure TypeScript with no DOM/Node-only imports so both Vercel API routes and React UI share it safely.

export const CLINIC_TIMEZONE = "Asia/Kolkata";

export const SHEET_TIME_SLOT_OPTIONS = [
  "09:00 AM - 10:00 AM",
  "10:00 AM - 11:00 AM",
  "11:00 AM - 12:00 PM",
  "12:00 PM - 01:00 PM",
  "02:00 PM - 03:00 PM",
  "03:00 PM - 04:00 PM",
  "04:00 PM - 05:00 PM",
  "05:00 PM - 06:00 PM",
  "06:00 PM - 07:00 PM",
  "Morning Session",
  "Evening Session",
] as const;

export type WhatsAppMessagePreset = "auto" | "today" | "upcoming" | "reschedule";

export interface SheetPeriodInfo {
  period: string;
  year: number;
  label: string;
  shortRange: string;
  startDate: string;
  endDate: string;
  nextPeriod: string;
  prevPeriod: string;
  nextRotationDate: string;
  isCurrent: boolean;
  isFuture: boolean;
  isArchived: boolean;
}

export interface PatientSheetReminderPayload {
  patientId?: string;
  patientName: string;
  consultantDoctor?: string;
  department?: string;
  nextAppointmentDate: string;
  nextAppointmentTime?: string;
  preset?: WhatsAppMessagePreset;
  todayIst?: string;
}

export function getTodayIST(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: CLINIC_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(now);
  const year = parts.find((p) => p.type === "year")?.value || String(now.getUTCFullYear());
  const month = parts.find((p) => p.type === "month")?.value || String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = parts.find((p) => p.type === "day")?.value || String(now.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isValidIsoDate(dateStr?: string | null): boolean {
  if (!dateStr || typeof dateStr !== "string") return false;
  const trimmed = dateStr.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/** Yearly sheet period format: YYYY (e.g. "2026", "2027"). */
export function isValidSheetPeriod(period?: string | null): boolean {
  if (!period || typeof period !== "string") return false;
  return /^\d{4}$/.test(period.trim());
}

export function getSheetPeriodForDate(dateStr?: string): string {
  const target = isValidIsoDate(dateStr) ? dateStr!.trim() : getTodayIST();
  return target.slice(0, 4);
}

export function getCurrentSheetPeriod(now: Date = new Date()): string {
  return getTodayIST(now).slice(0, 4);
}

export function getSheetPeriodInfo(period: string, now: Date = new Date()): SheetPeriodInfo {
  const currentPeriod = getCurrentSheetPeriod(now);
  const safePeriod = isValidSheetPeriod(period) ? period.trim() : currentPeriod;
  const year = Number(safePeriod);

  const shortRange = `Jan – Dec ${year}`;
  const startDate = `${year}-01-01`;
  const endDate = `${year}-12-31`;
  const nextPeriod = String(year + 1);
  const prevPeriod = String(year - 1);
  const nextRotationDate = `${year + 1}-01-01`;

  return {
    period: safePeriod,
    year,
    label: `${year} (${shortRange})`,
    shortRange,
    startDate,
    endDate,
    nextPeriod,
    prevPeriod,
    nextRotationDate,
    isCurrent: safePeriod === currentPeriod,
    isFuture: safePeriod > currentPeriod,
    isArchived: safePeriod < currentPeriod,
  };
}

export function getDaysUntilDate(dateStr?: string | null, todayIst: string = getTodayIST()): number | null {
  if (!isValidIsoDate(dateStr) || !isValidIsoDate(todayIst)) return null;
  const [ty, tm, td] = todayIst.split("-").map(Number);
  const [ay, am, ad] = dateStr!.trim().split("-").map(Number);
  const todayMs = Date.UTC(ty, tm - 1, td);
  const apptMs = Date.UTC(ay, am - 1, ad);
  return Math.round((apptMs - todayMs) / 86400000);
}

const DISPLAY_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

export function formatReadableDate(dateStr?: string | null): string {
  if (!dateStr) return "—";
  if (!isValidIsoDate(dateStr)) return dateStr;
  const [y, m, d] = dateStr.trim().split("-").map(Number);
  return `${String(d).padStart(2, "0")} ${DISPLAY_MONTHS[m - 1]} ${y}`;
}

export function normalizeWhatsAppPhone(
  rawPhone?: string | null
): { e164: string; digits: string; display: string } | null {
  if (!rawPhone) return null;
  let digits = String(rawPhone).trim().replace(/\.0+$/, "").replace(/[^0-9]/g, "");
  if (!digits) return null;

  if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }

  if (digits.length === 10) {
    return {
      digits: `91${digits}`,
      e164: `+91${digits}`,
      display: digits,
    };
  }

  if (digits.length === 12 && digits.startsWith("91")) {
    return {
      digits,
      e164: `+${digits}`,
      display: digits.slice(2),
    };
  }

  if (digits.length >= 11 && digits.length <= 15 && !digits.startsWith("0")) {
    return {
      digits,
      e164: `+${digits}`,
      display: `+${digits}`,
    };
  }

  return null;
}

export function buildAppointmentReminderMessage(entry: PatientSheetReminderPayload): string {
  const todayIst = entry.todayIst || getTodayIST();
  const hasDate = isValidIsoDate(entry.nextAppointmentDate);
  const diffDays = hasDate ? getDaysUntilDate(entry.nextAppointmentDate, todayIst) : null;
  const formattedDate = hasDate ? formatReadableDate(entry.nextAppointmentDate) : "soon";

  let mode: Exclude<WhatsAppMessagePreset, "auto"> = "today";
  if (entry.preset && entry.preset !== "auto") {
    mode = entry.preset;
  } else if (diffDays === 0) {
    mode = "today";
  } else if (diffDays !== null && diffDays > 0) {
    mode = "upcoming";
  } else if (diffDays !== null && diffDays < 0) {
    mode = "reschedule";
  } else {
    mode = "reschedule";
  }

  const doctorLine = entry.consultantDoctor
    ? `• *Doctor:* ${entry.consultantDoctor}${entry.department ? ` (${entry.department})` : ""}\n`
    : entry.department
    ? `• *Department:* ${entry.department}\n`
    : "";
  const timeLine = entry.nextAppointmentTime ? `• *Time:* ${entry.nextAppointmentTime}\n` : "";
  const idLine = entry.patientId ? `• *Patient ID:* ${entry.patientId}\n` : "";

  if (mode === "reschedule") {
    return (
      `🏥 *V-KARE MIND & BRAIN CLINIC — FOLLOW-UP REMINDER*\n\n` +
      `Dear *${entry.patientName}*,\n` +
      (hasDate
        ? `We noticed your follow-up appointment scheduled for *${formattedDate}* may have been missed or is due for review.\n\n`
        : `We would like to check in and help you schedule your next follow-up appointment at V-KARE Mind & Brain Clinic.\n\n`) +
      idLine +
      doctorLine +
      (hasDate ? `• *Previous Scheduled Date:* ${formattedDate}\n` : "") +
      `• *Location:* 3rd Cross, Jain Bhavana Road, Siddaganga Extension, Tumkur – 572102\n\n` +
      `Please reply or call us at +91 8317399068 / +91 9980999068 / 0816-3136697 to book a convenient date.\n` +
      `Wishing you good health!`
    );
  }

  if (mode === "upcoming") {
    const dayPhrase = diffDays === 1 ? "*tomorrow*" : `on *${formattedDate}*`;
    return (
      `🏥 *V-KARE MIND & BRAIN CLINIC — APPOINTMENT REMINDER*\n\n` +
      `Dear *${entry.patientName}*,\n` +
      `This is a friendly reminder that your follow-up appointment at V-KARE Mind & Brain Clinic is scheduled for ${dayPhrase}.\n\n` +
      idLine +
      doctorLine +
      `• *Date:* ${formattedDate}\n` +
      timeLine +
      `• *Location:* 3rd Cross, Jain Bhavana Road, Siddaganga Extension, Tumkur – 572102\n\n` +
      `Please arrive 10 minutes before your visit. To confirm or reschedule, reply here or call +91 8317399068 / +91 9980999068 / 0816-3136697.\n` +
      `Wishing you good health!`
    );
  }

  return (
    `🏥 *V-KARE MIND & BRAIN CLINIC — APPOINTMENT REMINDER*\n\n` +
    `Dear *${entry.patientName}*,\n` +
    `This is a friendly reminder that your follow-up appointment at V-KARE Mind & Brain Clinic is scheduled for *today*.\n\n` +
    idLine +
    doctorLine +
    `• *Date:* ${formattedDate}\n` +
    timeLine +
    `• *Location:* 3rd Cross, Jain Bhavana Road, Siddaganga Extension, Tumkur – 572102\n\n` +
    `Please arrive 10 minutes before your visit. To reschedule, call or reply at +91 8317399068 / +91 9980999068 / 0816-3136697.\n` +
    `Wishing you good health!`
  );
}

export function buildWhatsAppDirectLink(phone: string, text: string): string | null {
  const normalized = normalizeWhatsAppPhone(phone);
  if (!normalized) return null;
  return `https://api.whatsapp.com/send?phone=${normalized.digits}&text=${encodeURIComponent(text)}`;
}

export function compareSheetPeriodsDesc(a: string, b: string): number {
  return b.localeCompare(a);
}
