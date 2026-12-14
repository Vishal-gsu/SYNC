import { useState } from "react";
import { toast } from "sonner";
import { CalendarClock } from "lucide-react";
import type { Task } from "@/data/tasks";

const API = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";

export function DeadlineExtensionPanel({ task }: { task: Task }) {
  const [open, setOpen] = useState(false);
  const [newDeadline, setNewDeadline] = useState("");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeadline || !reason.trim()) return;
    setSubmitting(true);
    try {
      const res = await fetch(`${API}/tasks/${task.id}/deadline-extension`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ new_deadline: newDeadline, reason: reason.trim() }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.detail || "Request failed");
        return;
      }
      toast.success("Deadline extension requested");
      setOpen(false);
      setNewDeadline("");
      setReason("");
    } catch (err) {
      toast.error("Network error");
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-2 text-xs font-bold text-muted-foreground hover:text-primary transition-colors"
      >
        <CalendarClock size={14} /> Request Extension
      </button>
    );
  }

  return (
    <div className="neu-inset rounded-2xl p-4">
      <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground mb-3">
        Request Extension
      </h4>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">New Target Date</label>
          <input
            type="date"
            required
            value={newDeadline}
            onChange={(e) => setNewDeadline(e.target.value)}
            className="neu-inset w-full rounded-xl px-3 py-2 text-sm outline-none"
          />
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-muted-foreground mb-1">Reason</label>
          <textarea
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why do you need more time?"
            className="neu-inset w-full rounded-xl px-3 py-2 text-sm outline-none resize-none h-20"
          />
        </div>
        <div className="flex justify-end gap-2 mt-2">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="neu-press rounded-xl px-4 py-2 text-xs font-bold text-muted-foreground hover:text-foreground"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !newDeadline || !reason.trim()}
            className="neu-press rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground disabled:opacity-50"
          >
            Submit Request
          </button>
        </div>
      </form>
    </div>
  );
}
