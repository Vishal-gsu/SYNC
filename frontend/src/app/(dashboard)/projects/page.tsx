"use client";

import { useEffect, useState } from "react";
import { Briefcase, Search, LayoutGrid, List, Sparkles, Calendar as CalendarIcon, CheckCircle2, CircleDashed, Users, MoreHorizontal, ArrowRight } from "lucide-react";
import { Reveal } from "@/components/dashboard/Reveal";
import { useAuth } from "@/components/AuthProvider";
import Link from "next/link";
import { CreateProjectModal } from "@/components/projects/CreateProjectModal";
import { cn } from "@/lib/utils";
import { LoadingScreen } from "@/components/ui/LoadingScreen";

type Project = {
  id: number;
  title: string;
  description: string;
  start_time: string;
  end_time?: string;
  location: string;
  status: string;
  organizer_email: string;
  my_role: string;
  total_tasks: number;
  done_tasks: number;
};

export default function ProjectsPage() {
  const { user: account } = useAuth();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [createOpen, setCreateOpen] = useState(false);

  const fetchProjects = async () => {
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/projects`, { credentials: "include" });
      if (res.ok) {
        setProjects(await res.json());
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (account) fetchProjects();
  }, [account]);

  const results = projects.filter((p) =>
    p.title.toLowerCase().includes(query.toLowerCase()) || 
    (p.description && p.description.toLowerCase().includes(query.toLowerCase()))
  );

  return (
    <div className="w-full min-h-[90vh]">
      <div className="mx-auto w-full max-w-[1800px] px-4 pb-40 pt-10 sm:px-6 lg:px-10">
        <div
          aria-hidden
          className="pointer-events-none fixed left-1/2 top-24 -z-10 h-64 w-64 -translate-x-1/2 rounded-full opacity-40 blur-3xl animate-float-slow"
          style={{ background: "var(--gradient-rust)" }}
        />

        <Reveal>
          <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h1 className="font-display text-3xl font-bold tracking-tight sm:text-4xl">
                Workspaces
              </h1>
              <p className="mt-2 text-sm text-muted-foreground sm:text-base">
                Manage your active projects, teams, and timelines.
              </p>
            </div>
            <div className="flex gap-4 items-center">
              <Link
                href="/projects/import"
                className="neu-flat flex items-center gap-2 rounded-2xl px-6 py-3.5 text-sm font-semibold text-primary transition-transform hover:scale-105"
              >
                <Sparkles className="h-4 w-4" />
                AI Import
              </Link>
              <button
                className="neu-raised rounded-2xl px-6 py-3.5 text-sm font-semibold text-primary-foreground transition-transform hover:scale-105 shadow-xl shadow-primary/20"
                style={{ background: "var(--gradient-rust)" }}
                onClick={() => setCreateOpen(true)}
              >
                New Project
              </button>
            </div>
          </div>
        </Reveal>

        <Reveal delay={80}>
          <div className="mt-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative max-w-sm flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search projects..."
                className="neu-inset w-full rounded-2xl bg-transparent py-3 pl-10 pr-4 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-primary/20"
              />
            </div>
            <div className="neu-inset flex w-fit items-center rounded-2xl p-1">
              <button
                onClick={() => setView("grid")}
                className={`rounded-xl p-2.5 transition-all ${
                  view === "grid" ? "neu-raised bg-card text-primary" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button
                onClick={() => setView("list")}
                className={`rounded-xl p-2.5 transition-all ${
                  view === "list" ? "neu-raised bg-card text-primary" : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <List className="h-4 w-4" />
              </button>
            </div>
          </div>
        </Reveal>

        <Reveal delay={140}>
          {loading ? (
            <LoadingScreen className="mt-8 min-h-[40vh]" />
          ) : results.length === 0 ? (
            <div className="mt-16 flex flex-col items-center justify-center rounded-[2rem] border border-dashed border-border/60 bg-card/10 py-24 text-center">
              <div className="neu-inset mb-6 flex size-20 items-center justify-center rounded-full text-muted-foreground">
                <Briefcase className="size-10 opacity-50" />
              </div>
              <p className="text-xl font-bold text-foreground">No projects found</p>
              <p className="mt-2 text-sm text-muted-foreground max-w-sm">
                You haven't been added to any projects yet, or your search didn't match any active workspaces.
              </p>
              <button
                onClick={() => setCreateOpen(true)}
                className="mt-8 rounded-xl bg-primary/10 px-6 py-3 text-sm font-bold text-primary transition-colors hover:bg-primary/20"
              >
                Create your first project
              </button>
            </div>
          ) : view === "grid" ? (
            <div className="mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {results.map((p) => {
                const progress = p.total_tasks > 0 ? Math.round((p.done_tasks / p.total_tasks) * 100) : 0;
                
                return (
                  <Link
                    key={p.id}
                    href={`/projects/${p.id}`}
                    className="neu-flat group flex cursor-pointer flex-col justify-between rounded-[2rem] p-6 transition-all duration-300 hover:scale-[1.02] hover:bg-card hover:shadow-xl"
                  >
                    <div className="space-y-4">
                      {/* Top Header */}
                      <div className="flex items-start justify-between gap-4">
                        <div className={cn(
                          "flex items-center gap-1.5 rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-widest",
                          p.status.toLowerCase() === "active" ? "bg-primary/15 text-primary" :
                          p.status.toLowerCase() === "completed" ? "bg-success/15 text-success" :
                          "bg-muted text-muted-foreground"
                        )}>
                          <CircleDashed className="size-3" />
                          {p.status}
                        </div>
                        
                        <button className="text-muted-foreground hover:text-primary transition-colors">
                          <MoreHorizontal className="size-5" />
                        </button>
                      </div>

                      {/* Content */}
                      <div>
                        <h3 className="font-display text-xl font-bold leading-tight group-hover:text-primary transition-colors">
                          {p.title}
                        </h3>
                        {p.description && (
                          <p className="mt-2 text-sm text-muted-foreground line-clamp-2">
                            {p.description}
                          </p>
                        )}
                      </div>

                      {/* Meta Info */}
                      <div className="flex flex-col gap-2 pt-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                          <Users className="size-3.5" />
                          <span>Role: {p.my_role}</span>
                        </div>
                        {(p.start_time || p.end_time) && (
                          <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                            <CalendarIcon className="size-3.5" />
                            <span>
                              {p.start_time ? new Date(p.start_time).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "TBD"} 
                              {p.end_time ? ` - ${new Date(p.end_time).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Footer Progress */}
                    <div className="mt-6 pt-5 border-t border-border/40">
                      <div className="flex items-center justify-between text-xs font-bold mb-2">
                        <span className="text-muted-foreground uppercase tracking-wider">Progress</span>
                        <span className="text-foreground">{progress}%</span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-border overflow-hidden">
                        <div 
                          className="h-full rounded-full transition-all duration-1000 ease-out"
                          style={{ 
                            width: `${progress}%`,
                            background: progress === 100 ? "var(--success)" : "var(--gradient-rust)" 
                          }}
                        />
                      </div>
                      <div className="mt-3 flex items-center justify-between">
                        <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                          {p.done_tasks} / {p.total_tasks} Tasks
                        </span>
                        <ArrowRight className="size-4 text-muted-foreground group-hover:text-primary transition-colors group-hover:translate-x-1" />
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          ) : (
            <div className="mt-8 flex flex-col gap-3">
              {results.map((p) => {
                const progress = p.total_tasks > 0 ? Math.round((p.done_tasks / p.total_tasks) * 100) : 0;
                
                return (
                  <Link
                    key={p.id}
                    href={`/projects/${p.id}`}
                    className="neu-flat group flex cursor-pointer items-center justify-between gap-6 rounded-2xl p-4 transition-all duration-300 hover:scale-[1.01] hover:bg-card hover:shadow-md"
                  >
                    <div className="flex items-center gap-5 flex-1 min-w-0">
                      <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary">
                        <Briefcase className="size-5" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <h3 className="font-bold text-base truncate group-hover:text-primary transition-colors">{p.title}</h3>
                        <div className="flex items-center gap-3 mt-1 text-xs font-semibold text-muted-foreground truncate">
                          <span className={cn(
                            p.status.toLowerCase() === "active" ? "text-primary" : "text-muted-foreground"
                          )}>{p.status}</span>
                          <span>•</span>
                          <span>{p.my_role}</span>
                          {p.end_time && (
                            <>
                              <span>•</span>
                              <span className="flex items-center gap-1">
                                <CalendarIcon className="size-3" />
                                Due {new Date(p.end_time).toLocaleDateString()}
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-8 shrink-0">
                      <div className="hidden sm:flex flex-col items-end gap-1.5 w-32">
                        <div className="flex items-center justify-between w-full text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                          <span>Tasks</span>
                          <span className="text-foreground">{progress}%</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-border overflow-hidden">
                          <div 
                            className="h-full rounded-full"
                            style={{ 
                              width: `${progress}%`,
                              background: progress === 100 ? "var(--success)" : "var(--gradient-rust)" 
                            }}
                          />
                        </div>
                      </div>
                      
                      <div className="grid size-8 place-items-center rounded-full bg-card shadow-sm text-muted-foreground group-hover:text-primary group-hover:bg-primary/10 transition-colors">
                        <ArrowRight className="size-4" />
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </Reveal>
      </div>
      
      {createOpen && (
        <CreateProjectModal
          open={createOpen}
          onOpenChange={setCreateOpen}
          onSuccess={fetchProjects}
        />
      )}
    </div>
  );
}
