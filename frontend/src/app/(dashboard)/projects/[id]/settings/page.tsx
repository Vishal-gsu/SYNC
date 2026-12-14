"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Settings2 } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { HierarchyCanvas } from "@/components/projects/HierarchyCanvas";
import { TaskExcelImport } from "@/components/projects/TaskExcelImport";
import { Reveal } from "@/components/dashboard/Reveal";

type Project = {
  id: number;
  title: string;
  canEditHierarchy?: boolean;
};

export default function ProjectSettingsPage() {
  const params = useParams();
  const projectId = params.id as string;
  const { user } = useAuth();
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user || !projectId) return;
    fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/projects/${projectId}`, { credentials: "include" })
      .then(async (res) => {
        if (res.ok) setProject(await res.json());
        else setProject(null);
      })
      .finally(() => setLoading(false));
  }, [user, projectId]);

  if (loading) return <LoadingScreen />;

  if (!project) {
    return (
      <div className="flex h-[60vh] w-full flex-col items-center justify-center text-center">
        <h2 className="text-2xl font-bold">Project not found</h2>
        <Link href="/projects" className="mt-4 text-primary hover:underline">
          Back to projects
        </Link>
      </div>
    );
  }

  if (!project.canEditHierarchy) {
    return (
      <div className="mx-auto max-w-xl px-6 py-20 text-center">
        <h2 className="font-display text-2xl font-bold">Settings are for owners and admins</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          You can view the saved team tree on the project page, but you cannot edit hierarchy or import tasks.
        </p>
        <Link href={`/projects/${projectId}`} className="mt-6 inline-block text-primary hover:underline">
          Back to project
        </Link>
      </div>
    );
  }

  return (
    <div className="w-full min-h-[90vh]">
      <div className="mx-auto w-full max-w-[1500px] px-4 pb-40 pt-10 sm:px-6 lg:px-10">
        <Reveal>
          <Link href={`/projects/${projectId}`} className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-primary">
            <ArrowLeft className="h-4 w-4" />
            Back to {project.title}
          </Link>
          <div className="mt-4 flex items-center gap-3">
            <span className="neu-inset grid h-11 w-11 place-items-center rounded-2xl text-primary">
              <Settings2 className="h-5 w-5" />
            </span>
            <div>
              <h1 className="font-display text-3xl font-bold tracking-tight">Project settings</h1>
              <p className="text-sm text-muted-foreground">Draw the team tree, assign people, then send invites in one click.</p>
            </div>
          </div>
        </Reveal>

        <Reveal delay={60}>
          <div className="mt-8 neu-flat rounded-3xl p-5 sm:p-6">
            <HierarchyCanvas projectId={projectId} />
          </div>
        </Reveal>

        <Reveal delay={90}>
          <div className="mt-6 neu-flat rounded-3xl p-5 sm:p-6">
            <TaskExcelImport projectId={projectId} />
          </div>
        </Reveal>
      </div>
    </div>
  );
}
