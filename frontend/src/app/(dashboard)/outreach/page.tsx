"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { ProjectPipelineHub } from "@/components/pipeline/ProjectPipelineHub";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { Layers, ChevronDown, ArrowLeft } from "lucide-react";

interface ProjectItem {
  id: number;
  title: string;
  description?: string;
  status?: string;
}

function OutreachPageContent() {
  const searchParams = useSearchParams();
  const queryProjectId = searchParams.get("projectId");
  const fromProject = searchParams.get("fromProject");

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
            const reachProject = data.find((p) =>
              p.title.toLowerCase().includes("reach") || p.id === 11
            );
            setSelectedProjectId(reachProject ? reachProject.id : data[0].id);
          } else if (!selectedProjectId) {
            setSelectedProjectId(11);
          }
        } else {
          setSelectedProjectId(11);
        }
      } catch (err) {
        console.error("Failed to fetch projects for outreach:", err);
        setSelectedProjectId(11);
      } finally {
        setLoading(false);
      }
    };

    fetchProjects();
  }, [queryProjectId]);

  if (loading || selectedProjectId === null) {
    return <LoadingScreen label="Loading Outreach Campaign Workspace..." />;
  }

  const activeProject = projects.find((p) => p.id === selectedProjectId);

  return (
    <div className="w-full min-h-[90vh] pb-32">
      {/* Top project switcher bar */}
      <div className="mx-auto w-full max-w-[1700px] px-4 pt-6 sm:px-6 lg:px-8 space-y-3">
        {fromProject && (
          <div className="flex items-center gap-2">
            <Link
              href={`/projects/${selectedProjectId}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold text-primary hover:bg-primary/20 transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Project: &ldquo;{fromProject}&rdquo;</span>
            </Link>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-4 neu-flat rounded-3xl p-5 border border-border/60 bg-card/60 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <div className="neu-inset grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-primary bg-primary/5">
              <Layers className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-foreground">
                  {activeProject?.title || "National S&T Conclave 2026 - REACH"}
                </h1>
                <span className="neu-inset px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider text-primary">
                  100k+ Outreach Funnel
                </span>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Multi-Stage Outreach: Sourcing &rarr; Outlook Invitations &rarr; Response Triage &rarr; Telecalling &rarr; Ops Segregation
              </p>
            </div>
          </div>

          {projects.length > 1 && (
            <div className="flex items-center gap-2.5">
              <label htmlFor="outreach-project-select" className="text-xs font-semibold text-muted-foreground">
                Active Campaign:
              </label>
              <div className="relative">
                <select
                  id="outreach-project-select"
                  aria-label="Active Campaign"
                  value={selectedProjectId}
                  onChange={(e) => setSelectedProjectId(Number(e.target.value))}
                  className="neu-inset appearance-none rounded-2xl bg-background/80 px-4 py-2.5 pr-10 text-xs font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20 cursor-pointer"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} (ID: #{p.id})
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Main Unified Project Pipeline Hub */}
      <div className="mx-auto w-full max-w-[1700px] px-4 pt-6 sm:px-6 lg:px-8">
        <ProjectPipelineHub
          projectId={selectedProjectId}
          projectTitle={activeProject?.title || "Outreach Campaign"}
        />
      </div>
    </div>
  );
}

export default function OutreachPage() {
  return (
    <Suspense fallback={<LoadingScreen label="Initializing Outreach Workspace..." />}>
      <OutreachPageContent />
    </Suspense>
  );
}
