"use client";

import React, { useState } from "react";
import {
  Search,
  Filter,
  CheckSquare,
  Trash2,
  Edit3,
  Calendar,
  AlertCircle,
  RefreshCw,
  User,
  ArrowUpDown,
  Tag,
  Check,
  Clock,
  Layers,
} from "lucide-react";
import { AdminUnifiedTask } from "./types";
import { LoadingInline } from "@/components/ui/LoadingInline";
import { AdminTaskEditModal } from "./AdminTaskEditModal";
import { AdminTaskExcelImport } from "./AdminTaskExcelImport";

interface AdminTasksTableProps {
  tasks: AdminUnifiedTask[];
  loading: boolean;
  onUpdateTaskStatus: (
    taskId: number | string,
    newStatus: string,
    sourceTable?: string
  ) => Promise<void>;
  onDeleteTask: (taskId: number | string) => Promise<void>;
  onSaveTask: (
    taskId: number | string,
    updates: Partial<AdminUnifiedTask>
  ) => Promise<void>;
  onRefresh: () => void;
}

export function AdminTasksTable({
  tasks,
  loading,
  onUpdateTaskStatus,
  onDeleteTask,
  onSaveTask,
  onRefresh,
}: AdminTasksTableProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");

  const [editingTask, setEditingTask] = useState<AdminUnifiedTask | null>(null);
  const [deletingId, setDeletingId] = useState<string | number | null>(null);
  const [statusUpdatingId, setStatusUpdatingId] = useState<string | number | null>(null);

  // Filtering
  const filteredTasks = tasks.filter((t) => {
    const q = search.toLowerCase().trim();
    const matchesSearch =
      !q ||
      (t.title || "").toLowerCase().includes(q) ||
      (t.description || "").toLowerCase().includes(q) ||
      Boolean(t.assignee_email && t.assignee_email.toLowerCase().includes(q)) ||
      (Array.isArray(t.assignees) && t.assignees.some((a: string) => typeof a === "string" && a.toLowerCase().includes(q))) ||
      String(t.id).includes(q);

    const s = (t.status || "").toLowerCase();
    const matchesStatus =
      statusFilter === "all" ||
      (statusFilter === "todo" && (s === "todo" || s === "tentative")) ||
      (statusFilter === "in-progress" &&
        (s === "in-progress" || s === "in_progress" || s === "waiting-client" || s === "pending_review")) ||
      (statusFilter === "done" && (s === "done" || s === "completed")) ||
      (statusFilter === "blocked" && s === "blocked");

    const p = (t.priority || "").toLowerCase();
    const matchesPriority =
      priorityFilter === "all" ||
      (priorityFilter === "high" && (p === "high" || p === "urgent")) ||
      (priorityFilter === "medium" && p === "medium") ||
      (priorityFilter === "low" && p === "low");

    const matchesSource =
      sourceFilter === "all" || t.source_table === sourceFilter;

    return matchesSearch && matchesStatus && matchesPriority && matchesSource;
  });

  const handleStatusChange = async (task: AdminUnifiedTask, newStatus: string) => {
    setStatusUpdatingId(task.id);
    try {
      await onUpdateTaskStatus(task.id, newStatus, task.source_table);
    } finally {
      setStatusUpdatingId(null);
    }
  };

  const handleDelete = async (taskId: number | string) => {
    if (!window.confirm(`Are you sure you want to permanently delete task #${taskId}?`)) {
      return;
    }
    setDeletingId(taskId);
    try {
      await onDeleteTask(taskId);
    } finally {
      setDeletingId(null);
    }
  };

  const getPriorityBadge = (priority: string) => {
    const p = (priority || "").toLowerCase();
    if (p === "high" || p === "urgent") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2.5 py-0.5 text-xs font-bold text-red-600 border border-red-500/20">
          <span className="h-1.5 w-1.5 rounded-full bg-red-500" />
          High / VIP
        </span>
      );
    }
    if (p === "medium") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-600 border border-amber-500/20">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
          Medium
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-500/15 px-2.5 py-0.5 text-xs font-medium text-slate-600 border border-slate-500/20">
        <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
        Low
      </span>
    );
  };

  const getStatusBadgeColor = (status: string) => {
    const s = (status || "").toLowerCase();
    if (s === "done" || s === "completed") return "text-emerald-600 bg-emerald-500/10 border-emerald-500/30";
    if (s === "in-progress" || s === "in_progress") return "text-primary bg-primary/10 border-primary/30";
    if (s === "blocked") return "text-destructive bg-destructive/10 border-destructive/30";
    return "text-amber-600 bg-amber-500/10 border-amber-500/30";
  };

  return (
    <div className="space-y-6">
      {/* Header and Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <span>Unified Tasks Management</span>
            <span className="neu-inset px-2.5 py-0.5 rounded-full text-xs font-semibold text-primary">
              {filteredTasks.length} of {tasks.length}
            </span>
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Administer project and attendee tasks across all meetings and teams with instant SSE sync.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="neu-press inline-flex items-center gap-2 rounded-2xl bg-secondary px-4 py-2.5 text-sm font-medium text-foreground hover:text-primary transition-colors cursor-pointer"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh Tasks</span>
        </button>
      </div>

      {/* Excel Task Import */}
      <AdminTaskExcelImport />

      {/* Filters & Search Toolbar */}
      <div className="neu-raised rounded-3xl p-4 sm:p-5 border border-border/40 space-y-3">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          {/* Search bar */}
          <div className="neu-inset flex items-center gap-2.5 rounded-2xl px-4 py-2.5 md:col-span-5">
            <Search className="h-4 w-4 text-muted-foreground shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by title, description, assignee email, or ID..."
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
          <div className="md:col-span-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full neu-inset rounded-2xl px-3.5 py-2.5 text-sm text-foreground bg-transparent focus:outline-none cursor-pointer"
            >
              <option value="all" className="bg-card text-foreground">All Statuses</option>
              <option value="todo" className="bg-card text-foreground">Todo</option>
              <option value="in-progress" className="bg-card text-foreground">In Progress</option>
              <option value="done" className="bg-card text-foreground">Done</option>
              <option value="blocked" className="bg-card text-foreground">Blocked</option>
            </select>
          </div>

          {/* Priority Filter */}
          <div className="md:col-span-2">
            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="w-full neu-inset rounded-2xl px-3.5 py-2.5 text-sm text-foreground bg-transparent focus:outline-none cursor-pointer"
            >
              <option value="all" className="bg-card text-foreground">All Priorities</option>
              <option value="high" className="bg-card text-foreground">High / VIP</option>
              <option value="medium" className="bg-card text-foreground">Medium</option>
              <option value="low" className="bg-card text-foreground">Low</option>
            </select>
          </div>

          {/* Source Table Filter */}
          <div className="md:col-span-3">
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="w-full neu-inset rounded-2xl px-3.5 py-2.5 text-sm text-foreground bg-transparent focus:outline-none cursor-pointer"
            >
              <option value="all" className="bg-card text-foreground">All Sources (Attendee &amp; Project)</option>
              <option value="project_tasks" className="bg-card text-foreground">Project Tasks Only</option>
              <option value="attendee_tasks" className="bg-card text-foreground">Attendee Tasks Only</option>
            </select>
          </div>
        </div>
      </div>

      {/* Unified Tasks Table */}
      <div className="neu-raised rounded-3xl overflow-hidden border border-border/40">
        <div className="overflow-x-auto min-w-[850px]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border/60 bg-secondary/50 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="py-4 pl-6 pr-3">Task &amp; Details</th>
                <th className="px-3 py-4">Assignee</th>
                <th className="px-3 py-4">Source</th>
                <th className="px-3 py-4">Priority</th>
                <th className="px-3 py-4">Status</th>
                <th className="px-3 py-4">Due Date</th>
                <th className="py-4 pl-3 pr-6 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {filteredTasks.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-muted-foreground">
                    <CheckSquare className="h-10 w-10 mx-auto text-muted-foreground/50 mb-2" />
                    <p className="font-medium text-foreground">No tasks found matching your criteria</p>
                    <p className="text-xs mt-1">Try resetting the search query or adjusting your filters.</p>
                  </td>
                </tr>
              ) : (
                filteredTasks.map((t) => {
                  const isStatusUpdating = statusUpdatingId === t.id;
                  const isDeleting = deletingId === t.id;
                  const normalizedStatus = (t.status || "todo").toLowerCase();

                  return (
                    <tr
                      key={`${t.source_table}-${t.id}`}
                      className="hover:bg-secondary/30 transition-colors"
                    >
                      {/* Title & Description */}
                      <td className="py-4 pl-6 pr-3 max-w-[280px]">
                        <div className="flex items-start gap-2.5">
                          <div className="mt-0.5 shrink-0">
                            <span className="font-mono text-xs text-muted-foreground">
                              #{t.id}
                            </span>
                          </div>
                          <div>
                            <p className="font-semibold text-foreground leading-snug line-clamp-2">
                              {t.title}
                            </p>
                            {t.description && (
                              <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5">
                                {t.description}
                              </p>
                            )}
                            {t.meeting_id && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-primary/80 mt-1 font-medium">
                                <Calendar className="h-3 w-3" /> Meeting #{t.meeting_id}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Assignee */}
                      <td className="px-3 py-4 max-w-[180px]">
                        <div className="flex items-center gap-2">
                          <div className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-bold text-primary">
                            {t.assignee_email
                              ? t.assignee_email.slice(0, 2).toUpperCase()
                              : t.assignees && t.assignees.length > 0
                              ? t.assignees[0].slice(0, 2).toUpperCase()
                              : "—"}
                          </div>
                          <span
                            className="truncate text-xs font-medium text-foreground"
                            title={t.assignee_email || (t.assignees && t.assignees.length > 0 ? t.assignees.join(", ") : "Unassigned")}
                          >
                            {t.assignee_email || (t.assignees && t.assignees.length > 0 ? t.assignees.join(", ") : "Unassigned")}
                          </span>
                        </div>
                      </td>

                      {/* Source */}
                      <td className="px-3 py-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                            t.source_table === "project_tasks"
                              ? "bg-purple-500/15 text-purple-600 border border-purple-500/20"
                              : "bg-blue-500/15 text-blue-600 border border-blue-500/20"
                          }`}
                        >
                          <Layers className="h-3 w-3" />
                          {t.source_table === "project_tasks" ? "Project" : "Attendee"}
                        </span>
                      </td>

                      {/* Priority */}
                      <td className="px-3 py-4 whitespace-nowrap">
                        {getPriorityBadge(t.priority)}
                      </td>

                      {/* Status (Inline Selector) */}
                      <td className="px-3 py-4 whitespace-nowrap">
                        <div className="relative inline-block">
                          <select
                            disabled={isStatusUpdating}
                            value={normalizedStatus}
                            onChange={(e) => handleStatusChange(t, e.target.value)}
                            className={`rounded-xl px-2.5 py-1.5 text-xs font-semibold border transition-all cursor-pointer focus:outline-none focus:ring-2 focus:ring-primary/50 ${getStatusBadgeColor(
                              normalizedStatus
                            )}`}
                          >
                            <option value="todo" className="bg-card text-foreground">Todo</option>
                            <option value="in-progress" className="bg-card text-foreground">In Progress</option>
                            <option value="waiting-client" className="bg-card text-foreground">Waiting Client</option>
                            <option value="pending_review" className="bg-card text-foreground">Pending Review</option>
                            <option value="done" className="bg-card text-foreground">Done</option>
                            <option value="blocked" className="bg-card text-foreground">Blocked</option>
                          </select>
                          {isStatusUpdating && (
                            <LoadingInline size="sm" className="absolute right-1 top-2" />
                          )}
                        </div>
                      </td>

                      {/* Due Date */}
                      <td className="px-3 py-4 whitespace-nowrap text-xs text-muted-foreground">
                        {t.due_date ? (
                          <span className="flex items-center gap-1 font-medium text-foreground">
                            <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                            {t.due_date}
                          </span>
                        ) : (
                          <span className="text-muted-foreground/60">No deadline</span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-4 pl-3 pr-6 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            title="Edit / Reassign Task"
                            onClick={() => setEditingTask(t)}
                            className="neu-press grid h-8 w-8 place-items-center rounded-full text-muted-foreground hover:text-primary transition-colors cursor-pointer"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            title="Delete Task"
                            disabled={isDeleting}
                            onClick={() => handleDelete(t.id)}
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

      {/* Edit Modal */}
      <AdminTaskEditModal
        task={editingTask}
        isOpen={!!editingTask}
        onClose={() => setEditingTask(null)}
        onSave={onSaveTask}
      />
    </div>
  );
}
