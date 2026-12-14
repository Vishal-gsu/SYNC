"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import type { Task } from "@/data/tasks";
import { AssigneeSelect } from "./AssigneeSelect";
import {
  createAllocationRequest,
  describeAllocationPayload,
  listAllocationRequests,
  resolveAllocationRequest,
  type AllocationKind,
  type AllocationRequest,
  type AllocationTaskPatch,
} from "@/lib/allocationApi";

const KIND_LABELS: Record<AllocationKind, string> = {
  add_people: "Add people",
  transfer: "Transfer",
  breakdown: "Break down",
};

export function AllocationPanel({
  task,
  canAllocate,
  canRequest,
  onTaskPatch,
  onResolved,
}: {
  task: Task;
  canAllocate: boolean;
  canRequest: boolean;
  onTaskPatch?: (taskId: string, update: AllocationTaskPatch) => void;
  onResolved?: () => void;
}) {
  const [kind, setKind] = useState<AllocationKind>("add_people");
  const [people, setPeople] = useState<string[]>([]);
  const [titlesText, setTitlesText] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [resolvingId, setResolvingId] = useState<number | null>(null);
  const [requests, setRequests] = useState<AllocationRequest[]>([]);
  const [loadError, setLoadError] = useState("");

  const loadRequests = useCallback(async () => {
    try {
      setLoadError("");
      const rows = await listAllocationRequests(String(task.id));
      setRequests(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setRequests([]);
      setLoadError(err instanceof Error ? err.message : "Could not load requests");
    }
  }, [task.id]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  const pending = requests.filter((row) => (row.status || "").toLowerCase() === "pending");

  const submit = async () => {
    const titles = titlesText
      .split(/\r?\n|,/)
      .map((title) => title.trim())
      .filter(Boolean);
    const payload =
      kind === "breakdown"
        ? { titles }
        : kind === "transfer"
          ? { email: people[0] || "" }
          : { emails: people };

    if (kind === "add_people" && people.length === 0) {
      toast.error("Pick at least one person to add.");
      return;
    }
    if (kind === "transfer" && !people[0]) {
      toast.error("Pick someone to transfer this task to.");
      return;
    }
    if (kind === "breakdown" && titles.length === 0) {
      toast.error("Add at least one subtask title.");
      return;
    }

    setSubmitting(true);
    try {
      await createAllocationRequest(String(task.id), {
        kind,
        payload,
        note: note.trim() || undefined,
      });
      toast.success("Request sent. Waiting for the assignor to review.");
      setPeople([]);
      setTitlesText("");
      setNote("");
      await loadRequests();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send request");
    } finally {
      setSubmitting(false);
    }
  };

  const resolve = async (rid: number, action: "approve" | "reject") => {
    setResolvingId(rid);
    try {
      const result = await resolveAllocationRequest(String(task.id), rid, action);
      if (result.task) {
        onTaskPatch?.(String(task.id), result.task);
      }
      toast.success(action === "approve" ? "Request approved" : "Request rejected");
      await loadRequests();
      onResolved?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not resolve request");
    } finally {
      setResolvingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {canAllocate && (
        <div className="space-y-2">
          <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
            Pending requests
          </h4>
          {loadError && <p className="text-xs text-destructive">{loadError}</p>}
          {pending.length === 0 && !loadError && (
            <p className="text-xs text-muted-foreground">No pending allocation requests.</p>
          )}
          <ul className="space-y-2">
            {pending.map((row) => (
              <li key={row.id} className="neu-inset space-y-2 rounded-2xl px-3 py-3">
                <p className="text-sm font-semibold">
                  {KIND_LABELS[(row.kind as AllocationKind)] || row.kind}
                </p>
                <p className="text-xs text-muted-foreground">
                  From {row.requesterEmail} · {describeAllocationPayload(row.kind, row.payload)}
                </p>
                {row.note && <p className="text-xs text-foreground">{row.note}</p>}
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={resolvingId === row.id}
                    onClick={() => resolve(row.id, "approve")}
                    className="neu-press flex-1 rounded-xl bg-success/10 px-3 py-1.5 text-xs font-bold text-success disabled:opacity-50"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    disabled={resolvingId === row.id}
                    onClick={() => resolve(row.id, "reject")}
                    className="neu-press flex-1 rounded-xl px-3 py-1.5 text-xs font-bold text-destructive disabled:opacity-50"
                  >
                    Reject
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {canRequest && (
        <div className="space-y-3">
          <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
            Request help
          </h4>
          <p className="text-xs text-muted-foreground">
            You can change status on the board. Allocation changes need the assignor&apos;s approval.
          </p>
          <div className="neu-inset flex gap-1 rounded-xl p-1.5">
            {(Object.keys(KIND_LABELS) as AllocationKind[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setKind(key);
                  setPeople([]);
                }}
                className={`neu-press flex-1 rounded-lg px-2 py-1.5 text-[11px] font-semibold ${
                  kind === key ? "neu-raised text-primary" : "text-muted-foreground"
                }`}
              >
                {KIND_LABELS[key]}
              </button>
            ))}
          </div>

          {kind === "breakdown" ? (
            <textarea
              value={titlesText}
              onChange={(e) => setTitlesText(e.target.value)}
              rows={3}
              placeholder="One subtask title per line"
              className="neu-inset w-full resize-none rounded-xl px-3 py-2.5 text-sm outline-none"
            />
          ) : (
            <AssigneeSelect
              value={kind === "transfer" ? people.slice(0, 1) : people}
              onChange={(next) => {
                const ids = typeof next === "function" ? next(people) : next;
                setPeople(kind === "transfer" ? ids.slice(-1) : ids);
              }}
            />
          )}

          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            placeholder="Why you need this (optional)"
            className="neu-inset w-full resize-none rounded-xl px-3 py-2.5 text-sm outline-none"
          />

          <button
            type="button"
            disabled={submitting}
            onClick={submit}
            className="neu-press w-full rounded-xl px-4 py-2 text-sm font-semibold text-primary disabled:opacity-50"
          >
            {submitting ? "Sending…" : "Send request"}
          </button>

          {!canAllocate && pending.length > 0 && (
            <ul className="space-y-1.5">
              {pending.map((row) => (
                <li key={row.id} className="text-xs text-muted-foreground">
                  Pending: {KIND_LABELS[(row.kind as AllocationKind)] || row.kind} —{" "}
                  {describeAllocationPayload(row.kind, row.payload)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
