"use client";

import React from "react";
import {
  X,
  Calendar,
  Clock,
  MapPin,
  User,
  ShieldAlert,
  CheckCircle,
  FileText,
  AlertCircle,
} from "lucide-react";
import { AdminMeeting } from "./types";

interface AdminMeetingInspectModalProps {
  meeting: AdminMeeting | null;
  isOpen: boolean;
  onClose: () => void;
  onOverrideStatus: (meetingId: number, newStatus: string, remark?: string) => Promise<void>;
}

export function AdminMeetingInspectModal({
  meeting,
  isOpen,
  onClose,
  onOverrideStatus,
}: AdminMeetingInspectModalProps) {
  if (!isOpen || !meeting) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 pt-20 sm:pt-24 bg-background/60 backdrop-blur-md animate-fadeIn">
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative w-full max-w-2xl neu-raised rounded-3xl p-6 sm:p-8 border border-border shadow-2xl z-10 max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-start justify-between pb-4 border-b border-border/50">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-muted-foreground">
                Meeting #{meeting.id}
              </span>
              {meeting.has_vip && (
                <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-bold text-amber-600 border border-amber-500/20">
                  VIP Session
                </span>
              )}
            </div>
            <h3 className="text-xl font-bold text-foreground mt-1">
              {meeting.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="neu-press grid h-9 w-9 place-items-center rounded-full text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Meeting Details Grid */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="neu-inset rounded-2xl p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <Clock className="h-3.5 w-3.5 text-primary" />
              <span>Schedule &amp; Timing</span>
            </div>
            <p className="text-sm font-medium text-foreground">
              {meeting.start_time
                ? new Date(meeting.start_time).toLocaleString()
                : "No start time specified"}
            </p>
            {meeting.end_time && (
              <p className="text-xs text-muted-foreground">
                to {new Date(meeting.end_time).toLocaleString()}
              </p>
            )}
          </div>

          <div className="neu-inset rounded-2xl p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <MapPin className="h-3.5 w-3.5 text-primary" />
              <span>Location / Platform</span>
            </div>
            <p className="text-sm font-medium text-foreground">
              {meeting.location || "Microsoft Teams"}
            </p>
            <p className="text-xs text-muted-foreground">
              Organizer: {meeting.organizer_email || "System"}
            </p>
          </div>
        </div>

        {/* Status & Remarks */}
        <div className="mt-4 neu-inset rounded-2xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">Current Status</span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                meeting.status === "Scheduled"
                  ? "bg-emerald-500/15 text-emerald-600"
                  : meeting.status.includes("Pending")
                  ? "bg-amber-500/15 text-amber-600"
                  : "bg-destructive/15 text-destructive"
              }`}
            >
              {meeting.status}
            </span>
          </div>
          {meeting.remark && (
            <p className="text-xs text-muted-foreground italic border-t border-border/40 pt-2 mt-2">
              Note: &ldquo;{meeting.remark}&rdquo;
            </p>
          )}
        </div>

        {/* Attendees and Assigned Tasks */}
        <div className="mt-6">
          <h4 className="text-sm font-bold text-foreground flex items-center justify-between pb-2 border-b border-border/40">
            <span>Attendee Roster &amp; Preparation Items</span>
            <span className="text-xs font-normal text-muted-foreground">
              {meeting.attendees?.length || 0} participants
            </span>
          </h4>

          <div className="mt-3 space-y-2.5">
            {!meeting.attendees || meeting.attendees.length === 0 ? (
              <p className="text-xs text-muted-foreground py-4 text-center">
                No attendee records attached to this meeting event.
              </p>
            ) : (
              meeting.attendees.map((att, idx) => (
                <div
                  key={`${att.email}-${idx}`}
                  className="neu-inset rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3">
                    <div className="grid h-8 w-8 place-items-center rounded-full bg-primary/10 text-xs font-bold text-primary">
                      {att.email.slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {att.email}
                        </span>
                        {att.is_vip && (
                          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-600 border border-amber-500/20">
                            VIP
                          </span>
                        )}
                      </div>
                      {att.task_description && (
                        <p className="text-xs text-muted-foreground mt-0.5 line-clamp-1">
                          Prep Task: {att.task_description}
                        </p>
                      )}
                    </div>
                  </div>

                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold capitalize ${
                      att.status === "done"
                        ? "bg-emerald-500/15 text-emerald-600"
                        : "bg-amber-500/15 text-amber-600"
                    }`}
                  >
                    {att.status || "Assigned"}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="mt-6 flex items-center justify-end gap-3 pt-4 border-t border-border/50">
          <button
            type="button"
            onClick={onClose}
            className="neu-press rounded-2xl bg-secondary px-5 py-2.5 text-sm font-medium text-foreground hover:text-primary transition-colors cursor-pointer"
          >
            Close Inspector
          </button>
        </div>
      </div>
    </div>
  );
}
