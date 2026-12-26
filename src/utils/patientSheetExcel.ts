import type { PatientSheetEntry } from "../types";
import { formatReadableDate, getSheetPeriodInfo } from "./patientSheet";

let xlsxPromise: Promise<typeof import("xlsx")> | null = null;
async function loadXlsx() {
  if (!xlsxPromise) {
    xlsxPromise = import("xlsx");
  }
  return xlsxPromise;
}

const SHEET_HEADERS = [
  "Sl No",
  "Sheet Period",
  "Patient ID",
  "Patient Name",
  "Age",
  "Sex",
  "Parent / Guardian",
  "Address",
  "Phone",
  "Email",
  "Reference By",
  "Department / Service",
  "Consultant Doctor",
  "Last Visit",
  "Next Appointment Date",
  "Next Appointment Time",
  "WhatsApp Reminder",
  "Reminder Status",
  "Reminder Sent At",
  "Reminder Channel",
  "Notes",
];

const SHEET_COLS = [
  { wch: 6 },
  { wch: 11 },
  { wch: 12 },
  { wch: 22 },
  { wch: 7 },
  { wch: 8 },
  { wch: 22 },
  { wch: 26 },
  { wch: 14 },
  { wch: 22 },
  { wch: 14 },
  { wch: 24 },
  { wch: 22 },
  { wch: 14 },
  { wch: 18 },
  { wch: 18 },
  { wch: 14 },
  { wch: 14 },
  { wch: 20 },
  { wch: 16 },
  { wch: 32 },
];

function entriesToRows(entries: PatientSheetEntry[]): Array<Array<string | number>> {
  return entries.map((e, idx) => [
    idx + 1,
    e.sheetPeriod,
    e.patientId || "",
    e.patientName,
    e.age || "",
    e.gender || "",
    e.parentName || "",
    e.address || "",
    e.phone || "",
    e.email || "",
    e.reference || "",
    e.department || "",
    e.consultantDoctor || "",
    e.lastVisitDate ? formatReadableDate(e.lastVisitDate) : "",
    e.nextAppointmentDate ? formatReadableDate(e.nextAppointmentDate) : "",
    e.nextAppointmentTime || "",
    e.reminderEnabled ? "Enabled" : "Disabled",
    e.reminderStatus || "No Date",
    e.reminderSentAt ? new Date(e.reminderSentAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "",
    e.reminderChannel || "",
    e.notes || "",
  ]);
}

function safeTabName(period: string): string {
  const info = getSheetPeriodInfo(period);
  // Excel sheet names max 31 chars, no []:*?/\
  return `${info.period} Jan-Dec`.slice(0, 31);
}

export async function exportSinglePatientSheet(
  period: string,
  entries: PatientSheetEntry[]
): Promise<void> {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([SHEET_HEADERS, ...entriesToRows(entries)]);
  ws["!cols"] = SHEET_COLS;
  XLSX.utils.book_append_sheet(wb, ws, safeTabName(period));
  XLSX.writeFile(wb, `VKARE_Patient_Sheet_${period}.xlsx`);
}

export async function exportAllPatientSheets(
  entries: PatientSheetEntry[],
  periods: string[]
): Promise<void> {
  const XLSX = await loadXlsx();
  const wb = XLSX.utils.book_new();
  const uniquePeriods = Array.from(
    new Set([...periods, ...entries.map((e) => e.sheetPeriod)])
  ).sort((a, b) => b.localeCompare(a));

  for (const period of uniquePeriods) {
    const periodEntries = entries.filter((e) => e.sheetPeriod === period);
    const ws = XLSX.utils.aoa_to_sheet([SHEET_HEADERS, ...entriesToRows(periodEntries)]);
    ws["!cols"] = SHEET_COLS;
    XLSX.utils.book_append_sheet(wb, ws, safeTabName(period));
  }

  XLSX.writeFile(wb, `VKARE_Patient_Sheets_All_${new Date().toISOString().slice(0, 10)}.xlsx`);
}
