import React, { useState, useEffect } from "react";
import {
  Calendar as CalendarIcon,
  Phone,
  Mail,
  User,
  Users,
  ShieldCheck,
  CheckCircle2,
  Clock,
  MapPin,
  Send,
  MessageSquare,
  X,
  Search,
  UserPlus,
  History,
  AlertCircle,
  BadgeCheck,
} from "lucide-react";
import { CLINIC_INFO } from "../data/clinicData";
import { useDynamicData } from "../hooks/useDynamicData";
import { AppointmentData } from "../types";
import {
  getNextApptRef,
  getOrRegisterPatientId,
  getRememberedPatients,
  saveRememberedPatient,
  removeRememberedPatient,
  normalizePatientIdInput,
  normalizeTenDigitPhone,
  type RememberedPatientProfile,
} from "../services/appointmentService";
import { apiJson, ApiError } from "../services/clinicApi";
import { ReferenceByField } from "./ReferenceByField";

interface AppointmentSectionProps {
  preselectedDoctor?: string;
  preselectedService?: string;
  preselectSeq?: number;
  requestedPatientId?: string;
  requestedPatientSeq?: number;
  onSuccess: (
    data: AppointmentData,
    refId: string,
    patientId?: string,
    autoNotifiedTargets?: string[]
  ) => void;
}

interface MatchedPatientInfo {
  patientId: string;
  patientName: string;
  visitCount: number;
  nextVisitNumber: number;
  lastVisit?: string;
  lastTimeSlot?: string;
  recentAppointments?: Array<{
    refId?: string;
    date: string;
    timeSlot: string;
    doctor: string;
    status: string;
    visitNumber?: number;
  }>;
}

