import React, { useEffect } from "react";
import { Service } from "../types";
import { X, CheckCircle2, AlertCircle, ArrowRight, Sparkles } from "lucide-react";

interface ServiceModalProps {
  service: Service | null;
  onClose: () => void;
  onBook: (serviceName: string) => void;
}

export const ServiceModal: React.FC<ServiceModalProps> = ({ service, onClose, onBook }) => {
  useEffect(() => {
    if (!service) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [service]);

  if (!service) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/55 animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-labelledby="service-modal-title"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-hidden shadow-2xl border border-[#D9EAF5] relative flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 z-10 w-9 h-9 rounded-full bg-white/95 backdrop-blur-md flex items-center justify-center text-[#123B66] hover:bg-[#EAF5FC] transition-colors border border-[#D9EAF5] shadow-xs cursor-pointer"
          aria-label="Close service overview modal"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Scrollable Content Shell */}
        <div className="overflow-y-auto flex-1">
          {/* Modal Header */}
          <div className="p-5 sm:p-8 bg-gradient-to-br from-[#F4FAF9] via-[#EAF5FC]/70 to-white border-b border-[#D9EAF5]">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#087F8C] bg-white px-3 py-1 rounded-full border border-[#B8E3DF] mb-3 shadow-2xs">
              <span className="w-1.5 h-1.5 rounded-full bg-[#087F8C]" />
              {service.category} Discipline
            </span>
            <h3 id="service-modal-title" className="font-serif text-2xl sm:text-3xl font-bold text-[#123B66] pr-10">
              {service.title}
            </h3>
            <p className="text-xs sm:text-sm text-[#425A70] mt-1.5 max-w-xl leading-relaxed">
              {service.shortDesc}
            </p>
          </div>

          {/* Modal Body */}
          <div className="p-5 sm:p-8 space-y-6">
            {/* Detailed Description */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#087F8C] mb-2 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-[#2878B9]" />
                <span>Clinical Overview</span>
              </h4>
              <p className="text-sm text-[#26384A]/85 leading-relaxed font-normal">
                {service.fullDesc}
              </p>
            </div>

            {/* When to Seek Help / Symptoms */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#087F8C] mb-3 flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-[#2878B9]" />
                <span>Common Symptoms & Conditions Treated</span>
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {service.symptoms.map((sym) => (
                  <div key={sym} className="flex items-start gap-2 text-xs text-[#26384A]/85 bg-[#F7FBFE] p-2.5 rounded-xl border border-[#D9EAF5]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#087F8C] mt-1.5 flex-shrink-0" />
                    <span>{sym}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Evidence-Based Therapies & Protocol */}
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#087F8C] mb-3 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-[#2878B9]" />
                <span>Evidence-Based Treatment Modalities</span>
              </h4>
              <div className="space-y-2">
                {service.treatments.map((tr) => (
                  <div key={tr} className="flex items-center gap-2 text-xs text-[#26384A]/85 font-medium">
                    <CheckCircle2 className="w-4 h-4 text-[#087F8C] flex-shrink-0" />
                    <span>{tr}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Action CTA */}
            <div className="pt-3 border-t border-[#D9EAF5]">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onBook(service.title);
                }}
                className="w-full py-3.5 px-6 rounded-full bg-[#123B66] hover:bg-[#2878B9] text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-soft transition-colors cursor-pointer"
              >
                <span>Book Appointment for {service.title}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
