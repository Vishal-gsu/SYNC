"use client";

import { TaskCard } from "./TaskCard";
import { statusLabels, uniqueTasksById, type Status, type Task } from "@/data/tasks";
import { GripVertical, Link2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "@/components/AuthProvider";
import { canDragKanban } from "@/lib/taskOwnership";

const COLUMNS = ["todo", "in-progress", "blocked", "done"] as const;
type BoardStatus = (typeof COLUMNS)[number];
const DRAG_THRESHOLD_PX = 4;

function mergeIds(prev: string[], incoming: string[]) {
  const keep = new Set(incoming);
  const seen = new Set<string>();
  const next: string[] = [];
  for (const id of prev) {
    if (keep.has(id) && !seen.has(id)) {
      next.push(id);
      seen.add(id);
    }
  }
  for (const id of incoming) {
    if (!seen.has(id)) {
      next.push(id);
      seen.add(id);
    }
  }
  return next;
}

type DragSession = {
  id: string;
  from: BoardStatus;
  pointerId: number;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  x: number;
  y: number;
  originX: number;
  originY: number;
};

type DropHit = { status: BoardStatus; index: number };

export function KanbanBoard({
  tasks,
  onOpen,
  onStatusChange,
}: {
  tasks: Task[];
  onOpen: (task: Task) => void;
  onStatusChange: (id: string, status: Status) => void | Promise<void>;
}) {
  const { user } = useAuth();
  const titleOf = (id: string) => tasks.find((t) => t.id === id)?.title;
  const [orderByStatus, setOrderByStatus] = useState<Record<BoardStatus, string[]>>({
    todo: [],
    "in-progress": [],
    blocked: [],
    done: [],
  });
  const [drag, setDrag] = useState<DragSession | null>(null);
  const [over, setOver] = useState<DropHit | null>(null);

  const tasksById = useMemo(() => {
    const map = new Map<string, Task>();
    for (const task of uniqueTasksById(tasks)) {
      map.set(String(task.id), task);
    }
    return map;
  }, [tasks]);

  const dragRef = useRef<DragSession | null>(null);
  const orderRef = useRef(orderByStatus);
  const overRef = useRef<DropHit | null>(null);
  const movedRef = useRef(false);
  const skipOrderSyncRef = useRef(false);
  const floatRef = useRef<HTMLDivElement | null>(null);
  const columnRefs = useRef<Partial<Record<BoardStatus, HTMLElement | null>>>({});
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const onStatusChangeRef = useRef(onStatusChange);
  const userRef = useRef(user);
  const tasksByIdRef = useRef(tasksById);

  orderRef.current = orderByStatus;
  dragRef.current = drag;
  overRef.current = over;
  onStatusChangeRef.current = onStatusChange;
  userRef.current = user;
  tasksByIdRef.current = tasksById;

  useEffect(() => {
    if (skipOrderSyncRef.current) {
      skipOrderSyncRef.current = false;
      return;
    }
    setOrderByStatus((prev) => {
      const next = { ...prev };
      for (const status of COLUMNS) {
        const incoming = uniqueTasksById(tasks.filter((t) => t.status === status)).map((t) => String(t.id));
        next[status] = mergeIds(prev[status] || [], incoming);
      }
      return next;
    });
  }, [tasks]);

  const hitTest = useCallback((clientX: number, clientY: number): DropHit | null => {
    const draggingId = dragRef.current?.id;
    for (const status of COLUMNS) {
      const column = columnRefs.current[status];
      if (!column) continue;
      const rect = column.getBoundingClientRect();
      if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
        continue;
      }
      const ids = (orderRef.current[status] || []).filter((id) => id !== draggingId);
      let index = ids.length;
      for (let i = 0; i < ids.length; i++) {
        const cardEl = cardRefs.current.get(ids[i]);
        if (!cardEl) continue;
        const cardRect = cardEl.getBoundingClientRect();
        if (clientY < cardRect.top + cardRect.height / 2) {
          index = i;
          break;
        }
      }
      return { status, index };
    }
    return null;
  }, []);

  const moveFloat = (x: number, y: number) => {
    const session = dragRef.current;
    if (!session) return;
    session.x = x;
    session.y = y;
    if (floatRef.current) {
      floatRef.current.style.transform = `translate(${x}px, ${y}px)`;
    }
  };

  const stopDrag = () => {
    dragRef.current = null;
    movedRef.current = false;
    setDrag(null);
    setOver(null);
  };

  const commitDrop = (clientX: number, clientY: number) => {
    const session = dragRef.current;
    if (!session) return;
    const hit = hitTest(clientX, clientY);
    if (!hit || !movedRef.current) {
      stopDrag();
      return;
    }

    const id = session.id;
    const from = session.from;
    const to = hit.status;
    const task = tasksByIdRef.current.get(id);
    if (task && !canDragKanban(userRef.current, task)) {
      stopDrag();
      return;
    }

    setOrderByStatus((prev) => {
      const sourceList = [...(prev[from] || [])];
      const fromIndex = sourceList.indexOf(id);
      if (fromIndex >= 0) sourceList.splice(fromIndex, 1);
      const destList = from === to ? sourceList : [...(prev[to] || [])];
      const insertAt = Math.max(0, Math.min(hit.index, destList.length));
      destList.splice(insertAt, 0, id);
      if (from === to) return { ...prev, [from]: destList };
      return { ...prev, [from]: sourceList, [to]: destList };
    });

    if (from !== to) {
      skipOrderSyncRef.current = true;
      onStatusChangeRef.current(id, to);
    }
    stopDrag();
  };

  const commitDropRef = useRef(commitDrop);
  const moveFloatRef = useRef(moveFloat);
  const stopDragRef = useRef(stopDrag);
  commitDropRef.current = commitDrop;
  moveFloatRef.current = moveFloat;
  stopDragRef.current = stopDrag;

  useEffect(() => {
    if (!drag) return;
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = "grabbing";
    document.body.style.userSelect = "none";

    const onMove = (event: PointerEvent) => {
      const session = dragRef.current;
      if (!session || event.pointerId !== session.pointerId) return;
      const dx = event.clientX - session.originX;
      const dy = event.clientY - session.originY;
      if (!movedRef.current && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
        movedRef.current = true;
      }
      if (!movedRef.current) return;
      moveFloatRef.current(event.clientX - session.offsetX, event.clientY - session.offsetY);
      const hit = hitTest(event.clientX, event.clientY);
      const prev = overRef.current;
      if (hit?.status !== prev?.status || hit?.index !== prev?.index) {
        overRef.current = hit;
        setOver(hit);
      }
    };
    const onUp = (event: PointerEvent) => {
      const session = dragRef.current;
      if (!session || event.pointerId !== session.pointerId) return;
      commitDropRef.current(event.clientX, event.clientY);
    };
    const onCancel = (event: PointerEvent) => {
      const session = dragRef.current;
      if (!session || event.pointerId !== session.pointerId) return;
      stopDragRef.current();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    return () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  }, [drag, hitTest]);

  useLayoutEffect(() => {
    const session = dragRef.current;
    if (!session || !floatRef.current) return;
    floatRef.current.style.transform = `translate(${session.x}px, ${session.y}px)`;
  }, [drag]);

  const onHandlePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
    task: Task,
    from: BoardStatus,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const cardEl = cardRefs.current.get(String(task.id));
    if (!cardEl) return;
    const rect = cardEl.getBoundingClientRect();
    const session: DragSession = {
      id: String(task.id),
      from,
      pointerId: event.pointerId,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      x: rect.left,
      y: rect.top,
      originX: event.clientX,
      originY: event.clientY,
    };
    movedRef.current = false;
    dragRef.current = session;
    setDrag(session);
    setOver({ status: from, index: (orderRef.current[from] || []).indexOf(session.id) });
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onHandlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragRef.current;
    if (!session || event.pointerId !== session.pointerId) return;
    const dx = event.clientX - session.originX;
    const dy = event.clientY - session.originY;
    if (!movedRef.current && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
      movedRef.current = true;
    }
    if (!movedRef.current) return;
    moveFloat(event.clientX - session.offsetX, event.clientY - session.offsetY);
    const hit = hitTest(event.clientX, event.clientY);
    const prev = overRef.current;
    if (hit?.status !== prev?.status || hit?.index !== prev?.index) {
      overRef.current = hit;
      setOver(hit);
    }
  };

  const onHandlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragRef.current;
    if (!session || event.pointerId !== session.pointerId) return;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* already released */
    }
    commitDrop(event.clientX, event.clientY);
  };

  const onHandlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const session = dragRef.current;
    if (!session || event.pointerId !== session.pointerId) return;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      /* already released */
    }
    stopDrag();
  };

  const draggingTask = drag ? tasksById.get(drag.id) : undefined;

  return (
    <>
      <div className="-mx-4 flex snap-x snap-mandatory gap-5 overflow-x-auto px-4 pb-4 sm:mx-0 sm:px-0 lg:grid lg:grid-cols-4 lg:overflow-visible">
        {COLUMNS.map((status) => {
          const items = (orderByStatus[status] || [])
            .map((id) => tasksById.get(id))
            .filter((task): task is Task => task != null && task.status === status);
          const isOver = over?.status === status && Boolean(drag);
          return (
            <section
              key={status}
              ref={(node) => {
                columnRefs.current[status] = node;
              }}
              className={`neu-inset w-[85vw] shrink-0 snap-center rounded-3xl p-4 sm:w-[360px] lg:w-auto ${isOver ? "bg-secondary/50 ring-2 ring-primary/30" : ""}`}
            >
              <header className="mb-4 flex items-center justify-between gap-3 px-1">
                <h2 className="text-sm font-bold tracking-tight">{statusLabels[status]}</h2>
                <span className="neu-raised rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-muted-foreground">
                  {items.length}
                </span>
              </header>
              <div className="flex min-h-[150px] flex-col gap-4">
                {items.map((task) => {
                  const dragDisabled = !canDragKanban(user, task) || Boolean(task.is_dependency_readonly);
                  const isSource = drag?.id === String(task.id);
                  return (
                    <div
                      key={String(task.id)}
                      ref={(node) => {
                        if (node) cardRefs.current.set(String(task.id), node);
                        else cardRefs.current.delete(String(task.id));
                      }}
                      className={`relative ${isSource ? "opacity-40" : ""}`}
                    >
                      {!dragDisabled && (
                        <div
                          role="button"
                          tabIndex={0}
                          aria-label={`Move ${task.title}`}
                          title="Drag to move"
                          onPointerDown={(event) => onHandlePointerDown(event, task, status)}
                          onPointerMove={onHandlePointerMove}
                          onPointerUp={onHandlePointerUp}
                          onPointerCancel={onHandlePointerCancel}
                          className="absolute right-2 top-2 z-10 grid h-8 w-8 cursor-grab touch-none place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                          style={{ touchAction: "none" }}
                        >
                          <GripVertical className="size-4" />
                        </div>
                      )}
                      <TaskCard
                        task={task}
                        dependencyTitle={task.dependsOn?.[0] ? titleOf(task.dependsOn[0]) : undefined}
                        onOpen={() => onOpen(task)}
                      />
                      {(task.dependsOn || []).length > 0 && (
                        <div className="mt-2 flex items-center gap-1 rounded-md bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive">
                          <Link2 size={12} />
                          <span>{(task.dependsOn || []).length}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
                {items.length === 0 && !isOver && (
                  <p className="pointer-events-none rounded-2xl px-3 py-8 text-center text-xs text-muted-foreground">
                    Drop here
                  </p>
                )}
              </div>
            </section>
          );
        })}
      </div>
      {drag && draggingTask && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={floatRef}
              className="pointer-events-none fixed left-0 top-0 z-[200] will-change-transform"
              style={{
                width: drag.width,
                transform: `translate(${drag.x}px, ${drag.y}px)`,
              }}
            >
              <div className="relative rotate-1 shadow-2xl">
                <div className="absolute right-2 top-2 z-10 grid h-8 w-8 place-items-center rounded-lg bg-muted text-foreground">
                  <GripVertical className="size-4" />
                </div>
                <TaskCard
                  task={draggingTask}
                  dependencyTitle={draggingTask.dependsOn?.[0] ? titleOf(draggingTask.dependsOn[0]) : undefined}
                  onOpen={() => undefined}
                  lift={false}
                />
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