export const AppointmentSection: React.FC<AppointmentSectionProps> = ({
  preselectedDoctor,
  preselectedService,
  preselectSeq,
  requestedPatientId,
  requestedPatientSeq,
  onSuccess,
}) => {
  const { doctors, services } = useDynamicData();
  const defaultDoctor = doctors[0]?.name || "Dr. Keerthi Sundar";
  const defaultDepartment = services[0]?.title || "Psychological Assessment";

  const [patientMode, setPatientMode] = useState<"new" | "returning">("new");
  const [rememberedPatients, setRememberedPatients] = useState<RememberedPatientProfile[]>(() =>
    getRememberedPatients()
  );
  const [matchedProfile, setMatchedProfile] = useState<MatchedPatientInfo | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [submitError, setSubmitError] = useState("");

  const [formData, setFormData] = useState<AppointmentData>({
    patientId: "",
    patientName: "",
    age: "",
    gender: "",
    parentName: "",
    phone: "",
    address: "",
    reference: "",
    department: defaultDepartment,
    doctor: preselectedDoctor || defaultDoctor,
    date: "",
    timeSlot: "Morning: 10:00 AM – 10:45 AM (30-45 mins)",
    consultationType: "In-Person (Clinic Visit)",
    message: "",
  });

  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<{ [key: string]: string }>({});
  const [successNotice, setSuccessNotice] = useState<{
    refId: string;
    patientId: string;
    patientName: string;
    visitNumber: number;
  } | null>(null);

  useEffect(() => {
    if (preselectedDoctor) {
      const matchedDoc = doctors.find((d) => d.name === preselectedDoctor);
      setFormData((prev) => ({
        ...prev,
        doctor: preselectedDoctor,
        department: matchedDoc?.department || prev.department,
      }));
    }
  }, [preselectedDoctor, preselectSeq, doctors]);

  useEffect(() => {
    if (preselectedService) {
      setFormData((prev) => ({
        ...prev,
        department: preselectedService,
      }));
    }
  }, [preselectedService, preselectSeq]);

  // Keep default doctor/department synced if server list loads before user picks
  useEffect(() => {
    setFormData((prev) => ({
      ...prev,
      doctor:
        prev.doctor && doctors.some((d) => d.name === prev.doctor)
          ? prev.doctor
          : doctors[0]?.name || prev.doctor,
      department:
        prev.department || services[0]?.title || "Psychological Assessment",
    }));
  }, [doctors, services]);

  const applyRememberedProfile = (profile: RememberedPatientProfile) => {
    setPatientMode("returning");
    setLookupError("");
    setSubmitError("");
    setErrors({});
    setFormData((prev) => ({
      ...prev,
      patientId: profile.patientId,
      patientName: profile.patientName,
      parentName: profile.fatherName,
      age: profile.age,
      gender: profile.gender || "",
      phone: normalizeTenDigitPhone(profile.phone) || profile.phone,
      address: profile.address || "",
      reference: profile.reference || "",
      doctor:
        profile.doctor && doctors.some((d) => d.name === profile.doctor)
          ? profile.doctor
          : prev.doctor,
      department: profile.department || prev.department,
      date: "",
      message: "",
    }));
    setMatchedProfile({
      patientId: profile.patientId,
      patientName: profile.patientName,
      visitCount: profile.visitCount,
      nextVisitNumber: profile.visitCount + 1,
      lastVisit: profile.lastDate,
      lastTimeSlot: profile.lastTimeSlot,
    });
  };

  // Triggered when clicking "Book 2nd+ Appointment" from BookingSuccessModal
  useEffect(() => {
    if (!requestedPatientId) return;
    const pid = normalizePatientIdInput(requestedPatientId);
    const saved = getRememberedPatients();
    setRememberedPatients(saved);
    const found = saved.find((p) => p.patientId === pid);
    if (found) {
      applyRememberedProfile(found);
    } else {
      setPatientMode("returning");
      setFormData((prev) => ({ ...prev, patientId: pid, date: "" }));
    }
  }, [requestedPatientId, requestedPatientSeq]);

  // Set min date to tomorrow in local clinic timezone
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const minDateString = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) => {
    const { name, value } = e.target;
    let nextVal = value;
    if (name === "phone") {
      const digits = value.replace(/[^0-9]/g, "");
      nextVal = digits.length > 10 && digits.startsWith("91") ? digits.slice(-10) : digits.slice(0, 10);
    } else if (name === "patientId") {
      nextVal = value.toUpperCase().replace(/\s+/g, "");
      setLookupError("");
      if (matchedProfile && normalizePatientIdInput(nextVal) !== matchedProfile.patientId) {
        setMatchedProfile(null);
      }
    }
    setFormData((prev) => ({ ...prev, [name]: nextVal }));
    setSubmitError("");
    if (errors[name]) {
      setErrors((prev) => ({ ...prev, [name]: "" }));
    }
  };

  const handleLookupPatientById = async () => {
    const pid = normalizePatientIdInput(formData.patientId);
    if (!pid) {
      setLookupError("Please enter your Patient ID (e.g. VK-P001).");
      return;
    }

    setLookupError("");
    setSubmitError("");

    // First check remembered patients on this device for instant offline-safe fill
    const phone10 = normalizeTenDigitPhone(formData.phone);
    const localMatch = rememberedPatients.find((p) => p.patientId === pid);
    if (localMatch && (!phone10 || normalizeTenDigitPhone(localMatch.phone) === phone10)) {
      applyRememberedProfile(localMatch);
      // If we have a 10-digit phone, also silently refresh visit count from live server
      const verifyPhone = phone10 || normalizeTenDigitPhone(localMatch.phone);
      if (verifyPhone.length === 10) {
        setLookupLoading(true);
        try {
          const res = await apiJson<{
            ok: boolean;
            patient: {
              patientId: string;
              patientName: string;
              fatherName: string;
              age: string;
              gender: string;
              address: string;
              phone: string;
              reference: string;
              doctor: string;
              department: string;
              visitCount: number;
              nextVisitNumber: number;
              lastVisit: string;
              lastTimeSlot: string;
              recentAppointments?: MatchedPatientInfo["recentAppointments"];
            };
          }>(
            `/api/appointments?action=verify_patient&patientId=${encodeURIComponent(pid)}&phone=${encodeURIComponent(verifyPhone)}`
          );
          if (res?.ok && res.patient) {
            const p = res.patient;
            const refreshed = saveRememberedPatient({
              patientId: p.patientId,
              patientName: p.patientName,
              fatherName: p.fatherName,
              age: p.age,
              gender: p.gender,
              phone: p.phone,
              address: p.address,
              reference: p.reference,
              doctor: p.doctor,
              department: p.department,
              visitCount: p.visitCount,
              lastDate: p.lastVisit,
              lastTimeSlot: p.lastTimeSlot,
            });
            setRememberedPatients(refreshed);
            setFormData((prev) => ({
              ...prev,
              patientId: p.patientId,
              patientName: p.patientName || prev.patientName,
              parentName: p.fatherName || prev.parentName,
              age: p.age || prev.age,
              gender: p.gender || prev.gender,
              phone: p.phone || prev.phone,
              address: p.address || prev.address,
              reference: p.reference || prev.reference,
              doctor: p.doctor && doctors.some((d) => d.name === p.doctor) ? p.doctor : prev.doctor,
              department: p.department || prev.department,
            }));
            setMatchedProfile({
              patientId: p.patientId,
              patientName: p.patientName,
              visitCount: p.visitCount,
              nextVisitNumber: p.nextVisitNumber,
              lastVisit: p.lastVisit,
              lastTimeSlot: p.lastTimeSlot,
              recentAppointments: p.recentAppointments,
            });
          }
        } catch {
          // Keep locally remembered match if offline
        } finally {
          setLookupLoading(false);
        }
      }
      return;
    }

    // Server verification requires exact Patient ID + 10-digit registered mobile number
    if (phone10.length !== 10) {
      setLookupError("Enter your registered 10-digit phone number to verify & auto-fill this Patient ID.");
      return;
    }

    setLookupLoading(true);
    try {
      const res = await apiJson<{
        ok: boolean;
        patient: {
          patientId: string;
          patientName: string;
          fatherName: string;
          age: string;
          gender: string;
          address: string;
          phone: string;
          reference: string;
          doctor: string;
          department: string;
          visitCount: number;
          nextVisitNumber: number;
          lastVisit: string;
          lastTimeSlot: string;
          recentAppointments?: MatchedPatientInfo["recentAppointments"];
        };
      }>(
        `/api/appointments?action=verify_patient&patientId=${encodeURIComponent(pid)}&phone=${encodeURIComponent(phone10)}`
      );
      if (res?.ok && res.patient) {
        const p = res.patient;
        const refreshed = saveRememberedPatient({
          patientId: p.patientId,
          patientName: p.patientName,
          fatherName: p.fatherName,
          age: p.age,
          gender: p.gender,
          phone: p.phone,
          address: p.address,
          reference: p.reference,
          doctor: p.doctor,
          department: p.department,
          visitCount: p.visitCount,
          lastDate: p.lastVisit,
          lastTimeSlot: p.lastTimeSlot,
        });
        setRememberedPatients(refreshed);
        setFormData((prev) => ({
          ...prev,
          patientId: p.patientId,
          patientName: p.patientName || prev.patientName,
          parentName: p.fatherName || prev.parentName,
          age: p.age || prev.age,
          gender: p.gender || prev.gender,
          phone: p.phone || prev.phone,
          address: p.address || prev.address,
          reference: p.reference || prev.reference,
          doctor: p.doctor && doctors.some((d) => d.name === p.doctor) ? p.doctor : prev.doctor,
          department: p.department || prev.department,
        }));
        setMatchedProfile({
          patientId: p.patientId,
          patientName: p.patientName,
          visitCount: p.visitCount,
          nextVisitNumber: p.nextVisitNumber,
          lastVisit: p.lastVisit,
          lastTimeSlot: p.lastTimeSlot,
          recentAppointments: p.recentAppointments,
        });
        setErrors({});
      }
    } catch (err: any) {
      setMatchedProfile(null);
      setLookupError(
        err?.message || "No matching patient record found for that Patient ID and mobile number."
      );
    } finally {
      setLookupLoading(false);
    }
  };

  const handleForgetRemembered = (patientId: string) => {
    const updated = removeRememberedPatient(patientId);
    setRememberedPatients(updated);
    if (matchedProfile?.patientId === normalizePatientIdInput(patientId)) {
      setMatchedProfile(null);
      setFormData((prev) => ({ ...prev, patientId: "" }));
    }
  };

  const handleSwitchMode = (mode: "new" | "returning") => {
    setPatientMode(mode);
    setLookupError("");
    setSubmitError("");
    if (mode === "new") {
      setMatchedProfile(null);
      setFormData((prev) => ({ ...prev, patientId: "" }));
      setErrors((prev) => ({ ...prev, patientId: "" }));
    }
  };

  const validate = () => {
    const newErrors: { [key: string]: string } = {};
    if (patientMode === "returning" && !normalizePatientIdInput(formData.patientId)) {
      newErrors.patientId = "Please enter your Patient ID (e.g. VK-P001)";
    }
    if (!formData.patientName.trim()) {
      newErrors.patientName = "Patient name is required";
    }
    if (!(formData.parentName || "").trim()) {
      newErrors.parentName = "Father name is required";
    }
    const ageStr = String(formData.age || "").trim();
    const ageNum = Number(ageStr);
    if (!ageStr) {
      newErrors.age = "Age is required";
    } else if (!Number.isFinite(ageNum) || ageNum < 1 || ageNum > 120) {
      newErrors.age = "Please enter a valid age (1–120 years)";
    }
    if (!formData.phone.trim()) {
      newErrors.phone = "Phone number is required";
    } else if (!/^[0-9]{10}$/.test(normalizeTenDigitPhone(formData.phone))) {
      newErrors.phone = "Please enter a valid 10-digit mobile number";
    }
    if (!formData.date) {
      newErrors.date = "Please select a preferred date";
    }
    return newErrors;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const newErrors = validate();
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      return;
    }

    setLoading(true);
    setSuccessNotice(null);
    setSubmitError("");

    const requestedPid =
      patientMode === "returning" ? normalizePatientIdInput(formData.patientId) : "";
    const fatherClean = (formData.parentName || "").trim();
    const addressClean = (formData.address || "").trim();
    const submittedData: AppointmentData = {
      ...formData,
      patientId: requestedPid || undefined,
      patientName: formData.patientName.trim(),
      parentName: fatherClean,
      father: fatherClean,
      age: String(formData.age || "").trim(),
      phone: normalizeTenDigitPhone(formData.phone),
      address: addressClean,
    };

    let refId = "";
    let patientId = "";
    let visitNumber = 1;
    let record: any = null;
    let autoNotifiedTargets: string[] = [];

    try {
      const res = await apiJson<{
        ok: boolean;
        refId: string;
        patientId: string;
        visitNumber?: number;
        appointment: any;
        notificationDispatch?: {
          channels?: Array<{ target?: string; status?: string }>;
        };
      }>("/api/appointments", {
        method: "POST",
        body: JSON.stringify(submittedData),
      });
      refId = res.refId;
      patientId = res.patientId;
      visitNumber = Number(res.visitNumber || res.appointment?.visitNumber || 1);
      record = res.appointment;
      const sentChannels = (res.notificationDispatch?.channels || []).filter(
        (c) => c.status === "sent" && c.target
      );
      autoNotifiedTargets = Array.from(
        new Set(sentChannels.map((c) => String(c.target)))
      );
    } catch (err: any) {
      // Do NOT silently swallow 4xx validation or Patient ID mismatch errors
      if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
        setLoading(false);
        setSubmitError(err.message);
        if (/patient id/i.test(err.message)) {
          setErrors((prev) => ({ ...prev, patientId: err.message }));
        }
        return;
      }

      const localRef = getNextApptRef(submittedData.date);
      refId = localRef.refId;
      patientId = getOrRegisterPatientId(submittedData.patientName, submittedData.phone, {
        patientId: requestedPid || undefined,
        address: submittedData.address,
        service: submittedData.department,
        date: submittedData.date,
        message: submittedData.message,
        age: submittedData.age,
        gender: submittedData.gender,
        parentName: submittedData.parentName,
        father: submittedData.father,
        reference: submittedData.reference,
        register: false,
      });
      try {
        const existingLocal = JSON.parse(localStorage.getItem("vkare_appointments") || "[]");
        const priorCount = Array.isArray(existingLocal)
          ? existingLocal.filter(
              (a: any) =>
                normalizePatientIdInput(a?.patientId) === normalizePatientIdInput(patientId) &&
                a?.status !== "Cancelled"
            ).length
          : 0;
        visitNumber = Math.max(priorCount + 1, matchedProfile ? matchedProfile.nextVisitNumber : 1);
      } catch {
        visitNumber = matchedProfile ? matchedProfile.nextVisitNumber : 1;
      }
      record = {
        ...submittedData,
        id: refId,
        refId,
        patientId,
        visitNumber,
        createdAt: new Date().toISOString(),
        status: "Pending",
      };
    }

    try {
      const existing = JSON.parse(localStorage.getItem("vkare_appointments") || "[]");
      const filtered = Array.isArray(existing)
        ? existing.filter((a: any) => a.id !== record.id)
        : [];
      localStorage.setItem("vkare_appointments", JSON.stringify([record, ...filtered]));
    } catch {
      // ignore local cache failures
    }

    // Remember this Patient ID and details on this device for easy future 2nd+ bookings
    const updatedRemembered = saveRememberedPatient({
      patientId,
      patientName: submittedData.patientName,
      fatherName: fatherClean,
      age: String(submittedData.age || ""),
      gender: submittedData.gender || "",
      phone: submittedData.phone,
      address: addressClean,
      reference: submittedData.reference || "",
      doctor: submittedData.doctor,
      department: submittedData.department,
      visitCount: visitNumber,
      lastDate: submittedData.date,
      lastTimeSlot: submittedData.timeSlot,
    });
    setRememberedPatients(updatedRemembered);

    window.dispatchEvent(new CustomEvent("vkare_appointment_booked", { detail: record }));
    window.dispatchEvent(new CustomEvent("vkare_appointments_updated"));
    window.dispatchEvent(new StorageEvent("storage", { key: "vkare_appointments" }));

    setLoading(false);
    setSuccessNotice({ refId, patientId, patientName: submittedData.patientName, visitNumber });
    onSuccess(
      { ...submittedData, patientId, visitNumber },
      refId,
      patientId,
      autoNotifiedTargets
    );
    setPatientMode("new");
    setMatchedProfile(null);
    setLookupError("");
    setFormData({
      patientId: "",
      patientName: "",
      age: "",
      gender: "",
      parentName: "",
      phone: "",
      address: "",
      reference: "",
      department: defaultDepartment,
      doctor: defaultDoctor,
      date: "",
      timeSlot: "Morning: 10:00 AM – 10:45 AM (30-45 mins)",
      consultationType: "In-Person (Clinic Visit)",
      message: "",
    });
  };

  const handleBookAnotherForPatient = (patientId: string) => {
    const pid = normalizePatientIdInput(patientId);
    const saved = getRememberedPatients();
    setRememberedPatients(saved);
    const profile = saved.find((p) => p.patientId === pid);
    if (profile) {
      applyRememberedProfile(profile);
    } else {
      setPatientMode("returning");
      setFormData((prev) => ({ ...prev, patientId: pid, date: "" }));
    }
    setSuccessNotice(null);
  };

  return (
    <section id="contact" className="py-16 sm:py-20 lg:py-28 bg-[#EAF5FC]/50 scroll-mt-20 overflow-x-clip">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-14 items-start">
          {/* LEFT: Appointment Form */}
          <div className="lg:col-span-7 bg-white rounded-3xl p-5 sm:p-8 lg:p-10 border border-[#D9EAF5] shadow-card-hover min-w-0 w-full">
            {/* Header */}
            <div className="mb-6">
              <span className="text-xs font-bold tracking-widest text-[#087F8C] uppercase block mb-1.5">
                Schedule Your Consultation
              </span>
              <h2 className="font-serif text-3xl sm:text-4xl font-bold text-[#123B66] tracking-tight">
                Book an Appointment
              </h2>
              <p className="text-sm text-[#26384A]/75 mt-2">
                Choose your specialist, date, and preferred time slot. Our reception desk will
                confirm your consultation via Phone or WhatsApp.
              </p>
            </div>

            {/* Attractive Teal Appointment Banner (Duration Highlight) */}
            <div className="bg-gradient-to-r from-[#087F8C] to-[#2878B9] text-white p-4 sm:p-5 rounded-2xl mb-6 shadow-sm flex items-start gap-3.5">
              <div className="w-9 h-9 rounded-xl bg-white/20 backdrop-blur-sm flex items-center justify-center flex-shrink-0 mt-0.5 border border-white/30">
                <Clock className="w-5 h-5 text-white" />
              </div>
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#B8E3DF] block">
                  Clinical Session Standard
                </span>
                <h3 className="font-serif font-bold text-base text-white">
                  Time Range: 30 – 45 Minutes per Session
                </h3>
                <p className="text-xs text-white/90 mt-0.5 leading-relaxed">
                  Every consultation is allocated an unhurried 30 to 45-minute window for thorough evaluation, compassionate discussion, and tailored therapeutic guidance.
                </p>
              </div>
            </div>

            {/* Inline Success Feedback Banner */}
            {successNotice && (
              <div
                role="status"
                className="mb-6 p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-start justify-between gap-3 animate-fadeIn"
              >
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
                  <div className="text-xs space-y-1.5">
                    <p className="font-bold text-emerald-950">
                      Appointment Request Submitted for {successNotice.patientName}!{" "}
                      <span className="inline-block bg-emerald-200/80 text-emerald-950 px-1.5 py-0.5 rounded font-mono text-[10px]">
                        Visit #{successNotice.visitNumber}
                      </span>
                    </p>
                    <p className="text-emerald-800">
                      Reference: <span className="font-mono font-bold">{successNotice.refId}</span> • Patient ID:{" "}
                      <span className="font-mono font-bold">{successNotice.patientId}</span> (saved on this device for future 2nd+ appointments).
                    </p>
                    <button
                      type="button"
                      onClick={() => handleBookAnotherForPatient(successNotice.patientId)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-[11px] transition-colors cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Book Visit #{successNotice.visitNumber + 1} with {successNotice.patientId}</span>
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSuccessNotice(null)}
                  aria-label="Dismiss booking confirmation banner"
                  className="p-1 text-emerald-700 hover:text-emerald-950 cursor-pointer flex-shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Patient Type Switch: New Patient vs Returning Patient (Patient ID) */}
            <div className="mb-5">
              <div
                role="tablist"
                aria-label="Patient Booking Type"
                className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-1.5 rounded-2xl bg-[#EAF5FC]/70 border border-[#D9EAF5]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={patientMode === "new"}
                  onClick={() => handleSwitchMode("new")}
                  className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    patientMode === "new"
                      ? "bg-[#123B66] text-white shadow-xs"
                      : "text-[#123B66] hover:bg-white/70"
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>New Patient</span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={patientMode === "returning"}
                  onClick={() => handleSwitchMode("returning")}
                  className={`py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                    patientMode === "returning"
                      ? "bg-[#087F8C] text-white shadow-xs"
                      : "text-[#087F8C] hover:bg-white/70"
                  }`}
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Returning / 2nd+ Appt (Patient ID)</span>
                  {rememberedPatients.length > 0 && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                        patientMode === "returning"
                          ? "bg-white/25 text-white"
                          : "bg-[#087F8C] text-white"
                      }`}
                    >
                      {rememberedPatients.length}
                    </span>
                  )}
                </button>
              </div>

              {/* Remembered Patient ID Quick Chips when in New Patient mode */}
              {patientMode === "new" && rememberedPatients.length > 0 && (
                <div className="mt-3 p-3 rounded-2xl bg-[#E9F6F3] border border-[#B8E3DF] space-y-2">
                  <div className="text-[11px] font-bold text-[#087F8C] flex items-center gap-1.5">
                    <BadgeCheck className="w-3.5 h-3.5 flex-shrink-0" />
                    <span>Remembered Patient ID on this device — tap to book 2nd+ appointment:</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {rememberedPatients.map((p) => (
                      <div
                        key={p.patientId}
                        className="inline-flex items-center rounded-full bg-white border border-[#B8E3DF] shadow-2xs overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => applyRememberedProfile(p)}
                          className="pl-3 pr-2 py-1.5 text-[11px] font-semibold text-[#123B66] hover:bg-[#EAF5FC] transition-colors cursor-pointer flex items-center gap-1.5"
                        >
                          <span className="font-mono font-bold text-[#087F8C]">{p.patientId}</span>
                          <span>• {p.patientName}</span>
                          <span className="text-[10px] text-[#087F8C] font-bold bg-[#E9F6F3] px-1.5 py-0.5 rounded-full">
                            Book Visit #{p.visitCount + 1}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleForgetRemembered(p.patientId)}
                          aria-label={`Remove remembered patient ${p.patientId}`}
                          className="pr-2.5 pl-1 py-1.5 text-[#26384A]/40 hover:text-red-500 cursor-pointer"
                          title="Remove from remembered IDs"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Returning Patient Lookup Panel */}
              {patientMode === "returning" && (
                <div className="mt-3 p-4 rounded-2xl bg-[#E9F6F3]/80 border border-[#087F8C]/30 space-y-3 animate-fadeIn">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#087F8C] block">
                        Book 2nd or Above Appointment by Patient ID
                      </span>
                      <p className="text-xs text-[#26384A]/75 mt-0.5">
                        Enter your Patient ID (and your registered phone number below) to auto-fill and link this appointment to the same patient record.
                      </p>
                    </div>
                  </div>

                  {rememberedPatients.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {rememberedPatients.map((p) => (
                        <button
                          key={p.patientId}
                          type="button"
                          onClick={() => applyRememberedProfile(p)}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer ${
                            normalizePatientIdInput(formData.patientId) === p.patientId
                              ? "bg-[#087F8C] text-white border-[#087F8C]"
                              : "bg-white text-[#123B66] border-[#B8E3DF] hover:bg-[#EAF5FC]"
                          }`}
                        >
                          {p.patientId} — {p.patientName} ({p.visitCount} visit{p.visitCount === 1 ? "" : "s"})
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-start">
                    <div className="sm:col-span-5">
                      <label htmlFor="appt-patientId" className="block text-[10px] font-bold text-[#123B66] uppercase tracking-wider mb-1">
                        Patient ID <span className="text-red-500">*</span>
                      </label>
                      <input
                        id="appt-patientId"
                        type="text"
                        name="patientId"
                        value={formData.patientId || ""}
                        onChange={handleInputChange}
                        placeholder="e.g. VK-P001"
                        className={`w-full px-3.5 py-2.5 rounded-xl border font-mono uppercase text-sm bg-white ${
                          errors.patientId ? "border-red-400" : "border-[#B8E3DF]"
                        } text-[#123B66] focus:outline-none focus:border-[#087F8C] focus:ring-1 focus:ring-[#087F8C]`}
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label htmlFor="appt-lookup-phone" className="block text-[10px] font-bold text-[#123B66] uppercase tracking-wider mb-1">
                        Registered Phone
                      </label>
                      <input
                        id="appt-lookup-phone"
                        type="tel"
                        name="phone"
                        value={formData.phone}
                        onChange={handleInputChange}
                        placeholder="10-digit mobile"
                        maxLength={16}
                        inputMode="tel"
                        className="w-full px-3.5 py-2.5 rounded-xl border border-[#B8E3DF] bg-white text-sm text-[#26384A] focus:outline-none focus:border-[#087F8C] focus:ring-1 focus:ring-[#087F8C]"
                      />
                    </div>
                    <div className="sm:col-span-3 sm:pt-5">
                      <button
                        type="button"
                        onClick={() => void handleLookupPatientById()}
                        disabled={lookupLoading}
                        className="w-full py-2.5 px-3 rounded-xl bg-[#087F8C] hover:bg-[#066570] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-70"
                      >
                        {lookupLoading ? (
                          <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        ) : (
                          <Search className="w-3.5 h-3.5" />
                        )}
                        <span>Find & Fill</span>
                      </button>
                    </div>
                  </div>

                  {errors.patientId && (
                    <p className="text-xs text-red-600 font-medium">{errors.patientId}</p>
                  )}
                  {lookupError && (
                    <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                      <span>{lookupError}</span>
                    </p>
                  )}

                  {matchedProfile && (
                    <div className="p-3 rounded-xl bg-white border border-emerald-200 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="font-bold flex flex-wrap items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                          <span>{matchedProfile.patientName}</span>
                          <span className="font-mono text-[#087F8C] bg-[#E9F6F3] px-2 py-0.5 rounded text-[11px]">
                            {matchedProfile.patientId}
                          </span>
                          <span className="bg-emerald-100 text-emerald-800 border border-emerald-300 px-2 py-0.5 rounded-full text-[10px] font-bold">
                            Adding Visit #{matchedProfile.nextVisitNumber}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#26384A]/70">
                          Previous visits: <strong>{matchedProfile.visitCount}</strong>
                          {matchedProfile.lastVisit ? ` • Last date: ${matchedProfile.lastVisit}` : ""}
                          {matchedProfile.lastTimeSlot ? ` (${matchedProfile.lastTimeSlot})` : ""}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <form onSubmit={handleSubmit} noValidate className="space-y-5">
              {/* Patient Full Name & Father Name */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label htmlFor="appt-patientName" className="block text-xs font-semibold text-[#123B66] uppercase tracking-wider mb-1.5">
                    Patient Full Name <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[#2878B9]">
                      <User className="w-4 h-4" />
                    </div>
                    <input
                      id="appt-patientName"
                      type="text"
                      name="patientName"
                      value={formData.patientName}
                      onChange={handleInputChange}
                      placeholder="Enter patient's full name"
                      className={`w-full pl-10 pr-4 py-3 rounded-xl border ${
                        errors.patientName ? "border-red-400 bg-red-50/20" : "border-[#D9EAF5] bg-[#EAF5FC]/20"
                      } text-sm text-[#26384A] placeholder-[#26384A]/40 focus:outline-none focus:border-[#2878B9] focus:ring-1 focus:ring-[#2878B9] transition-all`}
                    />
                  </div>
                  {errors.patientName && (
                    <p className="text-xs text-red-500 mt-1">{errors.patientName}</p>
                  )}
                </div>

                <div className="min-w-0">
                  <label htmlFor="appt-parentName" className="block text-xs font-semibold text-[#123B66] uppercase tracking-wider mb-1.5">
                    Father Name <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[#2878B9]">
                      <Users className="w-4 h-4" />
                    </div>
                    <input
                      id="appt-parentName"
                      type="text"
                      name="parentName"
                      value={formData.parentName || ""}
                      onChange={handleInputChange}
                      placeholder="Enter father's full name"
                      className={`w-full pl-10 pr-4 py-3 rounded-xl border ${
                        errors.parentName ? "border-red-400 bg-red-50/20" : "border-[#D9EAF5] bg-[#EAF5FC]/20"
                      } text-sm text-[#26384A] placeholder-[#26384A]/40 focus:outline-none focus:border-[#2878B9] focus:ring-1 focus:ring-[#2878B9] transition-all`}
                    />
                  </div>
                  {errors.parentName && (
                    <p className="text-xs text-red-500 mt-1">{errors.parentName}</p>
                  )}
                </div>
              </div>

              {/* Age & Gender */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label htmlFor="appt-age" className="block text-xs font-semibold text-[#123B66] uppercase tracking-wider mb-1.5">
                    Age <span className="text-[10px] text-[#26384A]/50 lowercase">(years)</span> <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="appt-age"
                    type="number"
                    name="age"
                    min="1"
                    max="120"
                    value={formData.age || ""}
                    onChange={handleInputChange}
                    placeholder="Age in years"
                    className={`w-full px-4 py-3 rounded-xl border ${
                      errors.age ? "border-red-400 bg-red-50/20" : "border-[#D9EAF5] bg-[#EAF5FC]/20"
                    } text-sm text-[#26384A] placeholder-[#26384A]/40 focus:outline-none focus:border-[#2878B9] focus:ring-1 focus:ring-[#2878B9] transition-all`}
                  />
                  {errors.age && (
                    <p className="text-xs text-red-500 mt-1">{errors.age}</p>
                  )}
                </div>

                <div className="min-w-0">
                  <label htmlFor="appt-gender" className="block text-xs font-semibold text-[#123B66] uppercase tracking-wider mb-1.5">
                    Gender
                  </label>
                  <select
                    id="appt-gender"
                    name="gender"
                    value={formData.gender || ""}
                    onChange={handleInputChange}
                    className="w-full px-4 py-3 rounded-xl border border-[#D9EAF5] bg-[#EAF5FC]/20 text-sm text-[#26384A] focus:outline-none focus:border-[#2878B9] focus:ring-1 focus:ring-[#2878B9] transition-all"
                  >
                    <option value="">Select Gender</option>
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    <option value="Other">Other / Prefer not to say</option>
                  </select>
                </div>
              </div>

              {/* Phone & Address Row (Address replaces Email) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label htmlFor="appt-phone" className="block text-xs font-semibold text-[#123B66] uppercase tracking-wider mb-1.5">
                    Phone Number <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[#2878B9]">
                      <Phone className="w-4 h-4" />
                    </div>
                    <input
                      id="appt-phone"
                      type="tel"
                      name="phone"
                      value={formData.phone}
                      onChange={handleInputChange}
                      placeholder="10-digit mobile number"
                      maxLength={16}
                      inputMode="tel"
                      className={`w-full pl-10 pr-4 py-3 rounded-xl border ${
                        errors.phone ? "border-red-400 bg-red-50/20" : "border-[#D9EAF5] bg-[#EAF5FC]/20"
                      } text-sm text-[#26384A] placeholder-[#26384A]/40 focus:outline-none focus:border-[#2878B9] focus:ring-1 focus:ring-[#2878B9] transition-all`}
                    />
                  </div>
                  {errors.phone && <p className="text-xs text-red-500 mt-1">{errors.phone}</p>}
                </div>

                <div className="min-w-0">
                  <label htmlFor="appt-address" className="block text-xs font-semibold text-[#123B66] uppercase tracking-wider mb-1.5">
                    Address <span className="text-[10px] text-[#26384A]/40 lowercase">(optional)</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[#2878B9]">
                      <MapPin className="w-4 h-4" />
                    </div>
                    <input
                      id="appt-address"
                      type="text"
                      name="address"
                      value={formData.address || ""}
                      onChange={handleInputChange}
                      placeholder="House no., Street, Area, City"
                      className="w-full pl-10 pr-4 py-3 rounded-xl border border-[#D9EAF5] bg-[#EAF5FC]/20 text-sm text-[#26384A] placeholder-[#26384A]/40 focus:outline-none focus:border-[#2878B9] focus:ring-1 focus:ring-[#2878B9] transition-all"
                    />
                  </div>
                </div>
              </div>

              {/* Specialist & Department Selection */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label htmlFor="appt-doctor" className="block text-xs font-semibold text-[#123B66] uppercase tracking-wider mb-1.5">
                    Select Specialist
                  </label>
                  <select
                    id="appt-doctor"
                    name="doctor"
                    value={formData.doctor}
                    onChange={handleInputChange}
                    className="w-full px-4 py-3 rounded-xl border border-[#D9EAF5] bg-[#EAF5FC]/20 text-sm text-[#26384A] focus:outline-none focus:border-[#2878B9] focus:ring-1 focus:ring-[#2878B9] transition-all"
                  >
                    {doctors.map((d) => (
                      <option key={d.id} value={d.name}>
                        {d.name} ({d.department})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="min-w-0">
                  <label htmlFor="appt-department" className="block text-xs font-semibold text-[#123B66] uppercase tracking-wider mb-1.5">
                    Service / Concern
                  </label>
                  <select
                    id="appt-department"
                    name="department"
                    value={formData.department}
                    onChange={handleInputChange}
                    className="w-full px-4 py-3 rounded-xl border border-[#D9EAF5] bg-[#EAF5FC]/20 text-sm text-[#26384A] focus:outline-none focus:border-[#2878B9] focus:ring-1 focus:ring-[#2878B9] transition-all"
                  >
                    {services.map((s) => (
                      <option key={s.id} value={s.title}>
                        {s.title}
                      </option>
                    ))}
                    <option value="Psychiatry & Neuropsychiatry">Psychiatry & Neuropsychiatry</option>
                    <option value="Pediatric Care & Speech Therapy">Pediatric Care & Speech Therapy</option>
                  </select>
                </div>
              </div>

              {/* Consultation Mode */}
              <div>
                <label htmlFor="appt-mode" className="block text-xs font-semibold text-[#123B66] uppercase tracking-wider mb-1.5">
                  Consultation Mode
                </label>
                <select
                  id="appt-mode"
                  name="consultationType"
                  value={formData.consultationType}
                  onChange={handleInputChange}
                  className="w-full px-4 py-3 rounded-xl border border-[#D9EAF5] bg-[#EAF5FC]/20 text-sm text-[#26384A] focus:outline-none focus:border-[#2878B9] focus:ring-1 focus:ring-[#2878B9] transition-all"
                >
                  <option value="In-Person (Clinic Visit)">In-Person (Clinic Visit - Tumkur)</option>
                  <option value="Online (Video Consultation)">Online (Video Consultation)</option>
                </select>
              </div>

              {/* Date & Time Slot Row (with 30-45 mins explicit range) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label htmlFor="appt-date" className="block text-xs font-semibold text-[#123B66] uppercase tracking-wider mb-1.5">
                    Preferred Date <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-[#2878B9]">
                      <CalendarIcon className="w-4 h-4" />
                    </div>
                    <input
                      id="appt-date"
                      type="date"
                      name="date"
                      min={minDateString}
                      value={formData.date}
                      onChange={handleInputChange}
                      className={`w-full min-w-0 max-w-full pl-10 pr-3 py-3 rounded-xl border ${
                        errors.date ? "border-red-400 bg-red-50/20" : "border-[#D9EAF5] bg-[#EAF5FC]/20"
                      } text-sm text-[#26384A] focus:outline-none focus:border-[#2878B9] focus:ring-1 focus:ring-[#2878B9] transition-all`}
                    />
                  </div>
                  {errors.date && <p className="text-xs text-red-500 mt-1">{errors.date}</p>}
                </div>

                <div className="min-w-0">
                  <label htmlFor="appt-timeSlot" className="block text-xs font-semibold text-[#123B66] uppercase tracking-wider mb-1.5">
                    Preferred Time Slot (30–45 mins)
                  </label>
                  <select
                    id="appt-timeSlot"
                    name="timeSlot"
                    value={formData.timeSlot}
                    onChange={handleInputChange}
                    className="w-full px-4 py-3 rounded-xl border border-[#D9EAF5] bg-[#EAF5FC]/20 text-sm text-[#26384A] focus:outline-none focus:border-[#2878B9] focus:ring-1 focus:ring-[#2878B9] transition-all"
                  >
                    <option value="Morning: 10:00 AM – 10:45 AM (30-45 mins)">Morning: 10:00 AM – 10:45 AM (30–45 mins)</option>
                    <option value="Morning: 11:00 AM – 11:45 AM (30-45 mins)">Morning: 11:00 AM – 11:45 AM (30–45 mins)</option>
                    <option value="Noon: 12:00 PM – 12:45 PM (30-45 mins)">Noon: 12:00 PM – 12:45 PM (30–45 mins)</option>
                    <option value="Afternoon: 02:30 PM – 03:15 PM (30-45 mins)">Afternoon: 02:30 PM – 03:15 PM (30–45 mins)</option>
                    <option value="Afternoon: 03:30 PM – 04:15 PM (30-45 mins)">Afternoon: 03:30 PM – 04:15 PM (30–45 mins)</option>
                    <option value="Evening: 05:00 PM – 05:45 PM (30-45 mins)">Evening: 05:00 PM – 05:45 PM (30–45 mins)</option>
                    <option value="Evening: 06:00 PM – 06:45 PM (30-45 mins)">Evening: 06:00 PM – 06:45 PM (30–45 mins)</option>
                    <option value="Late Evening: 07:00 PM – 07:45 PM (30-45 mins)">Late Evening: 07:00 PM – 07:45 PM (30–45 mins)</option>
                  </select>
                </div>
              </div>

              {/* Reference By */}
              <ReferenceByField
                idPrefix="appt"
                value={formData.reference || ""}
                onChange={(val) =>
                  setFormData((prev) => ({
                    ...prev,
                    reference: val,
                  }))
                }
              />

              {/* Message (Optional) */}
              <div>
                <label htmlFor="appt-message" className="block text-xs font-semibold text-[#123B66] uppercase tracking-wider mb-1.5">
                  Brief Details / Symptoms <span className="text-[10px] text-[#26384A]/40 lowercase">(optional)</span>
                </label>
                <textarea
                  id="appt-message"
                  name="message"
                  rows={3}
                  value={formData.message}
                  onChange={handleInputChange}
                  placeholder="Share any key symptoms or questions in advance..."
                  className="w-full px-4 py-3 rounded-xl border border-[#D9EAF5] bg-[#EAF5FC]/20 text-sm text-[#26384A] placeholder-[#26384A]/40 focus:outline-none focus:border-[#2878B9] focus:ring-1 focus:ring-[#2878B9] transition-all"
                />
              </div>

              {submitError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2.5"
                >
                  <AlertCircle className="w-4 h-4 text-red-600 flex-shrink-0 mt-0.5" />
                  <span className="font-medium">{submitError}</span>
                </div>
              )}

              {/* Privacy assurance */}
              <div className="flex items-center gap-2 text-xs text-[#26384A]/70 pt-1">
                <ShieldCheck className="w-4 h-4 text-[#087F8C] flex-shrink-0" />
                <span>
                  100% Confidential. Your Patient ID is remembered for easy 2nd+ appointment scheduling.
                </span>
              </div>

              {/* Submit CTA */}
              <button
                type="submit"
                disabled={loading}
                className="w-full py-4 px-6 rounded-full bg-[#2878B9] hover:bg-[#1f5f93] text-white font-semibold text-base shadow-soft hover:shadow-card-hover transition-all duration-300 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-70"
              >
                {loading ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    <span>Confirming Appointment...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>
                      {patientMode === "returning" && matchedProfile
                        ? `Book Visit #${matchedProfile.nextVisitNumber} (${matchedProfile.patientId})`
                        : patientMode === "returning" && normalizePatientIdInput(formData.patientId)
                        ? `Book Appointment for ${normalizePatientIdInput(formData.patientId)}`
                        : "Confirm Appointment Booking"}
                    </span>
                  </>
                )}
              </button>
            </form>
          </div>

          {/* RIGHT: Direct Contact Details & Steps */}
          <div className="lg:col-span-5 space-y-6 min-w-0 w-full">
            {/* Quick Contact Card */}
            <div className="bg-white rounded-3xl p-5 sm:p-8 border border-[#D9EAF5] shadow-soft space-y-6">
              <div>
                <span className="text-xs font-bold tracking-widest text-[#087F8C] uppercase block mb-1">
                  Immediate Assistance
                </span>
                <h3 className="font-serif text-2xl font-bold text-[#123B66]">
                  Need Help Today?
                </h3>
                <p className="text-xs sm:text-sm text-[#26384A]/70 mt-1">
                  Call our clinic reception directly for priority scheduling or general enquiries.
                </p>
              </div>

              <div className="space-y-3.5 pt-2">
                <a
                  href={`tel:+91${CLINIC_INFO.phone}`}
                  className="flex items-center gap-3.5 p-3.5 rounded-2xl bg-[#EAF5FC] hover:bg-[#d8ecf8] transition-colors border border-[#D9EAF5]"
                >
                  <div className="w-10 h-10 rounded-xl bg-[#2878B9] text-white flex items-center justify-center flex-shrink-0">
                    <Phone className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#2878B9] uppercase">Direct Phone Line</div>
                    <div className="text-sm font-bold text-[#123B66]">{CLINIC_INFO.phone}</div>
                  </div>
                </a>

                <a
                  href={CLINIC_INFO.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-3.5 p-3.5 rounded-2xl bg-[#E9F6F3] hover:bg-[#d0f0eb] transition-colors border border-[#B8E3DF]"
                >
                  <div className="w-10 h-10 rounded-xl bg-[#087F8C] text-white flex items-center justify-center flex-shrink-0">
                    <MessageSquare className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#087F8C] uppercase">WhatsApp Helpdesk</div>
                    <div className="text-sm font-bold text-[#123B66]">Chat with V-KARE Team</div>
                  </div>
                </a>

                <a
                  href={`mailto:${CLINIC_INFO.email}`}
                  className="flex items-center gap-3.5 p-3.5 rounded-2xl bg-[#EAF5FC]/70 hover:bg-[#EAF5FC] transition-colors border border-[#D9EAF5]"
                >
                  <div className="w-10 h-10 rounded-xl bg-[#123B66] text-white flex items-center justify-center flex-shrink-0">
                    <Mail className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#2878B9] uppercase">Email Reception</div>
                    <div className="text-sm font-bold text-[#123B66] break-all">{CLINIC_INFO.email}</div>
                  </div>
                </a>

                <div className="flex items-start gap-3.5 p-3.5 rounded-2xl bg-[#EAF5FC]/40 border border-[#D9EAF5]">
                  <div className="w-10 h-10 rounded-xl bg-[#D9EAF5] text-[#123B66] flex items-center justify-center flex-shrink-0 mt-0.5">
                    <Clock className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#123B66] uppercase">Working Hours</div>
                    <div className="text-xs font-semibold text-[#26384A]">{CLINIC_INFO.workingHours}</div>
                    <div className="text-[11px] text-[#26384A]/60 mt-0.5">{CLINIC_INFO.sundayStatus}</div>
                  </div>
                </div>

                <div className="flex items-start gap-3.5 p-3.5 rounded-2xl bg-[#EAF5FC]/40 border border-[#D9EAF5]">
                  <div className="w-10 h-10 rounded-xl bg-[#D9EAF5] text-[#123B66] flex items-center justify-center flex-shrink-0 mt-0.5">
                    <MapPin className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-[#123B66] uppercase">Clinic Location</div>
                    <div className="text-xs font-medium text-[#26384A] leading-snug">
                      {CLINIC_INFO.address}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Steps Guide */}
            <div className="bg-[#E9F6F3] rounded-3xl p-5 sm:p-7 border border-[#B8E3DF] space-y-3">
              <h3 className="font-serif font-bold text-base text-[#123B66]">
                How Booking Works
              </h3>
              <ul className="space-y-2.5 text-xs text-[#26384A]/80">
                <li className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#087F8C] flex-shrink-0" />
                  <span>Submit the simple form with preferred date and doctor.</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#087F8C] flex-shrink-0" />
                  <span>Receive an instant booking reference code on screen.</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#087F8C] flex-shrink-0" />
                  <span>Clinic desk confirms your 30–45 min time slot via WhatsApp / SMS from +91 8317399068.</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
