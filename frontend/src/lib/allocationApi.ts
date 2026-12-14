const apiBase = () => process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";

export type AllocationKind = "add_people" | "transfer" | "breakdown";

export interface AllocationRequest {
  id: number;
  taskId: number;
  requesterEmail: string;
  kind: AllocationKind | string;
  payload: unknown;
  note?: string | null;
  status: string;
  resolvedBy?: string | null;
  resolvedAt?: string | null;
  createdAt?: string | null;
}

export interface AllocationTaskPatch {
  id?: string;
  assigneeIds?: string[];
  creditedEmails?: string[];
  assignorEmail?: string | null;
  credits?: Array<{
    email: string;
    role: string;
    creditShare: number;
    leftAt: string | null;
  }>;
  parentId?: string | null;
}

async function readError(res: Response): Promise<string> {
  try {
    const data = await res.json();
    if (typeof data?.detail === "string") return data.detail;
    if (Array.isArray(data?.detail)) {
      return data.detail.map((item: { msg?: string }) => item.msg).filter(Boolean).join("; ") || res.statusText;
    }
    return data?.message || res.statusText;
  } catch {
    return res.statusText;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${apiBase()}${path}`, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    throw new Error(await readError(res));
  }
  return res.json() as Promise<T>;
}

export function createAllocationRequest(
  taskId: string,
  body: { kind: AllocationKind; payload: unknown; note?: string },
) {
  return request<{ status: string; request: AllocationRequest }>(
    `/tasks/${taskId}/allocation-requests`,
    { method: "POST", body: JSON.stringify(body) },
  );
}

export function listAllocationRequests(taskId: string) {
  return request<AllocationRequest[]>(`/tasks/${taskId}/allocation-requests`);
}

export function resolveAllocationRequest(
  taskId: string,
  requestId: number,
  action: "approve" | "reject",
) {
  return request<{
    status: string;
    request: AllocationRequest;
    task?: AllocationTaskPatch;
    childTaskIds?: number[];
  }>(`/tasks/${taskId}/allocation-requests/${requestId}/resolve`, {
    method: "POST",
    body: JSON.stringify({ action }),
  });
}

export function payloadEmails(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const data = payload as Record<string, unknown>;
  const emails: string[] = [];
  const push = (value: unknown) => {
    if (typeof value === "string" && value.trim()) emails.push(value.trim());
    else if (value && typeof value === "object" && "email" in value) {
      const email = (value as { email?: string }).email;
      if (email) emails.push(String(email));
    }
  };
  if (Array.isArray(data.emails)) data.emails.forEach(push);
  push(data.email);
  return emails;
}

export function payloadTitles(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const data = payload as Record<string, unknown>;
  const titles = data.titles;
  if (Array.isArray(titles)) {
    return titles.map((title) => String(title || "").trim()).filter(Boolean);
  }
  if (typeof titles === "string" && titles.trim()) return [titles.trim()];
  return [];
}

export function describeAllocationPayload(kind: string, payload: unknown): string {
  if (kind === "add_people") {
    const emails = payloadEmails(payload);
    return emails.length ? `Add ${emails.join(", ")}` : "Add people";
  }
  if (kind === "transfer") {
    const emails = payloadEmails(payload);
    return emails.length ? `Transfer to ${emails[0]}` : "Transfer";
  }
  if (kind === "breakdown") {
    const titles = payloadTitles(payload);
    return titles.length ? `Break into: ${titles.join(", ")}` : "Break down";
  }
  return kind;
}
