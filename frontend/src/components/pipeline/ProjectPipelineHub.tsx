"use client";

import { useEffect, useState } from "react";
import {
  Layers,
  PhoneCall,
  CheckCircle2,
  Users,
  Sparkles,
  TrendingUp,
  MessageSquare,
  ShieldCheck,
  Power,
  RefreshCw,
  Zap,
  ArrowRight,
  FileText,
  Mail,
} from "lucide-react";
import { cn, getBasePath } from "@/lib/utils";
import { toast } from "sonner";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { useAuth } from "@/components/AuthProvider";
import { MasterPipelineFunnel, ProjectMailPace } from "./MasterPipelineFunnel";
import { TelecallerCockpit } from "./TelecallerCockpit";
import { OpsSegregationBoard } from "./OpsSegregationBoard";
import { DataAnalystMatchmaking } from "./DataAnalystMatchmaking";
import { SyncPersonPicker } from "./SyncPersonPicker";

function callStatus(row: any) {
  if (row.queue_done) return "Done";
  if (row.disposition === "Callback Scheduled") return "Callback";
  if (row.disposition === "Busy") return "Busy";
  if (row.disposition === "No Answer") return "No answer";
  return "Waiting";
}

function formatWhen(value?: string) {
  if (!value) return "—";
  const stamp = value.endsWith("Z") || value.includes("+") ? value : `${value}Z`;
  return new Date(stamp).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
}

