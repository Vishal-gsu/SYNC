"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";

type Suggestion = { id: string; title: string; priority?: string; status?: string };

const API = process.env.NEXT_PUBLIC_API_BASE_URL;

export function DependencyPicker({
  projectId,
  value,
  onChange,
}: {
  projectId?: string | number | null;
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams();
        if (projectId) params.set("project_id", String(projectId));
        if (query.trim()) params.set("q", query.trim());
        const res = await fetch(`${API}/tasks/dependency-suggestions?${params.toString()}`, {
          credentials: "include",
          signal: controller.signal,
        });
        if (res.ok) setSuggestions(await res.json());
      } catch {
        /* ignore abort */
      }
    }, query ? 200 : 0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [projectId, query]);

  const selected = useMemo(() => new Set(value.map(String)), [value]);
  const visible = suggestions.filter((s) => !selected.has(String(s.id)));

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {value.map((id) => {
          const known = suggestions.find((s) => String(s.id) === String(id));
          return (
            <span key={id} className="neu-raised inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium">
              {known?.title || `#${id}`}
              <button type="button" onClick={() => onChange(value.filter((v) => String(v) !== String(id)))} aria-label="Remove">
                <X className="h-3 w-3" />
              </button>
            </span>
          );
        })}
      </div>
      <div className="relative">
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          placeholder="Search open tasks, or pick from the top 3"
          className="neu-inset w-full rounded-xl px-3 py-2 text-sm outline-none"
        />
        {open && (
          <div className="absolute z-30 mt-1 w-full overflow-hidden rounded-xl border border-border/40 bg-background shadow-lg">
            {visible.length === 0 ? (
              <p className="px-3 py-2 text-xs text-muted-foreground">No matching open tasks.</p>
            ) : (
              visible.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="block w-full truncate px-3 py-2 text-left text-sm hover:bg-secondary"
                  onClick={() => {
                    onChange([...value, String(s.id)]);
                    setQuery("");
                    setOpen(false);
                  }}
                >
                  {s.title}
                  {s.priority ? <span className="ml-2 text-[10px] uppercase text-muted-foreground">{s.priority}</span> : null}
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
