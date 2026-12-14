"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import { Reveal } from "@/components/dashboard/Reveal";
import { AlertCircle, CheckCircle2, MessageSquare, Plus, ArrowRight } from "lucide-react";
import { useStore } from "@/store/useStore";
import { toast } from "sonner";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import type { Task } from "@/data/tasks";

type Issue = {
  id: number;
  title: string;
  description: string;
  status: string;
  project_id: number | null;
  meeting_id: number | null;
  creator_email: string;
  assigned_to: string | null;
  created_at: string;
  task_id?: number | null;
};

type ProjectOption = {
  id: number;
  title: string;
};

function emailLocalPart(email?: string | null) {
  return email?.split("@")[0] || "Unknown";
}

export default function IssuesPage() {
  const { user: account } = useAuth();
  const router = useRouter();
  const { addTask, fetchTasks } = useStore();
  const [issues, setIssues] = useState<Issue[]>([]);
  const [members, setMembers] = useState<any[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [convertingId, setConvertingId] = useState<number | null>(null);

  // Create Issue Modal State
  const [showCreate, setShowCreate] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newAssignee, setNewAssignee] = useState("");
  const [newProjectId, setNewProjectId] = useState("");

  const fetchIssues = async () => {
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/issues`, { credentials: "include" });
      if (res.ok) setIssues(await res.json());
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (account) {
      fetchIssues();
      fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/org-members`, { credentials: "include" })
        .then(res => res.json())
        .then(data => setMembers(Array.isArray(data) ? data : []))
        .catch(console.error);
      fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/projects`, { credentials: "include" })
        .then(res => res.json())
        .then(data => setProjects(Array.isArray(data) ? data : []))
        .catch(console.error);
    }
  }, [account]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const parsedProjectId = newProjectId ? Number(newProjectId) : null;
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/issues`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title: newTitle,
          description: newDesc,
          assigned_to: newAssignee || null,
          project_id: parsedProjectId != null && Number.isFinite(parsedProjectId) ? parsedProjectId : null,
        }),
      });
      if (res.ok) {
        setShowCreate(false);
        setNewTitle("");
        setNewDesc("");
        setNewAssignee("");
        setNewProjectId("");
        toast.success("Issue reported.");
        fetchIssues();
      } else {
        toast.error("Failed to create issue.");
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to create issue.");
    }
  };

  const convertToTask = async (issue: Issue) => {
    if (convertingId != null) return;
    setConvertingId(issue.id);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/project-tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title: `Resolve Issue: ${issue.title}`,
          description: issue.description,
          status: "todo",
          priority: "high",
          assignees: issue.assigned_to ? [issue.assigned_to] : [account?.username],
          project_id: issue.project_id || null,
          source_type: "issue",
          source_id: issue.id.toString(),
        }),
      });

      if (!res.ok) {
        toast.error("Failed to convert issue to a task.");
        return;
      }

      const data = await res.json();
      const taskId = data.task_id;
      if (taskId) {
        const linkRes = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/issues/${issue.id}/link-task`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ task_id: taskId }),
        });
        if (!linkRes.ok) {
          toast.error("Task created but failed to link to this issue.");
        }

        setIssues((prev) => prev.map((i) => (i.id === issue.id ? { ...i, task_id: taskId } : i)));

        const newTask: Task = {
          id: String(taskId),
          title: `Resolve Issue: ${issue.title}`,
          description: issue.description,
          status: "todo",
          priority: "high",
          assigneeIds: issue.assigned_to ? [issue.assigned_to] : account?.username ? [account.username] : [],
          projectId: issue.project_id != null ? String(issue.project_id) : null,
          sourceType: "issue",
          sourceId: String(issue.id),
        };
        addTask(newTask);
        if (account?.username) fetchTasks(account.username);
      }

      toast.success("Issue converted to a task", {
        action: {
          label: "View tasks",
          onClick: () => router.push("/tasks"),
        },
      });
    } catch (err) {
      console.error(err);
      toast.error("Failed to convert issue to a task.");
    } finally {
      setConvertingId(null);
    }
  };

  if (loading) {
    return <LoadingScreen />;
  }

  return (
    <div className="w-full min-h-[90vh]">
      <div className="mx-auto w-full max-w-[1200px] px-4 pb-40 pt-10 sm:px-6 lg:px-10">
        <div
          aria-hidden
          className="pointer-events-none fixed left-1/2 top-24 -z-10 h-64 w-64 -translate-x-1/2 rounded-full opacity-40 blur-3xl animate-float-slow"
          style={{ background: "var(--gradient-rust)" }}
        />

        <Reveal>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end justify-between">
            <div className="min-w-0">
              <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">
                Global Issues
              </h1>
              <p className="mt-3 max-w-xl text-sm text-muted-foreground">
                Track, assign, and resolve cross-cutting issues across all your projects and meetings.
              </p>
            </div>
            <button
              onClick={() => setShowCreate(true)}
              className="neu-raised inline-flex items-center gap-2 rounded-2xl px-6 py-3.5 text-sm font-semibold text-primary-foreground transition-transform hover:scale-105"
              style={{ background: "var(--gradient-rust)" }}
            >
              <Plus className="h-4 w-4" />
              Report Issue
            </button>
          </div>
        </Reveal>

        <Reveal delay={100}>
          <div className="mt-10 grid gap-4">
            {issues.length === 0 ? (
              <div className="neu-flat rounded-3xl p-10 text-center">
                <CheckCircle2 className="mx-auto h-12 w-12 text-success/50" />
                <h3 className="mt-4 text-lg font-bold">No issues found</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  Everything looks good! You haven't reported or been assigned any issues.
                </p>
              </div>
            ) : (
              issues.map((issue) => (
                <div key={issue.id} className="neu-flat rounded-3xl p-6 transition-all hover:-translate-y-1">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start justify-between">
                    <div>
                      <div className="flex items-center gap-3">
                        <AlertCircle className={`h-5 w-5 ${issue.status === "open" ? "text-destructive" : "text-success"}`} />
                        <h3 className="text-xl font-bold">{issue.title}</h3>
                        <span className="neu-inset rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide text-muted-foreground">
                          {issue.status}
                        </span>
                      </div>
                      <p className="mt-3 text-sm text-muted-foreground max-w-2xl">
                        {issue.description}
                      </p>
                      
                      <div className="mt-4 flex flex-wrap items-center gap-4 text-xs font-semibold text-muted-foreground">
                        <div className="flex items-center gap-1.5">
                          <MessageSquare className="h-4 w-4" />
                          Created by: {emailLocalPart(issue.creator_email)}
                        </div>
                        {issue.assigned_to && (
                          <div className="neu-inset rounded-full px-3 py-1 text-primary">
                            Assigned to: {emailLocalPart(issue.assigned_to)}
                          </div>
                        )}
                        {issue.project_id && (
                          <div className="neu-inset rounded-full px-3 py-1">
                            Project #{issue.project_id}
                          </div>
                        )}
                      </div>
                    </div>
                    
                    <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
                      <p className="text-xs text-muted-foreground font-mono">ID: {issue.id}</p>
                      
                      {issue.task_id ? (
                        <span className="inline-flex items-center gap-2 rounded-xl bg-primary/10 px-4 py-2 text-sm font-semibold text-primary">
                          Assigned to Task #{issue.task_id}
                        </span>
                      ) : (
                        <button
                          onClick={() => convertToTask(issue)}
                          disabled={convertingId === issue.id}
                          className="neu-press inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-transform hover:scale-105 disabled:opacity-50 disabled:hover:scale-100"
                        >
                          {convertingId === issue.id ? "Converting..." : <>Convert to Task <ArrowRight className="h-4 w-4" /></>}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </Reveal>

        {showCreate && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 pt-20 sm:pt-24 bg-background/80 backdrop-blur-sm">
            <div className="neu-flat w-full max-w-lg rounded-3xl p-6 animate-fade-in">
              <h2 className="text-2xl font-bold mb-6">Report New Issue</h2>
              <form onSubmit={handleCreate} className="space-y-4">
                <div>
                  <label className="block text-sm font-semibold mb-2">Title</label>
                  <input
                    required
                    type="text"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    className="neu-inset w-full rounded-xl bg-transparent px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                    placeholder="Brief description of the issue"
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-2">Description</label>
                  <textarea
                    required
                    value={newDesc}
                    onChange={(e) => setNewDesc(e.target.value)}
                    className="neu-inset w-full rounded-xl bg-transparent px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 min-h-[120px]"
                    placeholder="Detailed steps to reproduce or context..."
                  />
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-2">Project (Optional)</label>
                  <select
                    value={newProjectId}
                    onChange={(e) => setNewProjectId(e.target.value)}
                    className="neu-inset w-full rounded-xl bg-transparent px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 appearance-none"
                  >
                    <option value="">No project</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>{p.title}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-2">Assign To (Optional)</label>
                  <select
                    value={newAssignee}
                    onChange={(e) => setNewAssignee(e.target.value)}
                    className="neu-inset w-full rounded-xl bg-transparent px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 appearance-none"
                  >
                    <option value="">Unassigned</option>
                    <option value={account?.username}>Assign to Me ({account?.name})</option>
                    {members.filter(m => (m.mail || m.userPrincipalName) !== account?.username).map(m => (
                      <option key={m.id} value={m.mail || m.userPrincipalName}>
                        {m.displayName || m.mail || m.userPrincipalName} ({m.mail || m.userPrincipalName})
                      </option>
                    ))}
                  </select>
                </div>
                
                <div className="mt-8 flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setShowCreate(false)}
                    className="neu-press rounded-xl px-6 py-3 text-sm font-semibold text-muted-foreground"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="neu-raised rounded-xl px-6 py-3 text-sm font-semibold text-primary-foreground"
                    style={{ background: "var(--gradient-rust)" }}
                  >
                    Create Issue
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
