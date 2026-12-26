import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Calendar,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  AlertCircle,
  Clock,
  Copy,
  Download,
  FileSpreadsheet,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Trash2,
  Users,
  X,
  ArrowRightLeft,
  ChevronDown,
  ChevronUp,
  Bell,
  BellOff,
  History,
  Info,
  Sparkles,
} from "lucide-react";
import type {
  Doctor,
  PatientSheetEntry,
  PatientSheetReminderLog,
  Service,
  WhatsAppGatewayStatus,
} from "../types";
import { apiJson } from "../services/clinicApi";
import {
  SHEET_TIME_SLOT_OPTIONS,
  type WhatsAppMessagePreset,
  buildAppointmentReminderMessage,
  buildWhatsAppDirectLink,
  formatReadableDate,
  getCurrentSheetPeriod,
  getDaysUntilDate,
  getSheetPeriodInfo,
  getTodayIST,
} from "../utils/patientSheet";
import { exportAllPatientSheets, exportSinglePatientSheet } from "../utils/patientSheetExcel";
import { ReferenceByField } from "./ReferenceByField";

interface DirectoryPatientLite {
  regId: string;
  name: string;
  age?: string;
  gender?: string;
  parent?: string;
  address?: string;
  phone: string;
  email?: string;
  reference?: string;
  service?: string;
  consultantDoctor?: string;
  lastVisit?: string;
  nextAppointment?: string;
  notes?: string;
}

interface PatientSheetTabProps {
  doctors: Doctor[];
  services: Service[];
  existingPatients: DirectoryPatientLite[];
  onToast: (message: string, ms?: number) => void;
  onSyncMainPatients?: () => void;
}

interface SheetApiResponse {
  ok: boolean;
  todayIst: string;
  currentPeriod: string;
  selectedPeriod: string;
  scope: "period" | "all";
  periods: string[];
  entries: PatientSheetEntry[];
  readyQueue?: PatientSheetEntry[];
  allUpcomingCount: number;
  dueTodayAllCount: number;
  dueTodayPendingAllCount: number;
  reminderLogs: PatientSheetReminderLog[];
  gateway: WhatsAppGatewayStatus;
}

type SheetFilter =
  | "all"
  | "due_today"
  | "upcoming"
  | "overdue"
  | "no_date"
  | "sent"
  | "failed";

type ReadyTab = "today" | "tomorrow" | "week";

interface EntryFormState {
  patientId: string;
  patientName: string;
  age: string;
  gender: string;
  parentName: string;
  address: string;
  phone: string;
  email: string;
  reference: string;
  department: string;
  consultantDoctor: string;
  lastVisitDate: string;
  nextAppointmentDate: string;
  nextAppointmentTime: string;
  notes: string;
  reminderEnabled: boolean;
}

const inputCls =
  "w-full px-3 py-2 rounded-xl border border-[#E4EDE5] bg-[#F7F7F1] text-xs text-[#102E28] focus:outline-none focus:border-[#315C49]";

function makeBlankForm(
  todayIst: string,
  defaultDoctor: string,
  defaultDepartment: string
): EntryFormState {
  return {
    patientId: "",
    patientName: "",
    age: "",
    gender: "",
    parentName: "",
    address: "Tumkur",
    phone: "",
    email: "",
    reference: "",
    department: defaultDepartment,
    consultantDoctor: defaultDoctor,
    lastVisitDate: todayIst,
    nextAppointmentDate: "",
    nextAppointmentTime: "",
    notes: "",
    reminderEnabled: true,
  };
}

