"use client";

import React, { useState, useEffect } from "react";
import { TaskExcelImport } from "@/components/projects/TaskExcelImport";
import { getApiUrl } from "@/lib/utils";
import { LoadingInline } from "@/components/ui/LoadingInline";

export function AdminTaskExcelImport() {
  const [projects, setProjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedProjectId, setSelectedProjectId] = useState<string>("");

  useEffect(() => {
    async function loadProjects() {
      try {
        const res = await fetch(getApiUrl("/api/projects"), { credentials: "include" });
        if (res.ok) {
          const data = await res.json();
          setProjects(data);
        }
      } catch (err) {
        console.error("Failed to load projects", err);
      } finally {
        setLoading(false);
      }
    }
    loadProjects();
  }, []);

  return (
    <div className="space-y-4">
      <div className="neu-raised rounded-3xl p-5 border border-border/40">
        <h3 className="font-semibold text-foreground mb-4">Bulk Import Project Tasks</h3>
        
        <div className="mb-6">
          <label className="block text-xs font-semibold text-muted-foreground mb-1">
            Target Project
          </label>
          {loading ? (
            <LoadingInline size="sm" />
          ) : (
            <select
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="w-full sm:max-w-xs neu-inset rounded-2xl px-4 py-2 text-sm text-foreground bg-transparent focus:outline-none"
            >
              <option value="" disabled>-- Select a Project --</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  #{p.id} - {p.name}
                </option>
              ))}
            </select>
          )}
        </div>

        {selectedProjectId ? (
          <TaskExcelImport projectId={selectedProjectId} />
        ) : (
          <div className="text-sm text-muted-foreground italic">
            Please select a project to reveal import options.
          </div>
        )}
      </div>
    </div>
  );
}
