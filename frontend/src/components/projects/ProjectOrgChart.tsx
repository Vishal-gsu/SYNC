"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Seat } from "@/lib/hierarchy";

export function ProjectOrgChart({ projectId }: { projectId: string | number }) {
  const [seats, setSeats] = useState<Seat[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/projects/${projectId}/seats`, {
      credentials: "include",
    });
    if (res.ok) setSeats(await res.json());
    setLoading(false);
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const byParent = useMemo(() => {
    const map = new Map<number | null, Seat[]>();
    for (const seat of seats) {
      const key = seat.parentId;
      map.set(key, [...(map.get(key) || []), seat]);
    }
    return map;
  }, [seats]);

  const roots = seats.filter((s) => s.parentId == null);

  const renderNode = (seat: Seat) => {
    const children = byParent.get(seat.id) || [];
    const status = (seat.inviteStatus || "pending").toLowerCase();
    return (
      <li key={seat.id}>
        <div className="org-card">
          <p className="font-display text-sm font-bold leading-tight">{seat.label || "Seat"}</p>
          <p className="mt-1 truncate text-xs text-muted-foreground">{seat.email || "Open seat"}</p>
          <span className={`mt-2 inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
            status === "accepted" ? "bg-primary/15 text-primary" : "neu-inset text-muted-foreground"
          }`}>
            {status}
          </span>
        </div>
        {children.length > 0 && <ul>{children.map(renderNode)}</ul>}
      </li>
    );
  };

  if (loading) {
    return <p className="text-sm text-muted-foreground">Loading team…</p>;
  }

  if (seats.length === 0) {
    return <p className="text-sm text-muted-foreground">No team tree saved yet.</p>;
  }

  return (
    <div className="org-chart overflow-x-auto pb-4">
      <ul>{(roots.length ? roots : seats).map(renderNode)}</ul>
    </div>
  );
}
