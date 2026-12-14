"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { SEAT_POWER_LABELS } from "@/lib/powers";

const API = process.env.NEXT_PUBLIC_API_BASE_URL;

type Seat = {
  id: number;
  parentId: number | null;
  email: string | null;
  label: string;
  powers: string[];
  inviteStatus: string;
};

export function HierarchyTree({
  projectId,
  canEdit,
}: {
  projectId: string | number;
  canEdit: boolean;
}) {
  const [seats, setSeats] = useState<Seat[]>([]);
  const [catalog, setCatalog] = useState<string[]>([]);
  const [newLabel, setNewLabel] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [parentId, setParentId] = useState<string>("");

  const load = useCallback(async () => {
    const [seatRes, catRes] = await Promise.all([
      fetch(`${API}/projects/${projectId}/seats`, { credentials: "include" }),
      fetch(`${API}/power-catalog`, { credentials: "include" }),
    ]);
    if (seatRes.ok) setSeats(await seatRes.json());
    if (catRes.ok) {
      const data = await catRes.json();
      setCatalog(data.seat || []);
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const saveSeat = async (seat: Seat, patch: Partial<Seat>) => {
    const res = await fetch(`${API}/projects/${projectId}/seats/${seat.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        label: patch.label ?? seat.label,
        email: patch.email === undefined ? seat.email : patch.email,
        powers: patch.powers ?? seat.powers,
        parent_id: patch.parentId === undefined ? seat.parentId : patch.parentId,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast.error(err.detail || "Could not update seat");
      return;
    }
    await load();
  };

  const addSeat = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch(`${API}/projects/${projectId}/seats`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        label: newLabel || "Member",
        email: newEmail || null,
        parent_id: parentId ? Number(parentId) : null,
        powers: catalog.includes("request_help")
          ? ["see_own_tasks", "see_peer_tasks", "view_progress", "request_help"]
          : ["see_own_tasks"],
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast.error(err.detail || "Could not add seat");
      return;
    }
    toast.success(newEmail ? `Invite sent to ${newEmail}` : "Seat added");
    setNewLabel("");
    setNewEmail("");
    await load();
  };

  const applyClassic = async () => {
    const res = await fetch(`${API}/projects/${projectId}/seats/classic-template`, {
      method: "POST",
      credentials: "include",
    });
    if (res.ok) {
      toast.success("Classic template applied — edit freely");
      await load();
    } else {
      toast.error("Could not apply template");
    }
  };

  const roots = seats.filter((s) => !s.parentId);
  const byParent = new Map<number | null, Seat[]>();
  for (const seat of seats) {
    const key = seat.parentId;
    byParent.set(key, [...(byParent.get(key) || []), seat]);
  }

  const render = (seat: Seat, depth: number) => (
    <div key={seat.id} className="space-y-2" style={{ marginLeft: depth * 16 }}>
      <div className="neu-inset rounded-2xl p-3 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          {canEdit ? (
            <input
              defaultValue={seat.label}
              onBlur={(e) => {
                if (e.target.value !== seat.label) saveSeat(seat, { label: e.target.value });
              }}
              className="rounded-lg bg-transparent px-2 py-1 text-sm font-semibold outline-none"
            />
          ) : (
            <span className="text-sm font-semibold">{seat.label || "Seat"}</span>
          )}
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground">{seat.inviteStatus}</span>
        </div>
        {canEdit ? (
          <input
            defaultValue={seat.email || ""}
            placeholder="Person email"
            onBlur={(e) => {
              const next = e.target.value.trim().toLowerCase();
              if (next !== (seat.email || "")) saveSeat(seat, { email: next || null });
            }}
            className="neu-inset w-full rounded-xl px-3 py-1.5 text-xs outline-none"
          />
        ) : (
          <p className="text-xs text-muted-foreground">{seat.email || "Unfilled"}</p>
        )}
        {canEdit && (
          <div className="flex flex-wrap gap-1.5">
            {(catalog.length ? catalog : Object.keys(SEAT_POWER_LABELS)).map((power) => {
              const on = seat.powers.includes(power);
              return (
                <button
                  key={power}
                  type="button"
                  onClick={() => {
                    const next = on ? seat.powers.filter((p) => p !== power) : [...seat.powers, power];
                    saveSeat(seat, { powers: next });
                  }}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    on ? "neu-raised text-primary" : "neu-inset text-muted-foreground"
                  }`}
                >
                  {SEAT_POWER_LABELS[power] || power}
                </button>
              );
            })}
          </div>
        )}
      </div>
      {(byParent.get(seat.id) || []).map((child) => render(child, depth + 1))}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold">Hierarchy</h2>
        {canEdit && (
          <button type="button" onClick={applyClassic} className="neu-press rounded-xl px-3 py-1.5 text-xs font-semibold">
            Classic template
          </button>
        )}
      </div>
      <div className="space-y-3">
        {(roots.length ? roots : seats).map((seat) => render(seat, 0))}
        {seats.length === 0 && <p className="text-sm text-muted-foreground">No seats yet.</p>}
      </div>
      {canEdit && (
        <form onSubmit={addSeat} className="neu-flat space-y-2 rounded-2xl p-4">
          <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Add seat</p>
          <input
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="Label (any name)"
            className="neu-inset w-full rounded-xl px-3 py-2 text-sm outline-none"
          />
          <input
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            placeholder="Invite email (optional)"
            className="neu-inset w-full rounded-xl px-3 py-2 text-sm outline-none"
          />
          <select
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
            className="neu-inset w-full rounded-xl px-3 py-2 text-sm outline-none"
          >
            <option value="">No parent (root)</option>
            {seats.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label || s.email || `Seat ${s.id}`}
              </option>
            ))}
          </select>
          <button type="submit" className="neu-press w-full rounded-xl px-3 py-2 text-sm font-semibold text-primary-foreground" style={{ background: "var(--gradient-rust)" }}>
            Add / invite
          </button>
        </form>
      )}
    </div>
  );
}
