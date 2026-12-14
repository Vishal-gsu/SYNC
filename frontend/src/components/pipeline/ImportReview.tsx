"use client";

import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";

type Reason = { code: string; label: string; count: number; skipped: number; updated: number };
type Rejection = {
  row: number;
  reason: string;
  label: string;
  detail: string;
  outcome: string;
  name: string;
  email: string;
  phone: string;
  organization: string;
  lead_id?: number | null;
};
type AnalysisValue = { value: string; count: number };
type AnalysisColumn = { column: string; label: string; distinct: number; values: AnalysisValue[] };
type ReviewColumn = { key: string; label: string };
type Person = {
  id: number;
  first_name?: string;
  last_name?: string;
  email?: string;
  phone?: string;
  organization?: string;
  city?: string;
  state?: string;
  node_status?: string;
  custom_data?: Record<string, unknown>;
};

export type ImportReport = {
  batch_id?: string;
  total_rows: number;
  imported_count: number;
  updated_count: number;
  duplicate_count: number;
  skipped_count: number;
  message?: string;
  reasons?: Reason[];
  rejections?: Rejection[];
  rejection_total?: number;
  analysis?: AnalysisColumn[];
  people?: Person[];
  reviewed_ids?: number[];
  phone_bundles?: { phone: string; count: number; people: { id: number; name: string; email?: string; organization?: string }[] }[];
};

type Draft = {
  id: number;
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  organization: string;
  city: string;
  state: string;
  note: string;
  savedNote: string;
  node_status: string;
  custom: Record<string, string>;
};

function asDraft(person: Person): Draft {
  const customData = person.custom_data || {};
  const custom: Record<string, string> = {};
  Object.entries(customData).forEach(([key, value]) => {
    if (!key.startsWith("_") && (typeof value === "string" || typeof value === "number")) {
      custom[key] = String(value);
    }
  });
  return {
    id: person.id,
    first_name: person.first_name || "",
    last_name: person.last_name || "",
    email: person.email || "",
    phone: person.phone || "",
    organization: person.organization || "",
    city: person.city || "",
    state: person.state || "",
    note: "",
    savedNote: custom.owner_note || "",
    node_status: person.node_status || "pending",
    custom,
  };
}

