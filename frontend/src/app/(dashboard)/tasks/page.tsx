"use client";

import { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { Plus, Filter, Search, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { KanbanBoard } from "@/components/tasks/KanbanBoard";
import { TaskTree } from "@/components/tasks/TaskTree";
import { TimelineView } from "@/components/tasks/TimelineView";
import { TaskDetailModal } from "@/components/tasks/TaskDetailModal";
import { ViewToggle, type ViewKey } from "@/components/tasks/ViewToggle";
import { type Task, uniqueTasksById } from "@/data/tasks";
import type { AllocationTaskPatch } from "@/lib/allocationApi";
import { Reveal } from "@/components/dashboard/Reveal";
import { useAuth } from "@/components/AuthProvider";
import { Combobox } from "@/components/ui/Combobox";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { toast } from "sonner";
import { ApprovalInbox } from "@/components/approvals/ApprovalInbox";
import { useStore } from "@/store/useStore";

export default function TasksPage() {
  return (
    <Suspense fallback={<LoadingScreen label="Loading tasks" />}>
      <TasksContent />
    </Suspense>
  );
}

function TasksContent() {
  const searchParams = useSearchParams();
  const initialProjectId = searchParams.get("project");
  const { user: account } = useAuth();
  const { members, fetchMembers } = useStore();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [view, setView] = useState<ViewKey>("kanban");
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  
  const [projects, setProjects] = useState<any[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(initialProjectId || "all");

  useEffect(() => {
    fetchMembers();
  }, [fetchMembers]);

  useEffect(() => {
    const fetchProjects = async () => {
      try {
        const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/projects`, { credentials: "include" });
        if (res.ok) setProjects(await res.json());
      } catch (err) {}
    };
    if (account) fetchProjects();
  }, [account]);

  useEffect(() => {
    if (!account) return;
    const userEmail = account.username || "";

    const fetchTasks = async () => {
      try {
        const tasksUrl = userEmail ? `${process.env.NEXT_PUBLIC_API_BASE_URL}/tasks?email=${userEmail}` : `${process.env.NEXT_PUBLIC_API_BASE_URL}/tasks`;
        const res = await fetch(tasksUrl, { credentials: "include" });
        if (res.ok) setTasks(uniqueTasksById(await res.json()));
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    
    fetchTasks();

    // Real-time SSE
    const qs = userEmail ? `?email=${userEmail}` : "";
    const streamUrl = `${process.env.NEXT_PUBLIC_API_BASE_URL}/tasks/stream${qs}`;
    const eventSource = new EventSource(streamUrl);

    eventSource.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload.event === "task_created" && payload.task) {
          setTasks((prev) => uniqueTasksById([...prev, payload.task]));
        } else if (payload.event === "task_updated" && payload.task) {
          setTasks((prev) => uniqueTasksById(prev.map(t => String(t.id) === String(payload.task.id) ? { ...t, ...payload.task, id: String(payload.task.id) } : t)));
        } else if (payload.event === "task_deleted" && payload.task) {
          setTasks((prev) => prev.filter(t => String(t.id) !== String(payload.task.id)));
        }
      } catch (err) {
        console.error("[Tasks SSE] Parse error:", err);
      }
    };

    return () => {
      eventSource.close();
    };
  }, [account]);

  if (loading) {
    return <LoadingScreen />;
  }

  const openTask = tasks.find((t) => t.id === openTaskId) ?? null;

  const userEmail = (account?.username || "").toLowerCase();
  const q = searchQuery.toLowerCase().trim();

  const visibleTasks = uniqueTasksById(tasks.filter((t) => {
    if ((t.status || "").toLowerCase().includes("cancel")) return false;

    // Project / delegation filter
    const assignees = (t.assigneeIds || []).map((a) => (typeof a === "string" ? a.toLowerCase() : ""));
    const isAssignor = (t.assignorEmail || "").toLowerCase() === userEmail;
    let projectMatch = false;
    if (selectedProjectId === "all") {
      projectMatch = assignees.includes(userEmail);
    } else if (selectedProjectId === "delegated") {
      projectMatch = isAssignor && !assignees.includes(userEmail);
    } else {
      projectMatch = t.projectId === selectedProjectId || t.meetingId === selectedProjectId;
    }
    if (!projectMatch) return false;

    // Search query filter
    if (!q) return true;

    const titleMatch = (t.title || "").toLowerCase().includes(q);
    const descMatch = (t.description || "").toLowerCase().includes(q);
    const idMatch = String(t.id).toLowerCase().includes(q);

    const assigneeMatch = (t.assigneeIds || []).some((email) => {
      if (!email || typeof email !== "string") return false;
      const lowerEmail = email.toLowerCase();
      if (lowerEmail.includes(q)) return true;
      const member = members.find(
        (m) => (m.email || m.id || "").toLowerCase() === lowerEmail
      );
      return Boolean(member?.name && member.name.toLowerCase().includes(q));
    }) || Boolean((t as any).assignee_email && String((t as any).assignee_email).toLowerCase().includes(q));

    return titleMatch || descMatch || idMatch || assigneeMatch;
  }));

  const patch = async (id: string, next: Partial<Task>) => {
    const key = String(id);
    let previous: Task | undefined;
    setTasks((prev) => {
      previous = prev.find((t) => String(t.id) === key);
      return prev.map((t) => (String(t.id) === key ? { ...t, ...next, id: String(t.id) } : t));
    });

    try {
      const payload: Record<string, unknown> = {};
      if (next.status) payload.status = next.status;
      if (next.due) payload.hard_deadline = next.due;
      if (next.targetDate) payload.target_date = next.targetDate;
      if (next.estimatedHours !== undefined) payload.estimated_hours = next.estimatedHours;
      if (next.assigneeIds) payload.assignees = next.assigneeIds;

      if (Object.keys(payload).length === 0) return;

      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/tasks/${key}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        let detail = "Could not save task";
        try {
          const body = await res.json();
          if (typeof body?.detail === "string") detail = body.detail;
        } catch {
          /* ignore */
        }
        throw new Error(detail);
      }
    } catch (e) {
      console.error("Failed to update task", e);
      if (previous) {
        setTasks((prev) => prev.map((t) => (String(t.id) === key ? previous! : t)));
      }
      toast.error(e instanceof Error ? e.message : "Could not save task");
    }
  };

  const changeStatus = (id: string, status: Task["status"]) => {
    return patch(id, { status });
  };

  const changeAssignees = (id: string, ids: string[]) => {
    patch(id, { assigneeIds: ids });
  };

  const applyTaskPatch = (id: string, update: Partial<Task> | AllocationTaskPatch) => {
    setTasks((prev) => prev.map((t) => (String(t.id) === String(id) ? { ...t, ...update, id: String(t.id) } : t)));
  };

  const refreshTasks = async () => {
    const userEmail = account?.username || "";
    try {
      const tasksUrl = userEmail ? `${process.env.NEXT_PUBLIC_API_BASE_URL}/tasks?email=${userEmail}` : `${process.env.NEXT_PUBLIC_API_BASE_URL}/tasks`;
      const res = await fetch(tasksUrl, { credentials: "include" });
      if (res.ok) setTasks(uniqueTasksById(await res.json()));
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="w-full min-h-[90vh]">
      <div className="relative mx-auto w-full max-w-[1800px] px-4 pb-40 pt-10 sm:px-6 lg:px-10">
        <div
          aria-hidden
          className="pointer-events-none absolute left-1/2 top-40 -z-10 h-64 w-64 -translate-x-1/2 rounded-full opacity-30 blur-3xl animate-float-slow"
          style={{ background: "var(--gradient-rust)" }}
        />

        <Reveal>
          <div className="flex flex-col gap-6 lg:flex-row lg:items-end justify-between">
            <div className="min-w-0">
              <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">
                Tasks &amp; Planner
              </h1>
              <p className="mt-3 max-w-xl text-sm text-muted-foreground sm:text-base">
                Plan your projects, allocate resources, and track dependencies.
              </p>
            </div>
            <Link
              href={selectedProjectId && selectedProjectId !== "all" && selectedProjectId !== "delegated"
                ? `/tasks/new?project=${selectedProjectId}`
                : "/tasks/new"}
              className="neu-raised inline-flex items-center justify-center gap-2 rounded-2xl px-6 py-3.5 text-sm font-semibold text-primary-foreground transition-transform hover:scale-105"
              style={{ background: "var(--gradient-rust)" }}
            >
              <Plus className="size-4" />
              Create New Task
            </Link>
          </div>
        </Reveal>

        <Reveal delay={80}>
          <div className="mt-8 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
              <ViewToggle value={view} onChange={setView} />
              
              <div className="w-full sm:w-64 shrink-0">
                <Combobox
                  options={[
                    { value: "all", label: "All My Tasks" },
                    { value: "delegated", label: "Tasks I Delegated" },
                    ...projects.map(p => ({ value: String(p.id), label: p.title }))
                  ]}
                  value={selectedProjectId}
                  onChange={setSelectedProjectId}
                  icon={<Filter className="h-4 w-4" />}
                />
              </div>

              <div className="neu-inset flex flex-1 items-center gap-2.5 rounded-2xl px-4 py-2.5 transition-shadow focus-within:ring-2 focus-within:ring-primary/40 sm:min-w-[260px] lg:max-w-md">
                <Search className="size-4 shrink-0 text-muted-foreground" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search tasks by title, description, or assignee…"
                  aria-label="Search tasks"
                  className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="text-muted-foreground hover:text-foreground transition-colors"
                    aria-label="Clear search"
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>
            </div>

            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider shrink-0">
              {visibleTasks.length} {visibleTasks.length === 1 ? "task" : "tasks"}
            </p>
          </div>
        </Reveal>

        <Reveal delay={100}>
          <div className="mt-6 neu-flat rounded-3xl p-5">
            <ApprovalInbox compact />
          </div>
        </Reveal>

        <Reveal delay={140}>
          <div className="mt-8">
            {view === "kanban" && (
              <KanbanBoard tasks={visibleTasks} onOpen={(t) => setOpenTaskId(t.id)} onStatusChange={changeStatus} />
            )}
            {view === "tree" && <TaskTree tasks={visibleTasks} onOpen={(t) => setOpenTaskId(t.id)} />}
            {view === "timeline" && (
              <TimelineView tasks={visibleTasks} onOpen={(t) => setOpenTaskId(t.id)} />
            )}
          </div>
        </Reveal>

        {openTaskId && (
          <TaskDetailModal
            task={openTask}
            tasks={tasks}
            onClose={() => setOpenTaskId(null)}
            onAssigneesChange={changeAssignees}
            onStatusChange={changeStatus}
            onTaskPatch={applyTaskPatch}
            onAllocationResolved={refreshTasks}
            onCreateTask={async (task) => {
              try {
                const parentId = task.parentId != null ? Number(task.parentId) : undefined;
                const parent = tasks.find((t) => String(t.id) === String(task.parentId));
                const numericProjectId = Number(task.projectId || parent?.projectId);
                const projectId = Number.isFinite(numericProjectId) ? numericProjectId : null;
                const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/tasks`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  credentials: "include",
                  body: JSON.stringify({
                    title: task.title,
                    description: task.description,
                    status: task.status,
                    priority: task.priority,
                    assignees: task.assigneeIds,
                    start_date: task.start,
                    hard_deadline: task.due,
                    depends_on: task.dependsOn,
                    parent_id: parentId != null && Number.isFinite(parentId) ? parentId : undefined,
                    project_id: projectId,
                    weight: 1,
                    official_status: task.officialStatus || "personal",
                  })
                });
                if (res.ok) {
                  const data = await res.json();
                  setTasks((prev) => uniqueTasksById([...prev, {
                    ...task,
                    id: String(data.task_id),
                    parentId: task.parentId || parent?.id || null,
                    projectId: projectId != null ? String(projectId) : (parent?.projectId || null),
                    assignorEmail: account?.username,
                    weight: 1,
                  }]));
                }
              } catch (err) {
                console.error(err);
              }
            }}
          />
        )}
      </div>
    </div>
  );
}
