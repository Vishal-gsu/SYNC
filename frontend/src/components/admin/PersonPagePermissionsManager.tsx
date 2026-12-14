"use client";

import { useEffect, useState } from "react";
import { Shield, Users, Search, Check, CheckCircle2, Lock, Sparkles, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { LoadingScreen } from "@/components/ui/LoadingScreen";

interface UserPermissionItem {
  email: string;
  name: string;
  role?: string;
  allowed_pipeline_pages: string[];
}

interface PageCatalogItem {
  key: string;
  name: string;
  description: string;
}

export function PersonPagePermissionsManager() {
  const [users, setUsers] = useState<UserPermissionItem[]>([]);
  const [catalog, setCatalog] = useState<PageCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [savingEmail, setSavingEmail] = useState<string | null>(null);

  const fetchPermissions = async () => {
    setLoading(true);
    try {
      const [usersRes, catalogRes] = await Promise.all([
        fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api"}/admin/user-page-permissions`, { credentials: "include" }),
        fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api"}/admin/pipeline-pages`, { credentials: "include" }),
      ]);

      if (usersRes.ok) setUsers(await usersRes.json());
      if (catalogRes.ok) setCatalog(await catalogRes.json());
    } catch (err) {
      console.error(err);
      toast.error("Failed to load permissions");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchPermissions();
  }, []);

  const handleTogglePage = async (userEmail: string, pageKey: string) => {
    const targetUser = users.find((u) => u.email === userEmail);
    if (!targetUser) return;

    const currentPages = targetUser.allowed_pipeline_pages || [];
    const newPages = currentPages.includes(pageKey)
      ? currentPages.filter((k) => k !== pageKey)
      : [...currentPages, pageKey];

    // Optimistic UI update
    setUsers((prev) =>
      prev.map((u) => (u.email === userEmail ? { ...u, allowed_pipeline_pages: newPages } : u))
    );

    setSavingEmail(userEmail);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api"}/admin/user-page-permissions`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          user_email: userEmail,
          page_keys: newPages,
        }),
      });

      if (res.ok) {
        toast.success(`Updated access for ${userEmail}`);
      } else {
        toast.error("Failed to update permission");
        fetchPermissions(); // revert
      }
    } catch {
      toast.error("Network error");
      fetchPermissions();
    } finally {
      setSavingEmail(null);
    }
  };

  const applyPreset = async (userEmail: string, presetPages: string[], presetTitle: string) => {
    setSavingEmail(userEmail);
    // Optimistic update
    setUsers((prev) =>
      prev.map((u) => (u.email === userEmail ? { ...u, allowed_pipeline_pages: presetPages } : u))
    );

    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api"}/admin/user-page-permissions`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          user_email: userEmail,
          page_keys: presetPages,
        }),
      });

      if (res.ok) {
        toast.success(`Assigned ${presetTitle} role to ${userEmail}`);
      } else {
        toast.error("Failed to apply preset");
        fetchPermissions();
      }
    } catch {
      toast.error("Network error");
      fetchPermissions();
    } finally {
      setSavingEmail(null);
    }
  };

  const filteredUsers = users.filter(
    (u) =>
      !search.trim() ||
      u.email.toLowerCase().includes(search.toLowerCase()) ||
      u.name.toLowerCase().includes(search.toLowerCase())
  );

  if (loading) {
    return <LoadingScreen />;
  }

  return (
    <div className="space-y-5">
      {/* Header Description */}
      <div className="rounded-2xl border border-border/50 bg-card/60 p-5 shadow-sm backdrop-blur-md flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-bold text-foreground flex items-center gap-2">
            <Shield className="h-4 w-4 text-primary" />
            <span>Person-Level Pipeline Page Access Control</span>
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Selectively grant or restrict specific conclave workflow views to individual user accounts.
          </p>
        </div>

        <button
          onClick={fetchPermissions}
          className="flex items-center gap-1.5 rounded-xl border border-border/50 bg-secondary/40 px-3 py-1.5 text-xs font-semibold hover:bg-secondary transition-all"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Search Input */}
      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <input
          type="text"
          placeholder="Search team member by name or email..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full rounded-xl border border-border/50 bg-secondary/30 py-2 pl-9 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
        />
      </div>

      {/* Users Permissions Table */}
      <div className="overflow-hidden rounded-2xl border border-border/50 bg-card/60 shadow-sm backdrop-blur-md">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="border-b border-border/50 bg-secondary/40 text-muted-foreground font-semibold">
              <th className="py-3 px-4">User Details</th>
              <th className="py-3 px-4">Quick Presets</th>
              <th className="py-3 px-4 text-center">📞 Calling Cockpit</th>
              <th className="py-3 px-4 text-center">📋 Ops Segregation</th>
              <th className="py-3 px-4 text-center">📊 Matchmaking &amp; Passes</th>
              <th className="py-3 px-4 text-center">🌐 Master Funnel</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40 text-foreground/90">
            {filteredUsers.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-muted-foreground">
                  No users found matching your search.
                </td>
              </tr>
            ) : (
              filteredUsers.map((u) => {
                const isSaving = savingEmail === u.email;
                const allowed = u.allowed_pipeline_pages || [];

                return (
                  <tr key={u.email} className="hover:bg-secondary/30 transition-colors">
                    {/* User Info */}
                    <td className="py-3.5 px-4">
                      <div className="font-bold text-foreground text-xs">{u.name || u.email}</div>
                      <div className="text-[11px] text-muted-foreground font-mono">{u.email}</div>
                      <span className="rounded-md bg-secondary/80 px-1.5 py-0.2 text-[10px] font-semibold text-muted-foreground">
                        {u.role || "Standard User"}
                      </span>
                    </td>

                    {/* 1-Click Role Presets */}
                    <td className="py-3.5 px-4">
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => applyPreset(u.email, ["calling_queue"], "Telecaller")}
                          className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 transition-all"
                        >
                          Telecaller
                        </button>

                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => applyPreset(u.email, ["ops_segregation", "survey_ops"], "Operations Team")}
                          className="rounded-md border border-purple-500/30 bg-purple-500/10 px-2 py-0.5 text-[10px] font-semibold text-purple-600 dark:text-purple-400 hover:bg-purple-500/20 transition-all"
                        >
                          Ops Team
                        </button>

                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => applyPreset(u.email, ["data_analyst"], "Data Analyst")}
                          className="rounded-md border border-blue-500/30 bg-blue-500/10 px-2 py-0.5 text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-500/20 transition-all"
                        >
                          Analyst
                        </button>

                        <button
                          type="button"
                          disabled={isSaving}
                          onClick={() => applyPreset(u.email, ["calling_queue", "ops_segregation", "survey_ops", "data_analyst", "pipeline_master"], "Project Manager")}
                          className="rounded-md border border-border/50 bg-secondary px-2 py-0.5 text-[10px] font-semibold text-foreground hover:bg-primary hover:text-primary-foreground transition-all"
                        >
                          All Pages
                        </button>
                      </div>
                    </td>

                    {/* Calling Cockpit Toggle */}
                    <td className="py-3.5 px-4 text-center">
                      <input
                        type="checkbox"
                        disabled={isSaving}
                        checked={allowed.includes("calling_queue")}
                        onChange={() => handleTogglePage(u.email, "calling_queue")}
                        className="h-4 w-4 rounded-md border-border accent-emerald-600 cursor-pointer"
                      />
                    </td>

                    {/* Ops Segregation Toggle */}
                    <td className="py-3.5 px-4 text-center">
                      <input
                        type="checkbox"
                        disabled={isSaving}
                        checked={allowed.includes("ops_segregation")}
                        onChange={() => handleTogglePage(u.email, "ops_segregation")}
                        className="h-4 w-4 rounded-md border-border accent-purple-600 cursor-pointer"
                      />
                    </td>

                    {/* Matchmaking & Passes Toggle */}
                    <td className="py-3.5 px-4 text-center">
                      <input
                        type="checkbox"
                        disabled={isSaving}
                        checked={allowed.includes("data_analyst")}
                        onChange={() => handleTogglePage(u.email, "data_analyst")}
                        className="h-4 w-4 rounded-md border-border accent-blue-600 cursor-pointer"
                      />
                    </td>

                    {/* Master Pipeline Toggle */}
                    <td className="py-3.5 px-4 text-center">
                      <input
                        type="checkbox"
                        disabled={isSaving}
                        checked={allowed.includes("pipeline_master")}
                        onChange={() => handleTogglePage(u.email, "pipeline_master")}
                        className="h-4 w-4 rounded-md border-border accent-primary cursor-pointer"
                      />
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
