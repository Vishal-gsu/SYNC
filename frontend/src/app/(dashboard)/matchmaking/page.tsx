"use client";

import { useState } from "react";
import { DataAnalystMatchmaking } from "@/components/pipeline/DataAnalystMatchmaking";
import { ConclaveRosterTable } from "@/components/pipeline/ConclaveRosterTable";
import { Network, Award, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

export default function MatchmakingPage() {
  const [activeTab, setActiveTab] = useState<"matchmaking" | "roster">("matchmaking");

  return (
    <div className="w-full min-h-[85vh] pt-4 px-4 max-w-[1900px] mx-auto pb-16">
      {/* Top Header & Tab Switcher */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between mb-5 border-b border-border/40 pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            <span>REACH 2026: Conclave Matchmaking &amp; Final Roster</span>
          </h1>
          <p className="text-xs text-muted-foreground">
            Step 7 Data Analyst Synthesis &amp; Step 8 Confirmed Conclave Participation Passes
          </p>
        </div>

        {/* Tab Buttons */}
        <div className="flex rounded-2xl bg-secondary/60 p-1 text-xs border border-border/40">
          <button
            onClick={() => setActiveTab("matchmaking")}
            className={cn(
              "flex items-center gap-1.5 rounded-xl px-4 py-2 font-semibold transition-all",
              activeTab === "matchmaking"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Network className="h-3.5 w-3.5" />
            <span>1. Equipment Matchmaking (Step 7)</span>
          </button>
          <button
            onClick={() => setActiveTab("roster")}
            className={cn(
              "flex items-center gap-1.5 rounded-xl px-4 py-2 font-semibold transition-all",
              activeTab === "roster"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            <Award className="h-3.5 w-3.5" />
            <span>2. Confirmed Roster &amp; Passes (Step 8)</span>
          </button>
        </div>
      </div>

      {/* Render Active View */}
      {activeTab === "matchmaking" ? <DataAnalystMatchmaking /> : <ConclaveRosterTable />}
    </div>
  );
}
