"use client";

import { useEffect, useState } from "react";
import { Award, QrCode, Download, CheckCircle2, UserCheck, ShieldCheck, Building2, Search, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { LoadingScreen } from "@/components/ui/LoadingScreen";

interface RosterItem {
  id: number;
  pass_id: string;
  name: string;
  organization: string;
  designation?: string;
  email?: string;
  phone?: string;
  city?: string;
  state?: string;
  category?: string;
  participation_status: string;
  sponsorship_tier: string;
  matched_partner?: string;
  qr_ready: boolean;
  updated_at?: string;
}

export function ConclaveRosterTable() {
  const [roster, setRoster] = useState<RosterItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [tierFilter, setTierFilter] = useState<string>("all");

  const fetchRoster = async () => {
    setLoading(true);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api"}/confirmation/roster`, {
        credentials: "include",
      });
      if (res.ok) {
        const data = await res.json();
        setRoster(data.roster || []);
      } else {
        toast.error("Failed to load conclave roster");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchRoster();
  }, []);

  const filtered = roster.filter((item) => {
    const matchesTier = tierFilter === "all" || item.sponsorship_tier.toLowerCase() === tierFilter.toLowerCase();
    const matchesSearch =
      !search.trim() ||
      item.name.toLowerCase().includes(search.toLowerCase()) ||
      item.organization.toLowerCase().includes(search.toLowerCase()) ||
      item.pass_id.toLowerCase().includes(search.toLowerCase());
    return matchesTier && matchesSearch;
  });

  const exportCSV = () => {
    const headers = ["Pass ID", "Name", "Organization", "Designation", "Tier", "Status", "Matched Partner", "Email", "Phone"];
    const rows = filtered.map((r) => [
      r.pass_id,
      r.name,
      r.organization,
      r.designation || "",
      r.sponsorship_tier,
      r.participation_status,
      r.matched_partner || "N/A",
      r.email || "",
      r.phone || "",
    ]);

    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((e) => e.map((val) => `"${val}"`).join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `REACH_2026_Confirmed_Roster_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    toast.success("Roster exported to CSV!");
  };

  if (loading) {
    return <LoadingScreen />;
  }

  return (
    <div className="flex flex-col gap-5 w-full">
      {/* Action Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-border/40 bg-card/60 p-4 shadow-sm backdrop-blur-md">
        <div>
          <h2 className="text-base font-bold text-foreground">
            Step 8: REACH 2026 Confirmed Participant &amp; Sponsorship Roster
          </h2>
          <p className="text-xs text-muted-foreground">
            Final delegation passes, sponsorship packages, and confirmed matchmaking partners.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={exportCSV}
            className="flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground shadow-sm hover:opacity-90 transition-all"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export Roster (CSV)</span>
          </button>
          <button
            onClick={fetchRoster}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-border/50 bg-secondary/40 text-muted-foreground hover:bg-secondary hover:text-foreground transition-all"
            title="Refresh roster"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Filter Chips & Search Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative max-w-sm flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            placeholder="Search by Pass ID, Name, or Organization..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full rounded-xl border border-border/50 bg-secondary/30 py-2 pl-9 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {["All", "Platinum", "Gold", "Silver", "Exhibitor", "Delegate"].map((tier) => (
            <button
              key={tier}
              type="button"
              onClick={() => setTierFilter(tier.toLowerCase())}
              className={cn(
                "rounded-lg px-2.5 py-1 text-xs font-semibold transition-all border",
                tierFilter === tier.toLowerCase()
                  ? "bg-primary text-primary-foreground border-primary shadow-xs"
                  : "bg-secondary/40 text-muted-foreground border-border/40 hover:bg-secondary"
              )}
            >
              {tier}
            </button>
          ))}
        </div>
      </div>

      {/* Roster Table */}
      <div className="overflow-hidden rounded-2xl border border-border/50 bg-card/60 shadow-sm backdrop-blur-md">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="border-b border-border/50 bg-secondary/40 text-muted-foreground font-semibold">
              <th className="py-3 px-4">Pass ID</th>
              <th className="py-3 px-4">Delegate / Scientist</th>
              <th className="py-3 px-4">Organization &amp; Location</th>
              <th className="py-3 px-4">Conclave Tier</th>
              <th className="py-3 px-4">1-on-1 Matched Partner</th>
              <th className="py-3 px-4 text-center">QR Pass Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40 text-foreground/90">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-muted-foreground">
                  No confirmed participants found matching the criteria.
                </td>
              </tr>
            ) : (
              filtered.map((item) => {
                const isPlatinum = item.sponsorship_tier === "Platinum";
                const isGold = item.sponsorship_tier === "Gold";
                const isExhibitor = item.sponsorship_tier === "Exhibitor";

                return (
                  <tr key={item.id} className="hover:bg-secondary/30 transition-colors">
                    <td className="py-3 px-4 font-mono font-bold text-primary">{item.pass_id}</td>

                    <td className="py-3 px-4">
                      <div className="font-bold text-foreground text-xs">{item.name}</div>
                      <div className="text-[11px] text-muted-foreground">{item.designation || "Representative"}</div>
                    </td>

                    <td className="py-3 px-4">
                      <div className="font-semibold text-foreground truncate max-w-[220px]">{item.organization}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {[item.city, item.state].filter(Boolean).join(", ")}
                      </div>
                    </td>

                    <td className="py-3 px-4">
                      <span
                        className={cn(
                          "rounded-md px-2.5 py-1 text-[11px] font-bold inline-block",
                          isPlatinum
                            ? "bg-purple-500/20 text-purple-600 dark:text-purple-300 border border-purple-500/30"
                            : isGold
                            ? "bg-amber-500/20 text-foreground border border-amber-500/30"
                            : isExhibitor
                            ? "bg-blue-500/20 text-blue-600 dark:text-blue-300 border border-blue-500/30"
                            : "bg-secondary text-foreground border border-border/50"
                        )}
                      >
                        {item.sponsorship_tier}
                      </span>
                    </td>

                    <td className="py-3 px-4">
                      {item.matched_partner ? (
                        <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-semibold">
                          <Building2 className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate max-w-[180px]">{item.matched_partner}</span>
                        </div>
                      ) : (
                        <span className="text-muted-foreground italic text-[11px]">Direct Conclave Attendee</span>
                      )}
                    </td>

                    <td className="py-3 px-4 text-center">
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                        <QrCode className="h-3 w-3" />
                        <span>Pass Active</span>
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
