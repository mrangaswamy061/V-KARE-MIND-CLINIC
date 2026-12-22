import React, { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, UserCheck } from "lucide-react";
import {
  REFERENCE_BY_OPTIONS,
  formatReferenceValue,
  splitReferenceValue,
} from "../services/appointmentService";

interface ReferenceByFieldProps {
  value?: string;
  onChange: (nextValue: string) => void;
  compact?: boolean;
  error?: string;
  idPrefix?: string;
}

export const ReferenceByField: React.FC<ReferenceByFieldProps> = ({
  value = "",
  onChange,
  compact = false,
  error,
  idPrefix = "appt",
}) => {
  const parsed = splitReferenceValue(value);
  const [isExpanded, setIsExpanded] = useState<boolean>(Boolean(value));
  const [selectedOption, setSelectedOption] = useState<string>(parsed.option);
  const [otherText, setOtherText] = useState<string>(parsed.customText);
  const otherInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const next = splitReferenceValue(value);
    if (!value) {
      setSelectedOption("");
      setOtherText("");
      setIsExpanded(false);
      return;
    }
    setSelectedOption(next.option);
    if (next.option === "Others") {
      setOtherText(next.customText);
    }
  }, [value]);

  const handleSelectOption = (option: string) => {
    setSelectedOption(option);
    setIsExpanded(true);
    if (option === "Others") {
      onChange(formatReferenceValue("Others", otherText));
      requestAnimationFrame(() => otherInputRef.current?.focus());
    } else {
      onChange(option);
    }
  };

  const handleOtherInput = (text: string) => {
    setOtherText(text);
    setSelectedOption("Others");
    onChange(formatReferenceValue("Others", text));
  };

  const activeLabel = value || selectedOption;

  return (
    <div>
      {/* Main Button: Reference By */}
      <button
        id={`${idPrefix}-reference-main`}
        type="button"
        aria-expanded={isExpanded}
        aria-controls={`${idPrefix}-reference-options`}
        onClick={() => setIsExpanded((prev) => !prev)}
        className={`w-full flex items-center justify-between gap-2 border transition-all cursor-pointer ${
          compact
            ? "px-3 py-2 rounded-xl text-xs font-semibold bg-[#F7F7F1] border-[#E4EDE5] text-[#102E28] hover:border-[#315C49]"
            : `px-4 py-3 rounded-xl text-sm font-semibold ${
                isExpanded || activeLabel
                  ? "bg-[#EAF5FC]/70 border-[#2878B9] text-[#123B66] shadow-2xs"
                  : "bg-[#EAF5FC]/20 border-[#D9EAF5] text-[#123B66] hover:border-[#2878B9]"
              }`
        }`}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <UserCheck className={`w-4 h-4 flex-shrink-0 ${compact ? "text-[#315C49]" : "text-[#2878B9]"}`} />
          <span className={compact ? "text-xs font-semibold" : "text-xs font-semibold uppercase tracking-wider"}>
            Reference By
          </span>
          {activeLabel ? (
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-bold truncate max-w-[180px] sm:max-w-[260px] ${
                compact
                  ? "bg-[#315C49] text-white"
                  : "bg-[#2878B9] text-white"
              }`}
            >
              {activeLabel}
            </span>
          ) : (
            <span className="text-[11px] font-normal opacity-60 truncate">
              (Select Self, Doctor, Social Media or Others)
            </span>
          )}
        </span>
        {isExpanded ? (
          <ChevronUp className="w-4 h-4 flex-shrink-0 opacity-70" />
        ) : (
          <ChevronDown className="w-4 h-4 flex-shrink-0 opacity-70" />
        )}
      </button>

      {/* Sub Buttons Panel */}
      {isExpanded && (
        <div
          id={`${idPrefix}-reference-options`}
          className={`mt-2 p-2.5 rounded-2xl border animate-fadeIn ${
            compact
              ? "bg-[#F7F7F1]/70 border-[#E4EDE5]"
              : "bg-[#EAF5FC]/35 border-[#D9EAF5]"
          }`}
        >
          <div
            role="radiogroup"
            aria-label="Reference By Options"
            className={`grid grid-cols-2 ${compact ? "sm:grid-cols-4 gap-1.5" : "sm:grid-cols-4 gap-2"}`}
          >
            {REFERENCE_BY_OPTIONS.map((opt) => {
              const isActive = selectedOption === opt;
              return (
                <button
                  key={opt}
                  id={`${idPrefix}-reference-${opt.toLowerCase().replace(/\s+/g, "-")}`}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  onClick={() => handleSelectOption(opt)}
                  className={`${
                    compact ? "py-2 px-2.5 text-[11px] rounded-xl" : "py-2.5 px-3 text-xs rounded-xl"
                  } font-semibold border transition-all cursor-pointer text-center ${
                    isActive
                      ? compact
                        ? "bg-[#315C49] text-white border-[#315C49] shadow-xs"
                        : "bg-[#2878B9] text-white border-[#2878B9] shadow-xs"
                      : compact
                      ? "bg-white text-[#102E28] border-[#E4EDE5] hover:border-[#315C49]/50"
                      : "bg-white text-[#123B66] border-[#D9EAF5] hover:border-[#2878B9]/70 hover:bg-[#EAF5FC]/50"
                  }`}
                >
                  {opt}
                </button>
              );
            })}
          </div>

          {/* Others: Option to enter custom text */}
          {selectedOption === "Others" && (
            <div className="mt-2.5 relative animate-fadeIn">
              <div
                className={`absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none ${
                  compact ? "text-[#315C49]" : "text-[#2878B9]"
                }`}
              >
                <UserCheck className="w-3.5 h-3.5" />
              </div>
              <input
                ref={otherInputRef}
                id={`${idPrefix}-reference-other`}
                type="text"
                value={otherText}
                onChange={(e) => handleOtherInput(e.target.value)}
                placeholder="Enter reference details (e.g. Friend, Google, Dr. Name)"
                className={
                  compact
                    ? "w-full pl-9 pr-3 py-2 rounded-xl border border-[#315C49]/50 bg-white text-xs text-[#102E28] focus:outline-none focus:border-[#315C49]"
                    : "w-full pl-9 pr-4 py-2.5 rounded-xl border border-[#2878B9]/60 bg-white text-sm text-[#26384A] placeholder-[#26384A]/40 focus:outline-none focus:border-[#2878B9] focus:ring-1 focus:ring-[#2878B9] transition-all"
                }
              />
            </div>
          )}
        </div>
      )}

      {error && <p className="text-xs text-red-500 mt-1">{error}</p>}
    </div>
  );
};
