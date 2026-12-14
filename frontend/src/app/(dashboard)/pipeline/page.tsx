"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ProjectPipelineHub } from "@/components/pipeline/ProjectPipelineHub";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { Layers, ChevronDown } from "lucide-react";

interface ProjectItem {
  id: number;
  title: string;
  description?: string;
  status?: string;
}

function PipelinePageContent() {
  const searchParams = useSearchParams();
  const queryProjectId = searchParams.get("projectId");

  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(
    queryProjectId ? Number(queryProjectId) : null
  );
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchProjects = async () => {
      try {
        const res = await fetch(
          `${process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api"}/projects`,
          { credentials: "include" }
        );
        if (res.ok) {
          const data: ProjectItem[] = await res.json();
          setProjects(data);

          if (!selectedProjectId && data.length > 0) {
            // Pick project with "reach" in title, or first project, or default to 1
            const reachProject = data.find((p) =>
              p.title.toLowerCase().includes("reach")
            );
            setSelectedProjectId(reachProject ? reachProject.id : data[0].id);
          } else if (!selectedProjectId) {
            setSelectedProjectId(1);
          }
        } else {
          // Default fallback
          setSelectedProjectId(1);
        }
      } catch (err) {
        console.error("Failed to fetch projects for pipeline:", err);
        setSelectedProjectId(1);
      } finally {
        setLoading(false);
      }
    };

    fetchProjects();
  }, [queryProjectId]);

  if (loading || selectedProjectId === null) {
    return <LoadingScreen label="Loading Outreach Pipeline..." />;
  }

  const activeProject = projects.find((p) => p.id === selectedProjectId);

  return (
    <div className="w-full min-h-[90vh] pb-32">
      {/* Top project switcher bar */}
      <div className="mx-auto w-full max-w-[1700px] px-4 pt-6 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-4 neu-flat rounded-3xl p-4 sm:p-5 border border-primary/10">
          <div className="flex items-center gap-3">
            <div className="neu-inset grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-primary bg-primary/5">
              <Layers className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-foreground">
                  {activeProject?.title || "Active Campaign"}
                </h2>
                <span className="neu-inset px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider text-primary">
                  100k+ Scale Pipeline
                </span>
              </div>
              <p className="text-xs text-muted-foreground">
                Sequential Outreach Pipeline &amp; Role-Tailored Workspaces
              </p>
            </div>
          </div>

          {projects.length > 1 && (
            <div className="flex items-center gap-2">
              <label htmlFor="pipeline-project-select" className="text-xs font-semibold text-muted-foreground">
                Switch Project:
              </label>
              <div className="relative">
                <select
                  id="pipeline-project-select"
                  aria-label="Switch Project"
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(Number(e.target.value))}
                  className="neu-inset appearance-none rounded-xl bg-background/80 px-4 py-2 pr-9 text-xs font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} (ID: #{p.id})
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Main Unified Project Pipeline Hub */}
      <div className="mx-auto w-full max-w-[1700px] px-4 pt-6 sm:px-6 lg:px-8">
        <ProjectPipelineHub
          projectId={selectedProjectId}
          projectTitle={activeProject?.title || "Campaign"}
        />
      </div>
    </div>
  );
}

export default function PipelinePage() {
  return (
    <Suspense fallback={<LoadingScreen label="Initializing Pipeline Workspace..." />}>
      <PipelinePageContent />
    </Suspense>
  );
}
