"use client";

import React from "react";
import { Download, X, CheckSquare, Calendar, Bug, ArrowLeft } from "lucide-react";
import type { AdminUserOverview, AdminUserOverviewMeeting, AdminUserOverviewTask } from "./types";

function csvEscape(value: unknown) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}

function toCsv(rows: Record<string, unknown>[]) {
  if (!rows.length) return "";
  const keys = Object.keys(rows[0]);
  return [keys.join(","), ...rows.map((row) => keys.map((k) => csvEscape(row[k])).join(","))].join("\n");
}

function downloadBlob(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function fmtWhen(value?: string | null) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

interface AdminUserDossierProps {
  overview: AdminUserOverview;
  onClose: () => void;
}

export function AdminUserDossier({ overview, onClose }: AdminUserDossierProps) {
  const email = overview.user.email;
  const stamp = new Date().toISOString().slice(0, 10);

  const exportJson = () => {
    downloadBlob(
      `${email}-overview-${stamp}.json`,
      JSON.stringify(overview, null, 2),
      "application/json",
    );
  };

  const exportCsv = () => {
    const taskRows = (list: AdminUserOverviewTask[], kind: string) =>
      list.map((t) => ({
        kind,
        id: t.id,
        title: t.title,
        status: t.status,
        priority: t.priority,
        assignees: (t.assignees || []).join("; "),
        assignor: t.assignor_email,
        start: t.start_date || "",
        due: t.due_date || "",
      }));
    const meetingRows = (list: AdminUserOverviewMeeting[], kind: string) =>
      list.map((m) => ({
        kind,
        id: m.id,
        title: m.title,
        status: m.status,
        start: m.start_time || "",
        end: m.end_time || "",
        organizer: m.organizer_email,
        attendees: (m.attendees || []).join("; "),
      }));
    const rows = [
      ...taskRows(overview.tasks_assigned, "task_assigned"),
      ...taskRows(overview.tasks_delegated, "task_delegated"),
      ...meetingRows(overview.meetings_attended, "meeting_attended"),
      ...meetingRows(overview.meetings_organized, "meeting_organized"),
      ...overview.issues.map((i) => ({
        kind: "issue",
        id: i.id,
        title: i.title,
        status: i.status,
        assignees: i.assigned_to || "",
        assignor: i.creator_email || "",
        start: i.created_at || "",
        due: "",
      })),
    ];
    const csv = toCsv(rows as Record<string, unknown>[]);
    downloadBlob(`${email}-overview-${stamp}.csv`, csv, "text/csv;charset=utf-8");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={onClose}
            className="mb-3 inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to directory
          </button>
          <h2 className="text-xl font-bold tracking-tight text-foreground">
            {overview.user.name || "Member"} — export dossier
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">{email}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={exportCsv}
            className="neu-press inline-flex items-center gap-2 rounded-2xl bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground"
          >
            <Download className="h-4 w-4" /> Export CSV
          </button>
          <button
            type="button"
            onClick={exportJson}
            className="neu-press inline-flex items-center gap-2 rounded-2xl bg-secondary px-4 py-2.5 text-sm font-medium text-foreground"
          >
            <Download className="h-4 w-4" /> Export JSON
          </button>
          <button
            type="button"
            onClick={onClose}
            className="neu-press grid h-10 w-10 place-items-center rounded-2xl text-muted-foreground"
            aria-label="Close dossier"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Stat label="Tasks assigned" value={overview.summary.tasks_assigned} />
        <Stat label="Tasks delegated" value={overview.summary.tasks_delegated} />
        <Stat label="Meetings attended" value={overview.summary.meetings_attended} />
        <Stat label="Meetings organized" value={overview.summary.meetings_organized} />
        <Stat label="Issues" value={overview.summary.issues} />
      </div>

      <Section icon={<CheckSquare className="h-4 w-4" />} title="Tasks assigned to this user">
        <TaskTable rows={overview.tasks_assigned} empty="No tasks assigned to this user." />
      </Section>
      <Section icon={<CheckSquare className="h-4 w-4" />} title="Tasks this user delegated">
        <TaskTable rows={overview.tasks_delegated} empty="No delegated tasks." />
      </Section>
      <Section icon={<Calendar className="h-4 w-4" />} title="Meetings attended">
        <MeetingTable rows={overview.meetings_attended} empty="No meetings attended." />
      </Section>
      <Section icon={<Calendar className="h-4 w-4" />} title="Meetings organized">
        <MeetingTable rows={overview.meetings_organized} empty="No meetings organized." />
      </Section>
      <Section icon={<Bug className="h-4 w-4" />} title="Issues">
        {overview.issues.length === 0 ? (
          <p className="px-6 py-8 text-sm text-muted-foreground">No issues linked to this user.</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border/60 bg-secondary/50 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="py-3 pl-6 pr-3">Title</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3">Creator</th>
                <th className="py-3 pl-3 pr-6">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {overview.issues.map((issue) => (
                <tr key={issue.id}>
                  <td className="py-3 pl-6 pr-3 font-medium">{issue.title}</td>
                  <td className="px-3 py-3">{issue.status}</td>
                  <td className="px-3 py-3 text-muted-foreground">{issue.creator_email}</td>
                  <td className="py-3 pl-3 pr-6 text-muted-foreground">{fmtWhen(issue.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="neu-raised rounded-2xl p-4 border border-border/40">
      <p className="text-xs text-muted-foreground font-medium">{label}</p>
      <p className="text-2xl font-bold text-foreground mt-0.5">{value}</p>
    </div>
  );
}

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="neu-raised rounded-3xl overflow-hidden border border-border/40">
      <div className="flex items-center gap-2 px-6 py-4 border-b border-border/40 text-sm font-semibold">
        {icon}
        {title}
      </div>
      <div className="overflow-x-auto">{children}</div>
    </div>
  );
}

function TaskTable({ rows, empty }: { rows: AdminUserOverviewTask[]; empty: string }) {
  if (!rows.length) {
    return <p className="px-6 py-8 text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <table className="w-full text-left text-sm">
      <thead className="border-b border-border/60 bg-secondary/50 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        <tr>
          <th className="py-3 pl-6 pr-3">Title</th>
          <th className="px-3 py-3">Status</th>
          <th className="px-3 py-3">Assignees</th>
          <th className="px-3 py-3">Assignor</th>
          <th className="py-3 pl-3 pr-6">Due</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border/40">
        {rows.map((t) => (
          <tr key={String(t.id)}>
            <td className="py-3 pl-6 pr-3 font-medium">{t.title}</td>
            <td className="px-3 py-3">{t.status}</td>
            <td className="px-3 py-3 text-muted-foreground">{(t.assignees || []).join(", ") || "—"}</td>
            <td className="px-3 py-3 text-muted-foreground">{t.assignor_email || "—"}</td>
            <td className="py-3 pl-3 pr-6 text-muted-foreground">{t.due_date || "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MeetingTable({ rows, empty }: { rows: AdminUserOverviewMeeting[]; empty: string }) {
  if (!rows.length) {
    return <p className="px-6 py-8 text-sm text-muted-foreground">{empty}</p>;
  }
  return (
    <table className="w-full text-left text-sm">
      <thead className="border-b border-border/60 bg-secondary/50 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        <tr>
          <th className="py-3 pl-6 pr-3">Title</th>
          <th className="px-3 py-3">Status</th>
          <th className="px-3 py-3">When</th>
          <th className="py-3 pl-3 pr-6">Organizer</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border/40">
        {rows.map((m) => (
          <tr key={m.id}>
            <td className="py-3 pl-6 pr-3 font-medium">{m.title}</td>
            <td className="px-3 py-3">{m.status}</td>
            <td className="px-3 py-3 text-muted-foreground">{fmtWhen(m.start_time)}</td>
            <td className="py-3 pl-3 pr-6 text-muted-foreground">{m.organizer_email || "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
