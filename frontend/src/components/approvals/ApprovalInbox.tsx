"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

const API = process.env.NEXT_PUBLIC_API_BASE_URL;

type Approval = {
  id: number;
  kind: string;
  status: string;
  requesterEmail: string;
  projectTitle?: string | null;
  taskTitle?: string | null;
  payload?: {
    why?: string;
    suggested_person?: string;
    suggested_deadline?: string;
    task_ids?: number[];
    owner_email?: string;
    ownerEmail?: string;
    days?: number;
  };
};

function approvalTitle(item: Approval) {
  if (item.kind === "calendar_view") {
    const days = item.payload?.days || 7;
    return `Calendar view · ${days} days`;
  }
  if (item.kind === "official_list") return "Official list";
  return "Help request";
}

export function ApprovalInbox({ compact = false, projectId, onResolved }: { compact?: boolean; projectId?: number | string; onResolved?: () => void }) {
  const [items, setItems] = useState<Approval[]>([]);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<Approval | null>(null);
  const [assignee, setAssignee] = useState("");
  const [deadline, setDeadline] = useState("");
  const [impact, setImpact] = useState<"help" | "major">("help");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const url = projectId ? `${API}/approvals?project_id=${projectId}` : `${API}/approvals`;
      const res = await fetch(url, { credentials: "include" });
      if (res.ok) setItems(await res.json());
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const resolve = async (action: "approve" | "reject") => {
    if (!active) return;
    if (action === "reject" && !reason.trim()) {
      toast.error("A reason is required to reject.");
      return;
    }
    if (action === "approve" && active.kind === "help" && (!assignee.trim() || !deadline)) {
      toast.error("Set a person and deadline before approving help.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`${API}/approvals/${active.id}/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          action,
          rejection_reason: action === "reject" ? reason.trim() : undefined,
          assignee: action === "approve" && active.kind === "help" ? assignee : undefined,
          deadline: action === "approve" && active.kind === "help" ? deadline : undefined,
          impact: action === "approve" && active.kind === "help" ? impact : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(typeof data.detail === "string" ? data.detail : "Could not resolve");
        return;
      }
      toast.success(action === "approve" ? "Approved" : "Rejected");
      setActive(null);
      setReason("");
      setAssignee("");
      setDeadline("");
      await load();
      onResolved?.();
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <p className="text-sm text-muted-foreground">Loading approvals…</p>;
  }
  if (items.length === 0) {
    return compact ? null : <p className="text-sm text-muted-foreground">No pending approvals.</p>;
  }

  return (
    <div className="space-y-3">
      {!compact && <h3 className="text-sm font-bold">Approvals</h3>}
      {items.map((item) => (
        <div key={item.id} className="neu-inset rounded-2xl p-3 space-y-2">
          <p className="text-sm font-semibold">
            {approvalTitle(item)}
            {item.kind !== "calendar_view" && ` · ${item.taskTitle || item.projectTitle || "Request"}`}
          </p>
          <p className="text-xs text-muted-foreground">
            From {item.requesterEmail}
            {item.kind === "calendar_view" && (
              <> · wants to see busy times for the next {item.payload?.days || 7} days</>
            )}
          </p>
          {item.payload?.why && <p className="text-xs">{item.payload.why}</p>}
          {active?.id === item.id ? (
            <div className="space-y-2">
              {item.kind === "help" && (
                <>
                  <input
                    value={assignee}
                    onChange={(e) => setAssignee(e.target.value)}
                    placeholder={item.payload?.suggested_person || "Assignee email"}
                    className="neu-inset w-full rounded-xl px-3 py-2 text-sm outline-none"
                  />
                  <input
                    type="date"
                    value={deadline || item.payload?.suggested_deadline || ""}
                    onChange={(e) => setDeadline(e.target.value)}
                    className="neu-inset w-full rounded-xl px-3 py-2 text-sm outline-none"
                  />
                  <div className="flex gap-2">
                    {(["help", "major"] as const).map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => setImpact(kind)}
                        className={`neu-press flex-1 rounded-xl px-2 py-1.5 text-xs font-semibold capitalize ${
                          impact === kind ? "neu-raised text-primary" : "text-muted-foreground"
                        }`}
                      >
                        {kind}
                      </button>
                    ))}
                  </div>
                </>
              )}
              {item.kind === "calendar_view" && (
                <p className="text-xs text-muted-foreground">
                  Approving shares busy blocks only (no meeting titles) for {item.payload?.days || 7} days.
                </p>
              )}
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Reject reason (required to reject)"
                rows={2}
                className="neu-inset w-full resize-none rounded-xl px-3 py-2 text-sm outline-none"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => resolve("approve")}
                  className="neu-press flex-1 rounded-xl bg-success/15 px-3 py-2 text-xs font-bold text-success"
                >
                  Approve
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => resolve("reject")}
                  className="neu-press flex-1 rounded-xl bg-destructive/15 px-3 py-2 text-xs font-bold text-destructive"
                >
                  Reject
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setActive(item);
                setAssignee(item.payload?.suggested_person || "");
                setDeadline(item.payload?.suggested_deadline || "");
              }}
              className="neu-press rounded-xl px-3 py-1.5 text-xs font-semibold text-primary"
            >
              Review
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
