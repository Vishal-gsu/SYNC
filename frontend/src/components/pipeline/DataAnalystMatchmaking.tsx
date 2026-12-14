"use client";

import { useEffect, useState } from "react";
import { Network, Building2, Award, ArrowRight, CheckCircle2, Sparkles, MapPin, Zap, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { LoadingScreen } from "@/components/ui/LoadingScreen";

interface FacilityMatch {
  facility_lead_id: number;
  facility_name: string;
  organization: string;
  nabl_code?: string;
  location: string;
  compatibility_score: number;
  overlapping_domains: string[];
}

interface MatchPairItem {
  demand_lead: {
    id: number;
    name: string;
    organization: string;
    designation?: string;
    location: string;
    requested_domains: string[];
    participation_status?: string;
    sponsorship_tier?: string;
  };
  top_matches: FacilityMatch[];
}

interface MatchmakingOverview {
  total_leads: number;
  demand_count: number;
  supply_count: number;
  confirmed_count: number;
  sponsorship_count: number;
  top_equipment_demands: Record<string, number>;
}

interface DataAnalystMatchmakingProps {
  projectId?: number;
}

export function DataAnalystMatchmaking({ projectId }: DataAnalystMatchmakingProps = {}) {
  const [overview, setOverview] = useState<MatchmakingOverview | null>(null);
  const [pairs, setPairs] = useState<MatchPairItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [pairingLoadingId, setPairingLoadingId] = useState<string | null>(null);

  const fetchMatchmakingData = async () => {
    setLoading(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const q = projectId ? `?project_id=${projectId}` : "";
      const [overviewRes, matchesRes] = await Promise.all([
        fetch(`${baseUrl}/matchmaking/overview${q}`, { credentials: "include" }),
        fetch(`${baseUrl}/matchmaking/matches${q}`, { credentials: "include" }),
      ]);

      if (overviewRes.ok) setOverview(await overviewRes.json());
      if (matchesRes.ok) {
        const data = await matchesRes.json();
        setPairs(data.matchmaking_pairs || []);
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to load matchmaking data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMatchmakingData();
  }, [projectId]);

  const handlePair = async (demandId: number, supplyId: number, demandOrg: string, supplyOrg: string) => {
    const pairKey = `${demandId}-${supplyId}`;
    setPairingLoadingId(pairKey);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api"}/matchmaking/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          demand_lead_id: demandId,
          supply_lead_id: supplyId,
          notes: "Paired via Data Analyst Matchmaking Cockpit",
        }),
      });

      if (res.ok) {
        toast.success(`Match Confirmed! Paired ${demandOrg} with ${supplyOrg}`);
        // Remove the paired demand lead from the active recommendations
        setPairs((prev) => prev.filter((p) => p.demand_lead.id !== demandId));
      } else {
        toast.error("Matchmaking pairing failed");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error");
    } finally {
      setPairingLoadingId(null);
    }
  };

  if (loading) {
    return <LoadingScreen />;
  }

  return (
    <div className="flex flex-col gap-5 w-full">
      {/* Overview Metric Cards */}
      {overview && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl border border-blue-500/30 bg-blue-500/10 p-4 shadow-sm">
            <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">Demand-Side Pipeline</span>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-extrabold text-foreground">{overview.demand_count}</span>
              <span className="text-[11px] text-muted-foreground">Industries</span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5">Seeking scientific equipment testing</p>
          </div>

          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 shadow-sm">
            <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">Supply-Side Facilities</span>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-extrabold text-foreground">{overview.supply_count}</span>
              <span className="text-[11px] text-muted-foreground">Labs</span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5">NABL &amp; Institutional facilities</p>
          </div>

          <div className="rounded-2xl border border-purple-500/30 bg-purple-500/10 p-4 shadow-sm">
            <span className="text-xs font-semibold text-purple-600 dark:text-purple-400">Confirmed Attendees</span>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-extrabold text-foreground">{overview.confirmed_count}</span>
              <span className="text-[11px] text-muted-foreground">Passes Ready</span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5">Step 8 finalized roster</p>
          </div>

          <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 shadow-sm">
            <span className="text-xs font-semibold text-foreground">Sponsorship Prospects</span>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-extrabold text-foreground">{overview.sponsorship_count}</span>
              <span className="text-[11px] text-muted-foreground">High-Tier</span>
            </div>
            <p className="text-[11px] text-muted-foreground mt-0.5">Platinum / Gold / Exhibitor</p>
          </div>
        </div>
      )}

      {/* Equipment Demand Spectrum Pills */}
      {overview?.top_equipment_demands && (
        <div className="rounded-2xl border border-border/40 bg-card/60 p-4 backdrop-blur-md">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              National Equipment Demand Spectrum (From Survey 1 &amp; 2)
            </span>
            <span className="text-xs text-primary font-semibold">Live Feasibility Index</span>
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            {Object.entries(overview.top_equipment_demands).map(([dom, cnt]) => (
              <span
                key={dom}
                className="flex items-center gap-1.5 rounded-xl border border-primary/20 bg-primary/5 px-3 py-1 text-xs font-semibold text-foreground"
              >
                <span>{dom}</span>
                <span className="rounded-full bg-primary/20 px-1.5 py-0.2 font-mono text-[11px] text-primary">
                  {cnt}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Active Matchmaking Pairs Grid */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-foreground">Recommended 1-on-1 Conclave Matchmaking Pairs</h2>
            <p className="text-xs text-muted-foreground">
              Pairs calculated using equipment domain overlap, NABL accreditation score, and geographical proximity.
            </p>
          </div>
          <button
            onClick={fetchMatchmakingData}
            className="flex items-center gap-1.5 rounded-xl border border-border/50 bg-secondary/40 px-3 py-1.5 text-xs font-semibold hover:bg-secondary transition-all"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Recalculate Matches</span>
          </button>
        </div>

        {pairs.length === 0 ? (
          <div className="flex h-56 flex-col items-center justify-center rounded-2xl border border-dashed border-border/60 text-center">
            <Network className="h-8 w-8 text-muted-foreground" />
            <p className="mt-2 text-sm font-semibold text-foreground">All Current Demand Leads Paired!</p>
            <p className="text-xs text-muted-foreground">New recommendations will populate as more Survey 2 submissions arrive.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {pairs.map((item) => {
              const d = item.demand_lead;
              return (
                <div
                  key={d.id}
                  className="rounded-2xl border border-border/50 bg-card/70 p-5 shadow-sm backdrop-blur-md"
                >
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
                    {/* Left: Industrial Demand Lead (5 cols) */}
                    <div className="lg:col-span-4 rounded-xl border border-blue-500/20 bg-blue-500/5 p-4 space-y-2">
                      <div className="flex items-start justify-between">
                        <div>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400">
                            Demand: Industrial R&amp;D
                          </span>
                          <h3 className="font-bold text-foreground text-sm">{d.name}</h3>
                          <p className="text-xs text-muted-foreground">{d.designation}</p>
                        </div>
                        {d.sponsorship_tier && (
                          <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-foreground border border-amber-500/30">
                            {d.sponsorship_tier}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground/90">
                        <Building2 className="h-3.5 w-3.5 text-blue-500 shrink-0" />
                        <span className="truncate">{d.organization}</span>
                      </div>

                      {d.location && (
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          <MapPin className="h-3.5 w-3.5 shrink-0" />
                          <span>{d.location}</span>
                        </div>
                      )}

                      <div className="pt-2 border-t border-border/40">
                        <span className="text-[11px] text-muted-foreground block mb-1">Testing Demanded:</span>
                        <div className="flex flex-wrap gap-1">
                          {d.requested_domains.map((dom) => (
                            <span key={dom} className="rounded-md bg-blue-500/10 px-2 py-0.5 text-[10px] font-semibold text-blue-600 dark:text-blue-300">
                              {dom}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Middle Match Arrow */}
                    <div className="lg:col-span-1 flex flex-col items-center justify-center text-muted-foreground">
                      <div className="hidden lg:flex h-10 w-10 items-center justify-center rounded-full bg-secondary/80 border border-border/50 text-primary shadow-xs">
                        <ArrowRight className="h-5 w-5" />
                      </div>
                      <span className="text-[10px] font-bold uppercase mt-1 tracking-wider text-muted-foreground">Matches</span>
                    </div>

                    {/* Right: Top Compatible Supply Facilities (7 cols) */}
                    <div className="lg:col-span-7 space-y-2">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 block mb-1">
                        Top Compatible Scientific Testing Facilities:
                      </span>

                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2.5">
                        {item.top_matches.map((match) => {
                          const isPairing = pairingLoadingId === `${d.id}-${match.facility_lead_id}`;
                          return (
                            <div
                              key={match.facility_lead_id}
                              className="flex flex-col justify-between rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-3 text-xs space-y-2"
                            >
                              <div>
                                <div className="flex items-center justify-between">
                                  <span className="font-mono text-xs font-extrabold text-emerald-600 dark:text-emerald-400">
                                    {match.compatibility_score}% Match
                                  </span>
                                  {match.nabl_code && (
                                    <span className="rounded-md bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.2 text-[9px] font-bold text-foreground">
                                      NABL
                                    </span>
                                  )}
                                </div>

                                <h4 className="font-bold text-foreground text-xs mt-1 truncate" title={match.organization}>
                                  {match.organization}
                                </h4>
                                <p className="text-[11px] text-muted-foreground truncate">{match.location || "National Lab"}</p>

                                <div className="mt-2 flex flex-wrap gap-1">
                                  {match.overlapping_domains.map((dom) => (
                                    <span key={dom} className="rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-medium text-emerald-700 dark:text-emerald-300">
                                      {dom}
                                    </span>
                                  ))}
                                </div>
                              </div>

                              <button
                                type="button"
                                disabled={isPairing}
                                onClick={() => handlePair(d.id, match.facility_lead_id, d.organization, match.organization)}
                                className="mt-2 flex w-full items-center justify-center gap-1 rounded-lg bg-primary py-1.5 text-[11px] font-bold text-primary-foreground shadow-sm hover:opacity-90 active:scale-95 disabled:opacity-50 transition-all cursor-pointer"
                              >
                                <Zap className="h-3 w-3" />
                                <span>{isPairing ? "Pairing..." : "Confirm Pair"}</span>
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
