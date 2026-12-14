"use client";

import { useState } from "react";
import { toast } from "sonner";
import type { Task } from "@/data/tasks";
import { DependencyPicker } from "./DependencyPicker";

const API = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";

export function HelpRequestPanel({ task, onSubmitted }: { task: Task; onSubmitted?: () => void }) {
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState("");
  const [person, setPerson] = useState("");
  const [deadline, setDeadline] = useState("");
  const [dependsOn, setDependsOn] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  if (!task.canRequestHelp) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!why.trim()) {
      toast.error("Please explain why you need help.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`${API}/tasks/${task.id}/help-requests`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          why: why.trim(),
          suggested_person: person || undefined,
          suggested_deadline: deadline || undefined,
          depends_on: dependsOn,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.detail || "Could not send help request");
        return;
      }
      toast.success("Help request sent");
      setOpen(false);
      setWhy("");
      setPerson("");
      setDeadline("");
      setDependsOn([]);
      onSubmitted?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="neu-inset rounded-2xl p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Need help</h4>
          <p className="text-xs text-muted-foreground mt-0.5">
            You cannot assign another team. Raise a request; HR or your manager will pick the person.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="neu-press rounded-xl px-3 py-1.5 text-xs font-semibold text-primary"
        >
          {open ? "Close" : "Request"}
        </button>
      </div>
      {open && (
        <form onSubmit={submit} className="space-y-3">
          <textarea
            value={why}
            onChange={(e) => setWhy(e.target.value)}
            rows={3}
            placeholder="Why is this blocked?"
            className="neu-inset w-full resize-none rounded-xl px-3 py-2 text-sm outline-none"
          />
          <input
            value={person}
            onChange={(e) => setPerson(e.target.value)}
            placeholder="Suggested person (optional email)"
            className="neu-inset w-full rounded-xl px-3 py-2 text-sm outline-none"
          />
          <input
            type="date"
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
            className="neu-inset w-full rounded-xl px-3 py-2 text-sm outline-none"
          />
          <div>
            <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Depends on</p>
            <DependencyPicker projectId={task.projectId} value={dependsOn} onChange={setDependsOn} />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="neu-press w-full rounded-xl px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
            style={{ background: "var(--gradient-rust)" }}
          >
            {busy ? "Sending…" : "Send request"}
          </button>
        </form>
      )}
    </div>
  );
}
