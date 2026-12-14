"use client";

import React from "react";
import {
  Users,
  Calendar,
  AlertCircle,
  CheckSquare,
  Activity,
  ArrowUpRight,
  ShieldCheck,
  Zap,
  RefreshCw,
  Clock,
  Layers,
  Sparkles,
} from "lucide-react";
import { AdminStats, AdminTab } from "./types";

interface AdminOverviewProps {
  stats: AdminStats | null;
  loading: boolean;
  tasksCount: number;
  meetingsCount: number;
  usersCount: number;
  onSelectTab: (tab: AdminTab) => void;
  onRefresh: () => void;
}

export function AdminOverview({
  stats,
  loading,
  tasksCount,
  meetingsCount,
  usersCount,
  onSelectTab,
  onRefresh,
}: AdminOverviewProps) {
  const totalUsers = stats?.total_users ?? usersCount;
  const totalMeetings = stats?.total_meetings ?? meetingsCount;
  const pendingApprovals = stats?.pending_approvals ?? 0;
  const totalTasks = stats?.total_tasks ?? tasksCount;
  const completedTasks = stats?.completed_tasks ?? 0;
  const completionRate =
    totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
  const systemHealth = stats?.system_health || "operational";

  return (
    <div className="space-y-8">
      {/* Header controls & sync */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <span>Executive System Overview</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-600">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live Sync
            </span>
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Key operational indicators, cross-module statistics, and health metrics.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="neu-press inline-flex items-center gap-2 rounded-2xl bg-secondary px-4 py-2.5 text-sm font-medium text-foreground hover:text-primary transition-colors cursor-pointer"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh Metrics</span>
        </button>
      </div>

      {/* Metrics Cards Grid */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {/* Total Users Card */}
        <div
          onClick={() => onSelectTab("users")}
          className="neu-raised neu-lift flex flex-col justify-between rounded-3xl p-5 sm:p-6 cursor-pointer border border-border/40 group"
        >
          <div className="flex items-center justify-between">
            <div className="grid h-11 w-11 place-items-center rounded-2xl neu-inset text-primary">
              <Users className="h-5 w-5" />
            </div>
            <span className="text-xs font-semibold text-muted-foreground group-hover:text-primary transition-colors flex items-center gap-0.5">
              View Users <ArrowUpRight className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-4">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Total Users
            </p>
            <p className="mt-1 text-3xl font-bold tracking-tight text-foreground">
              {loading ? "..." : totalUsers}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Registered internal members
            </p>
          </div>
        </div>

        {/* Total Meetings Card */}
        <div
          onClick={() => onSelectTab("meetings")}
          className="neu-raised neu-lift flex flex-col justify-between rounded-3xl p-5 sm:p-6 cursor-pointer border border-border/40 group"
        >
          <div className="flex items-center justify-between">
            <div className="grid h-11 w-11 place-items-center rounded-2xl neu-inset text-primary">
              <Calendar className="h-5 w-5" />
            </div>
            <span className="text-xs font-semibold text-muted-foreground group-hover:text-primary transition-colors flex items-center gap-0.5">
              Manage <ArrowUpRight className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-4">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Total Meetings
            </p>
            <p className="mt-1 text-3xl font-bold tracking-tight text-foreground">
              {loading ? "..." : totalMeetings}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Scheduled &amp; review sessions
            </p>
          </div>
        </div>

        {/* Pending VIP Approvals Card */}
        <div
          onClick={() => onSelectTab("meetings")}
          className="neu-raised neu-lift flex flex-col justify-between rounded-3xl p-5 sm:p-6 cursor-pointer border border-amber-500/30 group"
        >
          <div className="flex items-center justify-between">
            <div className="grid h-11 w-11 place-items-center rounded-2xl neu-inset text-amber-600">
              <AlertCircle className="h-5 w-5" />
            </div>
            <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-bold text-amber-600">
              Action Required
            </span>
          </div>
          <div className="mt-4">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              VIP Approvals Pending
            </p>
            <p className="mt-1 text-3xl font-bold tracking-tight text-amber-600">
              {loading ? "..." : pendingApprovals}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Awaiting sponsor sign-off
            </p>
          </div>
        </div>

        {/* Total Tasks Card */}
        <div
          onClick={() => onSelectTab("tasks")}
          className="neu-raised neu-lift flex flex-col justify-between rounded-3xl p-5 sm:p-6 cursor-pointer border border-border/40 group"
        >
          <div className="flex items-center justify-between">
            <div className="grid h-11 w-11 place-items-center rounded-2xl neu-inset text-primary">
              <CheckSquare className="h-5 w-5" />
            </div>
            <span className="text-xs font-semibold text-muted-foreground group-hover:text-primary transition-colors flex items-center gap-0.5">
              Tasks Hub <ArrowUpRight className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-4">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Total Tasks
            </p>
            <p className="mt-1 text-3xl font-bold tracking-tight text-foreground">
              {loading ? "..." : totalTasks}
            </p>
            <div className="mt-2 flex items-center gap-2">
              <div className="h-1.5 flex-1 rounded-full neu-inset overflow-hidden">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-500"
                  style={{ width: `${Math.min(100, completionRate)}%` }}
                />
              </div>
              <span className="text-xs font-semibold text-primary">
                {completionRate}%
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {completedTasks} completed
            </p>
          </div>
        </div>

        {/* System Health Card */}
        <div className="neu-raised flex flex-col justify-between rounded-3xl p-5 sm:p-6 border border-emerald-500/30">
          <div className="flex items-center justify-between">
            <div className="grid h-11 w-11 place-items-center rounded-2xl neu-inset text-emerald-600">
              <Activity className="h-5 w-5" />
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-bold text-emerald-600">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Healthy
            </span>
          </div>
          <div className="mt-4">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              System Health
            </p>
            <p className="mt-1 text-2xl font-bold tracking-tight capitalize text-emerald-600">
              {systemHealth}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              EventHub &amp; DB operational
            </p>
          </div>
        </div>
      </div>

      {/* Deep Analytics & Architecture Overview */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left 2 Cols: Task Execution Velocity & Health breakdown */}
        <div className="neu-raised rounded-3xl p-6 sm:p-8 lg:col-span-2 border border-border/40">
          <div className="flex items-center justify-between pb-4 border-b border-border/40">
            <div className="flex items-center gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-2xl bg-primary/10 text-primary">
                <Layers className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-foreground">
                  Task Execution &amp; Resource Allocation
                </h3>
                <p className="text-xs text-muted-foreground">
                  Combined metrics across Attendee Tasks and Project Workstreams
                </p>
              </div>
            </div>
            <span className="neu-inset px-3 py-1 rounded-full text-xs font-semibold text-primary">
              {totalTasks} Active Items
            </span>
          </div>

          <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="neu-inset rounded-2xl p-4">
              <p className="text-xs font-medium text-muted-foreground">Completed Tasks</p>
              <p className="text-2xl font-bold text-emerald-600 mt-1">{completedTasks}</p>
              <p className="text-xs text-muted-foreground mt-1">Verified deliverables</p>
            </div>
            <div className="neu-inset rounded-2xl p-4">
              <p className="text-xs font-medium text-muted-foreground">In Progress / Todo</p>
              <p className="text-2xl font-bold text-primary mt-1">
                {Math.max(0, totalTasks - completedTasks)}
              </p>
              <p className="text-xs text-muted-foreground mt-1">Assigned &amp; open</p>
            </div>
            <div className="neu-inset rounded-2xl p-4">
              <p className="text-xs font-medium text-muted-foreground">VIP Approvals</p>
              <p className="text-2xl font-bold text-amber-600 mt-1">{pendingApprovals}</p>
              <p className="text-xs text-muted-foreground mt-1">Meetings pending</p>
            </div>
          </div>

          <div className="mt-6 space-y-3">
            <div>
              <div className="flex justify-between text-xs font-semibold text-foreground mb-1.5">
                <span>Overall Completion Progress</span>
                <span className="text-primary">{completionRate}%</span>
              </div>
              <div className="h-3 w-full rounded-full neu-inset overflow-hidden p-0.5">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-primary to-emerald-500 transition-all duration-700"
                  style={{ width: `${Math.min(100, completionRate)}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right Col: Admin Controls & Direct Actions */}
        <div className="neu-raised rounded-3xl p-6 sm:p-8 flex flex-col justify-between border border-border/40">
          <div>
            <div className="flex items-center gap-3 pb-4 border-b border-border/40">
              <div className="grid h-10 w-10 place-items-center rounded-2xl bg-primary/10 text-primary">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-foreground">
                  Administrative Center
                </h3>
                <p className="text-xs text-muted-foreground">
                  Privileged system controls
                </p>
              </div>
            </div>

            <div className="mt-5 space-y-3">
              <button
                type="button"
                onClick={() => onSelectTab("tasks")}
                className="w-full neu-press flex items-center justify-between rounded-2xl bg-secondary/70 p-3.5 text-left text-sm font-medium text-foreground hover:text-primary transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <CheckSquare className="h-4 w-4 text-primary" />
                  <span>Manage Unified Tasks</span>
                </div>
                <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
              </button>

              <button
                type="button"
                onClick={() => onSelectTab("meetings")}
                className="w-full neu-press flex items-center justify-between rounded-2xl bg-secondary/70 p-3.5 text-left text-sm font-medium text-foreground hover:text-primary transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <Calendar className="h-4 w-4 text-primary" />
                  <span>Review All Meetings</span>
                </div>
                <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
              </button>

              <button
                type="button"
                onClick={() => onSelectTab("users")}
                className="w-full neu-press flex items-center justify-between rounded-2xl bg-secondary/70 p-3.5 text-left text-sm font-medium text-foreground hover:text-primary transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <Users className="h-4 w-4 text-primary" />
                  <span>Inspect User Directory</span>
                </div>
                <ArrowUpRight className="h-4 w-4 text-muted-foreground" />
              </button>

              <button
                type="button"
                onClick={() => onSelectTab("actions")}
                className="w-full neu-press flex items-center justify-between rounded-2xl bg-primary text-primary-foreground p-3.5 text-left text-sm font-semibold transition-all cursor-pointer hover:scale-[1.02]"
              >
                <div className="flex items-center gap-2.5">
                  <Zap className="h-4 w-4" />
                  <span>Broadcast System Notice</span>
                </div>
                <ArrowUpRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="mt-6 rounded-2xl neu-inset p-3 text-xs text-muted-foreground flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary shrink-0" />
            <span>Admin actions propagate instantly via SSE event stream.</span>
          </div>
        </div>
      </div>
    </div>
  );
}
