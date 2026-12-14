"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Trash2, AlertCircle, Calendar, CheckSquare, Bug, LayoutDashboard, Users, Zap, Shield, Monitor, FolderKanban } from "lucide-react";
import { AdminOrgRoles } from "@/components/admin/AdminOrgRoles";
import { toast } from "sonner";
import { AdminOverview } from "@/components/admin/AdminOverview";
import { AdminTasksTable } from "@/components/admin/AdminTasksTable";
import { AdminMeetingsTable } from "@/components/admin/AdminMeetingsTable";
import { AdminUsersTable } from "@/components/admin/AdminUsersTable";
import { AdminQuickActions } from "@/components/admin/AdminQuickActions";
import { AdminGadgetBroadcast } from "@/components/admin/AdminGadgetBroadcast";
import type { AdminMeeting, AdminStats, AdminTab, AdminUnifiedTask, AdminUser } from "@/components/admin/types";
import { LoadingInline } from "@/components/ui/LoadingInline";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { PersonPagePermissionsManager } from "@/components/admin/PersonPagePermissionsManager";

const API = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";

export default function AdminPanelPage() {
  const router = useRouter();
  const [isAdmin, setIsAdmin] = useState(false);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<AdminTab>("overview");
  const [error, setError] = useState("");
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [tasks, setTasks] = useState<AdminUnifiedTask[]>([]);
  const [meetings, setMeetings] = useState<AdminMeeting[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [issues, setIssues] = useState<any[]>([]);

  useEffect(() => {
    fetch(`${API}/admin/check`, { credentials: "include" })
      .then((res) => {
        if (!res.ok) {
          router.push("/dashboard");
          throw new Error("Not authorized");
        }
        return res.json();
      })
      .then(() => setIsAdmin(true))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [router]);

  const loadAll = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError("");
    try {
      const [statsRes, tasksRes, meetingsRes, usersRes, issuesRes] = await Promise.all([
        fetch(`${API}/admin/stats`, { credentials: "include" }),
        fetch(`${API}/admin/tasks`, { credentials: "include" }),
        fetch(`${API}/admin/meetings`, { credentials: "include" }),
        fetch(`${API}/admin/users`, { credentials: "include" }),
        fetch(`${API}/admin/issues`, { credentials: "include" }),
      ]);
      if (statsRes.ok) setStats(await statsRes.json());
      if (tasksRes.ok) {
        const data = await tasksRes.json();
        setTasks(Array.isArray(data) ? data.map((t: any) => ({
          ...t,
          source_table: t.source_table || (t.meeting_id ? "attendee_tasks" : "project_tasks"),
          assignee_email: t.assignee_email || (t.assignees && t.assignees[0]) || "",
        })) : []);
      }
      if (meetingsRes.ok) {
        const data = await meetingsRes.json();
        setMeetings(Array.isArray(data) ? data.map((m: any) => ({
          ...m,
          attendees: (m.attendees || []).map((a: any) => ({
            ...a,
            task_description: a.task_description || a.title,
          })),
        })) : []);
      }
      if (usersRes.ok) {
        const data = await usersRes.json();
        setUsers(Array.isArray(data) ? data : []);
      }
      if (issuesRes.ok) {
        const data = await issuesRes.json();
        setIssues(Array.isArray(data) ? data : []);
      }
    } catch {
      setError("Failed to fetch admin data");
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleDeleteIssue = async (id: number) => {
    if (!confirm("Are you sure you want to permanently delete this record?")) return;
    try {
      const res = await fetch(`${API}/admin/issues/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (res.ok) {
        toast.success("Issue deleted");
        loadAll();
      } else {
        toast.error("Failed to delete record.");
      }
    } catch {
      toast.error("Error occurred while deleting.");
    }
  };

  if (loading && !isAdmin) {
    return <LoadingScreen label="Verifying access" />;
  }

  if (!isAdmin) return null;

  const calendarMeetings = meetings.filter((item) => !item.is_project);
  const projectRecords = meetings.filter((item) => item.is_project);

  const tabs: { id: AdminTab; label: string; icon: typeof LayoutDashboard }[] = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "tasks", label: "Tasks", icon: CheckSquare },
    { id: "meetings", label: "Meetings", icon: Calendar },
    { id: "projects", label: "Projects", icon: FolderKanban },
    { id: "users", label: "Users", icon: Users },
    { id: "titles", label: "Titles", icon: Shield },
    { id: "issues", label: "Issues", icon: Bug },
    { id: "broadcast", label: "Dashboard Screen", icon: Monitor as any },
    { id: "pipeline_access", label: "Pipeline Grants", icon: Shield },
    { id: "security", label: "Security", icon: Shield },
    { id: "actions", label: "Actions", icon: Zap },
  ];

  return (
    <div className="mx-auto max-w-6xl pb-12 animate-fade-in px-4 sm:px-6">
      <div className="mb-8">
        <h1 className="text-3xl font-display font-bold tracking-tight text-foreground flex items-center gap-2">
          <AlertCircle className="text-destructive" /> Admin Console
        </h1>
        <p className="mt-2 text-muted-foreground">
          Overview, edits, invites, and system actions for tasks, meetings, users, and issues.
        </p>
      </div>

      {error && <p className="mb-4 text-sm text-destructive">{error}</p>}

      <div className="flex flex-wrap gap-2 mb-6 border-b border-border pb-4">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-semibold transition-all ${
                activeTab === tab.id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary"
              }`}
            >
              <Icon size={18} /> {tab.label}
            </button>
          );
        })}
      </div>

      {activeTab === "overview" && (
        <AdminOverview
          stats={stats}
          loading={loading}
          tasksCount={tasks.length}
          meetingsCount={calendarMeetings.length}
          usersCount={users.length}
          onSelectTab={setActiveTab}
          onRefresh={loadAll}
        />
      )}

      {activeTab === "tasks" && (
        <AdminTasksTable
          tasks={tasks}
          loading={loading}
          onUpdateTaskStatus={async (taskId, newStatus) => {
            const res = await fetch(`${API}/admin/tasks/${taskId}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({ status: newStatus }),
            });
            if (!res.ok) throw new Error("Failed to update task");
            await loadAll();
          }}
          onDeleteTask={async (taskId) => {
            const res = await fetch(`${API}/admin/tasks/${taskId}`, {
              method: "DELETE",
              credentials: "include",
            });
            if (!res.ok) throw new Error("Failed to delete task");
            toast.success("Task deleted");
            await loadAll();
          }}
          onSaveTask={async (taskId, updates) => {
            const res = await fetch(`${API}/admin/tasks/${taskId}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify(updates),
            });
            if (!res.ok) throw new Error("Failed to save task");
            toast.success("Task updated");
            await loadAll();
          }}
          onRefresh={loadAll}
        />
      )}

      {activeTab === "meetings" && (
        <AdminMeetingsTable
          meetings={calendarMeetings}
          heading="Meetings"
          description="Schedules only. Projects are on their own tab."
          loading={loading}
          onOverrideStatus={async (meetingId, newStatus, remark) => {
            const res = await fetch(`${API}/admin/meetings/${meetingId}/status`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({ status: newStatus, remark }),
            });
            if (!res.ok) throw new Error("Failed to update meeting");
            toast.success("Meeting status updated");
            await loadAll();
          }}
          onDeleteMeeting={async (meetingId) => {
            const res = await fetch(`${API}/admin/meetings/${meetingId}`, {
              method: "DELETE",
              credentials: "include",
            });
            if (!res.ok) throw new Error("Failed to delete meeting");
            toast.success("Meeting deleted");
            await loadAll();
          }}
          onRefresh={loadAll}
        />
      )}

      {activeTab === "projects" && (
        <AdminMeetingsTable
          meetings={projectRecords}
          heading="Projects"
          description="Project workspaces. These no longer appear in Meetings."
          loading={loading}
          onOverrideStatus={async (meetingId, newStatus, remark) => {
            const res = await fetch(`${API}/admin/meetings/${meetingId}/status`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({ status: newStatus, remark }),
            });
            if (!res.ok) throw new Error("Failed to update project");
            toast.success("Project status updated");
            await loadAll();
          }}
          onDeleteMeeting={async (meetingId) => {
            const res = await fetch(`${API}/admin/meetings/${meetingId}`, {
              method: "DELETE",
              credentials: "include",
            });
            if (!res.ok) throw new Error("Failed to delete project");
            toast.success("Project deleted");
            await loadAll();
          }}
          onRefresh={loadAll}
        />
      )}

      {activeTab === "users" && (
        <AdminUsersTable users={users} loading={loading} onRefresh={loadAll} />
      )}

      {activeTab === "titles" && (
        <AdminOrgRoles onChanged={loadAll} />
      )}

      {activeTab === "pipeline_access" && (
        <PersonPagePermissionsManager />
      )}

      {activeTab === "security" && <AdminSecurityPanel />}

      {activeTab === "actions" && (
        <AdminQuickActions
          loading={loading}
          onRefreshAll={loadAll}
          onBroadcast={async (message, level) => {
            const res = await fetch(`${API}/admin/broadcast`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              credentials: "include",
              body: JSON.stringify({ message, level }),
            });
            if (!res.ok) throw new Error("Broadcast failed");
            const data = await res.json();
            return { status: data.status || "ok", recipients: data.recipients ?? 0 };
          }}
        />
      )}

      {activeTab === "broadcast" && (
        <AdminGadgetBroadcast onRefresh={loadAll} />
      )}

      {activeTab === "issues" && (
        <div className="neu-glass rounded-2xl overflow-hidden border border-border/50">
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-secondary/50 text-muted-foreground font-semibold text-xs uppercase">
                <tr>
                  <th className="px-6 py-4">ID</th>
                  <th className="px-6 py-4">Title / Name</th>
                  <th className="px-6 py-4">Status</th>
                  <th className="px-6 py-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {loading ? (
                  <tr>
                    <td colSpan={4} className="px-6 py-8 text-center">
                      <LoadingInline />
                    </td>
                  </tr>
                ) : issues.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-6 py-8 text-center text-muted-foreground">No records found.</td>
                  </tr>
                ) : (
                  issues.map((item, index) => (
                    <tr key={`${item.id}-${index}`} className="hover:bg-secondary/20 transition-colors">
                      <td className="px-6 py-4 font-mono text-muted-foreground">#{item.id}</td>
                      <td className="px-6 py-4 font-semibold text-foreground">{item.title || item.name || "Untitled"}</td>
                      <td className="px-6 py-4">
                        <span className="px-2 py-1 bg-secondary rounded text-xs font-medium uppercase">
                          {item.status || "Unknown"}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <button
                          onClick={() => handleDeleteIssue(item.id)}
                          className="text-destructive hover:bg-destructive/10 p-2 rounded-lg transition-colors inline-flex items-center gap-2"
                          title="Delete Permanently"
                        >
                          <Trash2 size={16} /> <span className="hidden sm:inline text-xs font-bold">Delete</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function AdminSecurityPanel() {
  const [status, setStatus] = useState<any>(null);
  const [approvals, setApprovals] = useState<any[]>([]);
  const loadApprovals = () => {
    fetch(`${API}/admin/mail-approvals`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : []))
      .then((rows) => setApprovals(Array.isArray(rows) ? rows : []))
      .catch(() => setApprovals([]));
  };
  useEffect(() => {
    fetch(`${API}/admin/security`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then(setStatus)
      .catch(() => setStatus(null));
    loadApprovals();
  }, []);
  const rows = [
    ["Dev tools", status ? (status.dev_tools ? "On" : "Off") : "…", "Clearing every lead on a project is turned off."],
    ["Campaign test mode", status ? (status.campaign_email_test_mode ? "On" : "Off") : "…", "Mail goes to the real recipient when this is off."],
    ["Test login", status ? (status.allow_test_auth ? "On" : "Off") : "…", "A header cannot pretend to be another person when this is off."],
  ];
  return (
    <div className="rounded-3xl border border-border bg-card p-5 space-y-3">
      <h2 className="text-lg font-bold text-foreground">Security</h2>
      <p className="text-sm text-muted-foreground">{status?.lead_access}</p>
      <p className="text-sm text-muted-foreground">{status?.survey_tokens}</p>
      <table className="w-full text-left text-sm">
        <tbody>
          {rows.map(([label, value, note]) => (
            <tr key={label} className="border-t border-border">
              <td className="py-3 font-semibold text-foreground">{label}</td>
              <td className="py-3 text-foreground">{value}</td>
              <td className="py-3 text-muted-foreground">{note}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3 className="pt-2 text-sm font-bold text-foreground">Email template approvals</h3>
      <p className="text-sm text-muted-foreground">A new template stays here until you approve it. One approval lets that person send the mail they submitted.</p>
      {approvals.length === 0 && <p className="text-sm text-muted-foreground">No templates are waiting.</p>}
      {approvals.map((row) => (
        <div key={row.id} className="rounded-2xl border border-border p-3 text-sm">
          <p className="font-semibold text-foreground">{row.project_title || `Project ${row.project_id}`} · Step {row.step_number}</p>
          <p className="text-foreground">{row.subject || "No subject"}</p>
          <p className="text-muted-foreground">From {row.requested_by} · {row.admin_approved ? "approved" : "waiting for you"}</p>
          {!row.admin_approved && (
            <button
              type="button"
              className="mt-2 rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground"
              onClick={async () => {
                const res = await fetch(`${API}/admin/mail-approvals/${row.id}/approve`, {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({}),
                });
                if (!res.ok) {
                  toast.error("Could not approve that template");
                  return;
                }
                toast.success("Approved. They can send this template.");
                loadApprovals();
              }}
            >
              Approve
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
