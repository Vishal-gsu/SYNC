"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, CheckCheck, Calendar, ListTodo, Users, Shield, Info } from "lucide-react";
import { cn, getBasePath } from "@/lib/utils";

const API = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";

export type AppNotification = {
  id: number;
  message: string;
  kind?: string;
  link?: string;
  is_read: boolean;
  created_at: string;
};

function kindIcon(kind?: string) {
  switch ((kind || "").toLowerCase()) {
    case "meeting":
      return Calendar;
    case "task":
      return ListTodo;
    case "invite":
      return Users;
    case "approval":
    case "calendar":
      return Shield;
    default:
      return Info;
  }
}

function resolveHref(link?: string) {
  if (!link) return "/notifications";
  if (link.startsWith("http://") || link.startsWith("https://")) return link;
  return link.startsWith("/") ? link : `/${link}`;
}

export function NotificationList({
  items,
  onRead,
  onReadAll,
  compact = false,
}: {
  items: AppNotification[];
  onRead: (id: number) => void;
  onReadAll?: () => void;
  compact?: boolean;
}) {
  const router = useRouter();
  const unread = items.filter((n) => !n.is_read).length;

  const openItem = async (n: AppNotification) => {
    if (!n.is_read) await onRead(n.id);
    const href = resolveHref(n.link);
    if (href.startsWith("http")) {
      window.open(href, "_blank", "noopener,noreferrer");
      return;
    }
    router.push(href);
  };

  return (
    <div className={cn("flex flex-col", compact ? "max-h-80" : "")}>
      <div className="flex items-center justify-between gap-2 px-1 pb-2">
        <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
          {unread ? `${unread} unread` : "All caught up"}
        </p>
        {onReadAll && unread > 0 && (
          <button
            type="button"
            onClick={onReadAll}
            className="inline-flex items-center gap-1 text-[11px] font-bold text-primary hover:underline"
          >
            <CheckCheck className="size-3.5" /> Mark all read
          </button>
        )}
      </div>
      <ul className={cn("space-y-2 overflow-y-auto", compact ? "pr-1" : "")}>
        {items.length === 0 && (
          <li className="rounded-2xl neu-inset px-4 py-6 text-center text-sm text-muted-foreground">
            No notifications yet.
          </li>
        )}
        {items.map((n) => {
          const Icon = kindIcon(n.kind);
          return (
            <li key={n.id}>
              <button
                type="button"
                onClick={() => openItem(n)}
                className={cn(
                  "neu-inset flex w-full items-start gap-3 rounded-2xl p-3 text-left transition hover:-translate-y-0.5",
                  !n.is_read && "border-l-4 border-primary bg-primary/5",
                )}
              >
                <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-secondary text-primary">
                  <Icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn("block text-sm", !n.is_read ? "font-semibold" : "text-muted-foreground")}>
                    {n.message}
                  </span>
                  <span className="mt-1 block text-[10px] font-medium text-muted-foreground">
                    {(n.kind || "update").toUpperCase()}
                    {n.created_at ? ` · ${new Date(n.created_at).toLocaleString()}` : ""}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {compact && (
        <Link
          href="/notifications"
          className="mt-3 block rounded-xl px-3 py-2 text-center text-xs font-bold text-primary hover:bg-secondary"
        >
          Open notification inbox
        </Link>
      )}
    </div>
  );
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [count, setCount] = useState(0);
  const panelRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const [listRes, countRes] = await Promise.all([
        fetch(`${API}/notifications`, { credentials: "include" }),
        fetch(`${API}/notifications/unread-count`, { credentials: "include" }),
      ]);
      if (listRes.ok) {
        const data = await listRes.json();
        setItems(Array.isArray(data) ? data.slice(0, 12) : []);
      }
      if (countRes.ok) {
        const data = await countRes.json();
        setCount(Number(data.count) || 0);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    void load();
    const id = window.setInterval(load, 20000);
    return () => window.clearInterval(id);
  }, [load]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const markRead = async (id: number) => {
    await fetch(`${API}/notifications/${id}/read`, { method: "PUT", credentials: "include" });
    setItems((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    setCount((c) => Math.max(0, c - 1));
  };

  const markAll = async () => {
    await fetch(`${API}/notifications/read-all`, { method: "PUT", credentials: "include" });
    setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
    setCount(0);
  };

  return (
    <div className="relative" ref={panelRef}>
      <button
        type="button"
        aria-label="Notifications"
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => !v);
          void load();
        }}
        className="relative grid h-10 w-10 shrink-0 place-items-center rounded-xl neu-raised text-muted-foreground hover:text-foreground transition-all"
      >
        <Bell size={18} />
        {count > 0 && (
          <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground">
            {count > 9 ? "9+" : count}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 top-12 z-[70] w-[min(92vw,22rem)] rounded-2xl border border-border/60 bg-card p-3 shadow-xl animate-fade-in">
          <div className="mb-2 flex items-center justify-between px-1">
            <h3 className="text-sm font-bold">Notifications</h3>
            <Link href="/notifications" onClick={() => setOpen(false)} className="text-[11px] font-semibold text-primary">
              View all
            </Link>
          </div>
          <NotificationList items={items} onRead={markRead} onReadAll={markAll} compact />
        </div>
      )}
    </div>
  );
}

/** Build an absolute avatar URL that works with Next basePath + API rewrite. */
export function avatarSrc(photoUrl?: string | null) {
  if (!photoUrl) return null;
  if (photoUrl.startsWith("http")) return photoUrl;
  const base = getBasePath() || "/sync";
  return `${base}${photoUrl.startsWith("/") ? photoUrl : `/${photoUrl}`}`;
}
