"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  AlertCircle,
  ShieldAlert,
  Layers,
  Send,
} from "lucide-react";
import { Reveal } from "@/components/dashboard/Reveal";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { LoadingInline } from "@/components/ui/LoadingInline";
import { DependencyPicker } from "@/components/tasks/DependencyPicker";
import { AssigneeSelect } from "@/components/tasks/AssigneeSelect";
import { useAuth } from "@/components/AuthProvider";
import { useStore } from "@/store/useStore";
import { hasPower } from "@/lib/powers";
import { statusLabels, type Priority, type Status, type Task } from "@/data/tasks";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export default function NewTaskPage() {
  return (
    <Suspense fallback={<LoadingScreen label="Loading task form..." />}>
      <NewTaskForm />
    </Suspense>
  );
}

function NewTaskForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const { fetchTasks } = useStore();

  const initialProjectParam = searchParams.get("project");
  const initialParentParam = searchParams.get("parent");
  const initialMeetingParam = searchParams.get("meeting");

  const todayStr = new Date().toISOString().slice(0, 10);

  // Form State
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<Status>("todo");
  const [priority, setPriority] = useState<Priority>("medium");
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [dependsOn, setDependsOn] = useState<string[]>([]);
  const [startDate, setStartDate] = useState(todayStr);
  const [dueDate, setDueDate] = useState(todayStr);
  const [estimatedHours, setEstimatedHours] = useState("");
  const [projectId, setProjectId] = useState<string>(initialProjectParam || "");
  const [parentId, setParentId] = useState<string>(initialParentParam || "");
  const [meetingId, setMeetingId] = useState<string>(initialMeetingParam || "");
  const [officialDraft, setOfficialDraft] = useState(false);

  // Data State
  const [projects, setProjects] = useState<{ id: number | string; title: string }[]>([]);
  const [parentTask, setParentTask] = useState<Task | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [titleError, setTitleError] = useState("");
  const [dateWarning, setDateWarning] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const canDraftOfficial = hasPower(user?.globalPowers, "approve_help_requests") || Boolean(user?.is_admin);

  // Load Projects
  useEffect(() => {
    const fetchProjects = async () => {
      try {
        const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/projects`, {
          credentials: "include",
        });
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data)) {
            setProjects(data);
          }
        }
      } catch (err) {
        console.error("[NewTaskPage] Failed to fetch projects:", err);
      }
    };
    fetchProjects();
  }, []);

  // Load Parent Task if parentId provided
  useEffect(() => {
    if (!parentId) return;
    const fetchParent = async () => {
      try {
        const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/tasks/${parentId}`, {
          credentials: "include",
        });
        if (res.ok) {
          const data = await res.json();
          setParentTask(data);
          if (data.project_id && !projectId) {
            setProjectId(String(data.project_id));
          }
        }
      } catch (err) {
        console.error("[NewTaskPage] Failed to fetch parent task:", err);
      }
    };
    fetchParent();
  }, [parentId, projectId]);

  // Validate dates
  useEffect(() => {
    if (startDate && dueDate && dueDate < startDate) {
      setDateWarning("Due date cannot be earlier than start date.");
    } else {
      setDateWarning("");
      setErrorMsg((prev) =>
        prev === "Due date cannot be earlier than start date." ? null : prev
      );
    }
  }, [startDate, dueDate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!title.trim()) {
      setTitleError("Task title is required");
      return;
    }
    setTitleError("");

    if (startDate && dueDate && dueDate < startDate) {
      const msg = "Due date cannot be earlier than start date.";
      setErrorMsg(msg);
      setDateWarning(msg);
      toast.error(msg);
      return;
    }

    setErrorMsg(null);
    setSubmitting(true);

    try {
      const numericProjectId = projectId ? Number(projectId) : null;
      const numericMeetingId = meetingId ? Number(meetingId) : null;
      const numericParentId = parentId ? Number(parentId) : null;
      const numHours = estimatedHours ? parseFloat(estimatedHours) : 0;

      const payload = {
        title: title.trim(),
        description: description.trim() || "No description yet.",
        status,
        priority,
        assignees: assigneeIds,
        start_date: startDate || todayStr,
        target_date: dueDate || todayStr,
        hard_deadline: dueDate || todayStr,
        estimated_hours: Number.isFinite(numHours) ? Math.max(0, numHours) : 0,
        depends_on: dependsOn,
        project_id: Number.isFinite(numericProjectId) ? numericProjectId : null,
        meeting_id: Number.isFinite(numericMeetingId) ? numericMeetingId : null,
        parent_id: Number.isFinite(numericParentId) ? numericParentId : null,
        weight: 1,
        official_status: officialDraft ? "draft" : "personal",
      };

      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        let detail = `Failed to create task (Status ${res.status})`;
        try {
          const body = await res.json();
          if (typeof body?.detail === "string") {
            detail = body.detail;
          }
        } catch {}
        throw new Error(detail);
      }

      toast.success("Task created successfully!");

      if (user?.username) {
        fetchTasks(user.username);
      }

      const returnUrl = projectId ? `/tasks?project=${projectId}` : "/tasks";
      router.push(returnUrl);
    } catch (err: any) {
      const message = err?.message || "An unexpected error occurred while creating task.";
      setErrorMsg(message);
      toast.error(message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full min-h-[90vh]">
      <div className="mx-auto w-full max-w-[1400px] px-4 pb-32 pt-6 sm:px-6 lg:px-10">
        {/* Glow backdrop */}
        <div
          aria-hidden
          className="pointer-events-none fixed left-1/2 top-24 -z-10 h-72 w-72 -translate-x-1/2 rounded-full opacity-35 blur-3xl animate-float-slow"
          style={{ background: "var(--gradient-rust)" }}
        />

        {/* Breadcrumb Navigation */}
        <nav aria-label="Breadcrumb" className="mb-6 flex items-center gap-2 text-sm text-muted-foreground">
          <Link
            href="/tasks"
            className="neu-press inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" /> Tasks
          </Link>
          <span className="text-muted-foreground/50">/</span>
          <span className="font-medium text-foreground">New Task</span>
        </nav>

        {/* Header */}
        <Reveal>
          <div className="mb-8">
            <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">
              Create New Task
            </h1>
            <p className="mt-2 text-sm text-muted-foreground sm:text-base">
              Define deliverables, assign teammates, track milestones, and manage dependencies.
            </p>
          </div>
        </Reveal>

        {/* Error Banner */}
        {errorMsg && (
          <div className="mb-6 flex items-start gap-3 rounded-2xl border border-destructive/30 bg-destructive/10 p-4 text-destructive">
            <ShieldAlert className="size-5 shrink-0 mt-0.5" />
            <div className="text-sm">
              <p className="font-semibold">Creation Error</p>
              <p className="mt-0.5">{errorMsg}</p>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          {/* Responsive 2-Column Grid */}
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-3">
            {/* Left Column: Core Task Details */}
            <div className="space-y-6 lg:col-span-2">
              <Reveal delay={60}>
                <div className="neu-flat rounded-3xl p-6 sm:p-8 space-y-6">
                  {/* Parent Task Context if breaking down */}
                  {parentTask && (
                    <div className="neu-inset rounded-2xl p-4 border border-primary/20">
                      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-primary">
                        <Layers className="size-3.5" /> Parent Task
                      </div>
                      <p className="mt-1 font-semibold text-foreground">{parentTask.title}</p>
                      <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5">
                        {parentTask.description}
                      </p>
                    </div>
                  )}

                  {/* Task Title */}
                  <div className="space-y-2">
                    <label
                      htmlFor="task-title"
                      className="block text-xs font-bold uppercase tracking-wider text-muted-foreground"
                    >
                      Task Title <span className="text-destructive">*</span>
                    </label>
                    <input
                      id="task-title"
                      type="text"
                      autoFocus
                      required
                      value={title}
                      onChange={(e) => {
                        setTitle(e.target.value);
                        if (titleError) setTitleError("");
                      }}
                      placeholder="What needs to be done?"
                      className={cn(
                        "neu-inset w-full rounded-2xl px-5 py-3.5 text-lg font-semibold text-foreground outline-none transition-all placeholder:text-muted-foreground/60 focus:ring-2 focus:ring-primary/50",
                        titleError && "ring-2 ring-destructive/60"
                      )}
                    />
                    {titleError && (
                      <p className="text-xs font-medium text-destructive flex items-center gap-1 mt-1">
                        <AlertCircle className="size-3.5" /> {titleError}
                      </p>
                    )}
                  </div>

                  {/* Task Description */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="task-desc"
                        className="block text-xs font-bold uppercase tracking-wider text-muted-foreground"
                      >
                        Description &amp; Context
                      </label>
                      <span className="text-[11px] text-muted-foreground">
                        {description.length} characters
                      </span>
                    </div>
                    <textarea
                      id="task-desc"
                      rows={6}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder="Provide acceptance criteria, technical requirements, or context for the assignee…"
                      className="neu-inset w-full resize-y rounded-2xl px-5 py-3.5 text-sm text-foreground outline-none transition-all placeholder:text-muted-foreground/60 focus:ring-2 focus:ring-primary/50"
                    />
                  </div>

                  {/* Official Draft Status Toggle */}
                  {canDraftOfficial && (
                    <div className="neu-inset rounded-2xl p-4">
                      <label className="flex items-start gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={officialDraft}
                          onChange={(e) => setOfficialDraft(e.target.checked)}
                          className="mt-1 size-4 rounded border-border text-primary focus:ring-primary/50"
                        />
                        <div>
                          <p className="text-sm font-semibold text-foreground">
                            Official Task Draft
                          </p>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Submit as an official proposal for COO review rather than an immediate personal task.
                          </p>
                        </div>
                      </label>
                    </div>
                  )}
                </div>
              </Reveal>
            </div>

            {/* Right Column: Planning & Allocation Metadata */}
            <div className="space-y-6 lg:col-span-1">
              <Reveal delay={100}>
                <div className="neu-flat rounded-3xl p-6 sm:p-7 space-y-6">
                  {/* Project Selector */}
                  <div className="space-y-2">
                    <label
                      htmlFor="project-select"
                      className="block text-xs font-bold uppercase tracking-wider text-muted-foreground"
                    >
                      Project Association
                    </label>
                    <div className="relative">
                      <select
                        id="project-select"
                        value={projectId}
                        onChange={(e) => setProjectId(e.target.value)}
                        className="neu-inset w-full rounded-xl bg-transparent px-4 py-2.5 text-sm font-medium text-foreground outline-none transition-all focus:ring-2 focus:ring-primary/50"
                      >
                        <option value="" className="bg-card text-foreground">
                          Standalone Task (No Project)
                        </option>
                        {projects.map((p) => (
                          <option key={String(p.id)} value={String(p.id)} className="bg-card text-foreground">
                            {p.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Priority Selector */}
                  <div className="space-y-2">
                    <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Priority Level
                    </label>
                    <div className="neu-inset flex gap-1 rounded-xl p-1.5">
                      {(["low", "medium", "high"] as const).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setPriority(p)}
                          className={cn(
                            "neu-press flex-1 rounded-lg px-2 py-1.5 text-xs font-semibold capitalize transition-all",
                            priority === p
                              ? "neu-raised text-primary font-bold shadow-sm"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Status Selector */}
                  <div className="space-y-2">
                    <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Initial Status
                    </label>
                    <div className="neu-inset flex gap-1 rounded-xl p-1.5">
                      {(["todo", "in-progress", "done"] as const).map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setStatus(s)}
                          className={cn(
                            "neu-press flex-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition-all",
                            status === s
                              ? "neu-raised text-primary font-bold shadow-sm"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {statusLabels[s]}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Scheduling Dates */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <label
                        htmlFor="start-date"
                        className="block text-xs font-bold uppercase tracking-wider text-muted-foreground"
                      >
                        Start Date
                      </label>
                      <input
                        id="start-date"
                        type="date"
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        className="neu-inset w-full rounded-xl px-3 py-2 text-xs font-medium text-foreground outline-none focus:ring-2 focus:ring-primary/50"
                      />
                    </div>

                    <div className="space-y-2">
                      <label
                        htmlFor="due-date"
                        className="block text-xs font-bold uppercase tracking-wider text-muted-foreground"
                      >
                        Due Date
                      </label>
                      <input
                        id="due-date"
                        type="date"
                        value={dueDate}
                        onChange={(e) => setDueDate(e.target.value)}
                        className="neu-inset w-full rounded-xl px-3 py-2 text-xs font-medium text-foreground outline-none focus:ring-2 focus:ring-primary/50"
                      />
                    </div>
                  </div>
                  {dateWarning && (
                    <p className="text-xs text-destructive font-medium flex items-center gap-1">
                      <AlertCircle className="size-3.5" /> {dateWarning}
                    </p>
                  )}

                  {/* Estimated Hours */}
                  <div className="space-y-2">
                    <label
                      htmlFor="estimated-hours"
                      className="block text-xs font-bold uppercase tracking-wider text-muted-foreground"
                    >
                      Estimated Hours
                    </label>
                    <input
                      id="estimated-hours"
                      type="number"
                      step="0.5"
                      min="0"
                      placeholder="e.g. 4.5"
                      value={estimatedHours}
                      onChange={(e) => setEstimatedHours(e.target.value)}
                      className="neu-inset w-full rounded-xl px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/50"
                    />
                  </div>

                  {/* Dependencies */}
                  <div className="space-y-2">
                    <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Task Dependencies
                    </label>
                    <DependencyPicker
                      projectId={projectId || initialProjectParam}
                      value={dependsOn}
                      onChange={setDependsOn}
                    />
                  </div>

                  {/* Assignees */}
                  <div className="space-y-2">
                    <label className="block text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      Assignees
                    </label>
                    <AssigneeSelect value={assigneeIds} onChange={setAssigneeIds} />
                  </div>
                </div>
              </Reveal>
            </div>
          </div>

          {/* Action Bar */}
          <Reveal delay={140}>
            <div className="mt-8 flex flex-col-reverse gap-4 sm:flex-row sm:items-center sm:justify-end">
              <Link
                href="/tasks"
                className="neu-press inline-flex items-center justify-center rounded-2xl px-6 py-3 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
              >
                Cancel
              </Link>
              <button
                type="submit"
                disabled={submitting}
                className="neu-press inline-flex items-center justify-center gap-2 rounded-2xl px-8 py-3 text-sm font-bold text-primary-foreground shadow-lg transition-transform hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
                style={{
                  background: "var(--gradient-rust)",
                  boxShadow: "6px 8px 22px color-mix(in oklab, var(--primary) 40%, transparent)",
                }}
              >
                {submitting ? (
                  <>
                    <LoadingInline size="sm" /> Creating Task...
                  </>
                ) : (
                  <>
                    <Send className="size-4" /> Create Task
                  </>
                )}
              </button>
            </div>
          </Reveal>
        </form>
      </div>
    </div>
  );
}
