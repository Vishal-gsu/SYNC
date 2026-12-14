import { create } from "zustand";
import { Task } from "@/data/tasks";
import { getBasePath, getApiUrl } from "@/lib/utils";

interface AppStore {
  tasks: Task[];
  connected: boolean;
  setTasks: (tasks: Task[]) => void;
  addTask: (task: Task) => void;
  updateTask: (id: string, update: Partial<Task>) => void;
  deleteTask: (id: string) => void;
  fetchTasks: (email?: string, projectId?: number) => Promise<void>;
  createTask: (taskData: Partial<Task>) => Promise<Task | null>;
  connectTaskStream: (email?: string, projectId?: number) => () => void;
  members: any[];
  fetchMembers: (force?: boolean) => Promise<void>;
  toggleMobileMenu: () => void;
  meetings: any[];
  setMeetings: (meetings: any[]) => void;
  updateTaskStatus: (id: string, status: string) => Promise<void>;
}

export const useStore = create<AppStore>((set, get) => ({
  tasks: [],
  connected: false,
  members: [],
  fetchMembers: async (force) => {
    if (!force && get().members.length > 0) return;
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/org-members`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data) ? data : [];
        const mapped = list.map((m: any) => {
          const name = m.displayName || m.mail || m.userPrincipalName || "Unknown";
          return {
            id: m.mail || m.userPrincipalName,
            name,
            initials: name.slice(0, 2).toUpperCase(),
            email: m.mail || m.userPrincipalName,
            role: m.jobTitle || "Member"
          };
        }).filter((m: any) => m.id);
        set({ members: mapped });
      }
    } catch (e) {
      console.error(e);
    }
  },
  toggleMobileMenu: () => {}, // Mock implementation
  meetings: [],
  setMeetings: (meetings) => set({ meetings }),
  updateTaskStatus: async (id, status) => {
    // Basic mock implementation that maps to updateTask
    return get().updateTask(id, { status } as any);
  },
  setTasks: (tasks) => set({ tasks }),
  addTask: (task) =>
    set((state) => {
      // If task already exists, update it; otherwise prepend
      const exists = state.tasks.some((t) => String(t.id) === String(task.id));
      if (exists) {
        return {
          tasks: state.tasks.map((t) => (String(t.id) === String(task.id) ? { ...t, ...task } : t)),
        };
      }
      return { tasks: [task, ...state.tasks] };
    }),
  updateTask: async (id, update) => {
    set((state) => ({
      tasks: state.tasks.map((t) => (String(t.id) === String(id) ? { ...t, ...update } : t)),
    }));
    if (update.status) {
      try {
        const url = getApiUrl(`/api/tasks/${id}/status`);
        await fetch(url, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ status: update.status }),
        });
      } catch (err) {
        console.error("[useStore] Failed to update task status:", err);
      }
    }
  },
  deleteTask: (id) => {
    set((state) => ({
      tasks: state.tasks.filter((t) => String(t.id) !== String(id)),
    }));
  },
  fetchTasks: async (email, projectId) => {
    try {
      const params = new URLSearchParams();
      if (email) params.set("email", email);
      if (projectId !== undefined) params.set("project_id", String(projectId));
      const qs = params.toString() ? `?${params.toString()}` : "";
      const url = `${getApiUrl("/api/tasks")}${qs}`;

      const res = await fetch(url, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        set({ tasks: data });
      }
    } catch (err) {
      console.error("[useStore] Failed to fetch tasks:", err);
    }
  },
  createTask: async (taskData) => {
    try {
      const url = getApiUrl("/api/tasks");
      const parentId = taskData.parentId != null ? Number(taskData.parentId) : undefined;
      const meetingId = taskData.meetingId != null ? Number(taskData.meetingId) : undefined;
      const projectId = taskData.projectId != null ? Number(taskData.projectId) : undefined;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          title: taskData.title || "New Task",
          description: taskData.description || "",
          status: taskData.status || "todo",
          priority: taskData.priority || "medium",
          assignees: taskData.assigneeIds || [],
          start_date: taskData.start,
          hard_deadline: taskData.due,
          depends_on: taskData.dependsOn || [],
          parent_id: parentId != null && Number.isFinite(parentId) ? parentId : undefined,
          meeting_id: meetingId != null && Number.isFinite(meetingId) ? meetingId : undefined,
          project_id: projectId != null && Number.isFinite(projectId) ? projectId : undefined,
          weight: taskData.weight || 1,
        }),
      });
      if (res.ok) {
        const result = await res.json();
        const newTask: Task = {
          id: String(result.task_id),
          title: taskData.title || "New Task",
          description: taskData.description || "",
          status: (taskData.status as any) || "todo",
          priority: (taskData.priority as any) || "medium",
          assigneeIds: taskData.assigneeIds || [],
          start: taskData.start,
          due: taskData.due,
          weight: taskData.weight || 1,
          parentId: taskData.parentId || null,
          projectId: taskData.projectId || (projectId != null && Number.isFinite(projectId) ? String(projectId) : null),
          meetingId: taskData.meetingId,
          assignorEmail: taskData.assignorEmail,
        };
        get().addTask(newTask);
        return newTask;
      }
      return null;
    } catch (err) {
      console.error("[useStore] Error creating task:", err);
      return null;
    }
  },
  connectTaskStream: (email, projectId) => {
    if (typeof window === "undefined") {
      return () => {};
    }

    const params = new URLSearchParams();
    if (email) params.set("email", email);
    if (projectId !== undefined) params.set("project_id", String(projectId));
    const qs = params.toString() ? `?${params.toString()}` : "";
    const streamUrl = `${getApiUrl("/api/tasks/stream")}${qs}`;

    console.log(`[Realtime SSE] Connecting to task stream: ${streamUrl}`);
    let eventSource: EventSource | null = null;
    try {
      eventSource = new EventSource(streamUrl);

      eventSource.onopen = () => {
        console.log("[Realtime SSE] Connection established");
        set({ connected: true });
      };

      eventSource.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data);
          console.log("[Realtime SSE] Event received:", payload);
          if (payload.event === "task_created" && payload.task) {
            get().addTask(payload.task);
          } else if (payload.event === "task_updated" && payload.task) {
            const updated = payload.task;
            const targetId = String(updated.id);
            set((state) => ({
              tasks: state.tasks.map((t) =>
                String(t.id) === targetId ? { ...t, ...updated } : t
              ),
            }));
          } else if (payload.event === "task_deleted" && payload.task) {
            const delId = String(payload.task.id || payload.task_id || "");
            if (delId) {
              set((state) => ({
                tasks: state.tasks.filter((t) => String(t.id) !== delId),
              }));
            }
          }
        } catch (err) {
          console.error("[Realtime SSE] Failed to parse message:", err);
        }
      };

      eventSource.onerror = (err) => {
        console.warn("[Realtime SSE] Connection error or reconnecting:", err);
        set({ connected: false });
      };
    } catch (err) {
      console.error("[Realtime SSE] Could not initialize EventSource:", err);
    }

    return () => {
      if (eventSource) {
        console.log(`[Realtime SSE] Closing connection to: ${streamUrl}`);
        eventSource.close();
        set({ connected: false });
      }
    };
  },
}));
