"use client";

import { useEffect, useState } from "react";
import { Phone, Clock, Calendar, CheckCircle2, XCircle, PhoneOff, PhoneCall, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

interface CallDispositionBarProps {
  onCompleteCall: (payload: {
    disposition: string;
    duration_seconds: number;
    scheduled_callback?: string;
    advance_to_next: boolean;
    remark?: string;
  }) => Promise<void>;
  isLoading: boolean;
  leadName: string;
  isCallInProgress: boolean;
  onStartCall: () => void;
  onCancelCall: (durationSeconds: number) => void;
  onNextLead?: (durationSeconds?: number) => void;
  onRememberOutcome?: (info: { disposition: string; durationSeconds: number; scheduledCallback?: string; tag?: string }) => void;
  onPrevLead?: () => void;
  hasNextLead?: boolean;
  hasPrevLead?: boolean;
  callBlocked?: string;
}

export function CallDispositionBar({
  onCompleteCall,
  isLoading,
  leadName,
  isCallInProgress,
  onStartCall,
  onCancelCall,
  onNextLead,
  onRememberOutcome,
  onPrevLead,
  hasNextLead,
  hasPrevLead,
  callBlocked,
}: CallDispositionBarProps) {
  const [duration, setDuration] = useState(0);
  const [showCallbackModal, setShowCallbackModal] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  // Live Call Timer: ticks ONLY when isCallInProgress is true
  useEffect(() => {
    let interval: NodeJS.Timeout | null = null;
    if (isCallInProgress) {
      interval = setInterval(() => {
        setDuration((prev) => prev + 1);
      }, 1000);
    } else {
      setDuration(0);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isCallInProgress]);

  // Reset tag and modal on lead change
  useEffect(() => {
    setSelectedTag(null);
    setShowCallbackModal(false);
  }, [leadName]);

  const formatTime = (secs: number) => {
    const mins = Math.floor(secs / 60);
    const remaining = secs % 60;
    return `${mins.toString().padStart(2, "0")}:${remaining.toString().padStart(2, "0")}`;
  };

  // Keyboard Shortcuts (Space/C to start call, 1-5 to dispost)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isLoading) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if (!isCallInProgress) {
        if ((e.code === "Space" || e.key.toLowerCase() === "c") && !callBlocked) {
          e.preventDefault();
          onStartCall();
        }
        return;
      }

      if (e.key === "Escape" || e.key === "1") {
        e.preventDefault();
        handleDisposition("Connected", false);
        return;
      }

      if (e.key === "2") {
        handleDisposition("No Answer", false);
      } else if (e.key === "3") {
        handleDisposition("Busy", false);
      } else if (e.key === "4") {
        setShowCallbackModal(true);
      } else if (e.key === "5") {
        handleDisposition("Not Interested", false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isCallInProgress, duration, selectedTag, isLoading, callBlocked]);

  const handleDisposition = (disposition: string, _advanceToNext: boolean, callbackIso?: string) => {
    onRememberOutcome?.({
      disposition,
      durationSeconds: duration,
      scheduledCallback: callbackIso,
      tag: selectedTag || undefined,
    });
    onCancelCall(duration);
  };

  const scheduleCallbackAt = (when: Date) => {
    handleDisposition("Callback Scheduled", false, when.toISOString());
    setShowCallbackModal(false);
  };

  const scheduleCallbackPreset = (hoursFromNow: number) => {
    const when = new Date();
    when.setHours(when.getHours() + hoursFromNow);
    scheduleCallbackAt(when);
  };

  const scheduleAtHour = (daysAhead: number, hour: number) => {
    const when = new Date();
    when.setDate(when.getDate() + daysAhead);
    when.setHours(hour, 0, 0, 0);
    scheduleCallbackAt(when);
  };

  return (
    <div className="relative w-full rounded-2xl neu-flat border border-border/60 bg-card px-3 py-2.5 shadow-lg backdrop-blur-md">
      <div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[1fr_auto_1fr] sm:gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="hidden min-w-0 items-center gap-2 sm:flex">
            <span className="truncate text-xs font-semibold text-foreground">{leadName || "Select a lead"}</span>
            <span className="flex shrink-0 items-center gap-1 font-mono text-[11px] text-muted-foreground">
              <Clock className="h-3 w-3" />
              {formatTime(duration)}
            </span>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            {["High Interest", "Wants Pricing", "Decision Maker Out", "NABL Facility"].map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setSelectedTag(selectedTag === tag ? null : tag)}
                className={cn(
                  "rounded-lg px-2 py-1 text-[11px] font-medium transition-all cursor-pointer",
                  selectedTag === tag
                    ? "bg-primary text-primary-foreground font-bold shadow-sm"
                    : "neu-press bg-secondary/40 text-foreground border border-border/40 hover:bg-secondary/60"
                )}
              >
                {tag}
              </button>
            ))}
          </div>
        </div>

        <div className="shrink-0">
          {!isCallInProgress ? (
            <button
              type="button"
              disabled={isLoading || !leadName || Boolean(callBlocked)}
              onClick={onStartCall}
              className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground shadow-md shadow-primary/20 hover:opacity-90 active:scale-95 disabled:opacity-50 cursor-pointer"
              title={callBlocked || "Press Space or C to connect"}
            >
              <PhoneCall className="h-4 w-4" />
              <span>Connect</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={isLoading}
              onClick={() => handleDisposition("Connected", false)}
              className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground shadow-md hover:opacity-90 active:scale-95 disabled:opacity-50 cursor-pointer"
              title="Press Escape to disconnect and save this call"
            >
              <PhoneOff className="h-4 w-4" />
              <span>Disconnect</span>
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-1.5">
          {onPrevLead && (
            <button
              type="button"
              onClick={onPrevLead}
              disabled={!hasPrevLead || isLoading}
              className="flex items-center gap-1 rounded-xl border border-border/70 bg-secondary/50 px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-secondary disabled:opacity-30 cursor-pointer transition-all"
              title="Previous person in queue"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>Prev</span>
            </button>
          )}
          {onNextLead && (
            <button
              type="button"
              onClick={() => onNextLead()}
              disabled={!hasNextLead || isLoading}
              className="flex items-center gap-1 rounded-xl border border-border/70 bg-secondary/50 px-2.5 py-1.5 text-xs font-semibold text-foreground hover:bg-secondary disabled:opacity-30 cursor-pointer transition-all"
              title="Open the next person. This does not finish the profile."
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
      {(callBlocked || isCallInProgress) && (
        <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
          {callBlocked && <span className="text-[11px] font-semibold text-foreground">{callBlocked}</span>}
          {isCallInProgress && (
            <>
              <button type="button" disabled={isLoading} onClick={() => handleDisposition("No Answer", false)} className="neu-press flex items-center gap-1 rounded-lg border border-border/70 px-2 py-1 text-[11px] font-semibold text-foreground hover:bg-secondary disabled:opacity-50 cursor-pointer" title="Press 2">
                <Phone className="h-3 w-3" /> No Answer
              </button>
              <button type="button" disabled={isLoading} onClick={() => handleDisposition("Busy", false)} className="neu-press flex items-center gap-1 rounded-lg border border-border/70 px-2 py-1 text-[11px] font-semibold text-foreground hover:bg-secondary disabled:opacity-50 cursor-pointer" title="Press 3">
                <PhoneOff className="h-3 w-3" /> Busy
              </button>
              <button type="button" disabled={isLoading} onClick={() => setShowCallbackModal(true)} className="neu-press flex items-center gap-1 rounded-lg border border-border/70 px-2 py-1 text-[11px] font-semibold text-foreground hover:bg-secondary disabled:opacity-50 cursor-pointer" title="Press 4">
                <Calendar className="h-3 w-3" /> Callback
              </button>
              <button type="button" disabled={isLoading} onClick={() => handleDisposition("Not Interested", false)} className="neu-press flex items-center gap-1 rounded-lg border border-destructive/40 px-2 py-1 text-[11px] font-semibold text-destructive hover:bg-destructive/10 disabled:opacity-50 cursor-pointer" title="Press 5">
                <XCircle className="h-3 w-3" /> Not Interested
              </button>
            </>
          )}
        </div>
      )}

      {/* Quick Callback Selection Popover */}
      {showCallbackModal && (
        <div className="absolute right-4 bottom-full z-50 mb-2 w-72 rounded-2xl neu-flat border border-border/60 bg-card p-3 shadow-2xl backdrop-blur-xl">
          <div className="flex items-center justify-between pb-2 border-b border-border/40">
            <span className="text-xs font-bold text-foreground">Schedule Next Callback</span>
            <button
              type="button"
              onClick={() => setShowCallbackModal(false)}
              className="text-muted-foreground hover:text-foreground text-xs font-bold cursor-pointer"
            >
              ✕
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2 pt-2 text-xs">
            <button
              type="button"
              onClick={() => scheduleCallbackPreset(2)}
              className="neu-inset rounded-xl p-2 text-left hover:border-primary/40 font-medium cursor-pointer"
            >
              In 2 Hours
            </button>
            <button
              type="button"
              onClick={() => scheduleAtHour(0, 16)}
              className="neu-inset rounded-xl p-2 text-left hover:border-primary/40 font-medium cursor-pointer"
            >
              This Afternoon
            </button>
            <button
              type="button"
              onClick={() => scheduleAtHour(1, 10)}
              className="neu-inset rounded-xl p-2 text-left hover:border-primary/40 font-medium cursor-pointer"
            >
              Tomorrow 10 AM
            </button>
            <button
              type="button"
              onClick={() => scheduleAtHour(2, 10)}
              className="neu-inset rounded-xl p-2 text-left hover:border-primary/40 font-medium cursor-pointer"
            >
              In 2 Days
            </button>
            <label className="col-span-2 text-[11px] text-muted-foreground">
              Or pick a time
              <input
                type="datetime-local"
                className="mt-1 w-full rounded-xl border border-border bg-background p-2 text-foreground"
                onChange={(event) => {
                  if (!event.target.value) return;
                  scheduleCallbackAt(new Date(event.target.value));
                }}
              />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
