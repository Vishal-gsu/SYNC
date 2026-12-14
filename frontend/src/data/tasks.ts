export type Status = "todo" | "in-progress" | "done" | "tentative" | "blocked" | "waiting-client" | "pending_review" | "cancelled";
export type Priority = "low" | "medium" | "high";

export interface TaskCredit {
  email: string;
  role: string;
  creditShare: number;
  leftAt: string | null;
}

export interface TimelineSegment {
  kind: "self" | "help" | "major" | string;
  email?: string;
  label?: string;
  start?: string;
  end?: string;
  taskId?: string;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  status: Status;
  priority: Priority;
  assigneeIds: string[];
  creditedEmails?: string[];
  assignorEmail?: string | null;
  credits?: TaskCredit[];
  dependsOn?: string[];
  is_dependency_readonly?: boolean;
  sourceType?: string;
  sourceId?: string;
  parentId?: string | null;
  start?: string;
  due?: string;
  targetDate?: string;
  hardDeadline?: string;
  estimatedHours?: number;
  weight?: number;
  meetingId?: string | null;
  projectId?: string | null;
  meeting?: string;
  email?: string;
  helpKind?: "help" | "major" | string | null;
  blockedByTaskId?: string | null;
  waitingOn?: string | null;
  officialStatus?: "personal" | "draft" | "pending_coo" | "official" | "rejected" | string;
  timelineSegments?: TimelineSegment[];
  canAllocate?: boolean;
  canRequestHelp?: boolean;
}

/** Keep the first occurrence of each task id. Prevents duplicate React keys / drag IDs. */
export function uniqueTasksById(tasks: Task[]): Task[] {
  const seen = new Set<string>();
  const out: Task[] = [];
  for (const task of tasks) {
    if (task == null || task.id == null || task.id === "") continue;
    const id = String(task.id);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ ...task, id });
  }
  return out;
}

export interface User {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  initials?: string;
}

export const statusLabels: Record<Status, string> = {
  todo: "To Do",
  "in-progress": "In Progress",
  done: "Done",
  tentative: "Tentative",
  blocked: "Blocked",
  "waiting-client": "Waiting on Client",
  pending_review: "Pending Review",
  cancelled: "Cancelled",
};

export const initialTasks: Task[] = [
  {
    id: "1",
    title: "Review WCAG 2.2 accessibility checklist",
    description: "Audit the contrast ratios and ARIA live regions across scheduling modal flows.",
    status: "todo",
    priority: "high",
    assigneeIds: ["ar@example.org"],
    start: "2026-08-20",
    due: "2026-08-25",
    weight: 2,
  },
  {
    id: "2",
    title: "Implement VIP Meeting Approval Routing",
    description: "Verify email template generation and response action endpoints for VIP sponsors.",
    status: "in-progress",
    priority: "high",
    assigneeIds: ["vp@example.org"],
    start: "2026-08-21",
    due: "2026-08-23",
    weight: 3,
  },
  {
    id: "3",
    title: "Setup Real-time Task Broadcast Engine",
    description: "Ensure Server-Sent Events propagate tasks to multi-user subscribers in real time.",
    status: "done",
    priority: "medium",
    assigneeIds: ["dn@example.org"],
    start: "2026-08-19",
    due: "2026-08-21",
    weight: 2,
  },
];
