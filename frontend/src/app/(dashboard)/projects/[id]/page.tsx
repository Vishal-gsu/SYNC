"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { Reveal } from "@/components/dashboard/Reveal";
import { CheckCircle2, Circle, Layout, Megaphone, ArrowRight, Trophy, Network, BarChart, Settings2, Layers } from "lucide-react";
import Link from "next/link";
import { GanttChart } from "@/components/tasks/GanttChart";
import { TaskTree } from "@/components/tasks/TaskTree";
import { ResourceHeatmap } from "@/components/tasks/ResourceHeatmap";
import { TaskDetailModal } from "@/components/tasks/TaskDetailModal";
import { toast } from "sonner";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { ProjectOrgChart } from "@/components/projects/ProjectOrgChart";
import { ApprovalInbox } from "@/components/approvals/ApprovalInbox";
import { hasPower } from "@/lib/powers";
import { cn } from "@/lib/utils";

type Announcement = {
  id: number;
  content: string;
  author: string;
  created_at: string;
};

type Project = {
  id: number;
  title: string;
  status: string;
  my_role: string;
  canEditHierarchy?: boolean;
  canAnnounce?: boolean;
  canViewProgress?: boolean;
  canInvite?: boolean;
  myPowers?: string[];
};

type Task = any;

