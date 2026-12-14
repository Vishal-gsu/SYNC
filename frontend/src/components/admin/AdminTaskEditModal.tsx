"use client";

import React, { useState, useEffect } from "react";
import { X, Check, AlertCircle, Calendar, User, Tag, FileText } from "lucide-react";
import { AdminUnifiedTask } from "./types";
import { LoadingInline } from "@/components/ui/LoadingInline";

interface AdminTaskEditModalProps {
  task: AdminUnifiedTask | null;
  isOpen: boolean;
  onClose: () => void;
  onSave: (taskId: number | string, updates: Partial<AdminUnifiedTask>) => Promise<void>;
}

export function AdminTaskEditModal({
  task,
  isOpen,
  onClose,
  onSave,
}: AdminTaskEditModalProps) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState("todo");
  const [priority, setPriority] = useState("medium");
  const [assigneeEmail, setAssigneeEmail] = useState("");
  const [startDate, setStartDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (task) {
      setTitle(task.title || "");
      setDescription(task.description || "");
      setStatus(task.status || "todo");
      setPriority(task.priority || "medium");
      setAssigneeEmail(task.assignee_email || "");
      setStartDate(task.start_date || "");
      setDueDate(task.due_date || "");
      setError(null);
    }
  }, [task]);

  if (!isOpen || !task) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("Task title is required");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSave(task.id, {
        title: title.trim(),
        description: description.trim(),
        status,
        priority,
        assignee_email: assigneeEmail.trim(),
        start_date: startDate,
        due_date: dueDate,
        source_table: task.source_table,
      });
      onClose();
    } catch (err: any) {
      setError(err?.message || "Failed to update task");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 pt-20 sm:pt-24 bg-background/60 backdrop-blur-md animate-fadeIn">
      <div
        className="fixed inset-0"
        onClick={() => !saving && onClose()}
        aria-hidden="true"
      />
      <div className="relative w-full max-w-lg neu-raised rounded-3xl p-6 sm:p-8 border border-border shadow-2xl z-10 max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-border/50">
          <div>
            <span className="text-xs font-semibold uppercase tracking-wider text-primary">
              Admin Task Editor
            </span>
            <h3 className="text-lg font-bold text-foreground">
              Modify / Reassign Task #{task.id}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="neu-press grid h-9 w-9 place-items-center rounded-full text-muted-foreground hover:text-foreground cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div className="mt-4 flex items-center gap-2 rounded-2xl bg-destructive/10 p-3 text-xs text-destructive border border-destructive/20">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {/* Source Tag Indicator */}
          <div className="flex items-center justify-between rounded-xl neu-inset px-3.5 py-2 text-xs">
            <span className="text-muted-foreground font-medium">Source Table:</span>
            <span className="font-semibold text-primary capitalize">
              {task.source_table.replace("_", " ")}
            </span>
          </div>

          {/* Title */}
          <div>
            <label className="block text-xs font-semibold text-foreground mb-1.5 flex items-center gap-1.5">
              <FileText className="h-3.5 w-3.5 text-primary" /> Title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full neu-inset rounded-2xl px-4 py-2.5 text-sm text-foreground bg-transparent focus:outline-none focus:ring-2 focus:ring-primary/40"
              placeholder="Task summary or action item"
              required
            />
          </div>

          {/* Description */}
          <div>
            <label className="block text-xs font-semibold text-foreground mb-1.5">
              Description &amp; Deliverables
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className="w-full neu-inset rounded-2xl px-4 py-2.5 text-sm text-foreground bg-transparent focus:outline-none focus:ring-2 focus:ring-primary/40 resize-none"
              placeholder="Additional details, meeting reference, or context"
            />
          </div>

          {/* Assignee Email */}
          <div>
            <label className="block text-xs font-semibold text-foreground mb-1.5 flex items-center gap-1.5">
              <User className="h-3.5 w-3.5 text-primary" /> Assignee Email
            </label>
            <input
              type="email"
              value={assigneeEmail}
              onChange={(e) => setAssigneeEmail(e.target.value)}
              className="w-full neu-inset rounded-2xl px-4 py-2.5 text-sm text-foreground bg-transparent focus:outline-none focus:ring-2 focus:ring-primary/40"
              placeholder="user@example.org"
            />
          </div>

          {/* Status and Priority */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-foreground mb-1.5 flex items-center gap-1.5">
                <Tag className="h-3.5 w-3.5 text-primary" /> Status
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full neu-inset rounded-2xl px-3.5 py-2.5 text-sm text-foreground bg-transparent focus:outline-none focus:ring-2 focus:ring-primary/40"
              >
                <option value="todo" className="bg-card text-foreground">Todo</option>
                <option value="in-progress" className="bg-card text-foreground">In Progress</option>
                <option value="waiting-client" className="bg-card text-foreground">Waiting Client</option>
                <option value="pending_review" className="bg-card text-foreground">Pending Review</option>
                <option value="done" className="bg-card text-foreground">Done</option>
                <option value="blocked" className="bg-card text-foreground">Blocked</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-foreground mb-1.5">
                Priority
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full neu-inset rounded-2xl px-3.5 py-2.5 text-sm text-foreground bg-transparent focus:outline-none focus:ring-2 focus:ring-primary/40"
              >
                <option value="low" className="bg-card text-foreground">Low</option>
                <option value="medium" className="bg-card text-foreground">Medium</option>
                <option value="high" className="bg-card text-foreground">High / VIP</option>
              </select>
            </div>
          </div>

          {/* Due Date & Start Date */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-foreground mb-1.5 flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-primary" /> Start Date
              </label>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full neu-inset rounded-2xl px-3.5 py-2 text-sm text-foreground bg-transparent focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-foreground mb-1.5 flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-primary" /> Due Date
              </label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full neu-inset rounded-2xl px-3.5 py-2 text-sm text-foreground bg-transparent focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
            </div>
          </div>

          {/* Actions */}
          <div className="mt-6 flex items-center justify-end gap-3 pt-4 border-t border-border/50">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="neu-press rounded-2xl px-4 py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="neu-press inline-flex items-center gap-2 rounded-2xl bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground cursor-pointer shadow-md hover:scale-[1.02] transition-transform"
            >
              {saving ? (
                <>
                  <LoadingInline size="sm" tone="current" className="text-primary-foreground" />
                  Saving...
                </>
              ) : (
                <>
                  <Check className="h-4 w-4" />
                  Save Changes
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
