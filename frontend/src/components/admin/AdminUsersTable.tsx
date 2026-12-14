"use client";

import React, { useEffect, useState } from "react";
import {
  Users,
  Search,
  Filter,
  Shield,
  Sparkles,
  UserCheck,
  Calendar,
  Clock,
  RefreshCw,
  Mail,
} from "lucide-react";
import { toast } from "sonner";
import { AdminUser } from "./types";
import type { AdminUserOverview } from "./types";
import { AdminUserDossier } from "./AdminUserDossier";

interface AdminUsersTableProps {
  users: AdminUser[];
  loading: boolean;
  onRefresh: () => void;
}

export function AdminUsersTable({
  users,
  loading,
  onRefresh,
}: AdminUsersTableProps) {
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [overview, setOverview] = useState<AdminUserOverview | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [orgRoles, setOrgRoles] = useState<{ id: number; name: string }[]>([]);

  useEffect(() => {
    fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/admin/org-roles`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => setOrgRoles(Array.isArray(data) ? data : []))
      .catch(() => setOrgRoles([]));
  }, []);

  const filteredUsers = users.filter((u) => {
    const q = search.toLowerCase().trim();
    const matchesSearch =
      !q ||
      (u.name && u.name.toLowerCase().includes(q)) ||
      (u.email && u.email.toLowerCase().includes(q)) ||
      (u.role && u.role.toLowerCase().includes(q));

    const matchesRole =
      roleFilter === "all" ||
      (u.role && u.role.toLowerCase() === roleFilter.toLowerCase());

    return matchesSearch && matchesRole;
  });

  const getRoleBadge = (role: string) => {
    const r = (role || "Standard").toLowerCase();
    if (r === "admin") {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/15 px-2.5 py-0.5 text-xs font-bold text-purple-600 border border-purple-500/20">
          <Shield className="h-3 w-3" /> {role}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-500/15 px-2.5 py-0.5 text-xs font-medium text-slate-600 border border-slate-500/20">
        <UserCheck className="h-3 w-3" /> {role || "Standard"}
      </span>
    );
  };

  const assignTitle = async (email: string, orgRoleId: number) => {
    const res = await fetch(
      `${process.env.NEXT_PUBLIC_API_BASE_URL}/admin/users/${encodeURIComponent(email)}/org-role`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ org_role_id: orgRoleId }),
      },
    );
    if (!res.ok) {
      toast.error("Could not reassign title");
      return;
    }
    toast.success("Title updated");
    onRefresh();
  };

  const openDossier = async (email: string) => {
    setOverviewLoading(true);
    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_BASE_URL}/admin/users/overview?email=${encodeURIComponent(email)}`,
        { credentials: "include" },
      );
      if (!res.ok) throw new Error("Failed to load user overview");
      setOverview(await res.json());
    } catch {
      toast.error("Could not load this user's export dossier.");
    } finally {
      setOverviewLoading(false);
    }
  };

  if (overview) {
    return <AdminUserDossier overview={overview} onClose={() => setOverview(null)} />;
  }

  const adminCount = users.filter((u) => (u.role || "").toLowerCase() === "admin").length;
  const vipCount = users.filter((u) => (u.role || "").toLowerCase() === "vip").length;
  const standardCount = users.filter((u) => (u.role || "standard").toLowerCase() === "standard").length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <span>User &amp; Role Directory</span>
            <span className="neu-inset px-2.5 py-0.5 rounded-full text-xs font-semibold text-primary">
              {filteredUsers.length} of {users.length}
            </span>
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            Audit accounts, then open a user for an export-ready table of their tasks and meetings.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="neu-press inline-flex items-center gap-2 rounded-2xl bg-secondary px-4 py-2.5 text-sm font-medium text-foreground hover:text-primary transition-colors cursor-pointer"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          <span>Refresh Directory</span>
        </button>
      </div>

      {/* Role Summary Badges */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="neu-raised rounded-2xl p-4 border border-border/40 flex items-center justify-between">
          <div>
            <p className="text-xs text-muted-foreground font-medium">Standard Members</p>
            <p className="text-2xl font-bold text-foreground mt-0.5">{standardCount}</p>
          </div>
          <div className="grid h-10 w-10 place-items-center rounded-xl neu-inset text-muted-foreground">
            <UserCheck className="h-5 w-5" />
          </div>
        </div>

        <div className="neu-raised rounded-2xl p-4 border border-amber-500/30 flex items-center justify-between">
          <div>
            <p className="text-xs text-amber-600 font-medium">VIP Tier Sponsors</p>
            <p className="text-2xl font-bold text-amber-600 mt-0.5">{vipCount}</p>
          </div>
          <div className="grid h-10 w-10 place-items-center rounded-xl neu-inset text-amber-600">
            <Sparkles className="h-5 w-5" />
          </div>
        </div>

        <div className="neu-raised rounded-2xl p-4 border border-purple-500/30 flex items-center justify-between">
          <div>
            <p className="text-xs text-purple-600 font-medium">System Administrators</p>
            <p className="text-2xl font-bold text-purple-600 mt-0.5">{adminCount}</p>
          </div>
          <div className="grid h-10 w-10 place-items-center rounded-xl neu-inset text-purple-600">
            <Shield className="h-5 w-5" />
          </div>
        </div>
      </div>

      {/* Search and Filters */}
      <div className="neu-raised rounded-3xl p-4 sm:p-5 border border-border/40">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          {/* Search bar */}
          <div className="neu-inset flex items-center gap-2.5 rounded-2xl px-4 py-2.5 md:col-span-8">
            <Search className="h-4 w-4 text-muted-foreground shrink-0" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by user name, email, or role..."
              className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                Clear
              </button>
            )}
          </div>

          {/* Role Filter */}
          <div className="md:col-span-4">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="w-full neu-inset rounded-2xl px-3.5 py-2.5 text-sm text-foreground bg-transparent focus:outline-none cursor-pointer"
            >
              <option value="all" className="bg-card text-foreground">All User Roles</option>
              <option value="admin" className="bg-card text-foreground">Administrators Only</option>
              <option value="vip" className="bg-card text-foreground">VIP Sponsors Only</option>
              <option value="standard" className="bg-card text-foreground">Standard Members</option>
            </select>
          </div>
        </div>
      </div>

      {/* Users Table */}
      <div className="neu-raised rounded-3xl overflow-hidden border border-border/40">
        <div className="overflow-x-auto min-w-[700px]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border/60 bg-secondary/50 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <tr>
                <th className="py-4 pl-6 pr-3">User &amp; Profile</th>
                <th className="px-3 py-4">Assigned Role</th>
                <th className="px-3 py-4">Created Date</th>
                <th className="px-3 py-4">Last Activity</th>
                <th className="py-4 pl-3 pr-6 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/40">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-12 text-center text-muted-foreground">
                    <Users className="h-10 w-10 mx-auto text-muted-foreground/50 mb-2" />
                    <p className="font-medium text-foreground">No users found</p>
                    <p className="text-xs mt-1">Try modifying the search filter query.</p>
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => (
                  <tr
                    key={u.email}
                    className="hover:bg-secondary/30 transition-colors cursor-pointer"
                    onClick={() => openDossier(u.email)}
                  >
                    {/* User Profile */}
                    <td className="py-4 pl-6 pr-3">
                      <div className="flex items-center gap-3">
                        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-primary/10 font-bold text-primary text-sm">
                          {u.name
                            ? u.name.slice(0, 2).toUpperCase()
                            : u.email.slice(0, 2).toUpperCase()}
                        </div>
                        <div>
                          <p className="font-semibold text-foreground">
                            {u.name || "Member"}
                          </p>
                          <span className="flex items-center gap-1 text-xs text-muted-foreground">
                            <Mail className="h-3 w-3" />
                            {u.email}
                          </span>
                        </div>
                      </div>
                    </td>

                    {/* Role */}
                    <td className="px-3 py-4 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <div className="space-y-1">
                        {getRoleBadge(u.orgRole || u.role)}
                        {orgRoles.length > 0 && (
                          <select
                            value={String(u.orgRoleId || "")}
                            onChange={(e) => assignTitle(u.email, Number(e.target.value))}
                            className="neu-inset w-full rounded-lg px-2 py-1 text-xs bg-transparent"
                          >
                            <option value="">Assign title</option>
                            {orgRoles.map((role) => (
                              <option key={role.id} value={role.id}>
                                {role.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </td>

                    {/* Created Date */}
                    <td className="px-3 py-4 whitespace-nowrap text-xs text-muted-foreground">
                      {u.created_at ? (
                        <span className="flex items-center gap-1 text-foreground">
                          <Calendar className="h-3.5 w-3.5 text-muted-foreground" />
                          {new Date(u.created_at).toLocaleDateString()}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>

                    {/* Last Login */}
                    <td className="px-3 py-4 whitespace-nowrap text-xs text-muted-foreground">
                      {u.last_login ? (
                        <span className="flex items-center gap-1 text-foreground">
                          <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                          {new Date(u.last_login).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>

                    {/* Status */}
                    <td className="py-4 pl-3 pr-6 text-right whitespace-nowrap">
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-600">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        {overviewLoading ? "Loading…" : "View dossier"}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
