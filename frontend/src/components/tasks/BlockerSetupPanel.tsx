"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Link, Plus, CheckCircle2, AlertCircle } from "lucide-react";
import { getApiUrl } from "@/lib/utils";
import { Task, User } from "@/data/tasks";
import { Combobox } from "@/components/ui/Combobox";
import { UserCombobox } from "@/components/ui/UserCombobox";
import { useStore } from "@/store/useStore";
import { useAuth } from "@/components/AuthProvider";

export function BlockerSetupPanel({ task }: { task: Task }) {
  const { user } = useAuth();
  const tasks = useStore((s) => s.tasks);
  const members = useStore((s) => s.members);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"select" | "create">("select");
  
  // Select mode state
  const [selectedTaskId, setSelectedTaskId] = useState<string>("");
  
  // Create mode state
  // Create mode state
  const [newTitle, setNewTitle] = useState("");
  const [newAssignee, setNewAssignee] = useState("");

  const currentUserEmail = (user?.username || user?.email || "").toLowerCase();

  const blockerOptions = tasks
    .filter((t) => t.id !== task.id)
    .filter((t) => t.status !== "done")
    .filter((t) => {
      if (!currentUserEmail) return true; // fallback
      const assignees: string[] = [];
      if (t.assigneeIds && Array.isArray(t.assigneeIds)) {
        assignees.push(...t.assigneeIds.map(String));
      }
      if (t.assignorEmail) assignees.push(t.assignorEmail);
      return assignees.some((a: string) => a?.toLowerCase() === currentUserEmail);
    })
    .sort((a, b) => {
      // Prioritize tasks in the same project
      if (a.projectId === task.projectId && b.projectId !== task.projectId) return -1;
      if (a.projectId !== task.projectId && b.projectId === task.projectId) return 1;
      // Newer tasks first
      return parseInt(b.id, 10) - parseInt(a.id, 10);
    })
    .map((t) => ({ value: String(t.id), label: `#${t.id} - ${t.title}` }));

  const assigneeOptions: User[] = members
    .map(m => ({
      id: m.mail || m.userPrincipalName || "",
      name: m.displayName || m.mail || "Unknown",
      email: m.mail || m.userPrincipalName || "",
      initials: (m.displayName || m.mail || "U").substring(0, 2).toUpperCase()
    }))
    .filter(u => u.email); // Ensure they have an email

  const submitBlocker = async () => {
    if (mode === "select" && !selectedTaskId) {
      toast.error("Please select a blocking task.");
      return;
    }
    if (mode === "create" && !newTitle.trim()) {
      toast.error("Please enter a title for the new blocking task.");
      return;
    }

    setBusy(true);
    try {
      const payload = mode === "select" 
        ? { type: "existing", blocker_task_id: parseInt(selectedTaskId, 10) }
        : { type: "new", title: newTitle, assignee_email: newAssignee, project_id: task.projectId };
        
      const res = await fetch(getApiUrl(`/api/tasks/${task.id}/blocker`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        credentials: "include",
      });
      
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.detail || "Failed to setup blocker");
        return;
      }
      
      toast.success(data.message || "Blocker link requested successfully!");
      // Optionally re-fetch tasks or trigger SSE update here
    } finally {
      setBusy(false);
    }
  };

  if (task.status !== "blocked") return null;

  return (
    <div className="neu-raised mt-4 rounded-3xl p-5 border border-warning/30 bg-warning/5">
      <div className="flex items-center gap-2 mb-4 text-warning">
        <AlertCircle className="h-5 w-5" />
        <h4 className="font-bold">Task Blocked</h4>
      </div>
      <p className="text-sm text-muted-foreground mb-4">
        Declare what is blocking this task. Depending on organizational powers, creating a blocker for someone else may require HR approval.
      </p>

      <div className="flex gap-2 mb-4 bg-secondary/50 p-1 rounded-xl w-fit">
        <button
          onClick={() => setMode("select")}
          className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${mode === "select" ? "bg-card shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"}`}
        >
          Select Existing Task
        </button>
        <button
          onClick={() => setMode("create")}
          className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all ${mode === "create" ? "bg-card shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"}`}
        >
          Create New Task
        </button>
      </div>

      <div className="space-y-4">
        {mode === "select" ? (
          <div>
            <label className="text-xs font-semibold text-muted-foreground mb-1 block">Select Blocker</label>
            <Combobox
              options={blockerOptions}
              value={selectedTaskId}
              onChange={setSelectedTaskId}
              placeholder="-- Choose a task --"
            />
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <label className="text-xs font-semibold text-muted-foreground mb-1 block">New Task Title</label>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Upgrade Database Schema"
                className="w-full neu-inset rounded-2xl px-3 py-2 text-sm focus:outline-none"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-muted-foreground mb-1 block">Assignee Email (Optional)</label>
              <UserCombobox
                users={assigneeOptions}
                value={newAssignee}
                onChange={setNewAssignee}
                placeholder="-- Select Assignee --"
              />
            </div>
          </div>
        )}

        <button
          disabled={busy}
          onClick={submitBlocker}
          className="w-full neu-raised flex items-center justify-center gap-2 rounded-xl bg-warning px-4 py-2 text-sm font-bold text-warning-foreground transition-all hover:opacity-90"
        >
          {mode === "select" ? <Link className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
          {busy ? "Processing..." : "Set Blocker"}
        </button>
      </div>
    </div>
  );
}
