"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Search, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStore } from "@/store/useStore";
import { emailsEqual, emailsIn, toggleAssigneeIds } from "@/lib/taskOwnership";

export function AssigneeSelect({
  value,
  onChange,
  disabled = false,
  readOnly = false,
}: {
  value: string[];
  onChange: (ids: string[] | ((prev: string[]) => string[])) => void;
  disabled?: boolean;
  readOnly?: boolean;
}) {
  const [query, setQuery] = useState("");
  const { members, fetchMembers } = useStore();
  const latestRef = useRef(value);
  const locked = disabled || readOnly;

  useEffect(() => {
    latestRef.current = value;
  }, [value]);

  useEffect(() => {
    fetchMembers();
  }, [fetchMembers]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return members.filter(
      (u) =>
        !q ||
        (u.name || "").toLowerCase().includes(q) ||
        (u.role || "").toLowerCase().includes(q) ||
        (u.email || "").toLowerCase().includes(q) ||
        (u.id || "").toLowerCase().includes(q),
    );
  }, [query, members]);

  const findMember = (id: string) =>
    members.find((m) => emailsEqual(m.id, id) || emailsEqual(m.email, id));

  const applyChange = (updater: (prev: string[]) => string[]) => {
    const next = updater(latestRef.current);
    latestRef.current = next;
    onChange(() => next);
  };

  const toggle = (candidate: string, aliases: Array<string | undefined> = []) => {
    if (locked) return;
    applyChange((prev) => toggleAssigneeIds(prev, candidate, aliases));
  };

  const isSelected = (user: { id?: string; email?: string }) =>
    emailsIn(value, user.email) || emailsIn(value, user.id);

  return (
    <div className={cn("space-y-3", disabled && "pointer-events-none opacity-60")}>
      <div className="flex flex-wrap gap-2">
        {value.map((id) => {
          const user = findMember(id);
          const label = user?.name || id;
          const initials = user?.initials || (id || "?").slice(0, 2).toUpperCase();
          return (
            <span
              key={id}
              className="neu-raised flex items-center gap-2 rounded-full py-1 pl-1 pr-2 text-xs font-medium"
            >
              <span className="grid size-6 place-items-center rounded-full bg-primary/12 text-[10px] font-bold text-primary">
                {initials}
              </span>
              {label}
              {!locked && (
                <button
                  type="button"
                  aria-label={`Remove ${label}`}
                  onClick={() => toggle(id, [user?.id, user?.email])}
                  className="text-muted-foreground hover:text-primary"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </span>
          );
        })}
        {value.length === 0 && (
          <span className="text-xs text-muted-foreground">No one allocated yet.</span>
        )}
      </div>

      {!locked && (
        <>
          <div className="neu-inset flex items-center gap-2 rounded-xl px-3 py-2">
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search teammates…"
              className="w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>

          <ul className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
            {results.map((user) => {
              const selected = isSelected(user);
              return (
                <li key={user.id || user.email}>
                  <button
                    type="button"
                    onClick={() => toggle(user.email || user.id, [user.id, user.email])}
                    className={cn(
                      "neu-press flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left",
                      selected ? "neu-raised" : "hover:bg-muted/60",
                    )}
                  >
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/12 text-[11px] font-bold text-primary">
                      {user.initials}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{user.name}</span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {user.email || user.role}
                      </span>
                    </span>
                    {selected && <Check className="size-4 shrink-0 text-primary" />}
                  </button>
                </li>
              );
            })}
            {results.length === 0 && (
              <li className="px-3 py-6 text-center text-xs text-muted-foreground">No matches.</li>
            )}
          </ul>
        </>
      )}
    </div>
  );
}
