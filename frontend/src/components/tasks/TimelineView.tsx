import { AvatarStack } from "./AvatarStack";
import type { Task } from "@/data/tasks";
import { cn } from "@/lib/utils";
import { CheckCircle2, Circle, Clock } from "lucide-react";

const DAY = 86_400_000;

export function TimelineView({ tasks, onOpen }: { tasks: Task[]; onOpen: (t: Task) => void }) {
  if (tasks.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center">
        <div className="neu-inset mb-4 flex size-16 items-center justify-center rounded-full text-muted-foreground">
          <Clock className="size-8" />
        </div>
        <h3 className="text-lg font-bold">No tasks found</h3>
        <p className="text-sm text-muted-foreground">Add tasks with due dates to see them on the timeline.</p>
      </div>
    );
  }

  const starts = tasks.map((t) => new Date(t.start || Date.now()).getTime());
  const ends = tasks.map((t) => new Date(t.due || t.start || Date.now()).getTime());
  const min = Math.min(...starts);
  const max = Math.max(...ends);
  const span = Math.max(max - min, DAY * 7); // Show at least a week

  // Add some padding to min and max (1 day each)
  const renderMin = min - DAY;
  const renderMax = max + DAY;
  const renderSpan = renderMax - renderMin;

  const days: { label: string; left: number; isToday: boolean }[] = [];
  const today = new Date().toDateString();
  for (let t = renderMin; t <= renderMax; t += DAY) {
    const d = new Date(t);
    days.push({
      label: d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }),
      left: ((t - renderMin) / renderSpan) * 100,
      isToday: d.toDateString() === today
    });
  }

  // Deduplicate tasks just in case
  const uniqueTasks = Array.from(new Map(tasks.map(t => [t.id, t])).values());

  return (
    <div className="neu-raised animate-rise overflow-hidden rounded-[2rem]">
      <div className="overflow-x-auto p-4 sm:p-6 lg:p-8">
        <div className="min-w-[800px] relative">
          
          {/* Header & Vertical Grid Lines */}
          <div className="grid grid-cols-[200px_minmax(0,1fr)] gap-6 mb-6">
            <div /> {/* Left spacer for task titles */}
            <div className="relative h-12 border-b border-border/50">
              {days.map((d, i) => (
                <div key={i} className="absolute top-0 bottom-[-1000px] border-l border-border/20 pointer-events-none z-0" style={{ left: `${d.left}%` }}>
                  <span className={cn(
                    "absolute -top-1 -translate-x-1/2 text-[10px] font-bold uppercase tracking-wider bg-card/60 px-1 backdrop-blur-sm",
                    d.isToday ? "text-primary" : "text-muted-foreground"
                  )}>
                    {d.label}
                  </span>
                  {d.isToday && (
                    <div className="absolute top-4 -left-px w-px h-full bg-primary/40 z-0" />
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Task Rows */}
          <div className="flex flex-col gap-5 pb-8 relative z-10">
            {uniqueTasks.map((task, idx) => {
              const segs = (task.timelineSegments || []).filter((s) => s.start || s.end);
              const s = new Date(task.start || Date.now()).getTime();
              const e = new Date(task.due || task.start || Date.now()).getTime();
              const left = ((s - renderMin) / renderSpan) * 100;
              const width = Math.max(((e - s) / renderSpan) * 100, 2);
              
              let barColor = "var(--gradient-rust)";
              let shadowColor = "var(--neu-dark)";
              if (task.status === "done") {
                barColor = "var(--color-slate-500, #64748b)";
                shadowColor = "transparent";
              }
              if (task.status === "blocked") {
                barColor = "var(--color-amber-500, #f59e0b)";
              }

              return (
                <div key={`${task.id}-${idx}`} className="grid grid-cols-[200px_minmax(0,1fr)] items-center gap-6 group relative z-10">
                  <button
                    type="button"
                    onClick={() => onOpen(task)}
                    className="flex flex-col items-start gap-1 text-left w-full"
                  >
                    <span className={cn(
                      "truncate font-bold text-sm transition-colors group-hover:text-primary w-full",
                      task.status === "done" ? "text-muted-foreground line-through opacity-70" : "text-foreground"
                    )}>
                      {task.title}
                    </span>
                    {task.waitingOn && (
                      <span className="text-[10px] font-semibold text-warning">Blocked · {task.waitingOn}</span>
                    )}
                  </button>
                  
                  <div className="relative h-12 w-full rounded-2xl bg-card/20 shadow-inner border border-border/10 overflow-hidden">
                    {segs.length > 0 ? (
                      segs.map((seg, si) => {
                        const ss = new Date(seg.start || task.start || Date.now()).getTime();
                        const ee = new Date(seg.end || seg.start || task.due || Date.now()).getTime();
                        const segLeft = ((ss - renderMin) / renderSpan) * 100;
                        const segWidth = Math.max(((ee - ss) / renderSpan) * 100, 2);
                        const quiet = seg.kind === "help";
                        return (
                          <button
                            key={`${task.id}-seg-${si}`}
                            type="button"
                            onClick={() => onOpen(task)}
                            className="absolute top-1/2 -translate-y-1/2 flex h-8 items-center rounded-xl px-2 text-[10px] font-semibold text-primary-foreground"
                            style={{
                              left: `${segLeft}%`,
                              width: `${segWidth}%`,
                              background: quiet ? "color-mix(in oklab, var(--primary) 45%, white)" : "var(--gradient-rust)",
                              opacity: quiet ? 0.8 : 1,
                            }}
                            title={seg.label}
                          >
                            <span className="truncate">{seg.label}</span>
                          </button>
                        );
                      })
                    ) : (
                    <button
                      type="button"
                      onClick={() => onOpen(task)}
                      className={cn(
                        "absolute top-1/2 -translate-y-1/2 flex h-8 min-w-8 items-center gap-2 rounded-xl px-3 text-[11px] font-semibold text-primary-foreground transition-all duration-300 hover:scale-[1.02] hover:z-20",
                        task.status === "done" && "opacity-70"
                      )}
                      style={{
                        left: `${left}%`,
                        width: `${width}%`,
                        background: barColor,
                        boxShadow: `0 4px 12px ${shadowColor}`,
                      }}
                    >
                      {task.status === "done" ? <CheckCircle2 className="size-3.5 shrink-0" /> : <Circle className="size-3.5 shrink-0 opacity-50" />}
                      <span className="truncate flex-1 text-left">
                        {Math.round((e - s) / DAY)}d
                      </span>
                      <div className="shrink-0 -mr-1">
                        <AvatarStack ids={(task.assigneeIds || []).slice(0, 3)} />
                      </div>
                    </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