export const PatientSheetTab: React.FC<PatientSheetTabProps> = ({
  doctors,
  services,
  existingPatients,
  onToast,
  onSyncMainPatients,
}) => {
  const defaultPeriod = useMemo(() => getCurrentSheetPeriod(), []);
  const [selectedPeriod, setSelectedPeriod] = useState<string>(defaultPeriod);
  const [scope, setScope] = useState<"period" | "all">("period");
  const [currentPeriod, setCurrentPeriod] = useState<string>(defaultPeriod);
  const [todayIst, setTodayIst] = useState<string>(() => getTodayIST());
  const [periods, setPeriods] = useState<string[]>(() => {
    const info = getSheetPeriodInfo(defaultPeriod);
    return [info.nextPeriod, defaultPeriod, info.prevPeriod];
  });
  const [entries, setEntries] = useState<PatientSheetEntry[]>([]);
  const [readyQueue, setReadyQueue] = useState<PatientSheetEntry[]>([]);
  const [reminderLogs, setReminderLogs] = useState<PatientSheetReminderLog[]>([]);
  const [allUpcomingCount, setAllUpcomingCount] = useState(0);
  const [dueTodayAllCount, setDueTodayAllCount] = useState(0);
  const [dueTodayPendingAllCount, setDueTodayPendingAllCount] = useState(0);
  const [gateway, setGateway] = useState<WhatsAppGatewayStatus | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [activeFilter, setActiveFilter] = useState<SheetFilter>("all");
  const [readyTab, setReadyTab] = useState<ReadyTab>("today");
  const [showSetupHelp, setShowSetupHelp] = useState(false);
  const [showLogs, setShowLogs] = useState(false);

  // Add / Edit full modal
  const [showEntryModal, setShowEntryModal] = useState(false);
  const [editingEntry, setEditingEntry] = useState<PatientSheetEntry | null>(null);
  const [formState, setFormState] = useState<EntryFormState>(() =>
    makeBlankForm(getTodayIST(), doctors[0]?.name || "", doctors[0]?.department || "")
  );
  const [formError, setFormError] = useState("");
  const [isSavingForm, setIsSavingForm] = useState(false);

  // Quick Next Appointment modal
  const [quickEditEntry, setQuickEditEntry] = useState<PatientSheetEntry | null>(null);
  const [quickDate, setQuickDate] = useState("");
  const [quickTime, setQuickTime] = useState("");
  const [quickReminderEnabled, setQuickReminderEnabled] = useState(true);
  const [isSavingQuick, setIsSavingQuick] = useState(false);

  // Ready WhatsApp Composer Modal (preview / customize / 1-click send)
  const [composerEntry, setComposerEntry] = useState<PatientSheetEntry | null>(null);
  const [composerPreset, setComposerPreset] = useState<WhatsAppMessagePreset>("auto");
  const [composerText, setComposerText] = useState("");

  const fetchSheet = useCallback(
    async (opts?: { silent?: boolean; periodOverride?: string; scopeOverride?: "period" | "all" }) => {
      const targetPeriod = opts?.periodOverride || selectedPeriod;
      const targetScope = opts?.scopeOverride || scope;
      if (!opts?.silent) setLoading(true);
      setLoadError("");
      try {
        const params = new URLSearchParams({
          period: targetPeriod,
          scope: targetScope,
        });
        const res = await apiJson<SheetApiResponse>(`/api/patient-sheets?${params.toString()}`);
        setTodayIst(res.todayIst || getTodayIST());
        setCurrentPeriod(res.currentPeriod || getCurrentSheetPeriod());
        setPeriods(Array.isArray(res.periods) && res.periods.length > 0 ? res.periods : [targetPeriod]);
        setEntries(Array.isArray(res.entries) ? res.entries : []);
        setReadyQueue(Array.isArray(res.readyQueue) ? res.readyQueue : []);
        setReminderLogs(Array.isArray(res.reminderLogs) ? res.reminderLogs : []);
        setAllUpcomingCount(Number(res.allUpcomingCount || 0));
        setDueTodayAllCount(Number(res.dueTodayAllCount || 0));
        setDueTodayPendingAllCount(Number(res.dueTodayPendingAllCount || 0));
        setGateway(res.gateway || null);
      } catch (err: any) {
        setLoadError(err?.message || "Could not load yearly patient sheet.");
      } finally {
        setLoading(false);
      }
    },
    [selectedPeriod, scope]
  );

  useEffect(() => {
    void fetchSheet();
  }, [fetchSheet]);

  const periodInfo = useMemo(() => getSheetPeriodInfo(selectedPeriod), [selectedPeriod]);
  const currentPeriodInfo = useMemo(() => getSheetPeriodInfo(currentPeriod), [currentPeriod]);

  const readyCounts = useMemo(() => {
    const todayList: PatientSheetEntry[] = [];
    const tomorrowList: PatientSheetEntry[] = [];
    for (const item of readyQueue) {
      const diff = getDaysUntilDate(item.nextAppointmentDate, todayIst);
      if (diff === 0) todayList.push(item);
      else if (diff === 1) tomorrowList.push(item);
    }
    return {
      today: todayList,
      tomorrow: tomorrowList,
      week: readyQueue,
    };
  }, [readyQueue, todayIst]);

  const displayedReadyList = readyCounts[readyTab];

  const filteredEntries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return entries.filter((e) => {
      if (q) {
        const hit =
          e.patientName.toLowerCase().includes(q) ||
          e.phone.toLowerCase().includes(q) ||
          e.patientId.toLowerCase().includes(q) ||
          e.id.toLowerCase().includes(q) ||
          e.consultantDoctor.toLowerCase().includes(q) ||
          e.department.toLowerCase().includes(q) ||
          e.notes.toLowerCase().includes(q);
        if (!hit) return false;
      }

      if (activeFilter === "due_today") return e.nextAppointmentDate === todayIst;
      if (activeFilter === "upcoming") return Boolean(e.nextAppointmentDate && e.nextAppointmentDate > todayIst);
      if (activeFilter === "overdue") return Boolean(e.nextAppointmentDate && e.nextAppointmentDate < todayIst);
      if (activeFilter === "no_date") return !e.nextAppointmentDate;
      if (activeFilter === "sent") return e.reminderStatus === "Sent";
      if (activeFilter === "failed") return e.reminderStatus === "Failed";
      return true;
    });
  }, [entries, searchTerm, activeFilter, todayIst]);

  const sheetStats = useMemo(() => {
    const sentCount = entries.filter((e) => e.reminderStatus === "Sent").length;
    const failedCount = entries.filter((e) => e.reminderStatus === "Failed").length;
    const withNextDate = entries.filter((e) => Boolean(e.nextAppointmentDate)).length;
    return { sentCount, failedCount, withNextDate };
  }, [entries]);

  const buildEntryReadyMessage = useCallback(
    (entry: PatientSheetEntry, preset: WhatsAppMessagePreset = "auto") =>
      buildAppointmentReminderMessage({
        patientId: entry.patientId,
        patientName: entry.patientName,
        consultantDoctor: entry.consultantDoctor,
        department: entry.department,
        nextAppointmentDate: entry.nextAppointmentDate,
        nextAppointmentTime: entry.nextAppointmentTime,
        preset,
        todayIst,
      }),
    [todayIst]
  );

  const openComposer = (entry: PatientSheetEntry, preset: WhatsAppMessagePreset = "auto") => {
    setComposerEntry(entry);
    setComposerPreset(preset);
    setComposerText(buildEntryReadyMessage(entry, preset));
  };

  const handleComposerPresetChange = (preset: WhatsAppMessagePreset) => {
    setComposerPreset(preset);
    if (composerEntry) {
      setComposerText(buildEntryReadyMessage(composerEntry, preset));
    }
  };

  const markManualWhatsAppSent = async (entry: PatientSheetEntry, messageText: string) => {
    try {
      await apiJson("/api/patient-sheets", {
        method: "POST",
        body: JSON.stringify({
          action: "mark_manual_sent",
          id: entry.id,
          messageText,
        }),
      });
      await fetchSheet({ silent: true });
    } catch (err: any) {
      onToast(err?.message || "Opened WhatsApp, but failed to log sent status.", 4000);
    }
  };

  const handleOneClickWhatsApp = (entry: PatientSheetEntry, customText?: string) => {
    const text = customText ?? buildEntryReadyMessage(entry, "auto");
    const link = buildWhatsAppDirectLink(entry.phone, text);
    if (!link) {
      onToast(
        `Cannot open WhatsApp: "${entry.phone || "empty"}" is not a valid 10-digit mobile number. Edit the patient row first.`,
        5000
      );
      return;
    }
    window.open(link, "_blank", "noopener,noreferrer");
    onToast(`Opening ready WhatsApp message for ${entry.patientName}...`);
    void markManualWhatsAppSent(entry, text);
    if (composerEntry?.id === entry.id) {
      setComposerEntry(null);
    }
  };

  const handleResetReminder = async (entry: PatientSheetEntry) => {
    try {
      await apiJson("/api/patient-sheets", {
        method: "POST",
        body: JSON.stringify({
          action: "reset_reminder",
          id: entry.id,
        }),
      });
      onToast(`Reset reminder status for ${entry.patientName} back to Ready/Pending.`);
      await fetchSheet({ silent: true });
    } catch (err: any) {
      onToast(err?.message || "Could not reset reminder status.", 4000);
    }
  };

  const handleCopyMessage = async (text: string) => {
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
    onToast("Ready WhatsApp message copied to clipboard.");
  };

  const openAddModal = () => {
    setEditingEntry(null);
    setFormError("");
    setFormState(
      makeBlankForm(
        todayIst,
        doctors[0]?.name || "",
        doctors[0]?.department || services[0]?.title || ""
      )
    );
    setShowEntryModal(true);
  };

  const openEditModal = (entry: PatientSheetEntry) => {
    setEditingEntry(entry);
    setFormError("");
    setFormState({
      patientId: entry.patientId || "",
      patientName: entry.patientName || "",
      age: entry.age || "",
      gender: entry.gender || "",
      parentName: entry.parentName || "",
      address: entry.address || "Tumkur",
      phone: entry.phone || "",
      email: entry.email || "",
      reference: entry.reference || "",
      department: entry.department || "",
      consultantDoctor: entry.consultantDoctor || "",
      lastVisitDate: entry.lastVisitDate || "",
      nextAppointmentDate: entry.nextAppointmentDate || "",
      nextAppointmentTime: entry.nextAppointmentTime || "",
      notes: entry.notes || "",
      reminderEnabled: entry.reminderEnabled,
    });
    setShowEntryModal(true);
  };

  const handlePickExistingPatient = (regId: string) => {
    if (!regId) return;
    const p = existingPatients.find((x) => x.regId === regId);
    if (!p) return;
    setFormState((prev) => ({
      ...prev,
      patientId: p.regId || prev.patientId,
      patientName: p.name || prev.patientName,
      age: p.age && p.age !== "—" ? p.age : prev.age,
      gender: p.gender && p.gender !== "—" ? p.gender : prev.gender,
      parentName: p.parent && p.parent !== "—" ? p.parent : prev.parentName,
      address: p.address || prev.address,
      phone: p.phone || prev.phone,
      email: p.email || prev.email,
      reference: p.reference || prev.reference,
      department: p.service || prev.department,
      consultantDoctor: p.consultantDoctor || prev.consultantDoctor,
      lastVisitDate: p.lastVisit || prev.lastVisitDate,
      nextAppointmentDate:
        p.nextAppointment && /^\d{4}-\d{2}-\d{2}$/.test(p.nextAppointment)
          ? p.nextAppointment
          : prev.nextAppointmentDate,
      notes: p.notes || prev.notes,
    }));
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");
    const name = formState.patientName.trim();
    const phone = formState.phone.trim();
    if (!name || !phone) {
      setFormError("Patient name and mobile number are required.");
      return;
    }

    setIsSavingForm(true);
    try {
      if (editingEntry) {
        await apiJson("/api/patient-sheets", {
          method: "PATCH",
          body: JSON.stringify({
            id: editingEntry.id,
            updates: { ...formState, patientName: name, phone },
          }),
        });
        onToast(`Updated patient sheet entry for ${name}.`);
      } else {
        await apiJson("/api/patient-sheets", {
          method: "POST",
          body: JSON.stringify({
            action: "create",
            sheetPeriod: selectedPeriod,
            ...formState,
            patientName: name,
            phone,
          }),
        });
        onToast(`Added ${name} to ${selectedPeriod} patient sheet.`);
      }
      setShowEntryModal(false);
      await fetchSheet({ silent: true });
      onSyncMainPatients?.();
    } catch (err: any) {
      setFormError(err?.message || "Failed to save patient sheet entry.");
    } finally {
      setIsSavingForm(false);
    }
  };

  const openQuickNextApptModal = (entry: PatientSheetEntry) => {
    setQuickEditEntry(entry);
    setQuickDate(entry.nextAppointmentDate || "");
    setQuickTime(entry.nextAppointmentTime || "");
    setQuickReminderEnabled(entry.reminderEnabled);
  };

  const handleSaveQuickNextAppt = async (e: React.FormEvent, clearDate: boolean = false) => {
    e.preventDefault();
    if (!quickEditEntry) return;
    setIsSavingQuick(true);
    try {
      const nextDate = clearDate ? "" : quickDate.trim();
      await apiJson("/api/patient-sheets", {
        method: "PATCH",
        body: JSON.stringify({
          id: quickEditEntry.id,
          updates: {
            nextAppointmentDate: nextDate,
            nextAppointmentTime: clearDate ? "" : quickTime.trim(),
            reminderEnabled: quickReminderEnabled,
          },
        }),
      });
      onToast(
        nextDate
          ? `Next appointment for ${quickEditEntry.patientName} set to ${formatReadableDate(nextDate)}.`
          : `Cleared next appointment for ${quickEditEntry.patientName}.`
      );
      setQuickEditEntry(null);
      await fetchSheet({ silent: true });
      onSyncMainPatients?.();
    } catch (err: any) {
      onToast(err?.message || "Failed to update next appointment.", 4500);
    } finally {
      setIsSavingQuick(false);
    }
  };

  const handleToggleReminder = async (entry: PatientSheetEntry) => {
    try {
      await apiJson("/api/patient-sheets", {
        method: "PATCH",
        body: JSON.stringify({
          id: entry.id,
          updates: { reminderEnabled: !entry.reminderEnabled },
        }),
      });
      onToast(
        !entry.reminderEnabled
          ? `Reminder enabled for ${entry.patientName}.`
          : `Reminder paused for ${entry.patientName}.`
      );
      await fetchSheet({ silent: true });
    } catch (err: any) {
      onToast(err?.message || "Failed to update reminder toggle.", 4000);
    }
  };

  const handleDeleteEntry = async (entry: PatientSheetEntry) => {
    if (
      !window.confirm(
        `Remove "${entry.patientName}" (${entry.id}) from the ${entry.sheetPeriod} patient sheet?`
      )
    ) {
      return;
    }
    try {
      await apiJson(`/api/patient-sheets?id=${encodeURIComponent(entry.id)}`, {
        method: "DELETE",
      });
      onToast(`Removed ${entry.patientName} from ${entry.sheetPeriod}.`);
      await fetchSheet({ silent: true });
    } catch (err: any) {
      onToast(err?.message || "Failed to delete row.", 4000);
    }
  };

  const handleSyncApproved = async () => {
    setBusyAction("sync");
    try {
      const res = await apiJson<{ ok: boolean; addedCount: number }>("/api/patient-sheets", {
        method: "POST",
        body: JSON.stringify({
          action: "sync_approved",
          sheetPeriod: selectedPeriod,
        }),
      });
      onToast(
        res.addedCount > 0
          ? `Synced ${res.addedCount} approved patient(s) into ${selectedPeriod}.`
          : `All approved directory patients are already in ${selectedPeriod}.`
      );
      await fetchSheet({ silent: true });
    } catch (err: any) {
      onToast(err?.message || "Failed to sync approved patients.", 4500);
    } finally {
      setBusyAction(null);
    }
  };

  const handleCarryOver = async () => {
    const sourcePeriod = periodInfo.prevPeriod;
    if (
      !window.confirm(
        `Copy patients with upcoming follow-ups (on or after ${formatReadableDate(todayIst)}) from ${sourcePeriod} into ${selectedPeriod}? Existing rows in ${selectedPeriod} will not be overwritten.`
      )
    ) {
      return;
    }
    setBusyAction("carry");
    try {
      const res = await apiJson<{ ok: boolean; carriedCount: number }>("/api/patient-sheets", {
        method: "POST",
        body: JSON.stringify({
          action: "carry_over",
          sourcePeriod,
          targetPeriod: selectedPeriod,
        }),
      });
      onToast(
        res.carriedCount > 0
          ? `Carried over ${res.carriedCount} upcoming follow-up(s) from ${sourcePeriod} to ${selectedPeriod}.`
          : `No new upcoming follow-ups found in ${sourcePeriod} to carry over.`
      );
      await fetchSheet({ silent: true });
    } catch (err: any) {
      onToast(err?.message || "Failed to carry over follow-ups.", 4500);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendDueToday = async () => {
    setBusyAction("send_due");
    try {
      const res = await apiJson<{
        ok: boolean;
        configured: boolean;
        dueCount: number;
        sentCount: number;
        failedCount: number;
        skippedCount: number;
        message?: string;
      }>("/api/send-appointment-reminders", {
        method: "POST",
        body: JSON.stringify({ date: todayIst }),
      });
      if (!res.configured) {
        setShowSetupHelp(true);
        onToast(
          "No background WhatsApp API configured — use the green 1-click WhatsApp buttons above to send ready messages directly.",
          5000
        );
      } else if (res.dueCount === 0) {
        onToast("No pending automatic WhatsApp reminders due for today.");
      } else {
        onToast(
          `Auto WhatsApp run finished: ${res.sentCount} sent, ${res.failedCount} failed, ${res.skippedCount} skipped.`,
          5000
        );
      }
      await fetchSheet({ silent: true });
    } catch (err: any) {
      onToast(err?.message || "Failed to run WhatsApp reminders.", 4500);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendSingleAuto = async (entry: PatientSheetEntry) => {
    if (!entry.nextAppointmentDate) {
      onToast("Please set a next appointment date first.");
      return;
    }
    setBusyAction(`send_${entry.id}`);
    try {
      const res = await apiJson<{
        ok: boolean;
        configured: boolean;
        sentCount: number;
        failedCount: number;
        results?: Array<{ status: string; detail: string }>;
      }>("/api/send-appointment-reminders", {
        method: "POST",
        body: JSON.stringify({ entryId: entry.id, force: true }),
      });
      if (!res.configured) {
        handleOneClickWhatsApp(entry);
        return;
      }
      if (res.sentCount > 0) {
        onToast(`Auto WhatsApp reminder sent to ${entry.patientName}.`);
      } else {
        const detail = res.results?.[0]?.detail || "Delivery failed.";
        onToast(`Could not auto-send to ${entry.patientName}: ${detail}`, 5500);
      }
      await fetchSheet({ silent: true });
    } catch (err: any) {
      onToast(err?.message || "Failed to send WhatsApp reminder.", 4500);
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportCurrentSheet = async () => {
    try {
      if (scope === "all") {
        await exportAllPatientSheets(entries, periods);
        onToast(`Exported all yearly patient sheets (${entries.length} rows).`);
      } else {
        await exportSinglePatientSheet(selectedPeriod, entries);
        onToast(`Exported ${selectedPeriod} patient sheet (${entries.length} rows).`);
      }
    } catch (err: any) {
      onToast(err?.message || "Excel export failed.");
    }
  };

  const handleExportAllSheets = async () => {
    setBusyAction("export_all");
    try {
      const res = await apiJson<SheetApiResponse>("/api/patient-sheets?scope=all");
      await exportAllPatientSheets(res.entries || [], res.periods || periods);
      onToast(`Exported all yearly sheets (${res.entries?.length || 0} total rows) to Excel.`);
    } catch (err: any) {
      onToast(err?.message || "Failed to export all sheets.");
    } finally {
      setBusyAction(null);
    }
  };

  const renderReminderBadge = (entry: PatientSheetEntry) => {
    if (!entry.nextAppointmentDate) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-stone-100 text-stone-500 border border-stone-200">
          No Date
        </span>
      );
    }
    if (!entry.reminderEnabled) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-stone-100 text-stone-600 border border-stone-200">
          <BellOff className="w-2.5 h-2.5" />
          Paused
        </span>
      );
    }
    if (entry.reminderStatus === "Sent" && entry.reminderSentForDate === entry.nextAppointmentDate) {
      return (
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200"
          title={entry.reminderDetail || "WhatsApp reminder sent"}
        >
          <CheckCircle2 className="w-2.5 h-2.5" />
          {entry.reminderChannel === "whatsapp_1click" ? "Sent (1-Click)" : "Sent"}
        </span>
      );
    }
    if (entry.reminderStatus === "Sending") {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
          <RefreshCw className="w-2.5 h-2.5 animate-spin" />
          Sending
        </span>
      );
    }
    if (entry.reminderStatus === "Failed") {
      return (
        <span
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-800 border border-red-200"
          title={entry.reminderDetail || "Delivery failed — click WhatsApp to send directly"}
        >
          <AlertCircle className="w-2.5 h-2.5" />
          Failed
        </span>
      );
    }
    const diff = getDaysUntilDate(entry.nextAppointmentDate, todayIst);
    if (diff === 0) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
          <Clock className="w-2.5 h-2.5" />
          Ready Today
        </span>
      );
    }
    if (diff !== null && diff < 0) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
          Missed / Past
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#EAF5FC] text-[#123B66] border border-[#D9EAF5]">
        <Bell className="w-2.5 h-2.5" />
        Scheduled
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* Top Yearly Sheet Banner & Controls */}
      <div className="bg-white rounded-2xl border border-[#E4EDE5] p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <div className="p-2 rounded-xl bg-[#E4EDE5] text-[#315C49]">
                <CalendarClock className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-serif font-bold text-lg text-[#102E28]">
                    Yearly Patient Sheet
                  </h3>
                  {scope === "all" ? (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#123B66] text-white">
                      All Years
                    </span>
                  ) : periodInfo.isCurrent ? (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-100 text-emerald-800 border border-emerald-200">
                      Active Sheet • {periodInfo.period}
                    </span>
                  ) : periodInfo.isFuture ? (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-[#EAF5FC] text-[#123B66] border border-[#2878B9]/30">
                      Upcoming Sheet • {periodInfo.period}
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-stone-100 text-stone-700 border border-stone-200">
                      Archived Sheet • {periodInfo.period}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#102E28]/65 mt-0.5">
                  Rolls over automatically <strong>once a year (Jan 1)</strong>. Current:{" "}
                  <strong>{currentPeriodInfo.label}</strong> • Next sheet:{" "}
                  <strong>{currentPeriodInfo.nextPeriod}</strong> on{" "}
                  <strong>{formatReadableDate(currentPeriodInfo.nextRotationDate)}</strong>.
                </p>
              </div>
            </div>
          </div>

          {/* Year Switcher */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={scope === "all" ? "__ALL__" : selectedPeriod}
              onChange={(e) => {
                const val = e.target.value;
                if (val === "__ALL__") {
                  setScope("all");
                } else {
                  setScope("period");
                  setSelectedPeriod(val);
                }
              }}
              className="px-3 py-2 rounded-xl border border-[#E4EDE5] bg-[#F7F7F1] text-xs font-semibold text-[#102E28] focus:outline-none focus:border-[#315C49] cursor-pointer"
              aria-label="Select yearly patient sheet"
            >
              {periods.map((p) => {
                const info = getSheetPeriodInfo(p);
                const tag = info.isCurrent ? " (Current)" : info.isFuture ? " (Next Year)" : " (Archived)";
                return (
                  <option key={p} value={p}>
                    {info.label}
                    {tag}
                  </option>
                );
              })}
              <option value="__ALL__">View All Years (Cross-Year)</option>
            </select>

            <button
              type="button"
              onClick={() => void fetchSheet()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-[#123B66] bg-[#EAF5FC] hover:bg-[#D9EAF5] border border-[#2878B9]/30 cursor-pointer disabled:opacity-60"
              title="Refresh Patient Sheet"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#2878B9] ${loading ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>

        {/* Action Toolbar */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#E4EDE5]">
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#315C49] hover:bg-[#204033] text-white shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Patient</span>
          </button>

          {scope === "period" && (
            <>
              <button
                type="button"
                onClick={() => void handleSyncApproved()}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#F7F7F1] hover:bg-[#E4EDE5]/80 text-[#102E28] border border-[#E4EDE5] cursor-pointer disabled:opacity-60"
                title="Import approved patients from Patient Directory into this year's sheet without overwriting existing entries"
              >
                <Users className="w-3.5 h-3.5 text-[#315C49]" />
                <span>{busyAction === "sync" ? "Syncing..." : "Sync Directory"}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleCarryOver()}
                disabled={busyAction !== null}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#F7F7F1] hover:bg-[#E4EDE5]/80 text-[#102E28] border border-[#E4EDE5] cursor-pointer disabled:opacity-60"
                title={`Carry over upcoming follow-ups from ${periodInfo.prevPeriod} into ${selectedPeriod}`}
              >
                <ArrowRightLeft className="w-3.5 h-3.5 text-[#087F8C]" />
                <span>
                  {busyAction === "carry" ? "Copying..." : `Carry Over from ${periodInfo.prevPeriod}`}
                </span>
              </button>
            </>
          )}

          {gateway?.configured && (
            <button
              type="button"
              onClick={() => void handleSendDueToday()}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#087F8C] hover:bg-[#066570] text-white shadow-xs transition-colors cursor-pointer disabled:opacity-60"
              title="Run automatic WhatsApp API reminders for all patients due today"
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {busyAction === "send_due"
                  ? "Sending..."
                  : `Auto-Send Due Today (${dueTodayPendingAllCount})`}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleExportCurrentSheet()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-[#EAF5FC] hover:bg-[#D9EAF5] text-[#123B66] border border-[#2878B9]/30 cursor-pointer ml-auto"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#2878B9]" />
            <span>{scope === "all" ? "Export All (.xlsx)" : `Export ${selectedPeriod} (.xlsx)`}</span>
          </button>

          {scope === "period" && (
            <button
              type="button"
              onClick={() => void handleExportAllSheets()}
              disabled={busyAction !== null}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white hover:bg-[#F7F7F1] text-[#102E28] border border-[#E4EDE5] cursor-pointer disabled:opacity-60"
              title="Download one Excel workbook with a separate tab for every year"
            >
              <Download className="w-3.5 h-3.5 text-[#315C49]" />
              <span>All Years</span>
            </button>
          )}
        </div>
      </div>

      {/* Prominent Ready WhatsApp Messages Queue (1-Click Send by Admin) */}
      <div className="bg-gradient-to-br from-[#EAF9EF] via-white to-[#F7F7F1] rounded-2xl border border-[#25D366]/40 p-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-xl bg-[#25D366] text-white shadow-xs">
              <MessageSquare className="w-4 h-4" />
            </div>
            <div>
              <h4 className="font-serif font-bold text-base text-[#102E28] flex items-center gap-2">
                <span>Ready WhatsApp Messages</span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#25D366]/15 text-[#146c35] border border-[#25D366]/30">
                  <Sparkles className="w-2.5 h-2.5" />
                  1-Click Send
                </span>
              </h4>
              <p className="text-[11px] text-[#102E28]/65 mt-0.5">
                Pre-filled messages ready for admin to send straight through WhatsApp in one click (across all years).
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 bg-white p-1 rounded-xl border border-[#E4EDE5]">
            {(
              [
                { id: "today", label: `Today (${readyCounts.today.length})` },
                { id: "tomorrow", label: `Tomorrow (${readyCounts.tomorrow.length})` },
                { id: "week", label: `Next 7 Days (${readyCounts.week.length})` },
              ] as Array<{ id: ReadyTab; label: string }>
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setReadyTab(t.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                  readyTab === t.id
                    ? "bg-[#25D366] text-white shadow-2xs"
                    : "text-[#102E28]/70 hover:bg-[#EAF9EF]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {displayedReadyList.length === 0 ? (
          <div className="bg-white/80 rounded-xl border border-dashed border-[#25D366]/35 px-4 py-4 text-center text-xs text-[#102E28]/60">
            No follow-up appointments scheduled for{" "}
            <strong>
              {readyTab === "today"
                ? `today (${formatReadableDate(todayIst)})`
                : readyTab === "tomorrow"
                ? "tomorrow"
                : "the next 7 days"}
            </strong>
            . Click <strong>Set Next Date</strong> on any patient row below to prepare their ready WhatsApp message.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
            {displayedReadyList.map((item) => {
              const isSent =
                item.reminderStatus === "Sent" &&
                item.reminderSentForDate === item.nextAppointmentDate;
              const diff = getDaysUntilDate(item.nextAppointmentDate, todayIst);
              return (
                <div
                  key={`ready-${item.id}`}
                  className={`rounded-2xl border p-3.5 bg-white flex flex-col justify-between gap-3 transition-shadow hover:shadow-sm ${
                    isSent ? "border-emerald-200 bg-emerald-50/30" : "border-[#25D366]/35"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-xs text-[#102E28] truncate">
                        {item.patientName}
                      </div>
                      <div className="font-mono text-[11px] text-[#315C49]">{item.phone}</div>
                      <div className="text-[10px] text-[#102E28]/65 mt-1">
                        <span className="font-semibold text-[#102E28]">
                          {diff === 0
                            ? "Today"
                            : diff === 1
                            ? "Tomorrow"
                            : formatReadableDate(item.nextAppointmentDate)}
                        </span>
                        {item.nextAppointmentTime ? ` • ${item.nextAppointmentTime}` : ""}
                      </div>
                      <div className="text-[10px] text-[#102E28]/55 truncate">
                        {item.consultantDoctor || item.department || "V-KARE Consultation"}
                        {item.sheetPeriod !== currentPeriod ? ` • ${item.sheetPeriod} Sheet` : ""}
                      </div>
                    </div>
                    {renderReminderBadge(item)}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleOneClickWhatsApp(item)}
                      className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold transition-colors cursor-pointer ${
                        isSent
                          ? "bg-emerald-100 hover:bg-emerald-200 text-emerald-900"
                          : "bg-[#25D366] hover:bg-[#1ebd5b] text-white shadow-2xs"
                      }`}
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>{isSent ? "Send Again on WhatsApp" : "Send on WhatsApp"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openComposer(item, "auto")}
                      className="px-2.5 py-2 rounded-xl bg-[#F7F7F1] hover:bg-[#E4EDE5] border border-[#E4EDE5] text-[#102E28] text-[11px] font-semibold cursor-pointer"
                      title="Preview or edit ready message before sending"
                    >
                      Preview
                    </button>

                    {isSent && (
                      <button
                        type="button"
                        onClick={() => void handleResetReminder(item)}
                        className="p-2 rounded-xl bg-white hover:bg-stone-100 border border-[#E4EDE5] text-[#102E28]/60 hover:text-[#102E28] cursor-pointer"
                        title="Reset status back to Ready/Pending"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-[#E4EDE5] p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-[#102E28]/60 block">
            {scope === "all" ? "Total Patients (All Years)" : `Patients in ${selectedPeriod}`}
          </span>
          <span className="text-2xl font-serif font-bold text-[#102E28] mt-1 block">
            {entries.length}
          </span>
          <span className="text-[10px] text-[#315C49] font-medium">
            {sheetStats.withNextDate} with next appointment date
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            if (activeFilter === "due_today") {
              setActiveFilter("all");
            } else {
              setScope("all");
              setActiveFilter("due_today");
            }
          }}
          className={`text-left rounded-2xl border p-4 shadow-xs transition-colors cursor-pointer ${
            dueTodayAllCount > 0
              ? "bg-amber-50/70 border-amber-200 hover:bg-amber-50"
              : "bg-white border-[#E4EDE5] hover:bg-[#F7F7F1]"
          }`}
        >
          <span className="text-[11px] font-semibold text-[#102E28]/60 block">
            Due Today (All Years)
          </span>
          <span className="text-2xl font-serif font-bold text-amber-800 mt-1 block">
            {dueTodayAllCount}
          </span>
          <span className="text-[10px] text-amber-800/80 font-medium">
            {dueTodayPendingAllCount} ready to send
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (activeFilter === "upcoming") {
              setActiveFilter("all");
            } else {
              setScope("all");
              setActiveFilter("upcoming");
            }
          }}
          className="text-left bg-white rounded-2xl border border-[#E4EDE5] hover:bg-[#F7F7F1] p-4 shadow-xs transition-colors cursor-pointer"
        >
          <span className="text-[11px] font-semibold text-[#102E28]/60 block">
            Upcoming Follow-ups (All)
          </span>
          <span className="text-2xl font-serif font-bold text-[#123B66] mt-1 block">
            {allUpcomingCount}
          </span>
          <span className="text-[10px] text-[#2878B9] font-medium">
            Includes cross-year dates
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveFilter(activeFilter === "sent" ? "all" : "sent")}
          className="text-left bg-white rounded-2xl border border-[#E4EDE5] hover:bg-[#F7F7F1] p-4 shadow-xs transition-colors cursor-pointer"
        >
          <span className="text-[11px] font-semibold text-[#102E28]/60 block">
            WhatsApp Sent (View)
          </span>
          <span className="text-2xl font-serif font-bold text-emerald-700 mt-1 block">
            {sheetStats.sentCount}
          </span>
          <span className="text-[10px] text-[#102E28]/60 font-medium">
            {sheetStats.failedCount > 0 ? (
              <span className="text-red-600 font-semibold">{sheetStats.failedCount} failed</span>
            ) : (
              "0 failed"
            )}
          </span>
        </button>
      </div>

      {/* Main Sheet Table Card */}
      <div className="bg-white rounded-2xl border border-[#E4EDE5] shadow-xs overflow-hidden">
        <div className="p-4 border-b border-[#E4EDE5] flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: "All" },
                { id: "due_today", label: "Due Today" },
                { id: "upcoming", label: "Upcoming" },
                { id: "overdue", label: "Overdue" },
                { id: "no_date", label: "No Next Appt" },
                { id: "sent", label: "Sent" },
                { id: "failed", label: "Failed" },
              ] as Array<{ id: SheetFilter; label: string }>
            ).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setActiveFilter(chip.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                  activeFilter === chip.id
                    ? "bg-[#315C49] text-white"
                    : "bg-[#F7F7F1] text-[#102E28]/70 hover:bg-[#E4EDE5]"
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>

          <div className="relative w-full md:w-72">
            <Search className="w-3.5 h-3.5 text-[#102E28]/40 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search name, phone, ID, doctor..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#F7F7F1] border border-[#E4EDE5] rounded-xl text-[#102E28] placeholder-[#102E28]/40 focus:outline-none focus:border-[#315C49]"
            />
          </div>
        </div>

        {loadError ? (
          <div className="p-8 text-center text-xs text-red-700 space-y-2">
            <AlertCircle className="w-7 h-7 mx-auto text-red-500" />
            <p className="font-semibold">{loadError}</p>
            <button
              type="button"
              onClick={() => void fetchSheet()}
              className="px-3 py-1.5 rounded-xl bg-red-600 text-white font-semibold cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-[#102E28]">
              <thead className="bg-[#F7F7F1] text-[#102E28]/60 uppercase text-[10px] font-bold tracking-wider border-b border-[#E4EDE5]">
                <tr>
                  <th className="py-3 px-3">Sl / Sheet ID</th>
                  <th className="py-3 px-3">Patient &amp; Mobile</th>
                  <th className="py-3 px-3">Age / Sex / Guardian</th>
                  <th className="py-3 px-3">Dept &amp; Doctor</th>
                  <th className="py-3 px-3">Last Visit</th>
                  <th className="py-3 px-3">Next Appointment (Admin Edit)</th>
                  <th className="py-3 px-3">WhatsApp Status</th>
                  <th className="py-3 px-3 text-right">1-Click WhatsApp &amp; Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4EDE5]/60">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-[#102E28]/60">
                      <RefreshCw className="w-6 h-6 mx-auto animate-spin text-[#315C49] mb-2" />
                      <p>Loading {scope === "all" ? "all yearly patient sheets" : `${selectedPeriod} patient sheet`}...</p>
                    </td>
                  </tr>
                ) : filteredEntries.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-[#102E28]/60">
                      <CalendarClock className="w-9 h-9 mx-auto text-[#102E28]/25 mb-2" />
                      <p className="font-semibold text-sm text-[#102E28]">
                        No entries in {scope === "all" ? "this view" : selectedPeriod}
                      </p>
                      <p className="text-xs text-[#102E28]/50 mt-1 max-w-md mx-auto">
                        Click <strong>Add Patient</strong> to store patient details with a next
                        appointment date, or click <strong>Sync Directory</strong> to import
                        approved clinic patients into {selectedPeriod}.
                      </p>
                    </td>
                  </tr>
                ) : (
                  filteredEntries.map((entry, idx) => {
                    const diffDays = getDaysUntilDate(entry.nextAppointmentDate, todayIst);
                    const isSentForDate =
                      entry.reminderStatus === "Sent" &&
                      entry.reminderSentForDate === entry.nextAppointmentDate;

                    return (
                      <tr
                        key={entry.id}
                        className={`hover:bg-[#F7F7F1]/60 ${
                          diffDays === 0 ? "bg-amber-50/40" : ""
                        }`}
                      >
                        <td className="py-3 px-3 align-top">
                          <div className="font-mono font-bold text-[#315C49]">
                            {idx + 1}. {entry.patientId || "—"}
                          </div>
                          <div className="font-mono text-[10px] text-[#102E28]/50">{entry.id}</div>
                          {scope === "all" && (
                            <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-[#EAF5FC] text-[#123B66] text-[9px] font-bold">
                              {entry.sheetPeriod}
                            </span>
                          )}
                        </td>

                        <td className="py-3 px-3 align-top">
                          <div className="font-bold text-[#102E28]">{entry.patientName}</div>
                          <a
                            href={`tel:${entry.phone}`}
                            className="font-mono text-[11px] text-[#315C49] hover:underline block mt-0.5"
                          >
                            {entry.phone}
                          </a>
                          {entry.address && (
                            <div className="text-[10px] text-[#102E28]/55 truncate max-w-[180px]">
                              {entry.address}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 align-top text-[11px] text-[#102E28]/80">
                          <div>
                            {entry.age || "—"} • {entry.gender || "—"}
                          </div>
                          {entry.parentName && (
                            <div className="text-[10px] text-[#102E28]/55 mt-0.5">
                              {entry.parentName}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 align-top">
                          <div className="font-semibold text-[#102E28]">
                            {entry.consultantDoctor || "—"}
                          </div>
                          <div className="text-[10px] text-[#315C49] mt-0.5">
                            {entry.department || "—"}
                          </div>
                        </td>

                        <td className="py-3 px-3 align-top font-mono text-[11px] text-[#102E28]/70 whitespace-nowrap">
                          {entry.lastVisitDate ? formatReadableDate(entry.lastVisitDate) : "—"}
                        </td>

                        <td className="py-3 px-3 align-top whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openQuickNextApptModal(entry)}
                            className={`group inline-flex flex-col items-start px-2.5 py-1.5 rounded-xl border text-left transition-colors cursor-pointer ${
                              diffDays === 0
                                ? "bg-amber-100/70 border-amber-300 hover:bg-amber-100"
                                : entry.nextAppointmentDate
                                ? "bg-[#F7F7F1] border-[#E4EDE5] hover:border-[#315C49]"
                                : "bg-white border-dashed border-[#315C49]/40 hover:bg-[#E4EDE5]/50"
                            }`}
                            title="Click to add or edit next appointment"
                          >
                            {entry.nextAppointmentDate ? (
                              <>
                                <span className="inline-flex items-center gap-1 font-bold text-[#102E28] text-[11px]">
                                  <Calendar className="w-3 h-3 text-[#315C49]" />
                                  {formatReadableDate(entry.nextAppointmentDate)}
                                  <Pencil className="w-2.5 h-2.5 opacity-40 group-hover:opacity-100" />
                                </span>
                                <span className="text-[10px] text-[#102E28]/60 mt-0.5">
                                  {entry.nextAppointmentTime || "Any slot"}
                                  {diffDays === 0
                                    ? " • TODAY"
                                    : diffDays !== null && diffDays > 0
                                    ? ` • in ${diffDays}d`
                                    : diffDays !== null && diffDays < 0
                                    ? ` • ${Math.abs(diffDays)}d ago`
                                    : ""}
                                </span>
                              </>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#315C49]">
                                <CalendarPlus className="w-3 h-3" />
                                Set Next Date
                              </span>
                            )}
                          </button>
                        </td>

                        <td className="py-3 px-3 align-top">
                          <div className="flex items-center gap-1.5">
                            {renderReminderBadge(entry)}
                            {entry.nextAppointmentDate && (
                              <button
                                type="button"
                                onClick={() => void handleToggleReminder(entry)}
                                className="p-1 rounded-lg hover:bg-[#E4EDE5] text-[#102E28]/60 hover:text-[#315C49] cursor-pointer"
                                title={
                                  entry.reminderEnabled ? "Pause reminder" : "Enable reminder"
                                }
                              >
                                {entry.reminderEnabled ? (
                                  <Bell className="w-3 h-3 text-[#315C49]" />
                                ) : (
                                  <BellOff className="w-3 h-3 text-stone-400" />
                                )}
                              </button>
                            )}
                            {isSentForDate && (
                              <button
                                type="button"
                                onClick={() => void handleResetReminder(entry)}
                                className="p-1 rounded-lg hover:bg-stone-100 text-[#102E28]/50 hover:text-[#102E28] cursor-pointer"
                                title="Reset status back to Ready/Pending"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                          {entry.reminderSentAt && isSentForDate && (
                            <div className="text-[9px] text-emerald-700 mt-0.5 font-mono">
                              {new Date(entry.reminderSentAt).toLocaleString("en-IN", {
                                timeZone: "Asia/Kolkata",
                                day: "2-digit",
                                month: "short",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </div>
                          )}
                          {entry.reminderStatus === "Failed" && entry.reminderDetail && (
                            <div
                              className="text-[9px] text-red-600 mt-0.5 max-w-[160px] truncate"
                              title={entry.reminderDetail}
                            >
                              {entry.reminderDetail}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-3 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOneClickWhatsApp(entry)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#25D366] hover:bg-[#1ebd5b] text-white text-[10px] font-bold transition-colors cursor-pointer"
                              title="Send ready message on WhatsApp in 1 click"
                            >
                              <MessageSquare className="w-3 h-3" />
                              <span>WhatsApp</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => openComposer(entry, "auto")}
                              className="p-1.5 rounded-lg bg-[#EAF9EF] hover:bg-[#d5f4e0] text-[#146c35] border border-[#25D366]/30 transition-colors cursor-pointer"
                              title="Preview or customize ready WhatsApp message"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                            </button>

                            {gateway?.configured && entry.nextAppointmentDate && (
                              <button
                                type="button"
                                onClick={() => void handleSendSingleAuto(entry)}
                                disabled={busyAction === `send_${entry.id}`}
                                className="p-1.5 rounded-lg bg-[#EAF5FC] hover:bg-[#D9EAF5] text-[#123B66] transition-colors cursor-pointer disabled:opacity-50"
                                title="Send automatically via configured WhatsApp API"
                              >
                                {busyAction === `send_${entry.id}` ? (
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Send className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => openEditModal(entry)}
                              className="p-1.5 rounded-lg bg-[#F7F7F1] hover:bg-[#E4EDE5] text-[#102E28] transition-colors cursor-pointer"
                              title="Edit patient details & next appointment"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleDeleteEntry(entry)}
                              className="p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 transition-colors cursor-pointer"
                              title="Delete entry"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Optional Automated Background API Strip (Collapsed by default) */}
      {gateway && (
        <div
          className={`rounded-2xl border p-3 text-xs ${
            gateway.configured
              ? "bg-emerald-50/70 border-emerald-200 text-emerald-900"
              : "bg-[#F7F7F1] border-[#E4EDE5] text-[#102E28]/80"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {gateway.configured ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
              ) : (
                <Info className="w-4 h-4 text-[#315C49] flex-shrink-0" />
              )}
              <span>
                {gateway.configured ? (
                  <>
                    <strong>Optional Auto-Cron Active:</strong> {gateway.activeProviderLabel} • Daily{" "}
                    {gateway.dailyScheduleIst}
                  </>
                ) : (
                  <>
                    <strong>1-Click WhatsApp Mode Active</strong> — Optional background auto-sending (8:00 AM IST) can be turned on later via API keys.
                  </>
                )}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowSetupHelp((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white hover:bg-[#E4EDE5]/60 border border-[#E4EDE5] text-[#102E28] cursor-pointer"
            >
              <span>{showSetupHelp ? "Hide" : "Auto-API Setup"}</span>
              {showSetupHelp ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>

          {showSetupHelp && (
            <div className="mt-3 pt-3 border-t border-[#E4EDE5] grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11px]">
              <div className="bg-white rounded-xl p-2.5 border border-[#E4EDE5]">
                <p className="font-bold text-[#102E28] mb-1">Option 1: Meta WhatsApp Cloud API</p>
                <code className="block text-[10px] leading-relaxed text-[#315C49] break-all">
                  WHATSAPP_CLOUD_ACCESS_TOKEN<br />
                  WHATSAPP_CLOUD_PHONE_NUMBER_ID<br />
                  WHATSAPP_CLOUD_TEMPLATE_NAME<br />
                  WHATSAPP_CLOUD_TEMPLATE_LANG=en<br />
                  CRON_SECRET
                </code>
              </div>
              <div className="bg-white rounded-xl p-2.5 border border-[#E4EDE5]">
                <p className="font-bold text-[#102E28] mb-1">Option 2: Twilio WhatsApp</p>
                <code className="block text-[10px] leading-relaxed text-[#315C49] break-all">
                  TWILIO_ACCOUNT_SID<br />
                  TWILIO_AUTH_TOKEN<br />
                  TWILIO_WHATSAPP_FROM<br />
                  TWILIO_WHATSAPP_CONTENT_SID (optional)<br />
                  CRON_SECRET
                </code>
              </div>
              <div className="bg-white rounded-xl p-2.5 border border-[#E4EDE5]">
                <p className="font-bold text-[#102E28] mb-1">Option 3: Webhook (Wati / Interakt / n8n)</p>
                <code className="block text-[10px] leading-relaxed text-[#315C49] break-all">
                  VKARE_WHATSAPP_REMINDER_WEBHOOK_URL<br />
                  VKARE_WHATSAPP_REMINDER_WEBHOOK_SECRET (optional)<br />
                  CRON_SECRET
                </code>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Collapsible Reminder Delivery Log */}
      <div className="bg-white rounded-2xl border border-[#E4EDE5] shadow-xs overflow-hidden">
        <button
          type="button"
          onClick={() => setShowLogs((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-[#102E28] hover:bg-[#F7F7F1]/60 cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <History className="w-4 h-4 text-[#315C49]" />
            <span>WhatsApp Message History ({reminderLogs.length})</span>
          </span>
          {showLogs ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>

        {showLogs && (
          <div className="border-t border-[#E4EDE5] overflow-x-auto">
            {reminderLogs.length === 0 ? (
              <p className="p-5 text-center text-xs text-[#102E28]/55">
                No WhatsApp reminders recorded yet.
              </p>
            ) : (
              <table className="w-full text-left text-[11px] text-[#102E28]">
                <thead className="bg-[#F7F7F1] text-[#102E28]/60 uppercase text-[10px]">
                  <tr>
                    <th className="py-2 px-3">Time (IST)</th>
                    <th className="py-2 px-3">Year</th>
                    <th className="py-2 px-3">Patient</th>
                    <th className="py-2 px-3">Phone</th>
                    <th className="py-2 px-3">Appt Date</th>
                    <th className="py-2 px-3">Method</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E4EDE5]/60">
                  {reminderLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 px-3 font-mono whitespace-nowrap">
                        {log.sentAt
                          ? new Date(log.sentAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })
                          : "—"}
                      </td>
                      <td className="py-2 px-3 font-mono">{log.sheetPeriod}</td>
                      <td className="py-2 px-3 font-semibold">{log.patientName}</td>
                      <td className="py-2 px-3 font-mono">{log.phone}</td>
                      <td className="py-2 px-3 font-mono whitespace-nowrap">
                        {formatReadableDate(log.appointmentDate)}
                      </td>
                      <td className="py-2 px-3 font-mono">{log.channel}</td>
                      <td className="py-2 px-3">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            log.status === "sent"
                              ? "bg-emerald-100 text-emerald-800"
                              : log.status === "failed"
                              ? "bg-red-100 text-red-800"
                              : "bg-stone-100 text-stone-700"
                          }`}
                        >
                          {log.status}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-[10px] text-[#102E28]/70 max-w-[260px] truncate" title={log.detail}>
                        {log.detail || "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>

      {/* Ready WhatsApp Message Composer Modal */}
      {composerEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl border border-[#E4EDE5] relative space-y-4">
            <button
              type="button"
              onClick={() => setComposerEntry(null)}
              className="absolute top-4 right-4 p-1.5 rounded-full text-[#102E28]/60 hover:text-[#102E28] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div>
              <h3 className="font-serif font-bold text-xl text-[#102E28] flex items-center gap-2">
                <MessageSquare className="w-5 h-5 text-[#25D366]" />
                <span>Ready WhatsApp Message</span>
              </h3>
              <p className="text-xs text-[#102E28]/65 mt-0.5">
                To: <strong>{composerEntry.patientName}</strong> ({composerEntry.phone})
                {composerEntry.nextAppointmentDate
                  ? ` • Appt: ${formatReadableDate(composerEntry.nextAppointmentDate)}`
                  : ""}
              </p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: "auto", label: "Smart Auto" },
                  { id: "today", label: "Today Reminder" },
                  { id: "upcoming", label: "Upcoming Reminder" },
                  { id: "reschedule", label: "Follow-up / Reschedule" },
                ] as Array<{ id: WhatsAppMessagePreset; label: string }>
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleComposerPresetChange(preset.id)}
                  className={`px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition-colors cursor-pointer ${
                    composerPreset === preset.id
                      ? "bg-[#315C49] text-white border-[#315C49]"
                      : "bg-[#F7F7F1] text-[#102E28] border-[#E4EDE5] hover:bg-[#E4EDE5]"
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#102E28] mb-1">
                Message Preview (editable before sending)
              </label>
              <textarea
                rows={10}
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                className="w-full p-3 rounded-2xl border border-[#25D366]/40 bg-[#EAF9EF]/40 text-xs text-[#102E28] leading-relaxed focus:outline-none focus:border-[#25D366]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E4EDE5]">
              <button
                type="button"
                onClick={() => void handleCopyMessage(composerText)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#E4EDE5] bg-[#F7F7F1] hover:bg-[#E4EDE5] text-[#102E28] text-xs font-semibold cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Text</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setComposerEntry(null)}
                  className="px-3.5 py-2 rounded-xl border border-[#E4EDE5] bg-white text-[#102E28] text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleOneClickWhatsApp(composerEntry, composerText)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#25D366] hover:bg-[#1ebd5b] text-white text-xs font-bold shadow-xs cursor-pointer"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Open &amp; Send on WhatsApp</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Patient Sheet Entry Modal */}
      {showEntryModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl border border-[#E4EDE5] relative">
            <button
              type="button"
              onClick={() => setShowEntryModal(false)}
              className="absolute top-4 right-4 p-1.5 rounded-full text-[#102E28]/60 hover:text-[#102E28] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <h3 className="font-serif font-bold text-xl text-[#102E28]">
              {editingEntry ? "Edit Patient Sheet Entry" : `Add Patient to ${selectedPeriod} Sheet`}
            </h3>
            <p className="text-xs text-[#102E28]/60 mt-0.5 mb-4">
              {editingEntry
                ? "Updating the next appointment date automatically resets its WhatsApp reminder state."
                : "Store patient details and schedule a follow-up appointment with a ready 1-click WhatsApp message."}
            </p>

            {formError && (
              <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-medium">
                {formError}
              </div>
            )}

            <form onSubmit={handleSaveEntry} className="space-y-4 text-xs">
              {!editingEntry && existingPatients.length > 0 && (
                <div className="p-3 rounded-2xl bg-[#EAF5FC]/70 border border-[#D9EAF5]">
                  <label className="block font-bold text-[#123B66] mb-1">
                    Quick Fill from Registered Patient Directory (Optional)
                  </label>
                  <select
                    defaultValue=""
                    onChange={(e) => handlePickExistingPatient(e.target.value)}
                    className={inputCls}
                  >
                    <option value="">— Select existing patient to auto-fill —</option>
                    {existingPatients.map((p) => (
                      <option key={`${p.regId}-${p.phone}`} value={p.regId}>
                        {p.regId} • {p.name} ({p.phone})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Patient ID (Optional)</label>
                  <input
                    type="text"
                    placeholder="e.g. VK-P001"
                    value={formState.patientId}
                    onChange={(e) => setFormState((s) => ({ ...s, patientId: e.target.value }))}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Patient Full Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="Full name"
                    value={formState.patientName}
                    onChange={(e) => setFormState((s) => ({ ...s, patientName: e.target.value }))}
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">Mobile / WhatsApp Number *</label>
                  <input
                    type="tel"
                    required
                    placeholder="10-digit mobile number"
                    value={formState.phone}
                    onChange={(e) => setFormState((s) => ({ ...s, phone: e.target.value }))}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Email (Optional)</label>
                  <input
                    type="email"
                    placeholder="patient@email.com"
                    value={formState.email}
                    onChange={(e) => setFormState((s) => ({ ...s, email: e.target.value }))}
                    className={inputCls}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold mb-1">Age</label>
                    <input
                      type="text"
                      placeholder="e.g. 28"
                      value={formState.age}
                      onChange={(e) => setFormState((s) => ({ ...s, age: e.target.value }))}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Sex</label>
                    <select
                      value={formState.gender}
                      onChange={(e) => setFormState((s) => ({ ...s, gender: e.target.value }))}
                      className={inputCls}
                    >
                      <option value="">Select</option>
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Parent / Guardian</label>
                  <input
                    type="text"
                    placeholder="Father / Mother / Guardian"
                    value={formState.parentName}
                    onChange={(e) => setFormState((s) => ({ ...s, parentName: e.target.value }))}
                    className={inputCls}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1">Address</label>
                  <input
                    type="text"
                    placeholder="City / Locality"
                    value={formState.address}
                    onChange={(e) => setFormState((s) => ({ ...s, address: e.target.value }))}
                    className={inputCls}
                  />
                </div>

                <div>
                  <label className="block font-semibold mb-1">Consultant Doctor</label>
                  <input
                    list="vkare-sheet-doctors-list"
                    placeholder="Select or enter doctor"
                    value={formState.consultantDoctor}
                    onChange={(e) => {
                      const val = e.target.value;
                      const matched = doctors.find((d) => d.name === val);
                      setFormState((s) => ({
                        ...s,
                        consultantDoctor: val,
                        department: matched?.department || s.department,
                      }));
                    }}
                    className={inputCls}
                  />
                  <datalist id="vkare-sheet-doctors-list">
                    {doctors.map((d) => (
                      <option key={d.id} value={d.name} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block font-semibold mb-1">Department / Service</label>
                  <input
                    list="vkare-sheet-services-list"
                    placeholder="Select or enter department"
                    value={formState.department}
                    onChange={(e) => setFormState((s) => ({ ...s, department: e.target.value }))}
                    className={inputCls}
                  />
                  <datalist id="vkare-sheet-services-list">
                    {services.map((svc) => (
                      <option key={svc.id} value={svc.title} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block font-semibold mb-1">Last Visit Date</label>
                  <input
                    type="date"
                    value={formState.lastVisitDate}
                    onChange={(e) => setFormState((s) => ({ ...s, lastVisitDate: e.target.value }))}
                    className={inputCls}
                  />
                </div>

                <div className="sm:col-span-2">
                  <ReferenceByField
                    value={formState.reference}
                    onChange={(reference) => setFormState((s) => ({ ...s, reference }))}
                    compact
                    idPrefix="sheet"
                  />
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-[#E4EDE5]/50 border border-[#315C49]/20 space-y-3">
                <div className="flex items-center gap-2 font-bold text-[#315C49]">
                  <CalendarClock className="w-4 h-4" />
                  <span>Next Appointment &amp; WhatsApp Reminder</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Next Appointment Date</label>
                    <input
                      type="date"
                      value={formState.nextAppointmentDate}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, nextAppointmentDate: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-[#315C49]/30 bg-white text-xs text-[#102E28] focus:outline-none focus:border-[#315C49]"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Time Slot (Optional)</label>
                    <input
                      list="vkare-sheet-slots-list"
                      placeholder="e.g. 10:00 AM - 11:00 AM"
                      value={formState.nextAppointmentTime}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, nextAppointmentTime: e.target.value }))
                      }
                      className="w-full px-3 py-2 rounded-xl border border-[#315C49]/30 bg-white text-xs text-[#102E28] focus:outline-none focus:border-[#315C49]"
                    />
                    <datalist id="vkare-sheet-slots-list">
                      {SHEET_TIME_SLOT_OPTIONS.map((slot) => (
                        <option key={slot} value={slot} />
                      ))}
                    </datalist>
                  </div>
                </div>
                <label className="flex items-center gap-2 cursor-pointer select-none pt-1">
                  <input
                    type="checkbox"
                    checked={formState.reminderEnabled}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, reminderEnabled: e.target.checked }))
                    }
                    className="w-4 h-4 accent-[#315C49] rounded"
                  />
                  <span className="font-medium text-[#102E28]">
                    Prepare WhatsApp reminder for the appointment day (and auto-send if API connected)
                  </span>
                </label>
              </div>

              <div>
                <label className="block font-semibold mb-1">Clinical / Follow-up Notes</label>
                <textarea
                  rows={2}
                  placeholder="Optional notes, medication follow-up, session remarks..."
                  value={formState.notes}
                  onChange={(e) => setFormState((s) => ({ ...s, notes: e.target.value }))}
                  className={inputCls}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E4EDE5]">
                <button
                  type="button"
                  onClick={() => setShowEntryModal(false)}
                  className="px-4 py-2 rounded-xl border border-[#E4EDE5] bg-[#F7F7F1] text-[#102E28] font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingForm}
                  className="px-5 py-2 rounded-xl bg-[#315C49] hover:bg-[#204033] text-white font-bold shadow-xs cursor-pointer disabled:opacity-60"
                >
                  {isSavingForm
                    ? "Saving..."
                    : editingEntry
                    ? "Save Changes"
                    : "Save to Patient Sheet"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Edit Next Appointment Modal */}
      {quickEditEntry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-[#E4EDE5] relative">
            <button
              type="button"
              onClick={() => setQuickEditEntry(null)}
              className="absolute top-4 right-4 p-1.5 rounded-full text-[#102E28]/60 hover:text-[#102E28] cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <h3 className="font-serif font-bold text-lg text-[#102E28]">
              Next Appointment
            </h3>
            <p className="text-xs text-[#102E28]/65 mt-0.5 mb-4">
              <strong>{quickEditEntry.patientName}</strong> • {quickEditEntry.phone}
            </p>

            <form onSubmit={(e) => void handleSaveQuickNextAppt(e, false)} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold mb-1">Next Appointment Date</label>
                <input
                  type="date"
                  value={quickDate}
                  onChange={(e) => setQuickDate(e.target.value)}
                  className={inputCls}
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">Time Slot (Optional)</label>
                <input
                  list="vkare-quick-slots-list"
                  placeholder="e.g. 11:00 AM - 12:00 PM"
                  value={quickTime}
                  onChange={(e) => setQuickTime(e.target.value)}
                  className={inputCls}
                />
                <datalist id="vkare-quick-slots-list">
                  {SHEET_TIME_SLOT_OPTIONS.map((slot) => (
                    <option key={slot} value={slot} />
                  ))}
                </datalist>
              </div>

              <label className="flex items-center gap-2 cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={quickReminderEnabled}
                  onChange={(e) => setQuickReminderEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#315C49] rounded"
                />
                <span className="font-medium text-[#102E28]">
                  Show in Ready WhatsApp Messages on appointment day
                </span>
              </label>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[#E4EDE5]">
                {quickEditEntry.nextAppointmentDate ? (
                  <button
                    type="button"
                    disabled={isSavingQuick}
                    onClick={(e) => void handleSaveQuickNextAppt(e, true)}
                    className="px-3 py-2 rounded-xl text-red-700 bg-red-50 hover:bg-red-100 font-semibold cursor-pointer"
                  >
                    Clear Date
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setQuickEditEntry(null)}
                    className="px-3.5 py-2 rounded-xl border border-[#E4EDE5] bg-[#F7F7F1] text-[#102E28] font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingQuick}
                    className="px-4 py-2 rounded-xl bg-[#315C49] hover:bg-[#204033] text-white font-bold cursor-pointer disabled:opacity-60"
                  >
                    {isSavingQuick ? "Saving..." : "Save Date"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