export function ImportReview({
  projectId,
  report,
  onClose,
}: {
  projectId: number;
  report: ImportReport;
  onClose: () => void;
}) {
  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
  const [columns, setColumns] = useState<ReviewColumn[]>([]);
  const [columnName, setColumnName] = useState("");
  const [people, setPeople] = useState<Draft[]>(() => (report.people || []).map(asDraft));
  const [savingId, setSavingId] = useState<number | null>(null);
  const [groupBusy, setGroupBusy] = useState("");
  const [removedKeys, setRemovedKeys] = useState<string[]>([]);
  const [columnFilter, setColumnFilter] = useState("all");
  const [valueFilter, setValueFilter] = useState("all");
  const [rejectQuery, setRejectQuery] = useState("");
  const [rowNotes, setRowNotes] = useState<Record<number, string>>({});

  useEffect(() => {
    fetch(`${baseUrl}/projects/${projectId}/lead-columns`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : { columns: [] }))
      .then((data) => setColumns(Array.isArray(data.columns) ? data.columns : []))
      .catch(() => setColumns([]));
  }, [baseUrl, projectId]);

  const notAdded = (report.duplicate_count || 0) + (report.skipped_count || 0);
  const rejections = report.rejections || [];
  const shownRejections = rejections.filter((row) => {
    const hay = `${row.row} ${row.name} ${row.email} ${row.phone} ${row.label} ${row.detail}`.toLowerCase();
    return hay.includes(rejectQuery.trim().toLowerCase());
  });
  const analysis = report.analysis || [];
  const activeAnalysis = analysis.find((column) => column.column === columnFilter);

  const visiblePeople = useMemo(() => {
    if (columnFilter === "all" || valueFilter === "all") return people;
    return people.filter((person) => {
      const raw = columnFilter === "organization"
        ? person.organization
        : columnFilter === "city"
        ? person.city
        : columnFilter === "state"
        ? person.state
        : person.custom[columnFilter] || "";
      const text = raw.trim() || "(blank)";
      return text.toLowerCase() === valueFilter.toLowerCase();
    });
  }, [people, columnFilter, valueFilter]);

  const addColumn = async () => {
    const label = columnName.trim();
    if (!label) return;
    const res = await fetch(`${baseUrl}/projects/${projectId}/lead-columns`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(typeof data.detail === "string" ? data.detail : "Could not add that column");
      return;
    }
    setColumns(data.columns || []);
    setColumnName("");
    toast.success(`Column “${label}” is ready. Fill it on each person, then save the row.`);
  };

  const savePerson = async (person: Draft) => {
    setSavingId(person.id);
    try {
      const custom_fields: Record<string, string> = {};
      columns.forEach((column) => {
        custom_fields[column.key] = person.custom[column.key] || "";
      });
      const res = await fetch(`${baseUrl}/projects/${projectId}/leads/${person.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          first_name: person.first_name,
          last_name: person.last_name,
          email: person.email,
          phone: person.phone,
          organization: person.organization,
          city: person.city,
          state: person.state,
          note: person.note.trim() || undefined,
          custom_fields,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(typeof data.detail === "string" ? data.detail : "Could not save this person");
        return;
      }
      setPeople((prev) => prev.map((item) => item.id === person.id ? {
        ...asDraft(data.lead),
        note: "",
      } : item));
      toast.success("Saved");
    } finally {
      setSavingId(null);
    }
  };

  const saveRejectionNote = async (row: Rejection) => {
    if (!row.lead_id) return;
    const note = (rowNotes[row.row] || "").trim();
    if (!note) return;
    const res = await fetch(`${baseUrl}/projects/${projectId}/leads/${row.lead_id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(typeof data.detail === "string" ? data.detail : "Could not save the note");
      return;
    }
    setRowNotes((prev) => ({ ...prev, [row.row]: "" }));
    toast.success("Note saved on that person");
  };

  const applyGroup = async (column: string, value: string, action: "remove" | "restore") => {
    const key = `${column}:${value}`;
    setGroupBusy(key + action);
    try {
      const res = await fetch(`${baseUrl}/projects/${projectId}/leads/review-group`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          column,
          value,
          action,
          lead_ids: report.reviewed_ids || [],
          batch_id: report.batch_id,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(typeof data.detail === "string" ? data.detail : "Could not update that group");
        return;
      }
      toast.success(data.message || "Updated");
      setRemovedKeys((prev) => action === "remove" ? Array.from(new Set([...prev, key])) : prev.filter((item) => item !== key));
      setPeople((prev) => prev.map((person) => {
        const raw = column === "organization" ? person.organization : column === "city" ? person.city : column === "state" ? person.state : person.custom[column] || "";
        const text = raw.trim() || "(blank)";
        if (text.toLowerCase() !== value.toLowerCase()) return person;
        return { ...person, node_status: action === "remove" ? "dropped" : "pending" };
      }));
    } finally {
      setGroupBusy("");
    }
  };

  const downloadRejections = () => {
    const header = ["row", "outcome", "reason", "detail", "name", "email", "phone", "organisation"];
    const lines = [header.join(",")];
    rejections.forEach((row) => {
      const cells = [row.row, row.outcome, row.label, row.detail, row.name, row.email, row.phone, row.organization];
      lines.push(cells.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(","));
    });
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "import-row-report.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const updatePerson = (id: number, patch: Partial<Draft>) => {
    setPeople((prev) => prev.map((person) => person.id === id ? { ...person, ...patch } : person));
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-start justify-center overflow-y-auto bg-black/60 p-4 pt-16 backdrop-blur-xs">
      <div className="w-full max-w-5xl rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-5 mb-10">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-foreground">Import report</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {report.total_rows} rows in the file. {report.imported_count} new people. {report.updated_count || 0} existing people refreshed. {notAdded} rows were not added as new people.
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-xl border border-border p-2 text-muted-foreground hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          {(report.reasons || []).map((reason) => (
            <div key={reason.code} className="rounded-xl border border-border bg-secondary/30 p-3">
              <p className="text-xs font-bold text-foreground">{reason.label}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {reason.count} rows
                {reason.skipped ? ` · ${reason.skipped} not added` : ""}
                {reason.updated ? ` · ${reason.updated} merged into the person already kept` : ""}
              </p>
            </div>
          ))}
          {(report.reasons || []).length === 0 && (
            <p className="text-xs text-muted-foreground">Every row became its own person. Nothing was merged or skipped.</p>
          )}
        </div>

        {(report.phone_bundles || []).length > 0 && (
          <div className="space-y-2">
            <h4 className="text-sm font-bold text-foreground">Same phone number, kept as separate people</h4>
            <p className="text-[11px] text-muted-foreground">
              These people were all imported. Mail still goes to each email. On a call, the cockpit shows the others on that number so you can ask about them.
            </p>
            {(report.phone_bundles || []).map((bundle) => (
              <div key={bundle.phone} className="rounded-xl border border-border bg-secondary/30 p-3">
                <p className="text-xs font-bold text-foreground">{bundle.phone} · {bundle.count} people</p>
                <ul className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
                  {bundle.people.map((person) => (
                    <li key={person.id}>{person.name} · {person.email || "No email"} · {person.organization || "No organisation"}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-foreground">Why each row was not a new person</h4>
            <div className="flex items-center gap-2">
              <input
                value={rejectQuery}
                onChange={(event) => setRejectQuery(event.target.value)}
                placeholder="Search these rows"
                className="rounded-xl border border-border bg-background px-3 py-1.5 text-xs"
              />
              <button type="button" onClick={downloadRejections} className="rounded-xl border border-border px-3 py-1.5 text-xs font-semibold">
                Download this list
              </button>
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Showing {shownRejections.length} of {report.rejection_total || rejections.length}. A merged row updated the first matching person instead of creating another one.
          </p>
          <div className="max-h-64 overflow-auto rounded-xl border border-border">
            <table className="w-full text-left text-[11px]">
              <thead className="sticky top-0 bg-secondary/80 text-muted-foreground">
                <tr>
                  <th className="px-2 py-2">Row</th>
                  <th className="px-2 py-2">What happened</th>
                  <th className="px-2 py-2">Why</th>
                  <th className="px-2 py-2">Note</th>
                </tr>
              </thead>
              <tbody>
                {shownRejections.map((row) => (
                  <tr key={`${row.row}-${row.reason}`} className="border-t border-border/60 align-top">
                    <td className="px-2 py-2 font-mono">{row.row}</td>
                    <td className="px-2 py-2">
                      <div className="font-semibold text-foreground">{row.outcome === "updated" ? "Merged" : "Not added"}</div>
                      <div className="text-muted-foreground">{row.name || "No name"} · {row.email || row.phone || "No contact"}</div>
                    </td>
                    <td className="px-2 py-2 text-foreground">{row.detail}</td>
                    <td className="px-2 py-2">
                      {row.lead_id ? (
                        <div className="flex gap-1">
                          <input
                            value={rowNotes[row.row] || ""}
                            onChange={(event) => setRowNotes((prev) => ({ ...prev, [row.row]: event.target.value }))}
                            placeholder="Note for this person"
                            className="w-36 rounded-lg border border-border bg-background px-2 py-1"
                          />
                          <button type="button" onClick={() => saveRejectionNote(row)} className="rounded-lg bg-primary px-2 py-1 font-semibold text-primary-foreground">
                            Save
                          </button>
                        </div>
                      ) : (
                        <span className="text-muted-foreground">No saved person</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="space-y-3">
          <h4 className="text-sm font-bold text-foreground">Keep or remove a category</h4>
          <p className="text-[11px] text-muted-foreground">
            These counts are the people this file added or refreshed. Remove marks that group as dropped. Restore puts them back. It does not delete the file row.
          </p>
          {analysis.map((column) => (
            <div key={column.column} className="rounded-xl border border-border p-3">
              <p className="text-xs font-bold text-foreground">{column.label} <span className="font-normal text-muted-foreground">· {column.distinct} values</span></p>
              <div className="mt-2 flex flex-wrap gap-2">
                {column.values.map((item) => {
                  const key = `${column.column}:${item.value}`;
                  const dropped = removedKeys.includes(key);
                  return (
                    <div key={key} className="flex items-center gap-1 rounded-xl border border-border bg-secondary/40 px-2 py-1">
                      <span className="text-[11px] text-foreground">{item.value} · {item.count}</span>
                      <button
                        type="button"
                        disabled={groupBusy === key + "remove"}
                        onClick={() => applyGroup(column.column, item.value, "remove")}
                        className="rounded-lg px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300"
                      >
                        {dropped ? "Removed" : "Remove"}
                      </button>
                      <button
                        type="button"
                        disabled={groupBusy === key + "restore"}
                        onClick={() => applyGroup(column.column, item.value, "restore")}
                        className="rounded-lg px-1.5 py-0.5 text-[10px] font-bold text-foreground"
                      >
                        Restore
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-foreground">Edit people and add your own columns</h4>
              <p className="text-[11px] text-muted-foreground">A new column is saved on the project. Type a value on a row, then save that row. The note is stored on the person.</p>
            </div>
            <div className="flex items-center gap-2">
              <input
                value={columnName}
                onChange={(event) => setColumnName(event.target.value)}
                placeholder="New column, e.g. Keep"
                className="rounded-xl border border-border bg-background px-3 py-1.5 text-xs"
              />
              <button type="button" onClick={addColumn} className="rounded-xl bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground">
                Add column
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              value={columnFilter}
              onChange={(event) => {
                setColumnFilter(event.target.value);
                setValueFilter("all");
              }}
              className="rounded-xl border border-border bg-background px-3 py-1.5 text-xs"
            >
              <option value="all">All people in this report</option>
              {analysis.map((column) => (
                <option key={column.column} value={column.column}>{column.label}</option>
              ))}
              {columns.map((column) => (
                <option key={column.key} value={column.key}>{column.label}</option>
              ))}
            </select>
            {activeAnalysis && (
              <select
                value={valueFilter}
                onChange={(event) => setValueFilter(event.target.value)}
                className="rounded-xl border border-border bg-background px-3 py-1.5 text-xs"
              >
                <option value="all">Any value</option>
                {activeAnalysis.values.map((item) => (
                  <option key={item.value} value={item.value}>{item.value}</option>
                ))}
              </select>
            )}
          </div>
          <div className="max-h-80 overflow-auto rounded-xl border border-border">
            <table className="w-full text-left text-[11px]">
              <thead className="sticky top-0 bg-secondary/80 text-muted-foreground">
                <tr>
                  <th className="px-2 py-2">Name</th>
                  <th className="px-2 py-2">Email</th>
                  <th className="px-2 py-2">Phone</th>
                  <th className="px-2 py-2">Organisation</th>
                  <th className="px-2 py-2">City</th>
                  {columns.map((column) => (
                    <th key={column.key} className="px-2 py-2">{column.label}</th>
                  ))}
                  <th className="px-2 py-2">Note</th>
                  <th className="px-2 py-2"></th>
                </tr>
              </thead>
              <tbody>
                {visiblePeople.map((person) => (
                  <tr key={person.id} className="border-t border-border/60 align-top">
                    <td className="px-2 py-2">
                      <input value={person.first_name} onChange={(event) => updatePerson(person.id, { first_name: event.target.value })} className="mb-1 w-24 rounded-lg border border-border bg-background px-2 py-1" />
                      <input value={person.last_name} onChange={(event) => updatePerson(person.id, { last_name: event.target.value })} className="w-24 rounded-lg border border-border bg-background px-2 py-1" />
                      {person.node_status === "dropped" && <div className="mt-1 text-[10px] font-bold text-rose-700 dark:text-rose-300">Removed</div>}
                    </td>
                    <td className="px-2 py-2"><input value={person.email} onChange={(event) => updatePerson(person.id, { email: event.target.value })} className="w-36 rounded-lg border border-border bg-background px-2 py-1" /></td>
                    <td className="px-2 py-2"><input value={person.phone} onChange={(event) => updatePerson(person.id, { phone: event.target.value })} className="w-28 rounded-lg border border-border bg-background px-2 py-1" /></td>
                    <td className="px-2 py-2"><input value={person.organization} onChange={(event) => updatePerson(person.id, { organization: event.target.value })} className="w-32 rounded-lg border border-border bg-background px-2 py-1" /></td>
                    <td className="px-2 py-2"><input value={person.city} onChange={(event) => updatePerson(person.id, { city: event.target.value })} className="w-24 rounded-lg border border-border bg-background px-2 py-1" /></td>
                    {columns.map((column) => (
                      <td key={column.key} className="px-2 py-2">
                        <input
                          value={person.custom[column.key] || ""}
                          onChange={(event) => updatePerson(person.id, { custom: { ...person.custom, [column.key]: event.target.value } })}
                          className="w-24 rounded-lg border border-border bg-background px-2 py-1"
                        />
                      </td>
                    ))}
                    <td className="px-2 py-2">
                      {person.savedNote && <div className="mb-1 max-w-[140px] text-muted-foreground">{person.savedNote}</div>}
                      <input value={person.note} onChange={(event) => updatePerson(person.id, { note: event.target.value })} placeholder="Add a note" className="w-32 rounded-lg border border-border bg-background px-2 py-1" />
                    </td>
                    <td className="px-2 py-2">
                      <button type="button" disabled={savingId === person.id} onClick={() => savePerson(person)} className="rounded-lg bg-primary px-2 py-1 font-bold text-primary-foreground disabled:opacity-50">
                        {savingId === person.id ? "Saving" : "Save"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-muted-foreground">
            {visiblePeople.length} people shown here. The first {report.people?.length || 0} people from this import are editable in this window.
          </p>
        </div>
      </div>
    </div>
  );
}
