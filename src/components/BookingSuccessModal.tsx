import React, { useState } from "react";
import { MessageSquare, Phone, X, Calendar, User, Clock, ShieldCheck, Bell, UserCheck, MapPin, UserPlus } from "lucide-react";
import { AppointmentData } from "../types";
import { CLINIC_INFO } from "../data/clinicData";
import {
  NOTIFICATION_PHONES,
  buildBookingAlertSmsText,
  buildBookingAlertWhatsAppText,
  handleDesktopSmsClick,
} from "../services/appointmentService";

interface BookingSuccessModalProps {
  data: AppointmentData | null;
  refId: string;
  patientId?: string;
  autoNotifiedTargets?: string[];
  onBookAnotherForPatient?: (patientId: string) => void;
  onClose: () => void;
}

export const BookingSuccessModal: React.FC<BookingSuccessModalProps> = ({
  data,
  refId,
  patientId,
  autoNotifiedTargets = [],
  onBookAnotherForPatient,
  onClose,
}) => {
  const [smsCopiedPhone, setSmsCopiedPhone] = useState<string | null>(null);

  if (!data) return null;

  const alertPhones =
    CLINIC_INFO.appointmentAlertPhones && CLINIC_INFO.appointmentAlertPhones.length > 0
      ? [...CLINIC_INFO.appointmentAlertPhones]
      : [...NOTIFICATION_PHONES];
  const displayPatientId = patientId || data.patientId || "VK-P001";
  const displayVisitNumber = data.visitNumber || 1;
  const fatherDisplay = data.father || data.parentName || "";

  const alertPayload = {
    refId,
    patientId: displayPatientId,
    visitNumber: displayVisitNumber,
    patientName: data.patientName,
    age: data.age,
    gender: data.gender,
    parentName: fatherDisplay,
    father: fatherDisplay,
    phone: data.phone,
    address: data.address,
    email: data.email,
    reference: data.reference,
    doctor: data.doctor,
    department: data.department,
    date: data.date,
    timeSlot: data.timeSlot,
    consultationType: data.consultationType,
    message: data.message,
  };

  const notificationMessage = encodeURIComponent(buildBookingAlertWhatsAppText(alertPayload));
  const cleanSmsText = buildBookingAlertSmsText(alertPayload);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-fadeIn"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="booking-success-title"
        className="bg-white rounded-3xl max-w-lg w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-[#D9EAF5] relative"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close booking confirmation"
          className="absolute top-4 right-4 z-10 w-8 h-8 rounded-full bg-white/80 hover:bg-[#EAF5FC] flex items-center justify-center text-[#123B66] transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Top Header Badge */}
        <div className="bg-gradient-to-r from-[#123B66] to-[#087F8C] text-white p-6 sm:p-7 text-center relative overflow-hidden">
          <div className="w-14 h-14 rounded-full bg-white/15 mx-auto flex items-center justify-center text-amber-300 mb-3 shadow-inner">
            <Clock className="w-8 h-8 animate-pulse" />
          </div>
          <span className="text-[11px] font-bold uppercase tracking-widest text-amber-300 block mb-1">
            Appointment Request Submitted
          </span>
          <h3 id="booking-success-title" className="font-serif text-xl sm:text-2xl font-bold">
            Pending Admin Approval
          </h3>
          <div className="flex flex-wrap items-center justify-center gap-2 mt-2 text-xs">
            <span className="bg-white/20 px-2.5 py-0.5 rounded-md font-mono font-bold text-[#B8E3DF]">
              Patient ID: {displayPatientId}
            </span>
            <span className="bg-amber-300/20 px-2.5 py-0.5 rounded-md font-mono font-bold text-amber-200 border border-amber-200/30">
              Visit #{displayVisitNumber}
            </span>
            <span className="bg-white/20 px-2.5 py-0.5 rounded-md font-mono font-bold text-white">
              Ref: {refId}
            </span>
          </div>
        </div>

        {/* Appointment Summary */}
        <div className="p-5 sm:p-7 space-y-4">
          {/* Notification Alert Target Box */}
          <div
            className={`p-3 rounded-2xl flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-3 border ${
              autoNotifiedTargets.length > 0
                ? "bg-emerald-50 border-emerald-200"
                : "bg-amber-50 border-amber-200"
            }`}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-8 h-8 rounded-full text-white flex items-center justify-center flex-shrink-0 ${
                  autoNotifiedTargets.length > 0 ? "bg-emerald-600" : "bg-amber-600"
                }`}
              >
                <Bell className="w-4 h-4" />
              </div>
              <div className="text-xs min-w-0">
                <div className="font-bold text-[#123B66] flex flex-wrap items-center gap-1">
                  <span>Clinic Help Desk:</span>
                  {alertPhones.map((num, idx) => (
                    <React.Fragment key={num}>
                      {idx > 0 && <span className="text-[#123B66]/50">/</span>}
                      <a href={`tel:+91${num}`} className="underline">
                        +91 {num}
                      </a>
                    </React.Fragment>
                  ))}
                </div>
                <div className={autoNotifiedTargets.length > 0 ? "text-emerald-800 text-[11px] font-medium" : "text-amber-800 text-[11px]"}>
                  {autoNotifiedTargets.length > 0
                    ? `Automatic WhatsApp notification sent to ${autoNotifiedTargets.join(" & ")}`
                    : "Booking alert logged for reception desk approval"}
                </div>
              </div>
            </div>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap ${
                autoNotifiedTargets.length > 0
                  ? "bg-emerald-100 text-emerald-900 border-emerald-300"
                  : "bg-amber-100 text-amber-900 border-amber-300"
              }`}
            >
              {autoNotifiedTargets.length > 0 ? "Auto-Notified" : "Pending Approval"}
            </span>
          </div>

          <div className="bg-[#EAF5FC]/40 p-4 rounded-2xl border border-[#D9EAF5] space-y-2.5 text-xs text-[#26384A]/90">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#D9EAF5]">
              <span className="text-[#26384A]/60 flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 text-[#2878B9]" /> Patient Name & ID:
              </span>
              <span className="font-bold text-[#123B66] text-right break-words">
                {data.patientName} <span className="text-xs font-mono text-[#087F8C]">({displayPatientId})</span>
              </span>
            </div>

            {fatherDisplay && (
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#D9EAF5]">
                <span className="text-[#26384A]/60">Father Name:</span>
                <span className="font-semibold text-[#123B66] text-right">{fatherDisplay}</span>
              </div>
            )}

            {(data.age || data.gender) && (
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#D9EAF5]">
                <span className="text-[#26384A]/60">Age & Gender:</span>
                <span className="font-semibold text-[#123B66] text-right">
                  {[data.age ? `${data.age} yrs` : "", data.gender].filter(Boolean).join(" • ")}
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#D9EAF5]">
              <span className="text-[#26384A]/60 flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-[#2878B9]" /> Phone Number:
              </span>
              <span className="font-semibold text-[#123B66] text-right">{data.phone}</span>
            </div>

            {data.address && (
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#D9EAF5]">
                <span className="text-[#26384A]/60 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#2878B9]" /> Address:
                </span>
                <span className="font-semibold text-[#123B66] text-right break-words max-w-[240px]">
                  {data.address}
                </span>
              </div>
            )}

            {data.reference && (
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#D9EAF5]">
                <span className="text-[#26384A]/60 flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5 text-[#087F8C]" /> Reference By:
                </span>
                <span className="font-semibold text-[#123B66] text-right">{data.reference}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#D9EAF5]">
              <span className="text-[#26384A]/60 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#087F8C]" /> Doctor & Dept:
              </span>
              <span className="font-semibold text-[#087F8C] text-right">{data.doctor}</span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#D9EAF5]">
              <span className="text-[#26384A]/60 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-[#087F8C]" /> Date & Slot:
              </span>
              <span className="font-semibold text-[#123B66] text-right">
                {data.date} ({data.timeSlot})
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[#26384A]/60">Consultation Mode:</span>
              <span className="font-semibold text-[#2878B9] text-right">{data.consultationType}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-[#26384A]/70 bg-[#F7F7F1] p-3 rounded-xl border border-[#E4EDE5]">
            <ShieldCheck className="w-4 h-4 text-[#087F8C] flex-shrink-0" />
            <span>
              Please remember your Patient ID <strong className="font-mono text-[#087F8C]">{displayPatientId}</strong> to easily book 2nd or future appointments under the same record.
            </span>
          </div>

          {/* Quick Actions to Help Desk (8317399068 / 9980999068) */}
          <div className="space-y-2 pt-1">
            {onBookAnotherForPatient && (
              <button
                type="button"
                onClick={() => {
                  onBookAnotherForPatient(displayPatientId);
                  onClose();
                }}
                className="w-full py-2.5 px-4 rounded-xl bg-[#087F8C] hover:bg-[#066570] text-white font-bold text-xs flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>Book Visit #{displayVisitNumber + 1} with Patient ID {displayPatientId}</span>
              </button>
            )}

            <span className="text-[10px] font-bold uppercase tracking-wider text-[#123B66]/70 block pt-1">
              Notify Help Desk to Fast-Track Approval ({alertPhones.join(" / ")}):
            </span>
            <div className="space-y-2">
              {alertPhones.map((num, idx) => {
                const whatsappUrl = `https://api.whatsapp.com/send?phone=91${num}&text=${notificationMessage}`;
                const smsUrl = `sms:+91${num}?&body=${encodeURIComponent(cleanSmsText)}`;
                return (
                  <div key={num} className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <a
                      href={whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="py-2.5 px-3 rounded-xl bg-[#25D366] hover:bg-[#1ebd5a] text-white font-bold text-xs flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer"
                    >
                      <MessageSquare className="w-4 h-4 flex-shrink-0" />
                      <span>WhatsApp Desk {idx + 1} ({num})</span>
                    </a>

                    <a
                      href={smsUrl}
                      onClick={(e) =>
                        handleDesktopSmsClick(e, cleanSmsText, () => {
                          setSmsCopiedPhone(num);
                          setTimeout(() => setSmsCopiedPhone(null), 3000);
                        })
                      }
                      className="py-2.5 px-3 rounded-xl bg-[#123B66] hover:bg-[#0c2847] text-white font-bold text-xs flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer"
                    >
                      <Bell className="w-4 h-4 flex-shrink-0" />
                      <span>
                        {smsCopiedPhone === num ? "SMS Text Copied!" : `SMS Desk ${idx + 1} (${num})`}
                      </span>
                    </a>
                  </div>
                );
              })}
            </div>
            {smsCopiedPhone && (
              <p className="text-[11px] text-[#087F8C] text-center font-medium">
                SMS notification text for {smsCopiedPhone} copied to clipboard for desktop. On mobile, this opens your SMS app directly.
              </p>
            )}

            <button
              type="button"
              onClick={onClose}
              className="w-full mt-2 py-2.5 px-5 rounded-full text-[#26384A]/60 hover:text-[#123B66] hover:bg-[#EAF5FC] text-xs font-semibold transition-colors cursor-pointer"
            >
              Done / Return to Homepage
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
