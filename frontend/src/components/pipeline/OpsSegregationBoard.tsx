"use client";

import { useEffect, useState, useRef, Fragment } from "react";
import {
  Layers,
  Search,
  Filter,
  CheckCircle2,
  Building2,
  Award,
  ArrowRight,
  Sparkles,
  RefreshCw,
  Phone,
  PhoneCall,
  MessageSquare,
  User,
  Calendar,
  Eye,
  LayoutGrid,
  Table as TableIcon,
  Tag,
  Clock,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { LeadDetailModal } from "./LeadDetailModal";

interface SegregationLead {
  id: number;
  project_id: number;
  first_name: string;
  last_name?: string;
  email?: string;
  phone?: string;
  organization?: string;
  designation?: string;
  nabl_code?: string;
  city?: string;
  state?: string;
  category?: string;
  current_node_id?: number;
  current_node_name?: string;
  sponsorship_tier?: string;
  participation_status?: string;
  call_count?: number;
  last_call_at?: string;
  next_followup_at?: string;
  disposition?: string;
  assigned_to?: string;
  all_remarks?: Array<{ id: number; author: string; content: string; created_at?: string }>;
  survey_1?: {
    id: number;
    answers: Record<string, any>;
    verdict?: string;
    submitted_at?: string;
  };
  survey_2?: {
    id: number;
    answers: Record<string, any>;
    submitted_at?: string;
  };
  updated_at?: string;
}

interface OpsSegregationBoardProps {
  projectId?: number;
}

export function OpsSegregationBoard({ projectId }: OpsSegregationBoardProps = {}) {
  const [leads, setLeads] = useState<SegregationLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [selectedTrack, setSelectedTrack] = useState<string>("all");
  const [selectedStage, setSelectedStage] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"table" | "cards">("table");
  const [selectedLeadIds, setSelectedLeadIds] = useState<number[]>([]);
  const [counts, setCounts] = useState({ all: 0, unsegregated: 0, demand_side: 0, supply_side: 0, both: 0 });
  const [actionLoadingId, setActionLoadingId] = useState<number | null>(null);

  // 360-Degree Modal State
  const [detailModalLeadId, setDetailModalLeadId] = useState<number | null>(null);

  // Table Interactivity & Resizing State
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const [expandedLeadIds, setExpandedLeadIds] = useState<number[]>([]);
  const [isWideColumns, setIsWideColumns] = useState(false);
  const [sortField, setSortField] = useState<string>("updated_at");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");

  // Interactive Resizable Column Widths (px)
  const [colWidths, setColWidths] = useState<{ [key: string]: number }>({
    select: 48,
    contact: 240,
    organization: 220,
    stage: 160,
    calls: 150,
    remarks: 280,
    track: 140,
    action: 130,
  });

  const toggleExpandRow = (id: number) => {
    setExpandedLeadIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortOrder("asc");
    }
  };

  const scrollTable = (direction: "left" | "right") => {
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollBy({
        left: direction === "left" ? -350 : 350,
        behavior: "smooth",
      });
    }
  };

  const toggleWideColumns = () => {
    setIsWideColumns((prev) => !prev);
    if (!isWideColumns) {
      setColWidths({
        select: 48,
        contact: 340,
        organization: 300,
        stage: 200,
        calls: 180,
        remarks: 420,
        track: 180,
        action: 140,
      });
    } else {
      setColWidths({
        select: 48,
        contact: 240,
        organization: 220,
        stage: 160,
        calls: 150,
        remarks: 280,
        track: 140,
        action: 130,
      });
    }
  };

  // Draggable column resizing handle
  const handleStartResize = (colKey: string, startX: number, startWidth: number) => {
    const onMouseMove = (e: MouseEvent) => {
      const delta = e.clientX - startX;
      setColWidths((prev) => ({
        ...prev,
        [colKey]: Math.max(90, startWidth + delta),
      }));
    };
    const onMouseUp = () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  };

  const fetchLeads = async () => {
    setLoading(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const params = new URLSearchParams();
      if (projectId) {
        params.set("project_id", projectId.toString());
      }
      if (selectedTrack !== "all") {
        params.set("track", selectedTrack);
      }
      if (selectedStage !== "all") {
        params.set("stage_id", selectedStage);
        params.set("all_stages", "false");
      } else {
        params.set("all_stages", "true");
      }
      if (search.trim()) {
        params.set("search", search.trim());
      }

      const res = await fetch(`${baseUrl}/ops-segregation/leads?${params.toString()}`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        setLeads(data.leads || []);
        if (data.counts) setCounts(data.counts);
      } else {
        toast.error("Failed to load leads directory");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error fetching leads");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLeads();
  }, [projectId, selectedTrack, selectedStage]);

  const handleClassify = async (leadId: number, category: string, tier?: string) => {
    setActionLoadingId(leadId);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api"}/ops-segregation/leads/${leadId}/classify`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            category,
            sponsorship_tier: tier,
            advance_to_survey_2: true,
          }),
        }
      );

      if (res.ok) {
        toast.success(`Classified as ${category}!`);
        setLeads((prev) =>
          prev.map((l) => (l.id === leadId ? { ...l, category, sponsorship_tier: tier } : l))
        );
      } else {
        toast.error("Failed to classify lead");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error");
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleBulkClassify = async (category: string) => {
    if (selectedLeadIds.length === 0) return;
    setLoading(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api"}/ops-segregation/bulk-classify`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            lead_ids: selectedLeadIds,
            category,
            advance_to_survey_2: true,
          }),
        }
      );

      if (res.ok) {
        toast.success(`Bulk classified ${selectedLeadIds.length} leads into ${category}!`);
        setSelectedLeadIds([]);
        fetchLeads();
      } else {
        toast.error("Bulk classification failed");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error");
    } finally {
      setLoading(false);
    }
  };

  const toggleSelectAll = () => {
    if (selectedLeadIds.length === leads.length) {
      setSelectedLeadIds([]);
    } else {
      setSelectedLeadIds(leads.map((l) => l.id));
    }
  };

  const toggleSelectLead = (id: number) => {
    if (selectedLeadIds.includes(id)) {
      setSelectedLeadIds(selectedLeadIds.filter((x) => x !== id));
    } else {
      setSelectedLeadIds([...selectedLeadIds, id]);
    }
  };

  const sortedLeads: SegregationLead[] = [...leads].sort((a, b) => {
    let aVal: any = a[sortField as keyof SegregationLead] ?? "";
    let bVal: any = b[sortField as keyof SegregationLead] ?? "";
    if (sortField === "contact") {
      aVal = `${a.first_name} ${a.last_name || ""}`.toLowerCase();
      bVal = `${b.first_name} ${b.last_name || ""}`.toLowerCase();
    } else if (sortField === "organization") {
      aVal = (a.organization || "").toLowerCase();
      bVal = (b.organization || "").toLowerCase();
    } else if (sortField === "stage") {
      aVal = (a.current_node_name || "").toLowerCase();
      bVal = (b.current_node_name || "").toLowerCase();
    } else if (sortField === "calls") {
      aVal = a.call_count || 0;
      bVal = b.call_count || 0;
    } else if (sortField === "track") {
      aVal = (a.category || "").toLowerCase();
      bVal = (b.category || "").toLowerCase();
    }
    if (typeof aVal === "string") {
      const cmp = aVal.localeCompare(bVal);
      return sortOrder === "asc" ? cmp : -cmp;
    }
    return sortOrder === "asc" ? (aVal > bVal ? 1 : -1) : (aVal < bVal ? 1 : -1);
  });

  return (
    <div className="flex flex-col gap-5 w-full max-w-[1900px] mx-auto px-4 pb-16">
      {/* Top Banner */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-border/40 bg-card/60 p-5 shadow-sm backdrop-blur-md neu-flat">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10 text-primary border border-primary/20 neu-raised">
            <Layers className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-foreground">
              Leads Details &amp; Directory
            </h1>
            <p className="text-xs text-muted-foreground">
              Complete 360° lead tracking across all campaign stages with call attempt counts, remarks, and track segregation.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* View Mode Toggle */}
          <div className="flex items-center rounded-xl border border-border/40 bg-secondary/30 p-1 neu-flat">
            <button
              type="button"
              onClick={() => setViewMode("table")}
              className={cn(
                "flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer",
                viewMode === "table"
                  ? "bg-card text-foreground shadow-xs font-bold border border-border/50"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <TableIcon className="h-3.5 w-3.5" />
              <span>Table</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode("cards")}
              className={cn(
                "flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer",
                viewMode === "cards"
                  ? "bg-card text-foreground shadow-xs font-bold border border-border/50"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>Cards</span>
            </button>
          </div>

          <button
            onClick={fetchLeads}
            className="flex items-center gap-1.5 rounded-xl border border-border/50 bg-secondary/50 px-3.5 py-2 text-xs font-semibold text-foreground hover:bg-secondary transition-all neu-flat"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <button
          onClick={() => setSelectedTrack("all")}
          className={cn(
            "flex flex-col rounded-2xl border p-4 text-left transition-all neu-flat",
            selectedTrack === "all"
              ? "border-primary bg-primary/5 ring-1 ring-primary"
              : "border-border/40 bg-card/50 hover:bg-secondary/40"
          )}
        >
          <span className="text-xs font-semibold text-muted-foreground">All Ingested Leads</span>
          <span className="mt-1 font-mono text-2xl font-extrabold text-foreground">{counts.all || leads.length}</span>
          <span className="text-[11px] text-muted-foreground">Across all stages &amp; tracks</span>
        </button>

        <button
          onClick={() => setSelectedTrack("unsegregated")}
          className={cn(
            "flex flex-col rounded-2xl border p-4 text-left transition-all neu-flat",
            selectedTrack === "unsegregated"
              ? "border-amber-500/60 bg-amber-500/10 ring-1 ring-amber-500/50"
              : "border-border/40 bg-card/50 hover:bg-secondary/40"
          )}
        >
          <span className="text-xs font-semibold text-foreground">Needs Track Triage</span>
          <span className="mt-1 font-mono text-2xl font-extrabold text-foreground">{counts.unsegregated}</span>
          <span className="text-[11px] text-muted-foreground">Unassigned track category</span>
        </button>

        <button
          onClick={() => setSelectedTrack("Demand-Side")}
          className={cn(
            "flex flex-col rounded-2xl border p-4 text-left transition-all neu-flat",
            selectedTrack === "Demand-Side"
              ? "border-primary bg-primary/10 ring-1 ring-primary"
              : "border-border/40 bg-card/50 hover:bg-secondary/40"
          )}
        >
          <span className="text-xs font-semibold text-foreground">Demand-Side</span>
          <span className="mt-1 font-mono text-2xl font-extrabold text-foreground">{counts.demand_side}</span>
          <span className="text-[11px] text-muted-foreground">Startups &amp; Industry seeking testing</span>
        </button>

        <button
          onClick={() => setSelectedTrack("Supply-Side")}
          className={cn(
            "flex flex-col rounded-2xl border p-4 text-left transition-all neu-flat",
            selectedTrack === "Supply-Side"
              ? "border-primary bg-primary/10 ring-1 ring-primary"
              : "border-border/40 bg-card/50 hover:bg-secondary/40"
          )}
        >
          <span className="text-xs font-semibold text-foreground">Supply-Side</span>
          <span className="mt-1 font-mono text-2xl font-extrabold text-foreground">{counts.supply_side}</span>
          <span className="text-[11px] text-muted-foreground">Labs &amp; Institutes offering equipment</span>
        </button>
      </div>

      {/* Search & Advanced Filters Bar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between rounded-2xl border border-border/40 bg-card/40 px-4 py-3 neu-flat">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          {/* Search Input */}
          <div className="relative min-w-[260px] flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search by Name, Organization, Email, or NABL..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && fetchLeads()}
              className="w-full rounded-xl border border-border/50 bg-secondary/30 py-2 pl-9 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none neu-inset"
            />
          </div>

          {/* Stage Dropdown Filter */}
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground font-semibold">Stage:</span>
            <select
              value={selectedStage}
              onChange={(e) => setSelectedStage(e.target.value)}
              className="rounded-xl border border-border/50 bg-secondary/30 px-3 py-2 text-xs text-foreground focus:border-primary focus:outline-none cursor-pointer"
            >
              <option value="all">All Pipeline Stages (Step 1-8)</option>
              <option value="1">Step 1: Lead Ingestion &amp; Enrichment</option>
              <option value="2">Step 2: Email Blast &amp; Invites</option>
              <option value="3">Step 3: Inbound Replies Triage</option>
              <option value="4">Step 4: Calling &amp; Screening (Survey 1)</option>
              <option value="5">Step 5: Track Segregation</option>
              <option value="6">Step 6: Deep Survey 2</option>
              <option value="7">Step 7: Data Analyst Matchmaking</option>
              <option value="8">Step 8: Final Pass Generation</option>
            </select>
          </div>

          {/* Track Dropdown Filter */}
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground font-semibold">Track:</span>
            <select
              value={selectedTrack}
              onChange={(e) => setSelectedTrack(e.target.value)}
              className="rounded-xl border border-border/50 bg-secondary/30 px-3 py-2 text-xs text-foreground focus:border-primary focus:outline-none cursor-pointer"
            >
              <option value="all">All Tracks</option>
              <option value="unsegregated">Needs Review (Unsegregated)</option>
              <option value="Demand-Side">Demand-Side</option>
              <option value="Supply-Side">Supply-Side</option>
              <option value="Both">Both (Demand &amp; Supply)</option>
            </select>
          </div>

          <button
            onClick={fetchLeads}
            className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground shadow-md shadow-primary/20 hover:opacity-90 cursor-pointer"
          >
            Apply Filter
          </button>
        </div>

        {/* Bulk Action Controls */}
        {selectedLeadIds.length > 0 && (
          <div className="flex items-center gap-2 rounded-xl bg-primary/10 border border-primary/20 px-3 py-1.5 text-xs shadow-sm">
            <span className="font-semibold text-primary">{selectedLeadIds.length} Selected:</span>
            <button
              onClick={() => handleBulkClassify("Demand-Side")}
              className="rounded-lg bg-secondary border border-border/60 text-foreground px-2.5 py-1 font-semibold hover:bg-card"
            >
              Move to Demand
            </button>
            <button
              onClick={() => handleBulkClassify("Supply-Side")}
              className="rounded-lg bg-secondary border border-border/60 text-foreground px-2.5 py-1 font-semibold hover:bg-card"
            >
              Move to Supply
            </button>
            <button
              onClick={() => handleBulkClassify("Both")}
              className="rounded-lg bg-secondary border border-border/60 text-foreground px-2.5 py-1 font-semibold hover:bg-card"
            >
              Move to Both
            </button>
          </div>
        )}
      </div>

      {/* Main Content Area: Table View or Cards View */}
      {loading ? (
        <LoadingScreen label="Loading leads records..." />
      ) : leads.length === 0 ? (
        <div className="flex h-64 flex-col items-center justify-center rounded-2xl border border-dashed border-border/60 text-center neu-flat">
          <Layers className="h-8 w-8 text-muted-foreground" />
          <p className="mt-2 text-sm font-semibold text-foreground">No leads found matching criteria.</p>
          <p className="text-xs text-muted-foreground">Adjust filters or search query to view leads.</p>
        </div>
      ) : viewMode === "table" ? (
        /* TABLE VIEW */
        <div className="overflow-hidden rounded-2xl border border-border/40 bg-card/60 shadow-sm backdrop-blur-md neu-flat">
          {/* Table Interactive Toolbar: Horizontal Scroll & Column Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/40 bg-secondary/30 px-4 py-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
              <span>Showing {sortedLeads.length} leads</span>
              <span className="hidden sm:inline">•</span>
              <span className="hidden sm:inline text-[11px] text-muted-foreground/80">
                Drag column borders to resize or click headers to sort
              </span>
            </div>

            <div className="flex items-center gap-2">
              {/* Expand / Compact All Columns */}
              <button
                type="button"
                onClick={toggleWideColumns}
                className="flex items-center gap-1.5 rounded-xl border border-border/60 bg-card/80 px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-secondary transition-all cursor-pointer shadow-2xs"
                title={isWideColumns ? "Reset column widths" : "Expand all columns for spacious reading"}
              >
                {isWideColumns ? <Minimize2 className="h-3.5 w-3.5 text-primary" /> : <Maximize2 className="h-3.5 w-3.5 text-primary" />}
                <span>{isWideColumns ? "Compact View" : "Expand Columns"}</span>
              </button>

              {/* Scroll Left & Right Controls */}
              <div className="flex items-center rounded-xl border border-border/60 bg-card/80 p-0.5 shadow-2xs">
                <button
                  type="button"
                  onClick={() => scrollTable("left")}
                  className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer transition-all"
                  title="Scroll table left"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Left</span>
                </button>
                <div className="h-3 w-px bg-border/60" />
                <button
                  type="button"
                  onClick={() => scrollTable("right")}
                  className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer transition-all"
                  title="Scroll table right"
                >
                  <span className="hidden sm:inline">Right</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Horizontally Scrollable Table Container */}
          <div
            ref={tableContainerRef}
            className="overflow-x-auto scrollbar-thin scrollbar-thumb-muted-foreground/30 scrollbar-track-secondary/20 pb-1"
          >
            <table
              className="text-left border-collapse text-xs"
              style={{ minWidth: Object.values(colWidths).reduce((a, b) => a + b, 40) }}
            >
              <thead>
                <tr className="border-b border-border/40 bg-secondary/50 text-[11px] font-bold uppercase tracking-wider text-muted-foreground select-none">
                  {/* Select Checkbox Column */}
                  <th
                    className="relative p-3.5 pl-4"
                    style={{ width: colWidths.select, minWidth: colWidths.select }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedLeadIds.length === leads.length && leads.length > 0}
                      onChange={toggleSelectAll}
                      className="h-4 w-4 rounded-md border-border accent-primary cursor-pointer"
                    />
                  </th>

                  {/* Lead Contact Column */}
                  <th
                    className="relative p-3.5 group cursor-pointer hover:text-foreground transition-colors"
                    style={{ width: colWidths.contact, minWidth: colWidths.contact }}
                    onClick={() => handleSort("contact")}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Lead Contact</span>
                      <ArrowUpDown className="h-3 w-3 opacity-60 group-hover:opacity-100" />
                    </div>
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        handleStartResize("contact", e.clientX, colWidths.contact);
                      }}
                      className="absolute right-0 top-0 bottom-0 w-2 cursor-col-resize hover:bg-primary transition-colors"
                      title="Drag to resize column"
                    />
                  </th>

                  {/* Organization & NABL Column */}
                  <th
                    className="relative p-3.5 group cursor-pointer hover:text-foreground transition-colors"
                    style={{ width: colWidths.organization, minWidth: colWidths.organization }}
                    onClick={() => handleSort("organization")}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Organization &amp; NABL</span>
                      <ArrowUpDown className="h-3 w-3 opacity-60 group-hover:opacity-100" />
                    </div>
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        handleStartResize("organization", e.clientX, colWidths.organization);
                      }}
                      className="absolute right-0 top-0 bottom-0 w-2 cursor-col-resize hover:bg-primary transition-colors"
                      title="Drag to resize column"
                    />
                  </th>

                  {/* Pipeline Stage Column */}
                  <th
                    className="relative p-3.5 group cursor-pointer hover:text-foreground transition-colors"
                    style={{ width: colWidths.stage, minWidth: colWidths.stage }}
                    onClick={() => handleSort("stage")}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Pipeline Stage</span>
                      <ArrowUpDown className="h-3 w-3 opacity-60 group-hover:opacity-100" />
                    </div>
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        handleStartResize("stage", e.clientX, colWidths.stage);
                      }}
                      className="absolute right-0 top-0 bottom-0 w-2 cursor-col-resize hover:bg-primary transition-colors"
                      title="Drag to resize column"
                    />
                  </th>

                  {/* Call History Column */}
                  <th
                    className="relative p-3.5 group cursor-pointer hover:text-foreground transition-colors"
                    style={{ width: colWidths.calls, minWidth: colWidths.calls }}
                    onClick={() => handleSort("calls")}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Call History</span>
                      <ArrowUpDown className="h-3 w-3 opacity-60 group-hover:opacity-100" />
                    </div>
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        handleStartResize("calls", e.clientX, colWidths.calls);
                      }}
                      className="absolute right-0 top-0 bottom-0 w-2 cursor-col-resize hover:bg-primary transition-colors"
                      title="Drag to resize column"
                    />
                  </th>

                  {/* Telecaller Remarks Column */}
                  <th
                    className="relative p-3.5 group"
                    style={{ width: colWidths.remarks, minWidth: colWidths.remarks }}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Telecaller Remarks</span>
                    </div>
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        handleStartResize("remarks", e.clientX, colWidths.remarks);
                      }}
                      className="absolute right-0 top-0 bottom-0 w-2 cursor-col-resize hover:bg-primary transition-colors"
                      title="Drag to resize column"
                    />
                  </th>

                  {/* Track Category Column */}
                  <th
                    className="relative p-3.5 group cursor-pointer hover:text-foreground transition-colors"
                    style={{ width: colWidths.track, minWidth: colWidths.track }}
                    onClick={() => handleSort("track")}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Track / Category</span>
                      <ArrowUpDown className="h-3 w-3 opacity-60 group-hover:opacity-100" />
                    </div>
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        handleStartResize("track", e.clientX, colWidths.track);
                      }}
                      className="absolute right-0 top-0 bottom-0 w-2 cursor-col-resize hover:bg-primary transition-colors"
                      title="Drag to resize column"
                    />
                  </th>

                  {/* Action Column */}
                  <th
                    className="relative p-3.5 pr-4 text-right"
                    style={{ width: colWidths.action, minWidth: colWidths.action }}
                  >
                    <span>Action</span>
                    <div
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        handleStartResize("action", e.clientX, colWidths.action);
                      }}
                      className="absolute right-0 top-0 bottom-0 w-2 cursor-col-resize hover:bg-primary transition-colors"
                      title="Drag to resize column"
                    />
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-border/30">
                {sortedLeads.map((lead: SegregationLead) => {
                  const isSelected = selectedLeadIds.includes(lead.id);
                  const isExpanded = expandedLeadIds.includes(lead.id);
                  const latestRemark = lead.all_remarks && lead.all_remarks.length > 0 ? lead.all_remarks[0] : null;

                  return (
                    <Fragment key={lead.id}>
                      <tr
                        className={cn(
                          "group transition-colors hover:bg-secondary/30",
                          isSelected ? "bg-primary/5" : "",
                          isExpanded ? "bg-secondary/20" : ""
                        )}
                      >
                        {/* Checkbox */}
                        <td className="p-3.5 pl-4">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectLead(lead.id)}
                            className="h-4 w-4 rounded-md border-border accent-primary cursor-pointer"
                          />
                        </td>

                        {/* Lead Contact Info */}
                        <td className="p-3.5">
                          <div className="flex items-start gap-2">
                            <button
                              type="button"
                              onClick={() => toggleExpandRow(lead.id)}
                              className="mt-0.5 rounded-md p-0.5 text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer transition-colors"
                              title={isExpanded ? "Collapse row details" : "Expand row details"}
                            >
                              {isExpanded ? (
                                <ChevronDown className="h-3.5 w-3.5 text-primary" />
                              ) : (
                                <ChevronRight className="h-3.5 w-3.5" />
                              )}
                            </button>
                            <div
                              onClick={() => setDetailModalLeadId(lead.id)}
                              className="cursor-pointer group-hover:text-primary transition-colors flex-1"
                            >
                              <div className="font-bold text-foreground text-xs flex items-center gap-1.5">
                                <span>{lead.first_name} {lead.last_name || ""}</span>
                                <Eye className="h-3 w-3 opacity-0 group-hover:opacity-100 transition-opacity text-primary" />
                              </div>
                              <div className="text-[11px] text-muted-foreground">{lead.designation || "Representative"}</div>
                              <div className="text-[11px] text-muted-foreground/80 mt-0.5">
                                {lead.phone && <span className="font-mono">{lead.phone}</span>}
                                {lead.phone && lead.email && <span> • </span>}
                                {lead.email && <span className="truncate">{lead.email}</span>}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* Organization & NABL */}
                        <td className="p-3.5">
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5 font-medium text-foreground/90">
                              <Building2 className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                              <span className="truncate">{lead.organization || "Independent"}</span>
                            </div>
                            {lead.city && (
                              <div className="text-[10px] text-muted-foreground">
                                {lead.city}{lead.state ? `, ${lead.state}` : ""}
                              </div>
                            )}
                            {lead.nabl_code && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-foreground">
                                <Award className="h-2.5 w-2.5" />
                                <span>{lead.nabl_code}</span>
                              </span>
                            )}
                          </div>
                        </td>

                        {/* Pipeline Stage */}
                        <td className="p-3.5">
                          <span className="inline-flex items-center gap-1 rounded-lg border border-border/50 bg-secondary/50 px-2 py-1 text-[11px] font-semibold text-foreground">
                            {lead.current_node_name || "Campaign Lead"}
                          </span>
                        </td>

                        {/* Call History & Count */}
                        <td className="p-3.5">
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 rounded-md border border-border/40 bg-secondary/40 px-1.5 py-0.5 text-[11px] font-mono font-bold text-foreground">
                                <Phone className="h-3 w-3 text-muted-foreground" />
                                <span>{lead.call_count || 0} calls</span>
                              </span>
                            </div>
                            {lead.disposition && (
                              <div className="text-[10px] text-muted-foreground">
                                Last: <span className="font-semibold text-foreground">{lead.disposition}</span>
                              </div>
                            )}
                          </div>
                        </td>

                        {/* Telecaller Remarks */}
                        <td className="p-3.5">
                          {latestRemark ? (
                            <div>
                              <p className={cn("text-[11px] text-foreground/90 leading-tight", !isExpanded && "line-clamp-2")}>
                                &ldquo;{latestRemark.content}&rdquo;
                              </p>
                              <span className="text-[10px] text-muted-foreground mt-0.5 block">
                                By {latestRemark.author}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-muted-foreground/60 italic">No remarks recorded</span>
                          )}
                        </td>

                        {/* Track Category */}
                        <td className="p-3.5">
                          {lead.category ? (
                            <span className="inline-flex items-center rounded-lg border border-border/50 bg-secondary/60 px-2 py-0.5 text-[11px] font-bold text-foreground">
                              {lead.category}
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-foreground">
                              Unclassified
                            </span>
                          )}
                        </td>

                        {/* Action */}
                        <td className="p-3.5 pr-4 text-right">
                          <button
                            type="button"
                            onClick={() => setDetailModalLeadId(lead.id)}
                            className="inline-flex items-center gap-1 rounded-xl border border-border/60 bg-secondary/60 px-2.5 py-1 text-xs font-semibold text-foreground hover:bg-secondary hover:text-primary transition-all cursor-pointer shadow-2xs"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>360° Profile</span>
                          </button>
                        </td>
                      </tr>

                      {/* Expandable Row Detail Drawer */}
                      {isExpanded && (
                        <tr className="bg-secondary/15 border-b border-border/40">
                          <td colSpan={8} className="p-4 pl-12">
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 rounded-xl border border-border/50 bg-card/80 p-3.5 text-xs neu-inset">
                              {/* All Remarks History */}
                              <div className="space-y-1.5 md:col-span-1 border-r border-border/40 pr-3">
                                <span className="font-bold text-foreground text-xs flex items-center gap-1.5">
                                  <MessageSquare className="h-3.5 w-3.5 text-primary" />
                                  <span>Remarks History ({lead.all_remarks?.length || 0})</span>
                                </span>
                                {lead.all_remarks && lead.all_remarks.length > 0 ? (
                                  <div className="max-h-32 overflow-y-auto space-y-1.5 pr-1">
                                    {lead.all_remarks.map((r: { id: number; author: string; content: string; created_at?: string }) => (
                                      <div key={r.id} className="rounded-lg bg-secondary/40 p-2 border border-border/30">
                                        <p className="text-[11px] text-foreground">{r.content}</p>
                                        <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground font-mono">
                                          <span>{r.author}</span>
                                          {r.created_at && <span>{new Date(r.created_at).toLocaleDateString()}</span>}
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                ) : (
                                  <p className="text-[11px] text-muted-foreground italic">No historical remarks yet</p>
                                )}
                              </div>

                              {/* Survey Responses */}
                              <div className="space-y-1.5 md:col-span-1 border-r border-border/40 pr-3">
                                <span className="font-bold text-foreground text-xs flex items-center gap-1.5">
                                  <Award className="h-3.5 w-3.5 text-primary" />
                                  <span>Screening &amp; Survey Data</span>
                                </span>
                                {lead.survey_1 ? (
                                  <div className="space-y-1 text-[11px]">
                                    <div>
                                      <span className="text-muted-foreground">Familiar with Sync: </span>
                                      <strong className="text-foreground">{lead.survey_1.answers?.familiar_with_sync || "N/A"}</strong>
                                    </div>
                                    <div>
                                      <span className="text-muted-foreground">Conclave Interest: </span>
                                      <strong className="text-foreground">{lead.survey_1.answers?.conclave_interest_level || 5}/5</strong>
                                    </div>
                                    <div>
                                      <span className="text-muted-foreground">Equipment: </span>
                                      <span className="text-foreground">
                                        {Array.isArray(lead.survey_1.answers?.equipment_domains)
                                          ? lead.survey_1.answers.equipment_domains.join(", ")
                                          : "None"}
                                      </span>
                                    </div>
                                  </div>
                                ) : (
                                  <p className="text-[11px] text-muted-foreground italic">Survey 1 not yet completed</p>
                                )}
                              </div>

                              {/* Quick Track Assignment Actions */}
                              <div className="space-y-1.5 md:col-span-1 flex flex-col justify-between">
                                <div>
                                  <span className="font-bold text-foreground text-xs flex items-center gap-1.5">
                                    <Tag className="h-3.5 w-3.5 text-primary" />
                                    <span>Set Track Category</span>
                                  </span>
                                  <div className="mt-2 flex flex-wrap gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleClassify(lead.id, "Demand-Side")}
                                      className={cn(
                                        "rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-all cursor-pointer",
                                        lead.category === "Demand-Side"
                                          ? "bg-primary text-primary-foreground font-bold shadow-xs"
                                          : "bg-secondary text-foreground hover:bg-secondary/80 border border-border/60"
                                      )}
                                    >
                                      Demand
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleClassify(lead.id, "Supply-Side")}
                                      className={cn(
                                        "rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-all cursor-pointer",
                                        lead.category === "Supply-Side"
                                          ? "bg-primary text-primary-foreground font-bold shadow-xs"
                                          : "bg-secondary text-foreground hover:bg-secondary/80 border border-border/60"
                                      )}
                                    >
                                      Supply
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleClassify(lead.id, "Both")}
                                      className={cn(
                                        "rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-all cursor-pointer",
                                        lead.category === "Both"
                                          ? "bg-primary text-primary-foreground font-bold shadow-xs"
                                          : "bg-secondary text-foreground hover:bg-secondary/80 border border-border/60"
                                      )}
                                    >
                                      Both
                                    </button>
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => setDetailModalLeadId(lead.id)}
                                  className="mt-3 flex items-center justify-center gap-1.5 rounded-xl bg-primary/10 border border-primary/30 py-1.5 text-xs font-bold text-primary hover:bg-primary hover:text-primary-foreground transition-all cursor-pointer"
                                >
                                  <span>Open Complete 360° Profile</span>
                                  <ArrowRight className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* CARDS VIEW */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {leads.map((lead) => {
            const isSelected = selectedLeadIds.includes(lead.id);
            const isDemand = lead.category === "Demand-Side";
            const isSupply = lead.category === "Supply-Side";
            const isBoth = lead.category === "Both";
            const s1Answers = lead.survey_1?.answers || {};
            const latestRemark = lead.all_remarks && lead.all_remarks.length > 0 ? lead.all_remarks[0] : null;

            return (
              <div
                key={lead.id}
                className={cn(
                  "relative flex flex-col justify-between rounded-2xl border p-4.5 transition-all shadow-xs backdrop-blur-sm neu-flat",
                  isSelected
                    ? "border-primary bg-primary/5 ring-1 ring-primary"
                    : "border-border/50 bg-card/60"
                )}
              >
                {/* Card Header */}
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectLead(lead.id)}
                        className="mt-1 h-4 w-4 rounded-md border-border accent-primary cursor-pointer"
                      />
                      <div
                        onClick={() => setDetailModalLeadId(lead.id)}
                        className="cursor-pointer group"
                      >
                        <h3 className="font-bold text-foreground text-sm tracking-tight group-hover:text-primary transition-colors flex items-center gap-1.5">
                          <span>{lead.first_name} {lead.last_name || ""}</span>
                          <Eye className="h-3 w-3 opacity-0 group-hover:opacity-100 text-primary transition-opacity" />
                        </h3>
                        <p className="text-xs text-muted-foreground">{lead.designation || "Representative"}</p>
                      </div>
                    </div>

                    {lead.category ? (
                      <span className="rounded-full border border-border/50 bg-secondary/60 px-2.5 py-0.5 text-[11px] font-bold text-foreground">
                        {lead.category}
                      </span>
                    ) : (
                      <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-foreground">
                        Unclassified
                      </span>
                    )}
                  </div>

                  {/* Organization & Stage */}
                  <div className="mt-3 space-y-1.5 text-xs text-foreground/80">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <Building2 className="h-3.5 w-3.5 text-primary shrink-0" />
                      <span className="truncate">{lead.organization || "Independent Organization"}</span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>Stage: <strong className="text-foreground">{lead.current_node_name || "Lead"}</strong></span>
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Phone className="h-3 w-3" />
                        {lead.call_count || 0} calls
                      </span>
                    </div>

                    {lead.nabl_code && (
                      <div className="flex items-center gap-1 text-[11px] font-semibold text-foreground">
                        <Award className="h-3.5 w-3.5 shrink-0" />
                        <span>NABL: {lead.nabl_code}</span>
                      </div>
                    )}
                  </div>

                  {/* Remarks Preview */}
                  {latestRemark && (
                    <div className="mt-3 rounded-xl border border-border/40 bg-secondary/30 p-2.5 text-xs space-y-1 neu-flat">
                      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                        <span className="font-semibold text-foreground flex items-center gap-1">
                          <MessageSquare className="h-3 w-3" />
                          Telecaller Remark:
                        </span>
                        <span>{latestRemark.author}</span>
                      </div>
                      <p className="text-[11px] text-foreground/90 italic line-clamp-2">
                        &ldquo;{latestRemark.content}&rdquo;
                      </p>
                    </div>
                  )}

                  {/* Survey 1 Screening Data */}
                  {lead.survey_1 && (
                    <div className="mt-2 rounded-xl border border-border/40 bg-secondary/20 p-2 text-xs">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
                        Survey 1 Submitted
                      </span>
                      {s1Answers.primary_requirement && (
                        <p className="text-[11px] text-foreground/90 mt-0.5 truncate">
                          <strong>Req:</strong> {s1Answers.primary_requirement}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Bottom Controls */}
                <div className="mt-4 pt-3 border-t border-border/40 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                      Track Assignment:
                    </span>
                    <button
                      type="button"
                      onClick={() => setDetailModalLeadId(lead.id)}
                      className="text-[11px] font-semibold text-primary hover:underline flex items-center gap-1"
                    >
                      <span>Full 360° Profile</span>
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5 text-xs">
                    <button
                      type="button"
                      disabled={actionLoadingId === lead.id}
                      onClick={() => handleClassify(lead.id, "Demand-Side")}
                      className={cn(
                        "rounded-xl border py-1.5 font-bold transition-all text-center text-[11px] cursor-pointer",
                        isDemand
                          ? "border-primary bg-primary text-primary-foreground shadow-sm"
                          : "border-border/60 bg-secondary/50 text-foreground hover:bg-card"
                      )}
                    >
                      Demand
                    </button>

                    <button
                      type="button"
                      disabled={actionLoadingId === lead.id}
                      onClick={() => handleClassify(lead.id, "Supply-Side")}
                      className={cn(
                        "rounded-xl border py-1.5 font-bold transition-all text-center text-[11px] cursor-pointer",
                        isSupply
                          ? "border-primary bg-primary text-primary-foreground shadow-sm"
                          : "border-border/60 bg-secondary/50 text-foreground hover:bg-card"
                      )}
                    >
                      Supply
                    </button>

                    <button
                      type="button"
                      disabled={actionLoadingId === lead.id}
                      onClick={() => handleClassify(lead.id, "Both")}
                      className={cn(
                        "rounded-xl border py-1.5 font-bold transition-all text-center text-[11px] cursor-pointer",
                        isBoth
                          ? "border-primary bg-primary text-primary-foreground shadow-sm"
                          : "border-border/60 bg-secondary/50 text-foreground hover:bg-card"
                      )}
                    >
                      Both
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Universal 360-Degree Lead Profile Modal */}
      {detailModalLeadId && (
        <LeadDetailModal
          leadId={detailModalLeadId}
          onClose={() => setDetailModalLeadId(null)}
          onLeadUpdated={fetchLeads}
        />
      )}
    </div>
  );
}
