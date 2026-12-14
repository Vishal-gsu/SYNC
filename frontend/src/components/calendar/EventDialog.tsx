"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Clock,
  MapPin,
  RotateCcw,
  Users,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  formatIstDate,
  formatIstTime,
  type CalendarEvent,
} from "./events";
import { DeclineModal } from "@/components/meetings/DeclineModal";
import { useState } from "react";

interface EventDialogProps {
  event: CalendarEvent | null;
  dates: { start: Date; end: Date } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const inputClass =
  "w-full rounded-xl border-0 neu-inset px-4 py-3 text-sm font-medium text-foreground outline-none ring-primary/40 transition focus:ring-2";

export function EventDialog({ event, dates, open, onOpenChange }: EventDialogProps) {
  const router = useRouter();
  const [showDecline, setShowDecline] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  const pending = event?.status === "pending";
  const fromOutlook = event?.source === "microsoft";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg overflow-hidden rounded-3xl border-0 neu-raised p-0 shadow-none">
        <div className="relative">
          <div
            aria-hidden
            className="pointer-events-none absolute left-0 top-0 h-64 w-full opacity-30"
            style={{
              background: pending
                ? "radial-gradient(ellipse at 50% -20%, var(--color-amber-400), transparent 70%)"
                : "radial-gradient(ellipse at 50% -20%, var(--primary), transparent 70%)",
            }}
          />
          <div className="relative p-6 sm:p-8">
            <DialogHeader className="mb-8">
              <div className="mb-5 flex items-center justify-between">
                <span
                  className={cn(
                    "inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs font-bold uppercase tracking-wider shadow-sm",
                    pending
                      ? "bg-amber-soft text-amber-deep shadow-amber-deep/20"
                      : fromOutlook
                        ? "bg-[#0078D4] text-white shadow-[#0078D4]/20"
                        : "bg-primary text-primary-foreground shadow-primary/20",
                  )}
                >
                  <span
                    className={cn(
                      "size-2 animate-pulse rounded-full",
                      pending ? "bg-amber-deep" : "bg-white",
                    )}
                  />
                  {pending ? "Needs Approval" : fromOutlook ? "Outlook / Teams" : "Scheduled"}
                </span>
              </div>
              <DialogTitle className="font-display text-2xl font-extrabold leading-tight tracking-tight text-foreground">
                {event?.title ?? "Meeting"}
              </DialogTitle>
              <DialogDescription className="text-sm text-muted-foreground">
                Review the meeting details below, then reschedule or cancel.
              </DialogDescription>
            </DialogHeader>

            <div className="mt-6 space-y-3">
              <DetailRow
                icon={<CalendarClock size={16} />}
                label="Date"
                value={dates ? formatIstDate(dates.start) : "-"}
              />
              <DetailRow
                icon={<Clock size={16} />}
                label="Time (IST)"
                value={
                  dates
                    ? `${formatIstTime(dates.start)} - ${formatIstTime(dates.end)}`
                    : "-"
                }
              />
              {event?.attendees && event.attendees.length > 0 ? (
                <div className="rounded-2xl neu-inset px-4 py-3 space-y-2">
                  <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
                    <Users size={14} className="text-primary" />
                    <span>Attendees</span>
                  </div>
                  <div className="flex flex-col gap-2">
                    {event.attendees.map((a, i) => (
                      <div key={i} className="flex items-center justify-between gap-2 border-b border-border/40 pb-2 last:border-0 last:pb-0">
                        <div className="flex flex-col min-w-0 flex-1">
                          <span className="truncate font-medium text-sm">{a.email}</span>
                          {a.task_description && (
                            <span className="text-xs text-muted-foreground truncate">{a.task_description}</span>
                          )}
                        </div>
                        {a.is_vip && (
                          <span className="shrink-0 text-[10px] font-bold text-primary uppercase tracking-widest bg-primary/10 px-2 py-0.5 rounded-full">VIP</span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <DetailRow
                  icon={<Users size={16} />}
                  label="Attendees"
                  value="-"
                />
              )}
              <DetailRow
                icon={<MapPin size={16} />}
                label="Location"
                value={event?.location ?? "—"}
              />

              <div className="grid grid-cols-1 gap-3 pt-3 sm:grid-cols-2">
                {fromOutlook ? (
                  <p className="sm:col-span-2 text-sm text-muted-foreground rounded-2xl neu-inset px-4 py-3">
                    This event lives on Microsoft Outlook / Teams. It is shown here for sync, and should be changed in Outlook.
                  </p>
                ) : pending && event?.is_vip ? (
                  <>
                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={async () => {
                        if (event?.id) {
                          if (isProcessing) return;
                          setIsProcessing(true);
                          try {
                            await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/approve-meeting`, {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              credentials: "include",
                              body: JSON.stringify({ meeting_id: parseInt(event.id) })
                            });
                            toast.success("Meeting approved!");
                            window.location.reload();
                          } catch (err) {
                            toast.error("Failed to approve meeting.");
                          } finally {
                            setIsProcessing(false);
                          }
                        }
                      }}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-success/15 px-4 py-3 text-sm font-bold text-success shadow-lg shadow-success/10 transition hover:scale-[1.02] hover:bg-success/25 disabled:opacity-50"
                    >
                      <CheckCircle2 size={16} /> {isProcessing ? "Approving..." : "Approve"}
                    </button>
                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={() => setShowDecline(true)}
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-destructive/40 px-4 py-3 text-sm font-bold text-destructive shadow-lg shadow-destructive/10 transition hover:scale-[1.02] hover:bg-destructive/10 disabled:opacity-50"
                    >
                      <XCircle size={16} /> Decline
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        if (event?.id) {
                          onOpenChange(false);
                          router.push(`/meetings/create?rebook_id=${event.id}`);
                        }
                      }}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-info px-4 py-3 text-sm font-bold text-info-foreground shadow-lg shadow-info/25 transition hover:scale-[1.02] hover:shadow-xl"
                    >
                      <RotateCcw size={16} /> Reschedule
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (event?.id) {
                          try {
                            await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/meetings/${event.id}/cancel`, {
                              method: "PUT",
                              headers: { "Content-Type": "application/json" },
                              credentials: "include",
                            });
                            toast.success("Meeting cancelled", {
                              description: "Attendees will be notified.",
                            });
                            window.location.reload();
                          } catch (err) {
                            toast.error("Failed to cancel meeting.");
                          }
                        }
                        onOpenChange(false);
                      }}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-destructive px-4 py-3 text-sm font-bold text-destructive-foreground shadow-lg shadow-destructive/25 transition hover:scale-[1.02] hover:shadow-xl"
                    >
                      <XCircle size={16} /> Cancel Meeting
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </DialogContent>

      {showDecline && event?.id && (
        <DeclineModal
          meetingId={event.id}
          open={showDecline}
          onOpenChange={(o) => {
            if (!o) setShowDecline(false);
          }}
          onSuccess={() => {
            onOpenChange(false);
            window.location.reload();
          }}
        />
      )}
    </Dialog>
  );
}

function DetailRow({
  icon,
  label,
  value,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl neu-inset px-4 py-3">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-card text-primary shadow-sm">
        {icon}
      </span>
      <div className="min-w-0">
        <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-muted-foreground">
          {label}
        </p>
        <p className="truncate text-sm font-semibold text-foreground">{value}</p>
      </div>
    </div>
  );
}
