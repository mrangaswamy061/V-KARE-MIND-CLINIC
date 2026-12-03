import React, { useState, useEffect, useRef } from "react";
import { useDynamicData } from "../hooks/useDynamicData";
import { Service } from "../types";
import {
  Brain,
  HeartPulse,
  Baby,
  MessageSquare,
  Activity,
  Moon,
  ArrowRight,
  Sparkles,
  CheckCircle2,
  Stethoscope,
  Calendar,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";

interface ServicesProps {
  requestedServiceId?: string | null;
  onSelectService: (service: Service) => void;
  onBookService: (serviceName: string) => void;
}

const BASE_CATEGORIES = [
  { id: "all", label: "All Services" },
  { id: "psychology", label: "Psychological & Counselling" },
  { id: "psychiatry", label: "Psychiatry & Medical" },
  { id: "child", label: "Child & Adolescent" },
];

const EXTRA_CATEGORIES = [
  { id: "speech", label: "Speech & Hearing" },
  { id: "orthopedics", label: "Pediatric Orthopedics" },
];

interface CategoryTheme {
  label: string;
  accentBar: string;
  iconBg: string;
  pillBg: string;
  dotColor: string;
}

const DEFAULT_CATEGORY_THEME: CategoryTheme = {
  label: "Clinical Specialty",
  accentBar: "from-[#087F8C] via-[#11a3b3] to-[#2878B9]",
  iconBg: "from-[#E9F6F3] to-[#D6EFEA] border-[#B8E3DF]/80 text-[#087F8C]",
  pillBg: "bg-[#E9F6F3] text-[#087F8C] border-[#B8E3DF]/70",
  dotColor: "bg-[#087F8C]",
};

const CATEGORY_THEME: Record<string, CategoryTheme> = {
  psychology: {
    label: "Psychology & Therapy",
    accentBar: "from-[#087F8C] via-[#11a3b3] to-[#4191d3]",
    iconBg: "from-[#E9F6F3] to-[#D4EFEA] border-[#B8E3DF]/80 text-[#087F8C]",
    pillBg: "bg-[#E9F6F3] text-[#087F8C] border-[#B8E3DF]/70",
    dotColor: "bg-[#087F8C]",
  },
  psychiatry: {
    label: "Psychiatry & Medical",
    accentBar: "from-[#123B66] via-[#2878B9] to-[#4191d3]",
    iconBg: "from-[#EAF5FC] to-[#D5EBFB] border-[#B9DCF6] text-[#2878B9]",
    pillBg: "bg-[#EAF5FC] text-[#1D639E] border-[#C6E2F7]",
    dotColor: "bg-[#2878B9]",
  },
  child: {
    label: "Child & Adolescent",
    accentBar: "from-[#0F8B99] via-[#11a3b3] to-[#7AD3CB]",
    iconBg: "from-[#E7F8F9] to-[#D0F0F3] border-[#B2E3E8] text-[#0F8B99]",
    pillBg: "bg-[#E7F8F9] text-[#0C7480] border-[#BCE6EB]",
    dotColor: "bg-[#0F8B99]",
  },
  speech: {
    label: "Speech & Hearing",
    accentBar: "from-[#2878B9] via-[#4191d3] to-[#11a3b3]",
    iconBg: "from-[#EAF5FC] to-[#D8EEFB] border-[#BCDFF8] text-[#2878B9]",
    pillBg: "bg-[#EAF5FC] text-[#1D639E] border-[#C6E2F7]",
    dotColor: "bg-[#2878B9]",
  },
  orthopedics: {
    label: "Pediatric Orthopedics",
    accentBar: "from-[#123B66] via-[#1c528d] to-[#087F8C]",
    iconBg: "from-[#ECF2F9] to-[#DBE6F3] border-[#C4D5EA] text-[#123B66]",
    pillBg: "bg-[#ECF2F9] text-[#123B66] border-[#C8D8EC]",
    dotColor: "bg-[#123B66]",
  },
};

function getCategoryTheme(category: string): CategoryTheme {
  return CATEGORY_THEME[category] ?? { ...DEFAULT_CATEGORY_THEME, label: category };
}

const ICON_COMPONENTS: Record<string, React.ComponentType<{ className?: string }>> = {
  Brain,
  HeartPulse,
  Baby,
  MessageSquare,
  Activity,
  Moon,
  Sparkles,
  Stethoscope,
};

function ServiceIcon({ iconName }: { iconName: string }) {
  const Icon = ICON_COMPONENTS[iconName] ?? Sparkles;
  return <Icon className="w-6 h-6" />;
}

interface ServiceCardProps {
  service: Service;
  index: number;
  isHighlighted: boolean;
  cardRef: (el: HTMLElement | null) => void;
  onSelectService: (service: Service) => void;
  onBookService: (serviceName: string) => void;
}

/**
 * Modern bento service card displaying clinical summary, focus indicators, and actions.
 */
const ServiceCard: React.FC<ServiceCardProps> = ({
  service,
  index,
  isHighlighted,
  cardRef,
  onSelectService,
  onBookService,
}) => {
  const theme = getCategoryTheme(service.category);
  const topSymptoms = (service.symptoms ?? []).slice(0, 3);
  const visibleHighlights = (service.highlights ?? []).slice(0, 2);
  const extraHighlightCount = Math.max(0, (service.highlights ?? []).length - 2);
  const orderLabel = String(index + 1).padStart(2, "0");

  return (
    <motion.article
      ref={cardRef}
      layout
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.97 }}
      transition={{ duration: 0.28, delay: Math.min(index * 0.04, 0.2) }}
      className={`group relative flex flex-col bg-white rounded-[28px] border p-6 sm:p-7 overflow-hidden transition-all duration-300 shadow-soft hover:shadow-card-hover ${
        isHighlighted
          ? "border-[#087F8C] ring-2 ring-[#087F8C]/30 shadow-card-hover"
          : "border-[#D9EAF5] hover:border-[#9CCAE8]"
      }`}
    >
      {/* Top Category Accent Hairline */}
      <div
        aria-hidden="true"
        className={`absolute top-0 inset-x-0 h-[3px] bg-gradient-to-r ${theme.accentBar} opacity-85 group-hover:opacity-100 transition-opacity`}
      />

      {/* Header Row: Sculpted Icon Tile + Category Pill & Index */}
      <div className="flex items-start justify-between gap-3 mb-5">
        <div
          className={`w-12 h-12 rounded-2xl bg-gradient-to-br border flex items-center justify-center shadow-xs flex-shrink-0 transition-transform duration-300 group-hover:scale-105 ${theme.iconBg}`}
        >
          <ServiceIcon iconName={service.iconName} />
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full border truncate ${theme.pillBg}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${theme.dotColor}`} />
            <span className="truncate">{theme.label}</span>
          </span>
          <span className="text-[11px] font-mono font-semibold text-[#123B66]/35 select-none">
            {orderLabel}
          </span>
        </div>
      </div>

      {/* Title & Summary */}
      <div className="mb-5">
        <h3 className="font-serif text-xl sm:text-[1.35rem] font-bold text-[#123B66] leading-snug mb-2 group-hover:text-[#2878B9] transition-colors">
          {service.title}
        </h3>
        <p className="text-[13px] sm:text-sm text-[#425A70] leading-relaxed">
          {service.shortDesc}
        </p>
      </div>

      {/* Structured Clinical Focus Preview */}
      {(topSymptoms.length > 0 || visibleHighlights.length > 0) && (
        <div className="rounded-2xl bg-[#F7FBFE] border border-[#E6F1FA] p-4 mb-5 space-y-3">
          {topSymptoms.length > 0 && (
            <div>
              <p className="text-[10px] font-bold tracking-widest uppercase text-[#087F8C] mb-2 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#087F8C] flex-shrink-0" />
                <span>Key Focus Areas</span>
              </p>
              <ul className="space-y-1.5">
                {topSymptoms.map((sym) => (
                  <li
                    key={sym}
                    className="flex items-start gap-2 text-xs text-[#26384A]/85 leading-snug"
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full mt-1.5 flex-shrink-0 ${theme.dotColor}`}
                    />
                    <span>{sym}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {visibleHighlights.length > 0 && (
            <div
              className={`flex flex-wrap items-center gap-1.5 ${
                topSymptoms.length > 0 ? "pt-2.5 border-t border-[#E6F1FA]" : ""
              }`}
            >
              {visibleHighlights.map((hl) => (
                <span
                  key={hl}
                  className="text-[11px] font-medium bg-white text-[#123B66]/85 px-2.5 py-0.5 rounded-full border border-[#D9EAF5]"
                >
                  {hl}
                </span>
              ))}
              {extraHighlightCount > 0 && (
                <span className="text-[11px] font-semibold text-[#087F8C] px-1.5 py-0.5 whitespace-nowrap">
                  +{extraHighlightCount} more
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Footer Actions Pinned to Bottom */}
      <div className="mt-auto pt-4 border-t border-[#EDF5FB] flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onSelectService(service)}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#087F8C] hover:text-[#066570] py-2 cursor-pointer transition-colors group/overview"
        >
          <span>Explore Overview</span>
          <ArrowRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover/overview:translate-x-1" />
        </button>

        <button
          type="button"
          onClick={() => onBookService(service.title)}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-full bg-[#123B66] hover:bg-[#2878B9] text-white text-xs font-semibold shadow-xs transition-colors duration-200 cursor-pointer whitespace-nowrap"
        >
          <Calendar className="w-3.5 h-3.5" />
          <span>Book Visit</span>
        </button>
      </div>
    </motion.article>
  );
};

export const Services: React.FC<ServicesProps> = ({
  requestedServiceId,
  onSelectService,
  onBookService,
}) => {
  const { services } = useDynamicData();
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const cardRefs = useRef<Record<string, HTMLElement | null>>({});

  const categories = [
    ...BASE_CATEGORIES,
    ...EXTRA_CATEGORIES.filter((extra) => services.some((s) => s.category === extra.id)),
  ];

  const getCategoryCount = (catId: string) =>
    catId === "all" ? services.length : services.filter((s) => s.category === catId).length;

  const filteredServices =
    activeCategory === "all"
      ? services
      : services.filter((s) => s.category === activeCategory);

  useEffect(() => {
    if (activeCategory !== "all" && !categories.some((c) => c.id === activeCategory)) {
      setActiveCategory("all");
    }
  }, [activeCategory, services]);

  // Highlight and bring into view a specific discipline selected from the Footer
  useEffect(() => {
    if (!requestedServiceId) return;
    const match = services.find((s) => s.id === requestedServiceId);
    if (!match) return;

    setActiveCategory("all");
    setHighlightedId(match.id);

    const scrollTimer = window.setTimeout(() => {
      cardRefs.current[match.id]?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 180);
    const clearHighlightTimer = window.setTimeout(() => {
      setHighlightedId((curr) => (curr === match.id ? null : curr));
    }, 3400);

    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearHighlightTimer);
    };
  }, [requestedServiceId, services]);

  if (services.length === 0) return null;

  return (
    <section
      id="services"
      className="relative py-14 sm:py-20 bg-gradient-to-b from-[#F4FAF9] via-[#EFF7FC]/75 to-white scroll-mt-20 overflow-x-clip"
    >
      {/* Subtle Ambient Background Glows */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/4 w-96 h-96 rounded-full bg-[#B8E3DF]/25 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-12 right-1/5 w-80 h-80 rounded-full bg-[#2878B9]/10 blur-3xl"
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        {/* Section Header */}
        <div className="text-center max-w-2xl mx-auto mb-7 sm:mb-9">
          <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/95 border border-[#D9EAF5] shadow-xs text-[11px] font-bold tracking-widest text-[#087F8C] uppercase mb-3">
            <span className="w-1.5 h-1.5 rounded-full bg-[#087F8C]" />
            Compassionate Clinical Care
          </span>
          <h2 className="font-serif text-3xl sm:text-4xl lg:text-[2.6rem] font-bold text-[#123B66] tracking-tight mb-3">
            Our Clinical Services
          </h2>
          <p className="text-xs sm:text-sm text-[#425A70] leading-relaxed">
            Evidence-based psychology, psychiatric diagnostics, and therapy delivered with patience,
            dignity, and scientific precision.
          </p>
        </div>

        {/* Frosted Segmented Category Filter Track */}
        <div className="flex justify-center mb-8 sm:mb-10">
          <div
            role="tablist"
            aria-label="Filter clinical services by discipline"
            className="inline-flex flex-wrap items-center justify-center gap-1.5 p-1.5 rounded-2xl sm:rounded-full bg-white/90 backdrop-blur-md border border-[#D9EAF5] shadow-soft"
          >
            {categories.map((cat) => {
              const isActive = activeCategory === cat.id;
              const count = getCategoryCount(cat.id);
              return (
                <button
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  key={cat.id}
                  onClick={() => setActiveCategory(cat.id)}
                  className={`relative px-3.5 sm:px-4 py-2 rounded-xl sm:rounded-full text-xs font-semibold transition-colors duration-200 whitespace-nowrap cursor-pointer inline-flex items-center gap-2 ${
                    isActive ? "text-white" : "text-[#123B66]/80 hover:text-[#123B66]"
                  }`}
                >
                  {isActive && (
                    <motion.span
                      layoutId="servicesActiveTab"
                      transition={{ type: "spring", stiffness: 420, damping: 32 }}
                      className="absolute inset-0 rounded-xl sm:rounded-full bg-gradient-to-r from-[#123B66] to-[#087F8C] shadow-xs"
                    />
                  )}
                  <span className="relative z-10">{cat.label}</span>
                  <span
                    className={`relative z-10 text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                      isActive
                        ? "bg-white/20 text-white"
                        : "bg-[#EAF5FC] text-[#2878B9]"
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Modern Bento Grid of Clinical Services */}
        <motion.div layout className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 lg:gap-7">
          <AnimatePresence mode="popLayout">
            {filteredServices.map((service, idx) => (
              <ServiceCard
                key={service.id}
                service={service}
                index={idx}
                isHighlighted={highlightedId === service.id}
                cardRef={(el) => {
                  cardRefs.current[service.id] = el;
                }}
                onSelectService={onSelectService}
                onBookService={onBookService}
              />
            ))}
          </AnimatePresence>
        </motion.div>

        {/* Bottom Clinical Guidance Bar */}
        <div className="mt-8 sm:mt-10 rounded-3xl bg-white/95 backdrop-blur-sm border border-[#D9EAF5] shadow-soft p-5 sm:px-7 sm:py-5 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 text-center sm:text-left">
            <div className="hidden sm:flex w-11 h-11 rounded-2xl bg-gradient-to-br from-[#EAF5FC] to-[#E9F6F3] border border-[#D9EAF5] items-center justify-center text-[#087F8C] flex-shrink-0">
              <Stethoscope className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-serif text-base sm:text-lg font-bold text-[#123B66]">
                Not sure which consultation fits best?
              </h3>
              <p className="text-xs text-[#425A70] mt-0.5">
                Share your concerns during booking and our specialists will guide you to the right care plan.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onBookService("")}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[#2878B9] hover:bg-[#1f5f93] text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer whitespace-nowrap flex-shrink-0"
          >
            <span>Book Guidance Visit</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </section>
  );
};