function CallingQueueList({
  projectId,
  canAssign,
  onOpenCockpit,
}: {
  projectId: number;
  canAssign: boolean;
  onOpenCockpit: (leadIds: number[]) => void;
}) {
  const [rows, setRows] = useState<any[]>([]);
  const [work, setWork] = useState<any[]>([]);
  const [assignee, setAssignee] = useState("");
  const [selected, setSelected] = useState<number[]>([]);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [sort, setSort] = useState("Queue");
  const [dumpReason, setDumpReason] = useState("Number not working");
  const load = () => {
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
    fetch(`${baseUrl}/calling-queue/leads?project_id=${projectId}&view=oversight&limit=100`, { credentials: "include" })
      .then((r) => r.json())
      .then((d) => setRows(d.queue || []))
      .catch(() => setRows([]));
    fetch(`${baseUrl}/projects/${projectId}/work`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : { people: [] }))
      .then((d) => setWork(d.people || []))
      .catch(() => setWork([]));
  };
  useEffect(() => {
    load();
  }, [projectId]);

  const filters = ["All", "Waiting", "Callback", "Busy", "No answer", "Done", "Unassigned"];
  const shown = rows
    .filter((row) => {
      const status = callStatus(row);
      if (filter === "Unassigned") return !row.assigned_to;
      if (filter !== "All" && status !== filter) return false;
      const hay = `${row.first_name || ""} ${row.last_name || ""} ${row.organization || ""} ${row.assigned_to || ""}`.toLowerCase();
      return hay.includes(query.trim().toLowerCase());
    })
    .sort((a, b) => {
      if (sort === "Name") return `${a.first_name || ""}`.localeCompare(`${b.first_name || ""}`);
      if (sort === "Calls") return (b.call_count || 0) - (a.call_count || 0);
      if (sort === "Callback time") return `${a.next_followup_at || "z"}`.localeCompare(`${b.next_followup_at || "z"}`);
      return 0;
    });
  const visibleIds = shown.map((row) => row.id);
  const allVisible = visibleIds.length > 0 && visibleIds.every((id) => selected.includes(id));

  const assignSelected = async () => {
    if (!selected.length || !assignee) {
      toast.error("Select people and a telecaller");
      return;
    }
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
    const res = await fetch(`${baseUrl}/projects/${projectId}/calling-queue/assign`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lead_ids: selected, assigned_to: assignee, count: selected.length }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast.error(typeof err.detail === "string" ? err.detail : "Could not assign those calls");
      return;
    }
    const data = await res.json();
    toast.success(`Assigned ${data.count} people. They will get a notification.`);
    setSelected([]);
    load();
  };

  const dumpSelected = async () => {
    if (!selected.length || !dumpReason.trim()) {
      toast.error("Select people and a reason");
      return;
    }
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
    const res = await fetch(`${baseUrl}/projects/${projectId}/leads/dump`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lead_ids: selected, reason: dumpReason.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(typeof data.detail === "string" ? data.detail : "Could not dump those people");
      return;
    }
    toast.success(data.message || "Dumped");
    setSelected([]);
    load();
  };

  return (
    <div className="space-y-3">
      <div className="rounded-3xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold">Calling queue</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {rows.length} people. Open the calling cockpit to call them yourself and edit the script, or assign a portion to one telecaller.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenCockpit(selected)}
              className="rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground"
            >
              {selected.length ? `Call ${selected.length} in cockpit` : "Open calling cockpit"}
            </button>
            {canAssign && (
              <>
                <div className="min-w-[220px]">
                  <SyncPersonPicker value={assignee} onChange={setAssignee} placeholder="Choose a telecaller" />
                </div>
                <button
                  type="button"
                  onClick={assignSelected}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-xs font-bold text-foreground"
                >
                  Assign {selected.length || ""} selected
                </button>
                <input
                  value={dumpReason}
                  onChange={(event) => setDumpReason(event.target.value)}
                  className="w-40 rounded-xl border border-border bg-background px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={dumpSelected}
                  className="rounded-xl border border-border bg-background px-3 py-2 text-xs font-bold text-foreground"
                >
                  Dump selected
                </button>
              </>
            )}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search name, organisation, or caller"
            className="w-64 rounded-xl border border-border bg-background px-3 py-2 text-xs"
          />
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value)}
            className="rounded-xl border border-border bg-background px-3 py-2 text-xs"
          >
            <option>Queue</option>
            <option>Name</option>
            <option>Calls</option>
            <option>Callback time</option>
          </select>
          {filters.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setFilter(item)}
              className={cn(
                "rounded-xl px-2.5 py-1.5 text-[11px] font-semibold",
                filter === item ? "bg-primary text-primary-foreground" : "border border-border text-foreground"
              )}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      {canAssign && work.length > 0 && (
        <div className="overflow-x-auto rounded-3xl border border-border bg-card p-4">
          <p className="mb-2 text-xs font-bold text-foreground">Work so far</p>
          <table className="w-full text-left text-xs">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 pr-3 font-medium">Person</th>
                <th className="py-1 pr-3 font-medium">Calls</th>
                <th className="py-1 pr-3 font-medium">Surveys saved</th>
                <th className="py-1 pr-3 font-medium">Still in queue</th>
                <th className="py-1 font-medium">Last call</th>
              </tr>
            </thead>
            <tbody>
              {work.map((person) => (
                <tr key={person.email} className="border-t border-border/60">
                  <td className="py-2 pr-3 text-foreground">{person.name} <span className="text-muted-foreground">({person.email})</span></td>
                  <td className="py-2 pr-3">{person.calls}</td>
                  <td className="py-2 pr-3">{person.surveys}</td>
                  <td className="py-2 pr-3">{person.waiting}</td>
                  <td className="py-2">{formatWhen(person.last_call_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-border/50 bg-card/60">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-border/50 bg-secondary/40 text-muted-foreground">
              <th className="w-8 py-3 px-3">
                <input
                  type="checkbox"
                  checked={allVisible}
                  onChange={() => setSelected(allVisible ? selected.filter((id) => !visibleIds.includes(id)) : Array.from(new Set([...selected, ...visibleIds])))}
                  className="h-3.5 w-3.5 cursor-pointer"
                />
              </th>
              <th className="py-3 px-3 font-semibold">Person</th>
              <th className="py-3 px-3 font-semibold">Organisation</th>
              <th className="py-3 px-3 font-semibold">Assigned to</th>
              <th className="py-3 px-3 font-semibold">Step</th>
              <th className="py-3 px-3 font-semibold">Status</th>
              <th className="py-3 px-3 font-semibold">Callback</th>
              <th className="py-3 px-3 font-semibold">Calls</th>
              <th className="py-3 px-3 font-semibold">Latest remark</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {shown.map((row) => {
              const status = callStatus(row);
              return (
                <tr key={row.id} className={cn("hover:bg-secondary/30", selected.includes(row.id) && "bg-primary/5")}>
                  <td className="py-3 px-3">
                    <input
                      type="checkbox"
                      checked={selected.includes(row.id)}
                      onChange={() => setSelected((prev) => prev.includes(row.id) ? prev.filter((id) => id !== row.id) : [...prev, row.id])}
                      className="h-3.5 w-3.5 cursor-pointer"
                    />
                  </td>
                  <td className="py-3 px-3">
                    <div className="font-bold text-foreground">{row.first_name} {row.last_name || ""}</div>
                    <div className="text-[11px] text-muted-foreground">{row.phone || row.email || "No contact"}</div>
                    {(row.shared_phone || []).length > 0 && (
                      <div className="text-[10px] text-foreground">Same number: {row.shared_phone.map((person: { name: string }) => person.name).join(", ")}</div>
                    )}
                  </td>
                  <td className="py-3 px-3">{row.organization || "—"}</td>
                  <td className="py-3 px-3">{row.assigned_to ? row.assigned_to.split("@")[0] : "Unassigned"}</td>
                  <td className="py-3 px-3">{row.current_node_name}</td>
                  <td className="py-3 px-3">
                    <span className="rounded-md bg-secondary px-2 py-0.5 text-[10px] font-bold text-foreground">{status}</span>
                  </td>
                  <td className="py-3 px-3">{status === "Callback" ? formatWhen(row.next_followup_at) : "—"}</td>
                  <td className="py-3 px-3">{row.call_count || 0}</td>
                  <td className="max-w-[240px] py-3 px-3 text-muted-foreground">{row.remarks?.[0]?.content || "—"}</td>
                </tr>
              );
            })}
            {shown.length === 0 && (
              <tr><td colSpan={9} className="py-8 text-center text-muted-foreground">No one matches this filter.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const PAGE_OPTIONS = [
  { id: "funnel", label: "Funnel & leads" },
  { id: "calling", label: "Calling queue" },
  { id: "leads_details", label: "Lead details" },
  { id: "matchmaking", label: "Matchmaking" },
];
const ACCESS_PRESETS: Record<string, { tabs: string[]; steps: number[]; canEdit: boolean }> = {
  telecaller: { tabs: ["calling"], steps: [], canEdit: true },
  marketing: { tabs: ["funnel", "calling", "leads_details", "matchmaking"], steps: [1, 2], canEdit: true },
  operations: { tabs: ["funnel", "calling", "leads_details", "matchmaking"], steps: [4, 5, 6], canEdit: true },
  analyst: { tabs: ["funnel", "calling", "leads_details", "matchmaking"], steps: [7, 8], canEdit: false },
};

function OutreachAccessEditor({ projectId }: { projectId: number }) {
  const [email, setEmail] = useState("");
  const [preset, setPreset] = useState("telecaller");
  const [tabs, setTabs] = useState<string[]>(ACCESS_PRESETS.telecaller.tabs);
  const [steps, setSteps] = useState<number[]>(ACCESS_PRESETS.telecaller.steps);
  const [canEdit, setCanEdit] = useState(true);
  const [grants, setGrants] = useState<any[]>([]);
  const load = () => {
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
    fetch(`${baseUrl}/projects/${projectId}/outreach-grants`, { credentials: "include" })
      .then((r) => r.json())
      .then((d) => setGrants(d.grants || []))
      .catch(() => {});
  };
  useEffect(() => {
    load();
  }, [projectId]);
  const showsSteps = tabs.includes("funnel") || tabs.includes("leads_details");
  return (
    <div className="rounded-2xl border border-border bg-card px-4 py-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold">Access</h3>
          <p className="text-xs text-muted-foreground">You see everything. Set what each person can open.</p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="min-w-[240px]">
          <SyncPersonPicker value={email} onChange={setEmail} placeholder="Choose a person" />
        </div>
        <select
          value={preset}
          onChange={(e) => {
            const next = ACCESS_PRESETS[e.target.value];
            setPreset(e.target.value);
            if (next) {
              setTabs(next.tabs);
              setSteps(next.steps);
              setCanEdit(next.canEdit);
            }
          }}
          className="rounded-xl border border-border bg-background px-3 py-2 text-xs"
        >
          <option value="telecaller">Telecaller — calling queue only</option>
          <option value="marketing">Marketing — steps 1 and 2</option>
          <option value="operations">Operations — steps 4, 5 and 6</option>
          <option value="analyst">Analyst — steps 7 and 8, view only</option>
        </select>
        <label className="flex items-center gap-1 text-xs">
          <input type="checkbox" checked={canEdit} onChange={(e) => setCanEdit(e.target.checked)} />
          Can edit their steps
        </label>
        <button
          type="button"
          className="rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground"
          onClick={async () => {
            const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
            const res = await fetch(`${baseUrl}/projects/${projectId}/outreach-grants`, {
              method: "PUT",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ email, preset, tabs, steps, can_edit: canEdit }),
            });
            if (res.ok) {
              setEmail("");
              load();
            }
          }}
        >
          {grants.some((grant) => grant.email === email) ? "Update access" : "Save access"}
        </button>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
        {PAGE_OPTIONS.map((page) => {
          const on = tabs.includes(page.id);
          return (
            <button
              key={page.id}
              type="button"
              onClick={() => {
                const next = on ? tabs.filter((item) => item !== page.id) : [...tabs, page.id];
                setTabs(next);
                if (!next.includes("funnel") && !next.includes("leads_details")) setSteps([]);
              }}
              className={cn(
                "rounded-full border px-3 py-1 font-semibold",
                on ? "border-primary bg-primary text-primary-foreground" : "border-border text-muted-foreground"
              )}
            >
              {page.label}
            </button>
          );
        })}
        {showsSteps && [1, 2, 3, 4, 5, 6, 7, 8].map((step) => {
          const on = steps.includes(step);
          return (
            <button
              key={step}
              type="button"
              onClick={() => setSteps((current) => on ? current.filter((item) => item !== step) : [...current, step].sort())}
              className={cn(
                "grid h-7 w-7 place-items-center rounded-full border font-semibold",
                on ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground"
              )}
            >
              {step}
            </button>
          );
        })}
      </div>
      {grants.length > 0 && (
        <div className="mt-3 overflow-hidden rounded-xl border border-border">
          {grants.map((grant) => (
            <div key={grant.email} className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2 text-xs first:border-t-0">
              <span className="font-semibold">{grant.email}</span>
              <span className="text-muted-foreground">
                {(grant.tabs || []).join(", ") || "no pages"}
                {(grant.steps || []).length > 0 ? ` · steps ${(grant.steps || []).join(" ")}` : ""}
                {grant.can_edit ? "" : " · view only"}
              </span>
              <span className="flex gap-2">
                <button
                  type="button"
                  className="font-semibold text-foreground"
                  onClick={() => {
                    setEmail(grant.email);
                    setPreset(grant.preset || "telecaller");
                    setTabs(grant.tabs || []);
                    setSteps(grant.steps || []);
                    setCanEdit(!!grant.can_edit);
                  }}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="font-semibold text-foreground"
                  onClick={async () => {
                    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
                    const res = await fetch(`${baseUrl}/projects/${projectId}/outreach-grants?email=${encodeURIComponent(grant.email)}`, {
                      method: "DELETE",
                      credentials: "include",
                    });
                    if (res.ok) load();
                  }}
                >
                  Remove
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface ProjectPipelineHubProps {
  projectId: number;
  projectTitle: string;
  myRole?: string;
}

export function ProjectPipelineHub({
  projectId,
  projectTitle,
  myRole = "Member",
}: ProjectPipelineHubProps) {
  const { user } = useAuth();
  const [pipeline, setPipeline] = useState<any>(null);
  const [nodes, setNodes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [initializing, setInitializing] = useState(false);
  const [toggling, setToggling] = useState(false);

  // Sub-tabs: "funnel" | "calling" | "leads_details" | "matchmaking"
  const [activeSubTab, setActiveSubTab] = useState<string>("funnel");
  const [callingScreen, setCallingScreen] = useState<"list" | "cockpit">("list");
  const [cockpitLeadIds, setCockpitLeadIds] = useState<number[]>([]);
  const [accessReady, setAccessReady] = useState(false);
  const [access, setAccess] = useState<{
    view: string;
    tabs: string[];
    calling_mode: string;
    steps: number[] | null;
  }>({ view: "telecaller", tabs: ["calling"], calling_mode: "cockpit", steps: [3, 5, 7, 8] });

  const fetchPipeline = async () => {
    setLoading(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/pipeline`, {
        credentials: "include",
      });
      if (res.ok) {
        const data = await res.json();
        if (data.exists && data.pipeline) {
          setPipeline(data.pipeline);
          setNodes(data.nodes || []);
        } else {
          setPipeline(null);
          setNodes([]);
        }
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to check project pipeline status");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPipeline();
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
    fetch(`${baseUrl}/projects/${projectId}/outreach-access`, { credentials: "include" })
      .then((r) => r.json())
      .then((data) => {
        if (data?.tabs) {
          setAccess(data);
          setActiveSubTab(data.tabs[0] || "calling");
        }
      })
      .catch(() => {})
      .finally(() => setAccessReady(true));
  }, [projectId]);

  const handleInitPipeline = async () => {
    setInitializing(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/pipeline/init`, {
        method: "POST",
        credentials: "include",
      });
      if (res.ok) {
        toast.success("Campaign Pipeline activated successfully!");
        fetchPipeline();
      } else {
        toast.error("Failed to activate pipeline");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error activating pipeline");
    } finally {
      setInitializing(false);
    }
  };

  const handleTogglePipeline = async () => {
    setToggling(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/pipeline/toggle`, {
        method: "PUT",
        credentials: "include",
      });
      if (res.ok) {
        const data = await res.json();
        setPipeline((prev: any) => ({ ...prev, is_active: data.is_active }));
        toast.success(`Pipeline is now ${data.is_active ? "Active" : "Paused"}`);
      } else {
        toast.error("Failed to update pipeline status");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error updating status");
    } finally {
      setToggling(false);
    }
  };

  if (loading) {
    return <LoadingScreen label="Loading Project Pipeline..." />;
  }

  // ========================================================
  // INACTIVE / UNINITIALIZED STATE: 1-Click "Turn On" Screen
  // ========================================================
  if (!pipeline) {
    return (
      <div className="mx-auto w-full max-w-[1400px] py-8">
        <div className="relative overflow-hidden rounded-3xl border border-border/50 bg-card/70 p-6 sm:p-10 shadow-xl backdrop-blur-md">
          {/* Background Illustration Banner */}
          <div className="mb-8 overflow-hidden rounded-2xl border border-border/40 bg-black/40 shadow-inner">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`${getBasePath() || "/sync"}/pipeline-banner.jpg`}
              alt="Pipeline Network Flow"
              className="h-56 sm:h-72 w-full object-cover opacity-90 transition-transform duration-700 hover:scale-102"
            />
          </div>

          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="space-y-3 max-w-2xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-primary/30 bg-primary/10 px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-primary">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Campaign &amp; Outreach Engine</span>
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
                Turn on Pipeline for &ldquo;{projectTitle}&rdquo;
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Activate a multi-stage operational funnel built to handle 100,000+ leads. 
                Includes a zero-typing Telecaller Cockpit with dynamic call scripts, Operations Triage board, 
                and automated equipment-to-industry matchmaking.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
                <div className="rounded-2xl border border-border/40 bg-secondary/30 p-3.5 text-xs">
                  <span className="font-bold text-foreground block">1. Ingest &amp; Blast</span>
                  <span className="text-muted-foreground">Bulk CSV importer with instant deduplication.</span>
                </div>
                <div className="rounded-2xl border border-border/40 bg-secondary/30 p-3.5 text-xs">
                  <span className="font-bold text-foreground block">2. Call &amp; Screen</span>
                  <span className="text-muted-foreground">Interactive on-screen scripts &amp; 1-click outcomes.</span>
                </div>
                <div className="rounded-2xl border border-border/40 bg-secondary/30 p-3.5 text-xs">
                  <span className="font-bold text-foreground block">3. Triage &amp; Match</span>
                  <span className="text-muted-foreground">Demand/supply pairing &amp; pass generation.</span>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-3 shrink-0">
              <button
                type="button"
                disabled={initializing}
                onClick={handleInitPipeline}
                className="inline-flex items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r from-emerald-600 via-teal-600 to-cyan-600 px-7 py-4 text-sm font-bold text-white shadow-xl shadow-teal-500/20 hover:opacity-95 active:scale-95 transition-all"
              >
                {initializing ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Power className="h-4 w-4" />
                )}
                <span>Turn On Pipeline for This Project</span>
              </button>
              <p className="text-center text-[11px] text-muted-foreground">
                Instantly initializes the 8 standard stages. Fully customizable at runtime.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ========================================================
  // ACTIVE PIPELINE WORKSPACE
  // ========================================================
  const isActive = pipeline.is_active !== false;

  if (!accessReady) {
    return <p className="text-sm text-muted-foreground">Checking what you can open on this project…</p>;
  }

  return (
    <div className="space-y-4 w-full">
      {/* Streamlined Tab Switcher & Pipeline Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/40 pb-3">
        <div className="flex flex-wrap items-center gap-2">
        {access.tabs.includes("funnel") && <button
          type="button"
          onClick={() => setActiveSubTab("funnel")}
          className={cn(
            "flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition-all cursor-pointer",
            activeSubTab === "funnel"
              ? "bg-primary text-primary-foreground shadow-md"
              : "border border-border/40 bg-card/60 text-muted-foreground hover:text-foreground neu-flat"
          )}
        >
          <Layers className="h-3.5 w-3.5" />
          <span>Funnel</span>
          <span className="rounded-full bg-black/20 px-1.5 py-0.2 text-[10px] font-mono">
            {pipeline.total_leads || 0}
          </span>
        </button>}

        {access.tabs.includes("calling") && <button
          type="button"
          onClick={() => setActiveSubTab("calling")}
          className={cn(
            "flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition-all cursor-pointer",
            activeSubTab === "calling"
              ? "bg-primary text-primary-foreground shadow-md"
              : "border border-border/40 bg-card/60 text-muted-foreground hover:text-foreground neu-flat"
          )}
        >
          <PhoneCall className="h-3.5 w-3.5" />
          <span>{access.view === "owner" ? "Calling list" : "Calling"}</span>
          <span className="rounded-full bg-black/20 px-1.5 py-0.2 text-[10px] font-mono">
            Active
          </span>
        </button>}

        {access.tabs.includes("leads_details") && <button
          type="button"
          onClick={() => setActiveSubTab("leads_details")}
          className={cn(
            "flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition-all cursor-pointer",
            activeSubTab === "leads_details"
              ? "bg-primary text-primary-foreground shadow-md"
              : "border border-border/40 bg-card/60 text-muted-foreground hover:text-foreground neu-flat"
          )}
        >
          <FileText className="h-3.5 w-3.5" />
          <span>Leads</span>
          <span className="rounded-full bg-black/20 px-1.5 py-0.2 text-[10px] font-mono">
            360°
          </span>
        </button>}

        {access.view === "owner" && <button
          type="button"
          onClick={() => setActiveSubTab("settings")}
          className={cn(
            "flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition-all cursor-pointer",
            activeSubTab === "settings"
              ? "bg-primary text-primary-foreground shadow-md"
              : "border border-border/40 bg-card/60 text-muted-foreground hover:text-foreground neu-flat"
          )}
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>Settings</span>
        </button>}

        {access.tabs.includes("matchmaking") && <button
          type="button"
          onClick={() => setActiveSubTab("matchmaking")}
          className={cn(
            "flex items-center gap-2 rounded-2xl px-4 py-2.5 text-xs font-bold transition-all cursor-pointer",
            activeSubTab === "matchmaking"
              ? "bg-primary text-primary-foreground shadow-md"
              : "border border-border/40 bg-card/60 text-muted-foreground hover:text-foreground neu-flat"
          )}
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span>Matchmaking</span>
        </button>}
      </div>

        {access.view === "owner" && <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setActiveSubTab("funnel");
              if (typeof window !== "undefined") {
                window.dispatchEvent(new CustomEvent("open-email-blast"));
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-primary/40 bg-primary/10 px-3.5 py-2 text-xs font-bold text-primary hover:bg-primary/20 transition-all cursor-pointer shadow-xs active:scale-95"
            title="Configure and trigger outreach email blast"
          >
            <Mail className="h-3.5 w-3.5" />
            <span>Email Blast</span>
          </button>

          <button
            type="button"
            disabled={toggling}
            onClick={handleTogglePipeline}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition-all cursor-pointer shadow-xs",
              isActive
                ? "border-amber-500/40 bg-amber-500/15 text-foreground hover:bg-amber-500/25"
                : "border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-500/25"
            )}
            title={isActive ? "Pause automated pipeline stages" : "Resume automated pipeline stages"}
          >
            <Power className="h-3.5 w-3.5" />
            <span>{isActive ? "Pause Pipeline" : "Resume Pipeline"}</span>
          </button>

          <button
            type="button"
            onClick={fetchPipeline}
            className="grid h-8 w-8 place-items-center rounded-xl border border-border/50 bg-secondary/30 text-muted-foreground hover:bg-secondary hover:text-foreground transition-all cursor-pointer"
            title="Refresh pipeline status"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>}
      </div>

      <ProjectMailPace projectId={projectId} />

      {/* Render Active Sub-Workspace */}
      <div className="pt-2">
        {activeSubTab === "funnel" && access.tabs.includes("funnel") && (
          <MasterPipelineFunnel projectId={projectId} editableSteps={access.view === "owner" ? null : access.steps} />
        )}

        {activeSubTab === "calling" && access.tabs.includes("calling") && (
          access.view === "owner" && callingScreen === "list" ? (
            <CallingQueueList
              projectId={projectId}
              canAssign
              onOpenCockpit={(ids) => {
                setCockpitLeadIds(ids);
                setCallingScreen("cockpit");
              }}
            />
          ) : (
            <TelecallerCockpit
              projectId={projectId}
              projectTitle={projectTitle}
              canPickPeople={access.view === "owner"}
              focusLeadIds={access.view === "owner" ? cockpitLeadIds : undefined}
              onBack={access.view === "owner" ? () => setCallingScreen("list") : undefined}
            />
          )
        )}

        {activeSubTab === "leads_details" && access.tabs.includes("leads_details") && (
          <OpsSegregationBoard projectId={projectId} />
        )}

        {activeSubTab === "matchmaking" && access.tabs.includes("matchmaking") && (
          <DataAnalystMatchmaking projectId={projectId} />
        )}

        {activeSubTab === "settings" && access.view === "owner" && (
          <div className="space-y-4">
            <OutreachAccessEditor projectId={projectId} />
            <div className="rounded-2xl border border-border bg-card px-4 py-3">
              <h3 className="text-sm font-bold">Step messages</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Steps 2, 4, 6, and 8 each store their own subject, message, and form. Open that step and use Edit this step&apos;s email. Do not put every form on step 2.
              </p>
              <ul className="mt-3 space-y-1 text-xs text-foreground">
                {nodes.filter((node) => [2, 4, 6, 8].includes(node.step_number)).map((node) => (
                  <li key={node.id}>{node.name}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
