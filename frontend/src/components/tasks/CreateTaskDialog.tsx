"use client";

import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AssigneeSelect } from "./AssigneeSelect";
import { statusLabels, type Priority, type Status, type Task } from "@/data/tasks";
import { cn } from "@/lib/utils";
import { useAuth } from "@/components/AuthProvider";
import { canAllocateTask } from "@/lib/taskOwnership";
import { DependencyPicker } from "./DependencyPicker";
import { hasPower } from "@/lib/powers";

export function CreateTaskDialog({
  open,
  onOpenChange,
  tasks,
  initialParentId,
  initialProjectId,
  projects,
  canAllocate,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tasks: Task[];
  initialParentId?: string | null;
  initialProjectId?: string | null;
  projects?: { id: number | string; title: string }[];
  canAllocate?: boolean;
  onCreate: (task: Task) => void;
}) {
  const { user } = useAuth();
  const parent = initialParentId
    ? tasks.find((t) => String(t.id) === String(initialParentId))
    : undefined;
  const allowPicker = canAllocate ?? (!parent || canAllocateTask(user, parent));
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<Status>("todo");
  const [priority, setPriority] = useState<Priority>("medium");
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [dependsOn, setDependsOn] = useState<string[]>([]);
  const [start, setStart] = useState("");
  const [due, setDue] = useState("");
  const [projectId, setProjectId] = useState<string>(initialProjectId || "");
  const [officialDraft, setOfficialDraft] = useState(false);
  const canDraftOfficial = hasPower(user?.globalPowers, "approve_help_requests") || Boolean(user?.is_admin);

  useEffect(() => {
    if (open) {
      setProjectId(initialProjectId || "");
    }
  }, [open, initialProjectId]);

  const reset = () => {
    setTitle("");
    setDescription("");
    setStatus("todo");
    setPriority("medium");
    setAssigneeIds([]);
    setDependsOn([]);
    setStart("");
    setDue("");
    setProjectId(initialProjectId || "");
    setOfficialDraft(false);
  };

  const submit = () => {
    if (!title.trim()) return;
    const today = new Date().toISOString().slice(0, 10);
    onCreate({
      id: `t${Date.now()}`,
      title: title.trim(),
      description: description.trim() || "No description yet.",
      status,
      priority,
      assigneeIds,
      dependsOn,
      parentId: initialParentId || null,
      projectId: projectId || null,
      weight: 1,
      start: start || today,
      due: due || today,
      officialStatus: officialDraft ? "draft" : "personal",
    });
    reset();
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="neu-glass max-h-[90vh] overflow-y-auto rounded-3xl border-0 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-left text-lg">
            {initialParentId ? "Break down task" : "Create new task"}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-5">
          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Title
            </label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="What needs doing?"
              className="neu-inset w-full rounded-xl px-3 py-2.5 text-sm outline-none"
            />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Description
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className="neu-inset w-full resize-none rounded-xl px-3 py-2.5 text-sm outline-none"
            />
          </div>

          {!initialParentId && (
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                Project
              </label>
              <select
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="neu-inset w-full rounded-xl bg-transparent px-3 py-2.5 text-sm outline-none"
              >
                <option value="">No project</option>
                {(projects || []).map((p) => (
                  <option key={String(p.id)} value={String(p.id)}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="mb-2 block text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Priority
            </label>
            <div className="neu-inset flex gap-1 rounded-2xl p-1.5">
              {(["low", "medium", "high"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPriority(p)}
                  className={cn(
                    "neu-press flex-1 rounded-lg px-2 py-1.5 text-xs font-semibold capitalize transition-all",
                    priority === p ? "neu-raised text-primary" : "text-muted-foreground",
                  )}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                Start date
              </label>
              <input
                type="date"
                value={start}
                onChange={(e) => setStart(e.target.value)}
                min={parent?.start || undefined}
                max={parent?.due || parent?.hardDeadline || undefined}
                className="neu-inset w-full rounded-xl px-3 py-2 text-sm outline-none"
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                Due date
              </label>
              <input
                type="date"
                value={due}
                onChange={(e) => setDue(e.target.value)}
                min={parent?.start || undefined}
                max={parent?.due || parent?.hardDeadline || undefined}
                className="neu-inset w-full rounded-xl px-3 py-2 text-sm outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-2 block text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Status
            </label>
            <div className="neu-inset flex gap-1 rounded-2xl p-1.5">
              {(["todo", "in-progress", "done"] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setStatus(s)}
                  className={cn(
                    "neu-press flex-1 rounded-xl px-2 py-1.5 text-xs font-semibold transition-all",
                    status === s ? "neu-raised text-primary" : "text-muted-foreground",
                  )}
                >
                  {statusLabels[s]}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Depends on
            </label>
            <DependencyPicker projectId={projectId || initialProjectId} value={dependsOn} onChange={setDependsOn} />
          </div>

          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Allocate to
            </label>
            {allowPicker ? (
              <AssigneeSelect value={assigneeIds} onChange={setAssigneeIds} />
            ) : (
              <p className="text-xs text-muted-foreground">
                You cannot assign another person. Raise a help request from the task instead.
              </p>
            )}
          </div>

          {canDraftOfficial && projectId && (
            <label className="flex items-center gap-2 text-xs font-medium">
              <input type="checkbox" checked={officialDraft} onChange={(e) => setOfficialDraft(e.target.checked)} />
              Official draft (send to COO later)
            </label>
          )}

          <button
            type="button"
            onClick={submit}
            className="neu-press w-full rounded-2xl px-5 py-3 text-sm font-semibold text-primary-foreground"
            style={{
              background: "var(--gradient-rust)",
              boxShadow: "6px 8px 22px color-mix(in oklab, var(--primary) 40%, transparent)",
            }}
          >
            Create task
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
