"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Bell, CheckCheck, Users, Shield, Clock } from "lucide-react";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { NotificationList, type AppNotification } from "@/components/notifications/NotificationBell";
import { toast } from "sonner";

const API = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";

type ProjectInvite = {
  id: number | string;
  project_id: number;
  project_title: string;
  role: string;
  source: string;
  seatId?: number;
  organizer_email?: string;
};

type Approval = {
  id: number;
  kind: string;
  status: string;
  requesterEmail: string;
  projectId?: number | null;
  projectTitle?: string | null;
  taskId?: string | null;
  taskTitle?: string | null;
  payload?: any;
  rejectionReason?: string;
};

function NotificationsContent() {
  const searchParams = useSearchParams();
  const initialTab = searchParams.get("tab") === "actions" ? "actions" : "notifications";

  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"notifications" | "actions">(initialTab);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [projectInvites, setProjectInvites] = useState<ProjectInvite[]>([]);
  const [busyActionId, setBusyActionId] = useState<string | number | null>(null);

  useEffect(() => {
    if (searchParams.get("tab") === "actions") {
      setActiveTab("actions");
    }
  }, [searchParams]);

  const load = useCallback(async () => {
    try {
      const [nRes, aRes, invRes] = await Promise.all([
        fetch(`${API}/notifications`, { credentials: "include" }),
        fetch(`${API}/approvals`, { credentials: "include" }),
        fetch(`${API}/projects/invites/pending`, { credentials: "include" }),
      ]);
      if (nRes.ok) setItems(await nRes.json());
      if (aRes.ok) setApprovals(await aRes.json());
      if (invRes.ok) setProjectInvites(await invRes.json());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const markRead = async (id: number) => {
    const res = await fetch(`${API}/notifications/${id}/read`, { method: "PUT", credentials: "include" });
    if (!res.ok) {
      toast.error("Could not mark as read");
      return;
    }
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
  };

  const markAll = async () => {
    const res = await fetch(`${API}/notifications/read-all`, { method: "PUT", credentials: "include" });
    if (!res.ok) {
      toast.error("Could not mark all as read");
      return;
    }
    setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
    toast.success("All notifications marked read");
  };

  const resolveApproval = async (id: number, action: "approve" | "reject") => {
    setBusyActionId(id);
    try {
      const res = await fetch(`${API}/approvals/${id}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action, rejection_reason: action === "reject" ? "Rejected from Action Center" : undefined }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err.detail || "Action failed");
        return;
      }
      toast.success(`Request ${action}d`);
      await load();
    } catch (e) {
      toast.error("Network error");
    } finally {
      setBusyActionId(null);
    }
  };

  const resolveInvite = async (inviteId: number | string, status: "accepted" | "declined") => {
    setBusyActionId(inviteId);
    try {
      const res = await fetch(`${API}/projects/invites/${inviteId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err.detail || `Could not ${status === "accepted" ? "accept" : "decline"} invitation`);
        return;
      }
      toast.success(status === "accepted" ? "Project invitation accepted!" : "Project invitation declined");
      await load();
    } catch (e) {
      toast.error("Network error");
    } finally {
      setBusyActionId(null);
    }
  };

  if (loading) return <LoadingScreen />;

  const unread = items.filter((n) => !n.is_read).length;
  const pendingApprovals = approvals.filter((a) => a.status === "pending");
  const totalActionCount = pendingApprovals.length + projectInvites.length;

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-20 pt-4 sm:px-6">
      <div className="mb-8 flex items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-primary">Inbox</p>
          <h1 className="mt-1 flex items-center gap-2 text-3xl font-bold tracking-tight">
            <Bell className="size-7 text-primary" /> Hub
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Task updates, project invites, calendar shares, and approvals — in one place.
          </p>
        </div>
        <div className="flex gap-2">
          {unread > 0 && (
            <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-bold text-primary tabular-nums">
              {unread} notification{unread === 1 ? "" : "s"}
            </span>
          )}
          {totalActionCount > 0 && (
            <span className="rounded-full bg-destructive/10 px-3 py-1 text-xs font-bold text-destructive tabular-nums">
              {totalActionCount} action item{totalActionCount === 1 ? "" : "s"}
            </span>
          )}
        </div>
      </div>

      <div className="mb-6 flex gap-2">
        <button
          onClick={() => setActiveTab("notifications")}
          className={`neu-press flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition-all ${
            activeTab === "notifications" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary"
          }`}
        >
          Notifications
          {unread > 0 && (
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                activeTab === "notifications" ? "bg-primary-foreground/20 text-primary-foreground" : "bg-primary/15 text-primary"
              }`}
            >
              {unread}
            </span>
          )}
        </button>
        <button
          onClick={() => setActiveTab("actions")}
          className={`neu-press flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition-all ${
            activeTab === "actions" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-secondary"
          }`}
        >
          Action Center
          {totalActionCount > 0 && (
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-bold ${
                activeTab === "actions" ? "bg-primary-foreground/20 text-primary-foreground" : "bg-destructive/15 text-destructive"
              }`}
            >
              {totalActionCount}
            </span>
          )}
        </button>
      </div>

      {activeTab === "notifications" && (
        <section className="neu-raised rounded-3xl p-5 sm:p-7">
          <NotificationList items={items} onRead={markRead} onReadAll={markAll} />
        </section>
      )}

      {activeTab === "actions" && (
        <section className="neu-raised rounded-3xl p-5 sm:p-7">
          {totalActionCount === 0 ? (
            <div className="py-8 text-center">
              <CheckCheck className="mx-auto size-8 text-muted-foreground/50 mb-2" />
              <p className="text-sm text-muted-foreground">No pending approvals or action items.</p>
              <p className="text-xs text-muted-foreground/70 mt-1">You are completely caught up!</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th className="pb-3 font-semibold">Requester</th>
                    <th className="pb-3 font-semibold">Type</th>
                    <th className="pb-3 font-semibold">Context</th>
                    <th className="pb-3 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {/* Project Invitations */}
                  {projectInvites.map((inv) => {
                    const isBusy = busyActionId === inv.id;
                    return (
                      <tr key={`invite-${inv.id}`} className="group hover:bg-secondary/50 transition-colors">
                        <td className="py-4 font-medium">
                          <div className="text-foreground">{inv.organizer_email || "Project Organizer"}</div>
                          <div className="text-[11px] text-muted-foreground">Organizer</div>
                        </td>
                        <td className="py-4 font-medium">
                          <span className="inline-flex items-center gap-1 rounded-lg bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary">
                            <Users className="size-3" /> Project Invite
                          </span>
                        </td>
                        <td className="py-4 text-muted-foreground">
                          <div className="font-semibold text-foreground">{inv.project_title}</div>
                          <div className="text-xs mt-0.5">
                            Invited as: <span className="font-medium text-foreground">{inv.role || "Team Member"}</span>
                          </div>
                        </td>
                        <td className="py-4 text-right">
                          <div className="flex justify-end gap-2">
                            <button
                              disabled={isBusy}
                              onClick={() => resolveInvite(inv.id, "accepted")}
                              className="rounded-lg bg-success/15 px-3 py-1.5 text-xs font-bold text-success hover:bg-success hover:text-white transition-colors disabled:opacity-50"
                            >
                              Accept
                            </button>
                            <button
                              disabled={isBusy}
                              onClick={() => resolveInvite(inv.id, "declined")}
                              className="rounded-lg bg-destructive/15 px-3 py-1.5 text-xs font-bold text-destructive hover:bg-destructive hover:text-white transition-colors disabled:opacity-50"
                            >
                              Decline
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {/* General Approvals */}
                  {pendingApprovals.map((a) => {
                    const isBusy = busyActionId === a.id;
                    return (
                      <tr key={`approval-${a.id}`} className="group hover:bg-secondary/50 transition-colors">
                        <td className="py-4 font-medium">
                          <div className="text-foreground">{a.requesterEmail}</div>
                          <div className="text-[11px] text-muted-foreground">Requester</div>
                        </td>
                        <td className="py-4 capitalize font-medium">
                          <span className="inline-flex items-center gap-1 rounded-lg bg-secondary px-2.5 py-1 text-xs font-bold text-foreground">
                            <Shield className="size-3 text-primary" /> {a.kind.replace(/_/g, " ")}
                          </span>
                        </td>
                        <td className="py-4 text-muted-foreground">
                          <div className="font-semibold text-foreground">
                            {a.projectTitle || a.taskTitle || "System Request"}
                          </div>
                          {a.payload?.why && <div className="text-xs mt-1 italic">Reason: {a.payload.why}</div>}
                          {a.payload?.days && (
                            <div className="text-xs mt-1 flex items-center gap-1 text-muted-foreground">
                              <Clock className="size-3" /> Access busy times for {a.payload.days} days
                            </div>
                          )}
                          {a.payload?.new_deadline && (
                            <div className="text-xs mt-1">Requested Deadline: {a.payload.new_deadline}</div>
                          )}
                        </td>
                        <td className="py-4 text-right">
                          <div className="flex justify-end gap-2">
                            <button
                              disabled={isBusy}
                              onClick={() => resolveApproval(a.id, "approve")}
                              className="rounded-lg bg-success/15 px-3 py-1.5 text-xs font-bold text-success hover:bg-success hover:text-white transition-colors disabled:opacity-50"
                            >
                              Approve
                            </button>
                            <button
                              disabled={isBusy}
                              onClick={() => resolveApproval(a.id, "reject")}
                              className="rounded-lg bg-destructive/15 px-3 py-1.5 text-xs font-bold text-destructive hover:bg-destructive hover:text-white transition-colors disabled:opacity-50"
                            >
                              Reject
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

export default function NotificationsPage() {
  return (
    <Suspense fallback={<LoadingScreen />}>
      <NotificationsContent />
    </Suspense>
  );
}
