"use client";

import { Combobox } from "@/components/ui/Combobox";
import { SEAT_POWER_LABELS } from "@/lib/powers";
import type { SeatNodeData } from "@/lib/hierarchy";

type Member = { email?: string; name?: string; id?: string };

export function SeatInspector({
  data,
  catalog,
  defaults,
  members,
  onChange,
  onDuplicate,
  onDelete,
}: {
  data: SeatNodeData;
  catalog: string[];
  defaults: { owner: string[]; manager: string[]; leaf: string[] };
  members: Member[];
  onChange: (patch: Partial<SeatNodeData>) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const powers = catalog.length ? catalog : Object.keys(SEAT_POWER_LABELS);
  const email = data.email || "";
  const options = [
    { value: "", label: "Unassigned" },
    ...members
      .filter((m) => m.email || m.id)
      .map((m) => ({
        value: (m.email || m.id || "").toLowerCase(),
        label: `${m.name || m.email} (${m.email || m.id})`,
      })),
  ];
  if (email && !options.some((o) => o.value === email.toLowerCase())) {
    options.push({ value: email.toLowerCase(), label: email });
  }

  return (
    <div className="space-y-4">
      <div>
        <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Role</p>
        <input
          value={data.label}
          onChange={(e) => onChange({ label: e.target.value })}
          className="neu-inset mt-1 w-full rounded-xl px-3 py-2 text-sm font-semibold outline-none"
        />
      </div>
      <div>
        <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Person</p>
        <div className="mt-1">
          <Combobox
            options={options}
            value={email.toLowerCase()}
            onChange={(value) => onChange({ email: value, inviteStatus: value ? "pending" : data.inviteStatus })}
            placeholder="Assign email…"
          />
        </div>
        <input
          value={email}
          onChange={(e) => onChange({ email: e.target.value.trim() })}
          placeholder="or type an email"
          className="neu-inset mt-2 w-full rounded-xl px-3 py-2 text-xs outline-none"
        />
      </div>
      <div>
        <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Power preset</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {([
            ["owner", "Owner"],
            ["manager", "Manager"],
            ["leaf", "Leaf"],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => onChange({ powers: defaults[key] || [] })}
              className="neu-press rounded-xl px-3 py-1.5 text-xs font-semibold"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div>
        <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Powers</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {powers.map((power) => {
            const on = data.powers.includes(power);
            return (
              <button
                key={power}
                type="button"
                onClick={() =>
                  onChange({
                    powers: on ? data.powers.filter((p) => p !== power) : [...data.powers, power],
                  })
                }
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  on ? "neu-raised text-primary" : "neu-inset text-muted-foreground"
                }`}
              >
                {SEAT_POWER_LABELS[power] || power}
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex gap-2 pt-2">
        <button type="button" onClick={onDuplicate} className="neu-press flex-1 rounded-xl px-3 py-2 text-xs font-semibold">
          Duplicate
        </button>
        <button
          type="button"
          onClick={onDelete}
          disabled={data.isRoot}
          className="neu-press flex-1 rounded-xl px-3 py-2 text-xs font-semibold text-destructive disabled:opacity-40"
        >
          Delete
        </button>
      </div>
      {data.isRoot && <p className="text-[11px] text-muted-foreground">The owner root cannot be deleted or reparented.</p>}
    </div>
  );
}
