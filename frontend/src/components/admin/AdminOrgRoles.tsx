"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ORG_POWER_LABELS } from "@/lib/powers";

const API = process.env.NEXT_PUBLIC_API_BASE_URL;

type OrgRole = {
  id: number;
  name: string;
  globalPowers: string[];
  allowedPages: string[];
  locked: boolean;
};

const ALL_PAGES = ["/dashboard", "/tasks", "/projects", "/calendar", "/team", "/issues", "/meetings", "/admin", "/notifications"];

export function AdminOrgRoles({ onChanged }: { onChanged?: () => void }) {
  const [roles, setRoles] = useState<OrgRole[]>([]);
  const [catalog, setCatalog] = useState<string[]>([]);
  const [newName, setNewName] = useState("");

  const load = useCallback(async () => {
    const [rolesRes, catRes] = await Promise.all([
      fetch(`${API}/admin/org-roles`, { credentials: "include" }),
      fetch(`${API}/power-catalog`, { credentials: "include" }),
    ]);
    if (rolesRes.ok) setRoles(await rolesRes.json());
    if (catRes.ok) {
      const data = await catRes.json();
      setCatalog(data.orgGlobal || []);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (role: OrgRole, patch: Partial<OrgRole>) => {
    const res = await fetch(`${API}/admin/org-roles/${role.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        name: patch.name ?? role.name,
        global_powers: patch.globalPowers ?? role.globalPowers,
        allowed_pages: patch.allowedPages ?? role.allowedPages,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast.error(err.detail || "Could not update title");
      return;
    }
    await load();
    onChanged?.();
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    const res = await fetch(`${API}/admin/org-roles`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ name: newName.trim(), global_powers: [], allowed_pages: [] }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast.error(err.detail || "Could not create title");
      return;
    }
    setNewName("");
    toast.success("Title added");
    await load();
    onChanged?.();
  };

  const remove = async (role: OrgRole) => {
    if (role.locked) return;
    const res = await fetch(`${API}/admin/org-roles/${role.id}`, {
      method: "DELETE",
      credentials: "include",
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast.error(err.detail || "Could not delete title");
      return;
    }
    await load();
    onChanged?.();
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold">Org titles</h2>
        <p className="text-sm text-muted-foreground">Invent names freely. Powers are a fixed catalog — tick only what the code can enforce.</p>
      </div>
      <form onSubmit={create} className="flex gap-2">
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="New title name"
          className="neu-inset flex-1 rounded-xl px-3 py-2 text-sm outline-none"
        />
        <button type="submit" className="neu-press rounded-xl px-4 py-2 text-sm font-semibold text-primary-foreground" style={{ background: "var(--gradient-rust)" }}>
          Add
        </button>
      </form>
      <div className="space-y-3">
        {roles.map((role) => (
          <div key={role.id} className="neu-raised rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <input
                defaultValue={role.name}
                disabled={role.locked}
                onBlur={(e) => {
                  if (!role.locked && e.target.value.trim() && e.target.value !== role.name) {
                    save(role, { name: e.target.value.trim() });
                  }
                }}
                className="bg-transparent text-sm font-bold outline-none disabled:opacity-70"
              />
              {!role.locked && (
                <button type="button" onClick={() => remove(role)} className="text-xs font-semibold text-destructive">
                  Delete
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(catalog.length ? catalog : Object.keys(ORG_POWER_LABELS)).map((power) => {
                const on = role.globalPowers.includes(power);
                return (
                  <button
                    key={power}
                    type="button"
                    onClick={() => {
                      const next = on ? role.globalPowers.filter((p) => p !== power) : [...role.globalPowers, power];
                      save(role, { globalPowers: next });
                    }}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      on ? "neu-raised text-primary" : "neu-inset text-muted-foreground"
                    }`}
                  >
                    {ORG_POWER_LABELS[power] || power}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-muted-foreground">Allowed Pages:</span>
              <div className="flex flex-wrap gap-1.5">
                {ALL_PAGES.map((page) => {
                  const on = (role.allowedPages || []).includes(page);
                  return (
                    <button
                      key={page}
                      type="button"
                      onClick={() => {
                        const current = role.allowedPages || [];
                        const next = on ? current.filter((p) => p !== page) : [...current, page];
                        save(role, { allowedPages: next });
                      }}
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        on ? "neu-raised text-primary" : "neu-inset text-muted-foreground"
                      }`}
                    >
                      {page}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
