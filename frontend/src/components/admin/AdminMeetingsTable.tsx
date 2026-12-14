"use client";

import React, { useState } from "react";
import {
  Search,
  Filter,
  Calendar,
  Trash2,
  Users,
  AlertCircle,
  RefreshCw,
  Eye,
  CheckCircle,
  Clock,
  MapPin,
  Sparkles,
} from "lucide-react";
import { AdminMeeting } from "./types";
import { AdminMeetingInspectModal } from "./AdminMeetingInspectModal";
import { LoadingInline } from "@/components/ui/LoadingInline";

interface AdminMeetingsTableProps {
  meetings: AdminMeeting[];
  loading: boolean;
  heading?: string;
  description?: string;
  onOverrideStatus: (
    meetingId: number,
    newStatus: string,
    remark?: string
  ) => Promise<void>;
  onDeleteMeeting: (meetingId: number) => Promise<void>;
  onRefresh: () => void;
}

export function AdminMeetingsTable({
  meetings,
  loading,
  heading = "Meetings Management & Approvals",
  description = "Audit schedules, inspect participant tasks, and override VIP approval states.",
  onOverrideStatus,
  onDeleteMeeting,
  onRefresh,
}: AdminMeetingsTableProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [vipFilter, setVipFilter] = useState("all");

  const [inspectingMeeting, setInspectingMeeting] = useState<AdminMeeting | null>(null);
  const [updatingMeetingId, setUpdatingMeetingId] = useState<number | null>(null);
  const [deletingMeetingId, setDeletingMeetingId] = useState<number | null>(null);

  const filteredMeetings = meetings.filter((m) => {
    const q = search.toLowerCase().trim();
    const matchesSearch =
      !q ||
      m.title.toLowerCase().includes(q) ||
      (m.location && m.location.toLowerCase().includes(q)) ||
      (m.organizer_email && m.organizer_email.toLowerCase().includes(q)) ||
      String(m.id).includes(q);

    const matchesStatus =
      statusFilter === "all" ||
      m.status.toLowerCase() === statusFilter.toLowerCase();

    const matchesVip =
      vipFilter === "all" ||
      (vipFilter === "vip" && m.has_vip) ||
      (vipFilter === "standard" && !m.has_vip);

    return matchesSearch && matchesStatus && matchesVip;
  });

  const handleStatusChange = async (meetingId: number, newStatus: string) => {
    setUpdatingMeetingId(meetingId);
    try {
      await onOverrideStatus(
        meetingId,
        newStatus,
        `Status updated to ${newStatus} by Administrator`
      );
    } finally {
      setUpdatingMeetingId(null);
    }
  };

  const handleDelete = async (meetingId: number) => {
    if (
      !window.confirm(
        `Are you sure you want to delete meeting #${meetingId}? Associated attendee tasks will also be removed.`
      )
    ) {
      return;
    }
    setDeletingMeetingId(meetingId);
    try {
      await onDeleteMeeting(meetingId);
    } finally {
      setDeletingMeetingId(null);
    }
  };

  const getStatusBadgeColor = (status: string) => {
    if (status === "Scheduled")
      return "text-emerald-600 bg-emerald-500/10 border-emerald-500/30";
    if (status.includes("Pending"))
      return "text-amber-600 bg-amber-500/10 border-amber-500/30";
    if (status === "Cancelled" || status === "Declined")
      return "text-destructive bg-destructive/10 border-destructive/30";
    return "text-muted-foreground bg-secondary border-border/40";
  };

  return (
    <div className="space-y-6">
      {/* Header and Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <span>{heading}</span>
            <span className="neu-inset px-2.5 py-0.5 rounded-full text-xs font-semibold text-primary">
              {filteredMeetings.length} of {meetings.length}
            </span>
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            {description}
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="neu-press inline-flex items-center gap-2 rounded-2xl bg-secondary px-4 py-2.5 text-sm font-medium text-foreground hover:text-primary transition-colors cursor-pointer"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh Meetings</span>
        </button>
      </div>

      {/* Filters Toolbar */}
      <div className="neu-raised rounded-3xl p-4 sm:p-5 border border-border/40 space-y-3">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          {/* Search bar */}
          <div className="neu-inset flex items-center gap-2.5 rounded-2xl px-4 py-2.5 md:col-span-6">
            <Search className="h-4 w-4 text-muted-foreground shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by meeting title, organizer, location, ID..."
              className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                Clear
              </button>
            )}
          </div>

          {/* Status Filter */}
          <div className="md:col-span-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full neu-inset rounded-2xl px-3.5 py-2.5 text-sm text-foreground bg-transparent focus:outline-none cursor-pointer"
            >
              <option value="all" className="bg-card text-foreground">All Meeting Statuses</option>
              <option value="Scheduled" className="bg-card text-foreground">Scheduled</option>
              <option value="Pending VIP Approval" className="bg-card text-foreground">Pending VIP Approval</option>
              <option value="Cancelled" className="bg-card text-foreground">Cancelled</option>
              <option value="Declined" className="bg-card text-foreground">Declined</option>
            </select>
          </div>

          {/* VIP Filter */}
          <div className="md:col-span-3">
            <select
              value={vipFilter}
              onChange={(e) => setVipFilter(e.target.value)}
              className="w-full neu-inset rounded-2xl px-3.5 py-2.5 text-sm text-foreground bg-transparent focus:outline-none cursor-pointer"
            >
              <option value="all" className="bg-card text-foreground">All Tiers (VIP &amp; Standard)</option>
              <option value="vip" className="bg-card text-foreground">VIP Sessions Only</option>
              <option value="standard" className="bg-card text-foreground">Standard Sessions</option>
            </select>
          </div>
        </div>
      </div>

      {/* Meetings Table */}
      <div className="neu-raised rounded-3xl overflow-hidden border border-border/40">
        <div className="overflow-x-auto min-w-[850px]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border/60 bg-secondary/50 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="py-4 pl-6 pr-3">Meeting Info</th>
                <th className="px-3 py-4">Timing</th>
                <th className="px-3 py-4">Organizer</th>
                <th className="px-3 py-4">VIP Tier</th>
                <th className="px-3 py-4">Attendees</th>
                <th className="px-3 py-4">Status Override</th>
                <th className="py-4 pl-3 pr-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {filteredMeetings.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground">
                    <Calendar className="h-10 w-10 mx-auto text-muted-foreground/50 mb-2" />
                    <p className="font-medium text-foreground">No meetings found</p>
                    <p className="text-xs mt-1">Try adjusting the filter options or search term.</p>
                  </td>
                </tr>
              ) : (
                filteredMeetings.map((m) => {
                  const isUpdating = updatingMeetingId === m.id;
                  const isDeleting = deletingMeetingId === m.id;

                  return (
                    <tr
                      key={m.id}
                      className="hover:bg-secondary/30 transition-colors"
                    >
                      {/* Meeting Title & Location */}
                      <td className="py-4 pl-6 pr-3 max-w-[260px]">
                        <div className="flex items-start gap-2.5">
                          <span className="font-mono text-xs text-muted-foreground mt-0.5">
                            #{m.id}
                          </span>
                          <div>
                            <p className="font-semibold text-foreground leading-snug line-clamp-2">
                              {m.title}
                            </p>
                            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground mt-1">
                              <MapPin className="h-3 w-3 text-primary shrink-0" />
                              {m.location || "Microsoft Teams"}
                            </span>
                          </div>
                        </div>
                      </td>

                      {/* Timing */}
                      <td className="px-3 py-4 whitespace-nowrap text-xs">
                        <div className="flex flex-col">
                          <span className="font-medium text-foreground">
                            {m.start_time
                              ? new Date(m.start_time).toLocaleDateString(undefined, {
                                  month: "short",
                                  day: "numeric",
                                  year: "numeric",
                                })
                              : "No date"}
                          </span>
                          <span className="text-muted-foreground">
                            {m.start_time
                              ? new Date(m.start_time).toLocaleTimeString(undefined, {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })
                              : ""}
                          </span>
                        </div>
                      </td>

                      {/* Organizer */}
                      <td className="px-3 py-4 max-w-[150px]">
                        <span
                          className="truncate text-xs font-medium text-foreground block"
                          title={m.organizer_email || "System"}
                        >
                          {m.organizer_email || "System"}
                        </span>
                      </td>

                      {/* VIP Tier */}
                      <td className="px-3 py-4 whitespace-nowrap">
                        {m.has_vip ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-600 border border-amber-500/30">
                            <Sparkles className="h-3 w-3" /> VIP Session
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">Standard</span>
                        )}
                      </td>

                      {/* Attendees */}
                      <td className="px-3 py-4 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setInspectingMeeting(m)}
                          className="neu-press inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium text-foreground hover:text-primary transition-colors cursor-pointer"
                        >
                          <Users className="h-3.5 w-3.5 text-primary" />
                          <span>{m.attendees?.length || 0} roster</span>
                        </button>
                      </td>

                      {/* Status Override Dropdown */}
                      <td className="px-3 py-4 whitespace-nowrap">
                        <div className="relative inline-block">
                          <select
                            disabled={isUpdating}
                            value={m.status}
                            onChange={(e) => handleStatusChange(m.id, e.target.value)}
                            className={`rounded-xl px-2.5 py-1.5 text-xs font-semibold border transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-primary/50 ${getStatusBadgeColor(
                              m.status
                            )}`}
                          >
                            <option value="Scheduled" className="bg-card text-foreground">Scheduled</option>
                            <option value="Pending VIP Approval" className="bg-card text-foreground">Pending VIP Approval</option>
                            <option value="Cancelled" className="bg-card text-foreground">Cancelled</option>
                            <option value="Declined" className="bg-card text-foreground">Declined</option>
                          </select>
                          {isUpdating && (
                            <LoadingInline size="sm" className="absolute right-1 top-2" />
                          )}
                        </div>
                      </td>

                      {/* Actions */}
                      <td className="py-4 pl-3 pr-6 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            title="Inspect Details"
                            onClick={() => setInspectingMeeting(m)}
                            className="neu-press grid h-8 w-8 place-items-center rounded-full text-muted-foreground hover:text-primary transition-colors cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            title="Delete Meeting"
                            disabled={isDeleting}
                            onClick={() => handleDelete(m.id)}
                            className="neu-press grid h-8 w-8 place-items-center rounded-full text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
                          >
                            {isDeleting ? (
                              <LoadingInline size="sm" tone="current" className="text-destructive" />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inspect Dialog */}
      <AdminMeetingInspectModal
        meeting={inspectingMeeting}
        isOpen={!!inspectingMeeting}
        onClose={() => setInspectingMeeting(null)}
        onOverrideStatus={onOverrideStatus}
      />
    </div>
  );
}
