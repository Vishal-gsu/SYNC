import { ChevronDown, ChevronRight, Ban, Link as LinkIcon, AlertCircle, Clock, Calendar, CheckCircle2, Circle } from "lucide-react";
import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { PriorityBadge } from "./PriorityBadge";
import { AvatarStack } from "./AvatarStack";
import { statusLabels, type Task } from "@/data/tasks";
import { cn } from "@/lib/utils";

function StatusPill({ status }: { status: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider",
        status === "done" && "bg-success/15 text-success",
        status === "in-progress" && "bg-primary/15 text-primary",
        status === "todo" && "neu-inset text-muted-foreground",
        status === "blocked" && "bg-destructive/15 text-destructive",
        status === "pending_review" && "bg-warning/20 text-warning-foreground"
      )}
    >
      {status === "done" && <CheckCircle2 className="size-3" />}
      {status === "todo" && <Circle className="size-3" />}
      {(status === "in-progress" || status === "pending_review") && <Clock className="size-3" />}
      {status === "blocked" && <Ban className="size-3" />}
      {statusLabels[status as keyof typeof statusLabels] || status}
    </span>
  );
}

function Row({
  task,
  tasks,
  depth,
  onOpen,
  isLastChild,
}: {
  task: any;
  tasks: any[];
  depth: number;
  onOpen: (t: any) => void;
  isLastChild?: boolean;
}) {
  const [open, setOpen] = useState(true);
  const children = tasks.filter((t) => String(t.parent_id || t.parentId) === String(task.id));
  
  const blockers = (task.dependsOn || task.depends_on || [])
    .map((id: any) => tasks.find((t) => String(t.id) === String(id)))
    .filter(Boolean)
    .filter((t: any) => t.status !== "done");

  const hasChildren = children.length > 0;

  return (
    <div className="relative font-sans">
      {/* SVG Tree Connectors */}
      {depth > 0 && (
        <>
          <div className="absolute left-[-20px] top-[-10px] bottom-0 w-px bg-border/60" style={{ height: isLastChild ? '32px' : '100%' }} />
          <svg className="absolute left-[-20px] top-[22px] w-[20px] h-[20px] text-border/60 pointer-events-none" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M 0 0 L 0 10 Q 0 20 10 20 L 20 20" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </>
      )}

      <div className="group relative z-10 my-1.5 flex items-center justify-between rounded-2xl border border-border/30 bg-card/40 p-3 pr-4 shadow-sm transition-all hover:bg-card hover:shadow-md">
        
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => hasChildren ? setOpen(!open) : onOpen(task)}
            className={cn(
              "flex size-7 shrink-0 items-center justify-center rounded-xl transition-colors",
              hasChildren ? "bg-primary/10 text-primary hover:bg-primary/20" : "bg-muted text-muted-foreground"
            )}
          >
            {hasChildren ? (
              open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />
            ) : (
              <div className="size-1.5 rounded-full bg-current opacity-50" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onOpen(task)}
            className="flex min-w-0 flex-col items-start gap-0.5 text-left"
          >
            <span className={cn(
              "truncate font-semibold transition-colors group-hover:text-primary",
              task.status === "done" ? "text-muted-foreground line-through opacity-70" : "text-foreground"
            )}>
              {task.title}
            </span>
            {blockers.length > 0 && (
              <span className="flex items-center gap-1 text-[10px] font-medium text-destructive">
                <AlertCircle className="size-3" />
                Blocked
              </span>
            )}
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-4 ml-4">
          <div className="hidden sm:block">
            <PriorityBadge priority={task.priority} />
          </div>
          
          {(task.targetDate || task.hardDeadline || task.due) && (
            <div className="hidden items-center gap-1.5 text-xs font-medium text-muted-foreground lg:flex">
              <Calendar className="size-3.5" />
              {new Date(task.targetDate || task.hardDeadline || task.due).toLocaleDateString("en-GB", {
                day: "numeric",
                month: "short",
              })}
            </div>
          )}

          <div className="w-24 hidden md:flex justify-end">
            <StatusPill status={task.status} />
          </div>

          <AvatarStack ids={task.assigneeIds} />
        </div>
      </div>

      <AnimatePresence>
        {open && hasChildren && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="pl-[28px]">
              {children.map((child, index) => (
                <Row
                  key={child.id}
                  task={child}
                  tasks={tasks}
                  depth={depth + 1}
                  onOpen={onOpen}
                  isLastChild={index === children.length - 1}
                />
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function TaskTree({ tasks, onOpen }: { tasks: any[]; onOpen: (t: any) => void }) {
  const roots = tasks.filter((t) => !t.parentId && !t.parent_id);
  
  if (roots.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <div className="neu-inset mb-4 flex size-16 items-center justify-center rounded-full text-muted-foreground">
          <LinkIcon className="size-8" />
        </div>
        <h3 className="text-lg font-bold">No tasks found</h3>
        <p className="text-sm text-muted-foreground">Create some tasks to see the hierarchy.</p>
      </div>
    );
  }

  return (
    <div className="neu-raised animate-rise rounded-[2rem] p-4 sm:p-6 lg:p-8">
      <div className="flex flex-col gap-2">
        {roots.map((task, idx) => (
          <Row 
            key={task.id} 
            task={task} 
            tasks={tasks} 
            depth={0} 
            onOpen={onOpen} 
            isLastChild={idx === roots.length - 1}
          />
        ))}
      </div>
    </div>
  );
}