export default function ProjectDashboardPage() {
  const params = useParams();
  const projectId = params.id as string;
  const { user: account } = useAuth();
  
  const [project, setProject] = useState<Project | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [newAnnouncement, setNewAnnouncement] = useState("");
  const [leaderboard, setLeaderboard] = useState<{email: string, points: number}[]>([]);
  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [pipelineStats, setPipelineStats] = useState<any | null>(null);

  useEffect(() => {
    const fetchDashboardData = async () => {
      try {
        const [projRes, tasksRes, leadRes, pipeRes] = await Promise.all([
          fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/projects/${projectId}`, { credentials: "include" }),
          fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/project-tasks?project_id=${projectId}`, { credentials: "include" }),
          fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/gamification`, { credentials: "include" }),
          fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/projects/${projectId}/pipeline`, { credentials: "include" }).catch(() => null)
        ]);
        
        if (projRes.ok) setProject(await projRes.json());
        if (tasksRes.ok) setTasks(await tasksRes.json());
        if (leadRes.ok) setLeaderboard(await leadRes.json());
        if (pipeRes && pipeRes.ok) {
          const pipeData = await pipeRes.json();
          if (pipeData.exists) setPipelineStats(pipeData);
        }
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    if (account && projectId) {
      fetchDashboardData();

      const evtSource = new EventSource(`${process.env.NEXT_PUBLIC_API_BASE_URL}/projects/${projectId}/stream`);
      evtSource.onmessage = (event) => {
        const data = JSON.parse(event.data);
        setAnnouncements(prev => [data, ...prev]);
      };
      return () => evtSource.close();
    }
  }, [account, projectId]);

  const postAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAnnouncement.trim()) return;
    
    try {
      await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/projects/${projectId}/announcements`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ content: newAnnouncement })
      });
      setNewAnnouncement("");
    } catch (err) {
      console.error("Failed to post announcement", err);
    }
  };

  if (loading) {
    return <LoadingScreen />;
  }

  if (!project) {
    return (
      <div className="flex h-[60vh] w-full flex-col items-center justify-center text-center">
        <h2 className="text-2xl font-bold">Project Not Found</h2>
        <p className="text-muted-foreground mt-2">You may not have access to this project.</p>
        <Link href="/projects" className="mt-4 text-primary hover:underline">
          &larr; Back to Projects
        </Link>
      </div>
    );
  }

  // Advanced Burndown Algorithm
  let totalScore = 0;
  let doneScore = 0;
  
  tasks.forEach(t => {
    const pMult = t.priority === "high" ? 3 : t.priority === "medium" ? 2 : 1;
    const hrs = t.estimatedHours || 1;
    let daysLeft = 1;
    
    if (t.hardDeadline) {
      const ms = new Date(t.hardDeadline).getTime() - new Date().getTime();
      daysLeft = Math.max(1, Math.ceil(ms / (1000 * 60 * 60 * 24)));
    }
    
    const score = (hrs * pMult) / daysLeft;
    totalScore += score;
    if (t.status === "done") doneScore += score;
  });

  const progress = totalScore > 0 ? Math.round((doneScore / totalScore) * 100) : 0;
  
  const boardTasks = tasks.filter(t => !(t.status || "").toLowerCase().includes("cancel"));
  const myEmail = (account?.username || "").toLowerCase();
  const myTasks = boardTasks.filter(t =>
    (t.assigneeIds || []).some((a: string) => (a || "").toLowerCase() === myEmail) ||
    (t.email || "").toLowerCase() === myEmail
  );
  const myTasksCount = myTasks.length;

  return (
    <div className="w-full min-h-[90vh]">
      <div className="mx-auto w-full max-w-[1400px] px-4 pb-40 pt-10 sm:px-6 lg:px-10">
        <div
          aria-hidden
          className="pointer-events-none fixed left-1/2 top-24 -z-10 h-64 w-64 -translate-x-1/2 rounded-full opacity-40 blur-3xl animate-float-slow"
          style={{ background: "var(--gradient-rust)" }}
        />

        <Reveal>
          <div className="mb-4">
            <Link href="/projects" className="text-sm text-muted-foreground hover:text-primary transition-colors">
              &larr; Back to Projects
            </Link>
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">
                {project.title}
              </h1>
              <div className="mt-3 flex items-center gap-3">
                <span className="neu-inset rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide text-primary">
                  {project.my_role}
                </span>
                <span className="text-sm font-medium text-muted-foreground">
                  Status: {project.status}
                </span>
              </div>
            </div>
            
            <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
            {project.canEditHierarchy && (
              <Link
                href={`/projects/${project.id}/settings`}
                className="neu-press inline-flex items-center gap-2 rounded-2xl px-4 py-3.5 text-sm font-semibold"
              >
                <Settings2 className="h-4 w-4" />
                Settings
              </Link>
            )}
            <Link 
              href={`/tasks?project=${project.id}`}
              className="neu-raised inline-flex items-center gap-2 rounded-2xl px-6 py-3.5 text-sm font-semibold text-primary-foreground transition-transform hover:scale-105"
              style={{ background: "var(--gradient-rust)" }}
            >
              <Layout className="h-4 w-4" />
              View Full Board
            </Link>
            </div>
            {(hasPower(account?.globalPowers, "approve_help_requests") || account?.is_admin) && (
              <button
                type="button"
                className="neu-press rounded-2xl px-4 py-2 text-xs font-semibold"
                onClick={async () => {
                  const ids = tasks
                    .filter((t: any) => ["draft", "rejected"].includes((t.officialStatus || "").toLowerCase()))
                    .map((t: any) => Number(t.id));
                  if (ids.length === 0) {
                    toast.error("Create official drafts first, then send them.");
                    return;
                  }
                  const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/projects/${projectId}/official-list/submit`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    credentials: "include",
                    body: JSON.stringify({ task_ids: ids }),
                  });
                  if (res.ok) toast.success("Sent to COO for approval");
                  else {
                    const err = await res.json().catch(() => ({}));
                    toast.error(err.detail || "Could not send list");
                  }
                }}
              >
                Send drafts to COO
              </button>
            )}
            </div>
          </div>
        </Reveal>

        <Reveal delay={60}>
          <div className="mt-8 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Link href={`/tasks?project=${project.id}`} className="neu-flat rounded-3xl p-6 transition-transform hover:-translate-y-1">
              <div className="flex justify-between items-center mb-2">
                <span className="neu-inset grid h-10 w-10 shrink-0 place-items-center rounded-xl text-primary">
                  <Layout className="h-5 w-5" />
                </span>
              </div>
              <h3 className="font-display text-3xl font-bold tabular-nums">{boardTasks.length}</h3>
              <p className="text-sm font-semibold mt-1">Total Tasks</p>
            </Link>
            
            <div className="neu-flat rounded-3xl p-6">
              <div className="flex justify-between items-center mb-2">
                <span className="neu-inset grid h-10 w-10 shrink-0 place-items-center rounded-xl text-primary">
                  <CheckCircle2 className="h-5 w-5" />
                </span>
              </div>
              <h3 className="font-display text-3xl font-bold tabular-nums">{progress}%</h3>
              <p className="text-sm font-semibold mt-1">Project Completion</p>
            </div>

            <Link href={`/tasks?project=${project.id}`} className="neu-flat rounded-3xl p-6 transition-transform hover:-translate-y-1 border border-primary/20 bg-primary/5">
              <div className="flex justify-between items-center mb-2">
                <span className="neu-inset grid h-10 w-10 shrink-0 place-items-center rounded-xl text-primary">
                  <CheckCircle2 className="h-5 w-5" />
                </span>
              </div>
              <h3 className="font-display text-3xl font-bold tabular-nums text-primary">{myTasksCount}</h3>
              <p className="text-sm font-semibold mt-1 text-primary">Tasks Assigned to Me</p>
            </Link>
          </div>
        </Reveal>

        {/* Executive Campaign Outreach Pipeline KPI Card */}
        <Reveal delay={65}>
          <div className="mt-6 overflow-hidden rounded-3xl neu-flat border border-primary/25 bg-card p-6 shadow-sm">
            <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="flex items-center gap-3.5">
                <div className="neu-inset grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-primary bg-primary/5">
                  <Layers className="h-6 w-6" />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-display text-lg font-bold text-foreground">
                      REACH 2026 Outreach Campaign Hub
                    </h2>
                    <span className="neu-inset rounded-full px-2.5 py-0.5 text-[10px] font-bold text-primary">
                      Live Multi-Role Funnel
                    </span>
                    <span className="neu-inset rounded-full px-2.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                      Operations Review &amp; Segregation Connected
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    End-to-End 8-Stage Conclave Lead Sourcing, Power Automate Blasts, Survey Screening &amp; Stall Allocation
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <Link
                  href={`/outreach?projectId=${project.id}`}
                  className="neu-raised inline-flex items-center gap-2 rounded-2xl px-5 py-2.5 text-xs font-bold text-primary-foreground shadow-sm hover:opacity-95 transition-all"
                  style={{ background: "var(--gradient-rust)" }}
                >
                  <span>Launch Dedicated Outreach Workspace</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>

            {/* Funnel Stage Metric Grid */}
            <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5 border-t border-border/40 pt-5">
              <div className="neu-inset rounded-2xl p-3.5 transition-colors hover:border-primary/30">
                <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">Step 1 • Leads</span>
                <span className="font-display text-xl font-bold text-foreground mt-0.5 block">
                  {pipelineStats?.nodes?.find((n: any) => n.step_number === 1)?.lead_count ?? (pipelineStats ? 0 : "—")}
                </span>
                <span className="text-[10px] text-muted-foreground block mt-0.5">Sourced &amp; Staged</span>
              </div>

              <div className="neu-inset rounded-2xl p-3.5 transition-colors hover:border-primary/30">
                <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">Step 2 • Outreach</span>
                <span className="font-display text-xl font-bold text-foreground mt-0.5 block">
                  {pipelineStats?.nodes?.find((n: any) => n.step_number === 2)?.lead_count ?? (pipelineStats ? 0 : "—")}
                </span>
                <span className="text-[10px] text-muted-foreground block mt-0.5">Emails Dispatched</span>
              </div>

              <div className="neu-inset rounded-2xl p-3.5 border border-primary/20 bg-primary/5 transition-colors">
                <span className="text-[10px] font-bold text-primary uppercase tracking-wider block">Step 3 • Replies</span>
                <span className="font-display text-xl font-bold text-primary mt-0.5 block">
                  {pipelineStats?.nodes?.find((n: any) => n.step_number === 3)?.lead_count ?? (pipelineStats ? 0 : "—")}
                </span>
                <span className="text-[10px] text-muted-foreground block mt-0.5">Inbound Triage / Calls</span>
              </div>

              <div className="neu-inset rounded-2xl p-3.5 transition-colors hover:border-primary/30">
                <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">Step 4 • Screening</span>
                <span className="font-display text-xl font-bold text-foreground mt-0.5 block">
                  {pipelineStats?.nodes?.find((n: any) => n.step_number === 4)?.lead_count ?? (pipelineStats ? 0 : "—")}
                </span>
                <span className="text-[10px] text-muted-foreground block mt-0.5">Survey 1 Completed</span>
              </div>

              <div className="neu-inset rounded-2xl p-3.5 border border-amber-500/20 bg-amber-500/5 col-span-2 sm:col-span-1 transition-colors">
                <span className="text-[10px] font-bold text-foreground uppercase tracking-wider block">Step 5 • Ops Track</span>
                <span className="font-display text-xl font-bold text-foreground mt-0.5 block">
                  {pipelineStats?.nodes?.find((n: any) => n.step_number === 5)?.lead_count ?? (pipelineStats ? 0 : "—")}
                </span>
                <span className="text-[10px] text-muted-foreground block mt-0.5">Operations Desk</span>
              </div>
            </div>
          </div>
        </Reveal>

        {/* Workspace Mode Switcher: Internal Tasks vs REACH Campaign Pipeline */}
        <Reveal delay={70}>
          <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-b border-border/40 pb-4">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2 rounded-2xl px-5 py-3 text-sm font-bold neu-raised text-primary bg-primary/10 border border-primary/20">
                <Layout className="h-4 w-4" />
                <span>Tasks &amp; Team Workspace</span>
                <span className="neu-inset ml-1.5 rounded-full px-2 py-0.5 text-xs font-semibold">
                  {boardTasks.length}
                </span>
              </div>

            </div>
          </div>
        </Reveal>

        <div className="mt-8 grid gap-6 lg:grid-cols-3">
          {/* Main Content Area */}
          <div className="lg:col-span-2 space-y-8">
            <Reveal delay={80}>
              {project.canViewProgress !== false ? (
              <div className="neu-flat rounded-3xl p-6">
                <div className="flex items-center gap-2 mb-6">
                  <BarChart className="h-5 w-5 text-primary" />
                  <h2 className="text-xl font-bold">Project Timeline (Gantt)</h2>
                </div>
                <GanttChart tasks={boardTasks} />
              </div>
              ) : (
              <div className="neu-flat rounded-3xl p-6 text-sm text-muted-foreground">
                Progress view is off for your seat.
              </div>
              )}
            </Reveal>

            <Reveal delay={90}>
              <div className="neu-flat rounded-3xl p-6">
                <div className="mb-6 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Network className="h-5 w-5 text-primary" />
                    <h2 className="text-xl font-bold">Team</h2>
                  </div>
                  {project.canEditHierarchy && (
                    <Link href={`/projects/${project.id}/settings`} className="text-xs font-semibold text-primary hover:underline">
                      Edit in settings
                    </Link>
                  )}
                </div>
                <ProjectOrgChart projectId={projectId} />
              </div>
            </Reveal>

            <Reveal delay={95}>
              <div className="neu-flat rounded-3xl p-6">
                <h2 className="text-lg font-bold mb-4">Approvals</h2>
                <ApprovalInbox projectId={projectId} onResolved={async () => {
                  const tasksRes = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/project-tasks?project_id=${projectId}`, { credentials: "include" });
                  if (tasksRes.ok) setTasks(await tasksRes.json());
                }} />
              </div>
            </Reveal>
            <Reveal delay={100}>
              <div className="neu-flat rounded-3xl p-6">
                <div className="flex items-center gap-2 mb-6">
                  <Network className="h-5 w-5 text-primary" />
                  <h2 className="text-xl font-bold">Task Hierarchy (Tree)</h2>
                </div>
                {boardTasks.length > 0 ? (
                  <div className="bg-background/50 rounded-2xl p-4">
                    <TaskTree tasks={boardTasks} onOpen={(t) => setOpenTaskId(String(t.id))} />
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground text-center py-6">No tasks assigned yet.</p>
                )}
              </div>
            </Reveal>

            <Reveal delay={120}>
              <ResourceHeatmap tasks={boardTasks} />
            </Reveal>
          </div>

          {/* Sidebar Area - Announcements & Details */}
          <div className="space-y-6">
            <Reveal delay={140}>
              <div className="neu-flat rounded-3xl p-6">
                <div className="flex items-center gap-2 mb-6">
                  <Megaphone className="h-5 w-5 text-primary" />
                  <h2 className="text-lg font-bold">Live Announcements</h2>
                </div>
                
                <div className="space-y-4 max-h-60 overflow-y-auto pr-2">
                  {announcements.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-4">No announcements yet.</p>
                  ) : (
                    announcements.map((a, i) => (
                      <div key={i} className="neu-inset rounded-xl p-3 text-sm">
                        <p className="font-medium">{a.content}</p>
                        <p className="text-xs text-muted-foreground mt-1 text-right">- {a.author}</p>
                      </div>
                    ))
                  )}
                </div>

                {project.canAnnounce && (
                  <form onSubmit={postAnnouncement} className="mt-4 flex gap-2">
                    <input
                      type="text"
                      value={newAnnouncement}
                      onChange={(e) => setNewAnnouncement(e.target.value)}
                      placeholder="Post a shoutout..."
                      className="neu-inset flex-1 rounded-xl bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                    />
                    <button
                      type="submit"
                      className="neu-raised rounded-xl px-4 py-2 text-sm font-semibold text-primary-foreground transition-transform hover:scale-105"
                      style={{ background: "var(--gradient-rust)" }}
                    >
                      Post
                    </button>
                  </form>
                )}
              </div>
            </Reveal>

            <Reveal delay={160}>
              <div className="neu-flat rounded-3xl p-6">
                <div className="flex items-center gap-2 mb-4">
                  <Trophy className="h-5 w-5 text-primary" />
                  <h2 className="text-lg font-bold">Leaderboard (Global)</h2>
                </div>
                <div className="space-y-3">
                  {leaderboard.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center">No points awarded yet.</p>
                  ) : (
                    leaderboard.slice(0, 5).map((user, i) => (
                      <div key={i} className="flex justify-between items-center text-sm">
                        <span className="font-medium text-muted-foreground">
                          {i + 1}. {user.email.split("@")[0]}
                        </span>
                        <span className="neu-inset rounded-full px-2 py-0.5 font-bold text-primary">
                          {user.points} pts
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </Reveal>
            
            <Reveal delay={180}>
              <div className="neu-flat rounded-3xl p-6">
                <h2 className="text-lg font-bold mb-4">Project Details</h2>
                <div className="space-y-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">ID</span>
                    <span className="font-medium">#{project.id}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Access</span>
                    <span className="font-medium">Private (RBAC)</span>
                  </div>
                </div>
              </div>
            </Reveal>
          </div>
        </div>
      </div>

      {openTaskId && (
        <TaskDetailModal
          task={tasks.find((t) => String(t.id) === String(openTaskId)) || null}
          tasks={tasks}
          onClose={() => setOpenTaskId(null)}
          onAssigneesChange={async (id, ids) => {
            setTasks((prev) => prev.map((t) => String(t.id) === String(id) ? { ...t, assigneeIds: ids } : t));
            await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/tasks/${id}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({ assignees: ids }),
            });
          }}
          onStatusChange={async (id, status) => {
            setTasks((prev) => prev.map((t) => String(t.id) === String(id) ? { ...t, status } : t));
            await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/tasks/${id}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({ status }),
            });
          }}
          onTaskPatch={(id, update) => {
            setTasks((prev) => prev.map((t) => String(t.id) === String(id) ? { ...t, ...update, id: String(t.id) } : t));
          }}
          onAllocationResolved={async () => {
            const tasksRes = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/project-tasks?project_id=${projectId}`, { credentials: "include" });
            if (tasksRes.ok) setTasks(await tasksRes.json());
          }}
          onCreateTask={async (task) => {
            const parentId = task.parentId != null ? Number(task.parentId) : undefined;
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
                project_id: parseInt(projectId, 10),
                weight: 1
              })
            });
            if (res.ok) {
              const data = await res.json();
              setTasks((prev) => [...prev, {
                ...task,
                id: String(data.task_id),
                parentId: task.parentId,
                projectId,
                assignorEmail: account?.username,
              }]);
              toast.success("Sub-task created");
            } else {
              toast.error("Could not create sub-task");
            }
          }}
        />
      )}
    </div>
  );
}
