"use client";

import { useState, useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { bindLiveReload } from "@/lib/calendarSync";
import { motion, useMotionValue, useSpring, useTransform } from "framer-motion";

const API = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";

export function AnnouncementScreen() {
  const { user } = useAuth();
  const isAdmin = user?.user?.role?.toLowerCase() === "admin" || user?.username?.includes("admin");
  const [announcements, setAnnouncements] = useState<any[]>([]);
  const [currentIndex, setCurrentIndex] = useState(1); // 1 = latest message, 0 = standby
  const newestId = useRef<number | null>(null);
  const [isOn, setIsOn] = useState(true);

  // --- Subtle 3D Parallax Tilt (strictly max 2deg X, 3deg Y) ---
  const ref = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0);
  const y = useMotionValue(0);

  const mouseXSpring = useSpring(x, { stiffness: 120, damping: 28 });
  const mouseYSpring = useSpring(y, { stiffness: 120, damping: 28 });

  const rotateX = useTransform(mouseYSpring, [-0.5, 0.5], [2, -2]);
  const rotateY = useTransform(mouseXSpring, [-0.5, 0.5], [-3, 3]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    x.set(mouseX / rect.width - 0.5);
    y.set(mouseY / rect.height - 0.5);
  };

  const handleMouseLeave = () => {
    x.set(0);
    y.set(0);
  };

  const fetchAnnouncements = async () => {
    try {
      const res = await fetch(`${API}/announcements`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        const rows = Array.isArray(data) ? data : [];
        rows.sort((a, b) => Number(b?.id || 0) - Number(a?.id || 0));
        setAnnouncements(rows);
        const newest = rows[0]?.id ?? null;
        if (newest != null && newestId.current !== newest) {
          newestId.current = newest;
          setCurrentIndex(1);
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    return bindLiveReload(fetchAnnouncements, 15000);
  }, []);

  const totalSlides = announcements.length + 1; // 0 = Standby, 1..N = Announcements
  const isStandby = currentIndex === 0 || announcements.length === 0;
  const activeAnn = !isStandby && announcements.length > 0 ? announcements[currentIndex - 1] : null;

  const handlePrev = () => {
    setCurrentIndex((prev) => (prev > 0 ? prev - 1 : totalSlides - 1));
  };

  const handleNext = () => {
    setCurrentIndex((prev) => (prev < totalSlides - 1 ? prev + 1 : 0));
  };

  // Parse style & effect from announcement
  const rawStyle = activeAnn?.style || "gradient-rust:carrier-pulse";
  const [templateId, effectId] = rawStyle.includes(":") ? rawStyle.split(":") : [rawStyle, "carrier-pulse"];

  // Display Name logic (No "SOURCE:", No email, clean formatted name)
  const authorDisplayName = activeAnn?.author_name || (activeAnn?.author_email ? activeAnn.author_email.split("@")[0].replace(".", " ").replace(/\b\w/g, (c: string) => c.toUpperCase()) : "Operations");

  return (
    <div
      className="relative w-full flex items-center justify-center py-2 select-none"
      style={{ perspective: "1200px" }}
    >
      {/* 3D Hardware Console Wrapper with Soft Ambient Drop Shadow */}
      <motion.div
        ref={ref}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        style={{
          rotateX,
          rotateY,
          transformStyle: "preserve-3d",
          aspectRatio: "2.63 / 1",
        }}
        className="relative w-full max-w-[1020px] filter drop-shadow-[0_18px_30px_rgba(0,0,0,0.12)] transition-shadow duration-300"
      >
        {/* ========================================================================= */}
        {/* SVG INDUSTRIAL HARDWARE CHASSIS WITH LOCKED CONCENTRIC CONTROLS           */}
        {/* ========================================================================= */}
        <svg
          viewBox="0 0 1000 380"
          className="w-full h-full block overflow-visible"
          preserveAspectRatio="none"
        >
          <defs>
            {/* Soft contact shadow filter */}
            <filter id="chassis-shadow" x="-5%" y="-5%" width="110%" height="115%">
              <feDropShadow dx="0" dy="16" stdDeviation="14" floodColor="#000000" floodOpacity="0.10" />
            </filter>

            {/* Glowing Orange Filters for Slits and LEDs */}
            <filter id="orange-glow" x="-50%" y="-100%" width="200%" height="300%">
              <feGaussianBlur stdDeviation="3" result="blur1" />
              <feGaussianBlur stdDeviation="7" result="blur2" />
              <feMerge>
                <feMergeNode in="blur2" />
                <feMergeNode in="blur1" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>

            <filter id="orange-ambient" x="-40%" y="-80%" width="180%" height="260%">
              <feGaussianBlur stdDeviation="6" />
            </filter>

            {/* Outer Chassis Body Metallic Gradient */}
            <linearGradient id="chassis-body-grad" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#FAF7F2" />
              <stop offset="25%" stopColor="#F1EDE5" />
              <stop offset="70%" stopColor="#E5E1D7" />
              <stop offset="100%" stopColor="#D9D5CB" />
            </linearGradient>

            {/* Outer Rim Highlight & Depth */}
            <linearGradient id="chassis-rim-grad" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#FFFFFF" />
              <stop offset="40%" stopColor="#E5E1D7" />
              <stop offset="85%" stopColor="#BCB8AE" />
              <stop offset="100%" stopColor="#9C988E" />
            </linearGradient>

            {/* Display Brushed Metallic Bezel Rim */}
            <linearGradient id="metallic-rim-grad" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#FFFFFF" />
              <stop offset="12%" stopColor="#EDEAE3" />
              <stop offset="45%" stopColor="#CBC8BF" />
              <stop offset="75%" stopColor="#9E9A90" />
              <stop offset="100%" stopColor="#78756D" />
            </linearGradient>
          </defs>

          {/* 1. PRIMARY BASE CHASSIS (Sculpted Chamfered Polygon) */}
          <polygon
            points="46,12 954,12 988,46 988,334 954,368 46,368 12,334 12,46"
            fill="url(#chassis-body-grad)"
            stroke="url(#chassis-rim-grad)"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />

          {/* 2. INNER STEPPED RECESSED BEVEL */}
          <polygon
            points="54,22 946,22 976,52 976,328 946,358 54,358 24,328 24,52"
            fill="none"
            stroke="#D0CCC2"
            strokeWidth="1.5"
            strokeLinejoin="round"
            opacity="0.8"
          />

          {/* 3. CORNER FACET ACCENT GROOVES (Technical CNC look) */}
          <line x1="12" y1="46" x2="24" y2="52" stroke="#FFFFFF" strokeWidth="1.5" opacity="0.8" />
          <line x1="988" y1="46" x2="976" y2="52" stroke="#FFFFFF" strokeWidth="1.5" opacity="0.8" />
          <line x1="988" y1="334" x2="976" y2="328" stroke="#9A968C" strokeWidth="1.5" opacity="0.6" />
          <line x1="12" y1="334" x2="24" y2="328" stroke="#9A968C" strokeWidth="1.5" opacity="0.6" />

          {/* 4. LEFT CONTROL HOUSING (Socket & Pill Capsule) */}
          <circle cx="78" cy="148" r="28" fill="#D3CFC5" stroke="#BFBBB0" strokeWidth="1.5" />
          <circle cx="78" cy="148" r="25.5" fill="none" stroke="rgba(0,0,0,0.12)" strokeWidth="1" />
          
          <rect x="66" y="214" width="24" height="52" rx="12" fill="#D3CFC5" stroke="#BFBBB0" strokeWidth="1.5" />
          <rect x="67.5" y="215.5" width="21" height="49" rx="10.5" fill="none" stroke="rgba(0,0,0,0.1)" strokeWidth="1" />
          {/* Concentric 3-Dot LEDs inside Left Pill */}
          <circle cx="78" cy="227" r="2.8" fill="#FF7700" filter="url(#orange-glow)" />
          <circle cx="78" cy="240" r="2.8" fill="#FF7700" filter="url(#orange-glow)" />
          <circle cx="78" cy="253" r="2.8" fill="#FF7700" filter="url(#orange-glow)" />

          {/* 5. RIGHT CONTROL HOUSING (Socket & Pill Capsule) */}
          <circle cx="922" cy="148" r="28" fill="#D3CFC5" stroke="#BFBBB0" strokeWidth="1.5" />
          <circle cx="922" cy="148" r="25.5" fill="none" stroke="rgba(0,0,0,0.12)" strokeWidth="1" />
          
          <rect x="910" y="214" width="24" height="52" rx="12" fill="#D3CFC5" stroke="#BFBBB0" strokeWidth="1.5" />
          <rect x="911.5" y="215.5" width="21" height="49" rx="10.5" fill="none" stroke="rgba(0,0,0,0.1)" strokeWidth="1" />
          {/* Concentric 3-Dot LEDs inside Right Pill */}
          <circle cx="922" cy="227" r="2.8" fill="#FF7700" filter="url(#orange-glow)" />
          <circle cx="922" cy="240" r="2.8" fill="#FF7700" filter="url(#orange-glow)" />
          <circle cx="922" cy="253" r="2.8" fill="#FF7700" filter="url(#orange-glow)" />

          {/* 6. METALLIC BRUSHED DISPLAY BEZEL */}
          <rect
            x="132"
            y="35"
            width="736"
            height="280"
            rx="24"
            fill="none"
            stroke="url(#metallic-rim-grad)"
            strokeWidth="5.5"
          />

          {/* 7. DEEP RECESSED BLACK SCREEN GASKET */}
          <rect
            x="136"
            y="39"
            width="728"
            height="272"
            rx="21"
            fill="#0B0C0E"
            stroke="#1B1D21"
            strokeWidth="1.5"
          />

          {/* Top Hairline Glass Reflection */}
          <path
            d="M 160,41 L 840,41"
            stroke="rgba(255,255,255,0.2)"
            strokeWidth="1.5"
            strokeLinecap="round"
          />

          {/* 8. BOTTOM AMBIENT GLOW WASHES */}
          <ellipse cx="350" cy="346" rx="42" ry="6" fill="#FF6A00" opacity="0.45" filter="url(#orange-ambient)" />
          <ellipse cx="650" cy="346" rx="42" ry="6" fill="#FF6A00" opacity="0.45" filter="url(#orange-ambient)" />

          {/* 9. TWO HORIZONTAL GLOWING ORANGE ACCENT SLITS */}
          <rect
            x="315"
            y="342.5"
            width="70"
            height="4.5"
            rx="2.25"
            fill="#FF7700"
            filter="url(#orange-glow)"
          />
          <rect
            x="615"
            y="342.5"
            width="70"
            height="4.5"
            rx="2.25"
            fill="#FF7700"
            filter="url(#orange-glow)"
          />

          {/* 10. CENTER ENGRAVED BRANDING */}
          <text
            x="500"
            y="348"
            textAnchor="middle"
            fontSize="10.5"
            fontWeight="800"
            letterSpacing="0.32em"
            fill="#636058"
            fontFamily="system-ui, -apple-system, sans-serif"
          >
            Sync BROADCAST
          </text>

          {/* ===================================================================== */}
          {/* MATHEMATICALLY CONCENTRIC INTERACTIVE BUTTONS (inside SVG foreignObject)*/}
          {/* ===================================================================== */}
          {/* LEFT BUTTON: Exactly centered at cx=78, cy=148 (48x48 bounds x=54, y=124) */}
          <foreignObject x="54" y="124" width="48" height="48">
            <button
              type="button"
              onClick={handlePrev}
              title="Previous Channel"
              className="w-full h-full rounded-full bg-gradient-to-b from-[#34383F] via-[#24262B] to-[#17181C] p-[2.5px] shadow-[0_4px_8px_rgba(0,0,0,0.35),_inset_0_1px_1px_rgba(255,255,255,0.4)] hover:-translate-y-[0.5px] hover:shadow-[0_6px_12px_rgba(0,0,0,0.45)] active:translate-y-[2px] active:scale-95 transition-all duration-150 flex items-center justify-center group cursor-pointer border border-[#8C8982]"
            >
              <div className="w-full h-full rounded-full bg-gradient-to-b from-[#2E3137] to-[#1D1F23] flex items-center justify-center text-white/90 group-hover:text-[#F05A24] transition-colors shadow-inner">
                <ChevronLeft className="w-4 h-4 stroke-[2.8]" />
              </div>
            </button>
          </foreignObject>

          {/* RIGHT BUTTON: Exactly centered at cx=922, cy=148 (48x48 bounds x=898, y=124) */}
          <foreignObject x="898" y="124" width="48" height="48">
            <button
              type="button"
              onClick={handleNext}
              title="Next Channel"
              className="w-full h-full rounded-full bg-gradient-to-b from-[#34383F] via-[#24262B] to-[#17181C] p-[2.5px] shadow-[0_4px_8px_rgba(0,0,0,0.35),_inset_0_1px_1px_rgba(255,255,255,0.4)] hover:-translate-y-[0.5px] hover:shadow-[0_6px_12px_rgba(0,0,0,0.45)] active:translate-y-[2px] active:scale-95 transition-all duration-150 flex items-center justify-center group cursor-pointer border border-[#8C8982]"
            >
              <div className="w-full h-full rounded-full bg-gradient-to-b from-[#2E3137] to-[#1D1F23] flex items-center justify-center text-white/90 group-hover:text-[#F05A24] transition-colors shadow-inner">
                <ChevronRight className="w-4 h-4 stroke-[2.8]" />
              </div>
            </button>
          </foreignObject>
        </svg>

        {/* ========================================================================= */}
        {/* RECESSED CENTRAL DISPLAY SCREEN WITH 3D TEXT & LAYERED DEPTH               */}
        {/* ========================================================================= */}
        <div
          className="absolute rounded-[18px] overflow-hidden flex flex-col items-center justify-center text-center p-4 sm:p-6"
          style={{
            left: "14%",
            top: "11.2%",
            width: "72%",
            height: "70%",
            backgroundColor: "#16181C",
            boxShadow: "inset 0 10px 28px rgba(0,0,0,0.92), inset 0 0 2px rgba(255,255,255,0.06)",
            perspective: "800px",
            transformStyle: "preserve-3d",
          }}
        >
          {/* Subtle Screen Texture (Fine woven mesh/grid) */}
          <div
            className="absolute inset-0 pointer-events-none opacity-20"
            style={{
              backgroundImage: "radial-gradient(rgba(255,255,255,0.12) 1px, transparent 0)",
              backgroundSize: "6px 6px",
            }}
          />

          {/* Top Glass Sheen */}
          <div className="absolute top-0 left-0 right-0 h-1/2 bg-gradient-to-b from-white/[0.04] to-transparent pointer-events-none" />

          {/* SCREEN CONTENT */}
          {isOn ? (
            isStandby ? (
              /* ==================== EXACT STANDBY MODE FROM REFERENCE ==================== */
              <div
                className="relative z-10 flex flex-col items-center justify-center"
                style={{ transform: "translateZ(10px)", transformStyle: "preserve-3d" }}
              >
                {/* ECG / Oscilloscope Carrier Pulse in Sync Orange */}
                <div className="mb-2 sm:mb-3">
                  <svg
                    viewBox="0 0 120 40"
                    className="w-16 sm:w-20 h-8 sm:h-10 text-[#F05A24] filter drop-shadow-[0_0_8px_rgba(240,90,36,0.65)]"
                  >
                    <path
                      d="M 5,20 L 40,20 L 48,6 L 56,34 L 64,12 L 70,26 L 76,20 L 115,20"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>

                {/* 3D Extruded STANDBY MODE Heading */}
                <h2
                  className="text-base sm:text-xl md:text-2xl font-black text-[#F05A24] tracking-[0.32em] uppercase mb-1"
                  style={{
                    textShadow: "0 1px 0 #cc4414, 0 2px 0 #a3320c, 0 3px 0 #7a2206, 0 5px 8px rgba(0,0,0,0.8), 0 0 16px rgba(240,90,36,0.5)",
                  }}
                >
                  STANDBY MODE
                </h2>

                {/* NO ACTIVE TRANSMISSIONS Subtext */}
                <p
                  className="text-[9px] sm:text-[10px] md:text-[11px] font-bold text-[#727783] tracking-[0.26em] uppercase"
                  style={{ textShadow: "0 1px 2px rgba(0,0,0,0.8)" }}
                >
                  NO ACTIVE TRANSMISSIONS
                </p>
              </div>
            ) : (
              /* ==================== 3D LIVE BROADCAST TRANSMISSION ==================== */
              activeAnn?.image_data ? (
                <div className="absolute inset-0">
                  <img
                    src={activeAnn.image_data}
                    alt="Broadcast visual"
                    className="h-full w-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/10 pointer-events-none" />
                  <div
                    className="absolute bottom-3 left-0 right-0 text-[10px] sm:text-xs font-bold text-white tracking-[0.2em] uppercase"
                    style={{ textShadow: "0 1px 3px rgba(0,0,0,0.9)" }}
                  >
                    {authorDisplayName}
                  </div>
                </div>
              ) : (
                /* 3D TEXT MODE WITH CUSTOM TEMPLATES & EFFECTS */
                <div
                  className="relative z-10 flex flex-col items-center justify-center max-w-lg mx-auto w-full px-2"
                  style={{ transform: "translateZ(14px)", transformStyle: "preserve-3d" }}
                >
                  {/* Header Badge */}
                  <div className="flex items-center gap-2 mb-2 sm:mb-2.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#F05A24] shadow-[0_0_6px_#F05A24] animate-pulse" />
                    <span
                      className="text-[10px] sm:text-[11px] font-black tracking-[0.28em] text-[#F05A24] uppercase"
                      style={{ textShadow: "0 1px 2px rgba(0,0,0,0.8), 0 0 8px rgba(240,90,36,0.6)" }}
                    >
                      LIVE BROADCAST
                    </span>
                  </div>

                  {/* Dynamic Visual Effect (Carrier Wave / Radar / Hologram) */}
                  {effectId === "radar-sweep" ? (
                    <div className="relative w-12 h-12 mb-2 flex items-center justify-center">
                      <div className="absolute inset-0 rounded-full border border-cyan-500/40 animate-ping" style={{ animationDuration: "2s" }} />
                      <div className="w-8 h-8 rounded-full border border-cyan-400/80 shadow-[0_0_8px_#00E5FF] flex items-center justify-center">
                        <div className="w-1.5 h-1.5 rounded-full bg-cyan-300 shadow-[0_0_6px_#00E5FF]" />
                      </div>
                    </div>
                  ) : effectId === "glitch-scan" ? (
                    <div className="w-24 h-3 mb-2 flex items-center justify-between px-1">
                      <span className="w-2 h-1.5 bg-fuchsia-500 rounded-sm animate-pulse" />
                      <span className="w-8 h-0.5 bg-fuchsia-400 shadow-[0_0_6px_#E879F9]" />
                      <span className="w-3 h-1.5 bg-pink-500 rounded-sm animate-pulse" />
                      <span className="w-5 h-0.5 bg-fuchsia-400 shadow-[0_0_6px_#E879F9]" />
                    </div>
                  ) : effectId === "digital-matrix" ? (
                    <div className="flex items-center gap-1 mb-2">
                      <span className="w-1 h-3 bg-emerald-500 animate-pulse" />
                      <span className="w-1 h-5 bg-emerald-400 shadow-[0_0_6px_#10B981]" />
                      <span className="w-1 h-2 bg-emerald-600 animate-pulse" />
                      <span className="w-1 h-4 bg-emerald-400 shadow-[0_0_6px_#10B981]" />
                    </div>
                  ) : (
                    /* Default: Oscilloscope Carrier Pulse */
                    <div className="mb-2 opacity-90">
                      <svg viewBox="0 0 100 24" className="w-16 h-5 text-[#F05A24] filter drop-shadow-[0_0_6px_rgba(240,90,36,0.6)]">
                        <path
                          d="M 2,12 L 32,12 L 38,3 L 46,21 L 52,6 L 58,16 L 64,12 L 98,12"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </div>
                  )}

                  {/* 3D Extruded Broadcast Content */}
                  <h2
                    className={cn(
                      "text-lg sm:text-2xl md:text-3xl font-black tracking-tight leading-snug line-clamp-2 mb-2 transition-all",
                      templateId === "gradient-ocean" ? "text-cyan-200" :
                      templateId === "gradient-emerald" ? "text-emerald-200" :
                      templateId === "gradient-alert" ? "text-red-200" :
                      templateId === "solar-flare" ? "text-amber-200" :
                      templateId === "cyber-violet" ? "text-fuchsia-200" :
                      "text-[#F5F6F8]"
                    )}
                    style={{
                      textShadow:
                        templateId === "gradient-ocean"
                          ? "0 1px 0 #0077b6, 0 2px 0 #023e8a, 0 4px 10px rgba(0,0,0,0.9), 0 0 18px rgba(0,180,216,0.6)"
                          : templateId === "gradient-emerald"
                          ? "0 1px 0 #047857, 0 2px 0 #065f46, 0 4px 10px rgba(0,0,0,0.9), 0 0 18px rgba(16,185,129,0.6)"
                          : templateId === "gradient-alert"
                          ? "0 1px 0 #b91c1c, 0 2px 0 #7f1d1d, 0 4px 10px rgba(0,0,0,0.9), 0 0 18px rgba(239,68,68,0.6)"
                          : templateId === "solar-flare"
                          ? "0 1px 0 #b45309, 0 2px 0 #78350f, 0 4px 10px rgba(0,0,0,0.9), 0 0 18px rgba(245,158,11,0.6)"
                          : templateId === "cyber-violet"
                          ? "0 1px 0 #7e22ce, 0 2px 0 #581c87, 0 4px 10px rgba(0,0,0,0.9), 0 0 18px rgba(217,70,239,0.6)"
                          : "0 1px 0 #a8a29e, 0 2px 0 #57534e, 0 4px 10px rgba(0,0,0,0.9), 0 0 16px rgba(255,255,255,0.2)",
                    }}
                  >
                    {activeAnn?.content}
                  </h2>

                  {/* Clean Display Name Only (No "SOURCE:", No email) */}
                  <div
                    className="text-[10px] sm:text-[11px] font-bold text-[#8E93A2] tracking-[0.22em] uppercase mt-1"
                    style={{ textShadow: "0 1px 2px rgba(0,0,0,0.9)" }}
                  >
                    {authorDisplayName}
                  </div>
                </div>
              )
            )
          ) : (
            <div className="text-[#202328] font-bold text-xs tracking-[0.3em]">OFFLINE</div>
          )}
        </div>
      </motion.div>
    </div>
  );
}
