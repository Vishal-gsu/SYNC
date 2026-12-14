"use client";

import React, { useState } from "react";
import {
  Zap,
  Send,
  Radio,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Server,
  Activity,
  ShieldCheck,
  Sparkles,
  Info,
  Clock,
} from "lucide-react";
import { LoadingInline } from "@/components/ui/LoadingInline";

interface AdminQuickActionsProps {
  onBroadcast: (
    message: string,
    level: string
  ) => Promise<{ status: string; recipients: number }>;
  onRefreshAll: () => Promise<void>;
  loading: boolean;
}

export function AdminQuickActions({
  onBroadcast,
  onRefreshAll,
  loading,
}: AdminQuickActionsProps) {
  const [broadcastMessage, setBroadcastMessage] = useState("");
  const [broadcastLevel, setBroadcastLevel] = useState("info");
  const [broadcasting, setBroadcasting] = useState(false);
  const [broadcastResult, setBroadcastResult] = useState<string | null>(null);

  // Diagnostics state
  const [pingLatency, setPingLatency] = useState<number | null>(null);
  const [pingStatus, setPingStatus] = useState<"idle" | "running" | "healthy" | "error">("idle");
  const [pingMessage, setPingMessage] = useState<string | null>(null);

  const handleBroadcastSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!broadcastMessage.trim()) return;

    setBroadcasting(true);
    setBroadcastResult(null);
    try {
      const res = await onBroadcast(broadcastMessage.trim(), broadcastLevel);
      setBroadcastResult(
        `Success! Broadcast dispatched to ${res.recipients} user notifications and realtime stream.`
      );
      setBroadcastMessage("");
    } catch (err: any) {
      setBroadcastResult(`Broadcast failed: ${err?.message || "Unknown error"}`);
    } finally {
      setBroadcasting(false);
    }
  };

  const runDiagnostics = async () => {
    setPingStatus("running");
    setPingMessage(null);
    const start = performance.now();
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/admin/check`, {
        credentials: "include",
      });
      const end = performance.now();
      const latency = Math.round(end - start);
      setPingLatency(latency);

      if (res.ok) {
        setPingStatus("healthy");
        setPingMessage(`Admin endpoint verified operational (${latency}ms round-trip).`);
      } else {
        setPingStatus("error");
        setPingMessage(`Status ${res.status}: Server responded with error.`);
      }
    } catch (err: any) {
      setPingStatus("error");
      setPingMessage(`Connection error: ${err?.message || "Network timeout"}`);
    }
  };

  return (
    <div className="space-y-8">
      {/* Header */}
      <div>
        <h2 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
          <span>System Quick Actions &amp; Diagnostics</span>
          <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-semibold text-primary">
            <Zap className="h-3 w-3" /> Privileged Tools
          </span>
        </h2>
        <p className="text-sm text-muted-foreground mt-0.5">
          Send realtime broadcast alerts, test infrastructure latency, and trigger system state syncs.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Realtime Broadcast System (7 Cols) */}
        <div className="neu-raised rounded-3xl p-6 sm:p-8 border border-border/40 lg:col-span-7 space-y-6">
          <div className="flex items-center gap-3 pb-4 border-b border-border/40">
            <div className="grid h-11 w-11 place-items-center rounded-2xl bg-primary/10 text-primary">
              <Radio className="h-5 w-5 animate-pulse" />
            </div>
            <div>
              <h3 className="text-base font-bold text-foreground">
                Organization-Wide Broadcast Notice
              </h3>
              <p className="text-xs text-muted-foreground">
                Emits an urgent announcement to all active SSE subscribers and app notification inboxes.
              </p>
            </div>
          </div>

          {broadcastResult && (
            <div
              className={`flex items-start gap-2.5 rounded-2xl p-4 text-xs font-medium border ${
                broadcastResult.startsWith("Success")
                  ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/20"
                  : "bg-destructive/10 text-destructive border-destructive/20"
              }`}
            >
              {broadcastResult.startsWith("Success") ? (
                <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              )}
              <span>{broadcastResult}</span>
            </div>
          )}

          <form onSubmit={handleBroadcastSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-foreground mb-1.5">
                Broadcast Priority Level
              </label>
              <div className="grid grid-cols-4 gap-2">
                {[
                  { id: "info", label: "Info", color: "text-blue-600" },
                  { id: "success", label: "Success", color: "text-emerald-600" },
                  { id: "warning", label: "Warning", color: "text-amber-600" },
                  { id: "critical", label: "Critical", color: "text-destructive" },
                ].map((lvl) => (
                  <button
                    key={lvl.id}
                    type="button"
                    onClick={() => setBroadcastLevel(lvl.id)}
                    className={`rounded-2xl py-2 px-3 text-xs font-semibold capitalize transition-all cursor-pointer ${
                      broadcastLevel === lvl.id
                        ? "neu-inset text-primary ring-2 ring-primary/40 font-bold"
                        : "neu-press text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {lvl.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-foreground mb-1.5">
                Broadcast Message Content
              </label>
              <textarea
                rows={4}
                value={broadcastMessage}
                onChange={(e) => setBroadcastMessage(e.target.value)}
                placeholder="e.g. System scheduled maintenance is planned for 11:00 PM UTC tonight. Please save your tasks."
                className="w-full neu-inset rounded-2xl p-4 text-sm text-foreground bg-transparent focus:outline-none focus:ring-2 focus:ring-primary/40 resize-none"
                required
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-muted-foreground">
                All online users receive this instantaneously.
              </span>
              <button
                type="submit"
                disabled={broadcasting || !broadcastMessage.trim()}
                className="neu-press inline-flex items-center gap-2 rounded-2xl bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground shadow-md hover:scale-[1.02] transition-transform cursor-pointer disabled:opacity-50"
              >
                {broadcasting ? (
                  <>
                    <LoadingInline size="sm" tone="current" className="text-primary-foreground" />
                    Transmitting...
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" />
                    Send Broadcast
                  </>
                )}
              </button>
            </div>
          </form>
        </div>

        {/* Right Column: Diagnostics & System Sync (5 Cols) */}
        <div className="space-y-6 lg:col-span-5">
          {/* Infrastructure Health Card */}
          <div className="neu-raised rounded-3xl p-6 sm:p-7 border border-border/40 space-y-4">
            <div className="flex items-center gap-3 pb-3 border-b border-border/40">
              <div className="grid h-10 w-10 place-items-center rounded-2xl bg-primary/10 text-primary">
                <Server className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-foreground">
                  System Diagnostics
                </h3>
                <p className="text-xs text-muted-foreground">
                  Backend API &amp; Database Probe
                </p>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between neu-inset rounded-2xl p-3">
                <span className="font-medium text-muted-foreground">FastAPI Endpoint</span>
                <span className="font-semibold text-emerald-600 flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5" /> /api/admin/*
                </span>
              </div>

              <div className="flex items-center justify-between neu-inset rounded-2xl p-3">
                <span className="font-medium text-muted-foreground">EventHub SSE Channel</span>
                <span className="font-semibold text-emerald-600 flex items-center gap-1">
                  <Activity className="h-3.5 w-3.5" /> Stream Active
                </span>
              </div>

              {pingLatency !== null && (
                <div className="flex items-center justify-between neu-inset rounded-2xl p-3">
                  <span className="font-medium text-muted-foreground">Measured Latency</span>
                  <span className="font-bold text-primary">
                    {pingLatency} ms
                  </span>
                </div>
              )}
            </div>

            {pingMessage && (
              <p
                className={`text-xs p-2.5 rounded-xl border ${
                  pingStatus === "healthy"
                    ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/20"
                    : "bg-destructive/10 text-destructive border-destructive/20"
                }`}
              >
                {pingMessage}
              </p>
            )}

            <button
              type="button"
              onClick={runDiagnostics}
              disabled={pingStatus === "running"}
              className="w-full neu-press inline-flex items-center justify-center gap-2 rounded-2xl bg-secondary py-3 text-sm font-semibold text-foreground hover:text-primary transition-colors cursor-pointer"
            >
              <Activity
                className={`h-4 w-4 ${
                  pingStatus === "running" ? "animate-spin" : ""
                }`}
              />
              {pingStatus === "running" ? "Testing Connectivity..." : "Run Health Diagnostics Ping"}
            </button>
          </div>

          {/* Full State Sync Card */}
          <div className="neu-raised rounded-3xl p-6 sm:p-7 border border-border/40 space-y-4">
            <div className="flex items-center gap-3 pb-3 border-b border-border/40">
              <div className="grid h-10 w-10 place-items-center rounded-2xl bg-primary/10 text-primary">
                <RefreshCw className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-foreground">
                  Global State Synchronization
                </h3>
                <p className="text-xs text-muted-foreground">
                  Force re-query of all admin datasets
                </p>
              </div>
            </div>

            <p className="text-xs text-muted-foreground">
              Forces an immediate pull from SQLite across tasks, meetings, users, and aggregate KPIs.
            </p>

            <button
              type="button"
              onClick={onRefreshAll}
              disabled={loading}
              className="w-full neu-press inline-flex items-center justify-center gap-2 rounded-2xl bg-secondary py-3 text-sm font-semibold text-foreground hover:text-primary transition-colors cursor-pointer"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              {loading ? "Refreshing..." : "Force Refresh All Datasets"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
