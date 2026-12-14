"use client";
import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { EventDialog } from "./EventDialog";
import { useAuth } from "@/components/AuthProvider";
import { bindLiveReload, meetingsListUrl, syncWithTeams } from "@/lib/calendarSync";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import {
  DAY_LABELS,
  END_HOUR,
  START_HOUR,
  eventDates,
  formatHourLabel,
  formatIstTime,
  startOfWeek,
  type CalendarEvent,
} from "./events";

const HOUR_HEIGHT = 76;
const HOURS = Array.from({ length: END_HOUR - START_HOUR }, (_, i) => START_HOUR + i);
const API = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";

function graphDate(obj: any): Date | null {
  const raw = obj?.dateTime || obj;
  if (!raw) return null;
  const s = String(raw);
  const d = new Date(s.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(s) ? s : `${s}Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function slotKey(title: string | undefined, start: Date | string | null | undefined) {
  const t = String(title || "").trim().toLowerCase();
  const d = start instanceof Date ? start : new Date(String(start || ""));
  if (!t || Number.isNaN(d.getTime())) return t;
  return `${t}|${Math.round(d.getTime() / 60_000)}`;
}

function mergeCalendars(localMeetings: any[], graphEvents: any[]) {
  const local = Array.isArray(localMeetings) ? localMeetings : [];
  const graph = Array.isArray(graphEvents) ? graphEvents : [];
  const localGraphIds = new Set(
    local.map((m) => m.graph_event_id).filter(Boolean),
  );
  const localSlots = new Set(
    local.map((m) => slotKey(m.title, m.start_time)).filter(Boolean),
  );
  const extras = graph
    .filter((ev) => {
      if (!ev || ev.isCancelled || !ev.id || localGraphIds.has(ev.id)) return false;
      const startDt = graphDate(ev.start);
      if (!startDt) return false;
      // Same title+minute as a Sync meeting (including cancelled) — do not show a second "confirmed" Outlook block.
      if (localSlots.has(slotKey(ev.subject, startDt))) return false;
      return true;
    })
    .map((ev) => {
      const startDt = graphDate(ev.start);
      const endDt = graphDate(ev.end);
      if (!startDt) return null;
      const showAs = String(ev.showAs || "").toLowerCase();
      const tentative = showAs === "tentative";
      return {
        id: `ms-${ev.id}`,
        title: ev.subject || "Outlook event",
        start_time: startDt.toISOString(),
        end_time: (endDt || startDt).toISOString(),
        location: "Microsoft Outlook / Teams",
        status: tentative ? "Pending VIP Approval" : "Scheduled",
        organizer_email: "",
        attendees: [],
        source: "microsoft",
        is_organizer: false,
        is_vip: false,
        graph_event_id: ev.id,
      };
    })
    .filter(Boolean);
  return [...local, ...extras];
}

export function CalendarBoard() {
  const { user: account } = useAuth();
  const [view, setView] = useState<"week" | "day">("week");
  const [weekMode, setWeekMode] = useState<"work" | "full">("full");
  const [autoView, setAutoView] = useState(true);
  const [weekOffset, setWeekOffset] = useState(0);
  const [activeDay, setActiveDay] = useState(() => (new Date().getDay() + 6) % 7);
  const [selected, setSelected] = useState<CalendarEvent | null>(null);
  const [open, setOpen] = useState(false);
  const [meetings, setMeetings] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      try {
        const userEmail = account?.username || "";
        const [meetingsRes, graphRes] = await Promise.all([
          fetch(meetingsListUrl(userEmail), { credentials: "include" }),
          fetch(`${API}/my-calendar`, { credentials: "include" }),
        ]);
        const local = meetingsRes.ok ? await meetingsRes.json() : [];
        const graph = graphRes.ok ? await graphRes.json() : [];
        setMeetings(mergeCalendars(local, graph));
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    if (!account) return;
    void syncWithTeams();
    return bindLiveReload(load, 20000);
  }, [account]);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const apply = () => {
      if (autoView) setView(mq.matches ? "day" : "week");
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [autoView]);

  const weekStart = useMemo(() => {
    const d = startOfWeek(new Date());
    d.setDate(d.getDate() + weekOffset * 7);
    return d;
  }, [weekOffset]);

  const dynamicEvents = useMemo(() => {
    return meetings
      .filter((m: any) => !m.status?.includes("Cancelled") && !m.status?.includes("Declined"))
      .map((m: any) => {
        const startDt = new Date(m.start_time);
        const endDt = new Date(m.end_time || m.start_time);
        if (!m.end_time) endDt.setMinutes(endDt.getMinutes() + 30);
        
        // Match day mapping: Monday=0, Sunday=6 (as per startOfWeek logic)
        let day = startDt.getDay() - 1;
        if (day < 0) day = 6;
        
        const start = startDt.getHours() + startDt.getMinutes() / 60;
        const end = endDt.getHours() + endDt.getMinutes() / 60;
        
        return {
          id: String(m.id),
          title: m.source === "microsoft" && !String(m.title || "").startsWith("Outlook")
            ? `Outlook · ${m.title}`
            : m.title,
          day,
          start,
          end,
          location: m.location || "Online",
          status: m.status?.includes("Pending") ? "pending" : "scheduled",
          attendees: m.attendees,
          is_vip: m.is_vip,
          source: m.source === "microsoft" ? "microsoft" : "app",
          originalStart: startDt, // So we can filter by the exact week!
        } as CalendarEvent & { originalStart: Date };
      })
      .filter((e) => {
        // Only show events for the currently viewed week
        const weekEnd = new Date(weekStart);
        weekEnd.setDate(weekEnd.getDate() + 7);
        return e.originalStart >= weekStart && e.originalStart < weekEnd;
      });
  }, [meetings, weekStart]);

  const visibleDays = view === "week"
    ? (weekMode === "work" ? [0, 1, 2, 3, 4] : DAY_LABELS.map((_, i) => i))
    : [activeDay];

  const dayDate = (day: number) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + day);
    return d;
  };

  const rangeLabel = useMemo(() => {
    if (view === "day") {
      return dayDate(activeDay).toLocaleDateString("en-IN", {
        weekday: "long",
        day: "numeric",
        month: "short",
      });
    }
    const lastDay = weekMode === "work" ? 4 : 6;
    const end = dayDate(lastDay);
    return `${weekStart.toLocaleDateString("en-IN", { day: "numeric", month: "short" })} – ${end.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}`;
  }, [view, activeDay, weekStart, weekMode]);

  const shift = (dir: -1 | 1) => {
    if (view === "day") {
      const maxDay = weekMode === "work" ? 4 : 6;
      const next = activeDay + dir;
      if (next < 0) {
        setWeekOffset((w) => w - 1);
        setActiveDay(maxDay);
      } else if (next > maxDay) {
        setWeekOffset((w) => w + 1);
        setActiveDay(0);
      } else {
        setActiveDay(next);
      }
      return;
    }
    setWeekOffset((w) => w + dir);
  };

  const openEvent = (event: CalendarEvent) => {
    setSelected(event);
    setOpen(true);
  };

  const selectedDates = selected ? eventDates(selected, weekStart) : null;

  if (loading) {
    return <LoadingScreen className="min-h-[50vh]" />;
  }

  return (
    <div className="flex w-full flex-1 flex-col gap-4">
      {/* Toolbar */}
      <div className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-3xl neu-raised px-4 py-3 sm:flex sm:justify-between sm:px-6">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <div className="flex shrink-0 items-center gap-1 rounded-2xl neu-inset p-1">
            <button
              type="button"
              aria-label="Previous"
              onClick={() => shift(-1)}
              className="grid h-9 w-9 place-items-center rounded-xl text-muted-foreground transition hover:bg-card hover:text-primary"
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              aria-label="Next"
              onClick={() => shift(1)}
              className="grid h-9 w-9 place-items-center rounded-xl text-muted-foreground transition hover:bg-card hover:text-primary"
            >
              <ChevronRight size={18} />
            </button>
          </div>
          <div className="min-w-0">
            <p className="truncate font-display text-base font-extrabold tracking-tight text-foreground sm:text-lg">
              {rangeLabel}
            </p>
            <p className="truncate text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Asia/Kolkata · IST
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          {view === "week" && (
            <div
              className="flex items-center gap-1 rounded-2xl neu-inset p-1"
              role="group"
              aria-label="Week length"
            >
              {(
                [
                  { id: "work" as const, label: "5 days" },
                  { id: "full" as const, label: "7 days" },
                ]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={weekMode === opt.id}
                  onClick={() => {
                    setWeekMode(opt.id);
                    if (opt.id === "work" && activeDay > 4) setActiveDay(4);
                  }}
                  className={cn(
                    "rounded-xl px-2.5 py-2 text-[11px] font-bold uppercase tracking-[0.08em] transition sm:text-xs",
                    weekMode === opt.id
                      ? "bg-card text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
          <div
            className="flex items-center gap-1 rounded-2xl neu-inset p-1"
            role="group"
            aria-label="Calendar view"
          >
            {(["day", "week"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => {
                  setAutoView(false);
                  setView(v);
                }}
                className={cn(
                  "rounded-xl px-3 py-2 text-xs font-bold uppercase tracking-[0.12em] transition sm:text-sm sm:tracking-normal sm:capitalize",
                  view === v
                    ? "bg-primary text-primary-foreground shadow-md shadow-primary/25"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {v}
              </button>
            ))}
          </div>
          <Link
            href="/meetings/create"
            className="hidden items-center gap-2 rounded-2xl bg-primary px-4 py-2.5 text-sm font-bold text-primary-foreground shadow-lg shadow-primary/25 transition hover:scale-[1.03] lg:inline-flex"
          >
            <Plus size={16} /> New meeting
          </Link>
        </div>
      </div>

      {/* Grid */}
      <div className="flex w-full flex-1 flex-col overflow-hidden rounded-3xl neu-raised">
        {/* Day headers */}
        <div
          className="grid border-b border-border/70 bg-card/40"
          style={{
            gridTemplateColumns: `4rem repeat(${visibleDays.length}, minmax(0,1fr))`,
          }}
        >
          <div />
          {visibleDays.map((day) => {
            const d = dayDate(day);
            const isToday = d.toDateString() === new Date().toDateString();
            return (
              <button
                key={day}
                type="button"
                onClick={() => {
                  setActiveDay(day);
                  if (view === "week") return;
                }}
                className="flex flex-col items-center gap-1 px-2 py-3 text-center transition hover:bg-secondary/60"
              >
                <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
                  {DAY_LABELS[day]}
                </span>
                <span
                  className={cn(
                    "grid h-8 min-w-8 place-items-center rounded-xl px-2 font-display text-sm font-extrabold",
                    isToday
                      ? "bg-primary text-primary-foreground shadow-md shadow-primary/25"
                      : "text-foreground",
                  )}
                >
                  {d.getDate()}
                </span>
              </button>
            );
          })}
        </div>

        {/* Time grid */}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div
            className="grid w-full flex-1"
            style={{
              gridTemplateColumns: `4rem repeat(${visibleDays.length}, minmax(0,1fr))`,
              minHeight: HOURS.length * HOUR_HEIGHT,
            }}
          >
            {/* hour gutter */}
            <div className="relative border-r border-border/70">
              {HOURS.map((h, i) => (
                <span
                  key={h}
                  className="absolute right-2 -translate-y-1/2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"
                  style={{ top: `${(i / HOURS.length) * 100}%` }}
                >
                  {formatHourLabel(h)}
                </span>
              ))}
            </div>

            {visibleDays.map((day) => (
              <div key={day} className="relative border-r border-border/50 last:border-r-0">
                {HOURS.map((h, i) => (
                  <div
                    key={h}
                    className="absolute inset-x-0 border-t border-border/60"
                    style={{ top: `${(i / HOURS.length) * 100}%` }}
                  />
                ))}

                {dynamicEvents.filter((e) => e.day === day).map((event) => {
                  const dates = eventDates(event, weekStart);
                  const pending = event.status === "pending";
                  const fromOutlook = event.source === "microsoft";
                  return (
                    <button
                      key={event.id}
                      type="button"
                      onClick={() => openEvent(event)}
                      style={{
                        top: `${((event.start - START_HOUR) / HOURS.length) * 100}%`,
                        height: `calc(${((event.end - event.start) / HOURS.length) * 100}% - 6px)`,
                        marginTop: 3,
                      }}
                      className={cn(
                        "absolute inset-x-1.5 flex flex-col items-start gap-0.5 overflow-hidden rounded-[14px] p-2 text-left transition-all duration-300 hover:z-50 hover:scale-[1.08] hover:shadow-2xl border border-transparent group",
                        pending
                          ? "border-amber-deep/30 bg-amber-soft text-amber-deep shadow-sm hover:border-amber-deep/60"
                          : fromOutlook
                            ? "border-[#0b5cab] bg-[#0078D4] text-white shadow-sm hover:shadow-md"
                            : "bg-primary text-primary-foreground shadow-sm shadow-primary/20 hover:shadow-primary/40",
                      )}
                    >
                      <span className="text-[11px] sm:text-xs font-extrabold leading-tight w-full truncate group-hover:whitespace-normal group-hover:overflow-visible">
                        {event.title}
                      </span>
                      
                      <span className={cn(
                        "text-[9px] font-semibold opacity-90 transition-all",
                        event.end - event.start <= 0.5 ? "hidden group-hover:block mt-1" : "block mt-0.5"
                      )}>
                        {formatIstTime(dates.start)} – {formatIstTime(dates.end)}
                      </span>
                      
                      <span className="hidden group-hover:block text-[9px] opacity-80 mt-1 w-full truncate">
                        {event.location}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>

      <EventDialog
        event={selected}
        dates={selectedDates}
        open={open}
        onOpenChange={setOpen}
      />
    </div>
  );
}
