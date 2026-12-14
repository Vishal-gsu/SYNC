import type { Task, TaskCredit } from "@/data/tasks";

export type AuthLike = {
  username?: string;
  mail?: string;
  email?: string;
  userPrincipalName?: string;
  is_admin?: boolean;
} | null | undefined;

export function normEmail(value?: string | null): string {
  return (value || "").trim().toLowerCase();
}

export function emailsEqual(a?: string | null, b?: string | null): boolean {
  const left = normEmail(a);
  const right = normEmail(b);
  return Boolean(left) && left === right;
}

export function emailsIn(list: string[] | null | undefined, idOrEmail?: string | null): boolean {
  const target = normEmail(idOrEmail);
  if (!target) return false;
  return (list || []).some((item) => normEmail(item) === target);
}

export function userEmails(user: AuthLike): string[] {
  if (!user) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [user.username, user.mail, user.email, user.userPrincipalName]) {
    const email = normEmail(raw);
    if (email && !seen.has(email)) {
      seen.add(email);
      out.push(email);
    }
  }
  return out;
}

export function userIsAdmin(user: AuthLike): boolean {
  return Boolean(user?.is_admin);
}

export function userIsAssignor(user: AuthLike, assignorEmail?: string | null): boolean {
  const assignor = normEmail(assignorEmail);
  return Boolean(assignor && userEmails(user).includes(assignor));
}

export function userIsCurrentAssignee(user: AuthLike, assigneeIds?: string[] | null): boolean {
  const live = new Set((assigneeIds || []).map(normEmail).filter(Boolean));
  return userEmails(user).some((email) => live.has(email));
}

export function canAllocateTask(user: AuthLike, task?: Pick<Task, "assignorEmail" | "canAllocate"> | null): boolean {
  if (task && typeof task.canAllocate === "boolean") return task.canAllocate;
  return userIsAdmin(user) || userIsAssignor(user, task?.assignorEmail);
}

export function canRequestHelp(user: AuthLike, task?: Pick<Task, "canRequestHelp" | "assigneeIds" | "assignorEmail"> | null): boolean {
  if (task && typeof task.canRequestHelp === "boolean") return task.canRequestHelp;
  return userIsCurrentAssignee(user, task?.assigneeIds) || userIsAssignor(user, task?.assignorEmail);
}

export function canDragKanban(user: AuthLike, task: Pick<Task, "assigneeIds" | "assignorEmail">): boolean {
  return canAllocateTask(user, task) || userIsCurrentAssignee(user, task.assigneeIds);
}

/**
 * Toggle a person on the assignee list. `id` and `email` are the same identity;
 * comparison is case-insensitive so toggling User@x while stored user@x only
 * removes that person and never drops a third chip.
 */
export function toggleAssigneeIds(
  current: string[],
  candidate: string,
  aliases: Array<string | undefined | null> = [],
): string[] {
  const keys = new Set(
    [candidate, ...aliases].map((value) => normEmail(value)).filter(Boolean),
  );
  if (keys.size === 0) return current.slice();
  const exists = current.some((value) => keys.has(normEmail(value)));
  if (exists) {
    return current.filter((value) => !keys.has(normEmail(value)));
  }
  return [...current, normEmail(candidate)];
}

export function localPart(email: string): string {
  const normalized = normEmail(email);
  return normalized.split("@")[0] || normalized;
}

export function formatCreditLine(task: Pick<Task, "credits" | "creditedEmails">): string | null {
  const credited = (task.credits || []).filter((row) => Number(row.creditShare) > 0);
  if (credited.length > 0) {
    const parts = credited.map((row) => formatCreditChip(row));
    return parts.join(", ");
  }
  const emails = (task.creditedEmails || []).map(normEmail).filter(Boolean);
  if (emails.length === 0) return null;
  return emails.map(localPart).join(", ");
}

export function formatCreditChip(row: TaskCredit): string {
  const name = localPart(row.email);
  const role = (row.role || "").trim();
  return role ? `${name} (${role})` : name;
}
