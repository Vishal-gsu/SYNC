"use client";

import { useEffect, useState } from "react";
import {
  CalendarDays,
  Clock,
  ListTodo,
  Video,
  Check,
  X,
  ArrowUpRight,
  MessageSquare,
} from "lucide-react";
import { Reveal } from "@/components/dashboard/Reveal";
import { DeclineModal } from "@/components/meetings/DeclineModal";
import { useStore } from "@/store/useStore";
import { useAuth } from "@/components/AuthProvider";
import { useRouter } from "next/navigation";
import { bindLiveReload, meetingsListUrl } from "@/lib/calendarSync";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { ApprovalInbox } from "@/components/approvals/ApprovalInbox";
import { AnnouncementScreen } from "@/components/dashboard/AnnouncementScreen";

function useClock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

export default function Dashboard() {
  const now = useClock();
  const { user: account } = useAuth();
  const router = useRouter();
  const { tasks, meetings, setTasks, setMeetings, updateTaskStatus } = useStore();
  const [loading, setLoading] = useState(() => tasks.length === 0 && meetings.length === 0);
  const [pendingMeetings, setPendingMeetings] = useState<any[]>([]);
  const [pendingInvites, setPendingInvites] = useState<any[]>([]);
  const [pendingTasks, setPendingTasks] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [approvalCount, setApprovalCount] = useState(0);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const userEmail = account?.username || "";
        const tasksUrl = userEmail ? `${process.env.NEXT_PUBLIC_API_BASE_URL}/tasks?email=${userEmail}` : `${process.env.NEXT_PUBLIC_API_BASE_URL}/tasks`;
        const meetingsUrl = meetingsListUrl(userEmail);
        const approvalsUrl = userEmail ? `${process.env.NEXT_PUBLIC_API_BASE_URL}/pending-approvals?email=${userEmail}` : null;
        const invitesUrl = userEmail ? `${process.env.NEXT_PUBLIC_API_BASE_URL}/projects/invites/pending` : null;

        const taskApprovalsUrl = userEmail ? `${process.env.NEXT_PUBLIC_API_BASE_URL}/project-tasks/pending-approvals?email=${userEmail}` : null;

        const [tasksRes, meetingsRes] = await Promise.all([
          fetch(tasksUrl, { credentials: "include" }),
          fetch(meetingsUrl, { credentials: "include" })
        ]);

        if (tasksRes.ok) setTasks(await tasksRes.json());
        if (meetingsRes.ok) setMeetings(await meetingsRes.json());

        if (approvalsUrl) {
          const appRes = await fetch(approvalsUrl, { credentials: "include" });
          if (appRes.ok) setPendingMeetings(await appRes.json());
        }
        
        if (invitesUrl) {
          const invRes = await fetch(invitesUrl, { credentials: "include" });
          if (invRes.ok) setPendingInvites(await invRes.json());
        }

        if (taskApprovalsUrl) {
          const tskRes = await fetch(taskApprovalsUrl, { credentials: "include" });
          if (tskRes.ok) setPendingTasks(await tskRes.json());
        }

        if (userEmail) {
          const notifsRes = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/notifications`, { credentials: "include" });
          if (notifsRes.ok) setNotifications(await notifsRes.json());
          const apprRes = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/approvals`, { credentials: "include" });
          if (apprRes.ok) {
            const rows = await apprRes.json();
            setApprovalCount(Array.isArray(rows) ? rows.length : 0);
          }
        }
      } catch (err) {
        console.error("Failed to fetch dashboard data", err);
      } finally {
        setLoading(false);
      }
    };
    if (account) {
      return bindLiveReload(fetchData, 20000);
    }
  }, [setTasks, setMeetings, account]);

  const [declineMeetingId, setDeclineMeetingId] = useState<number | null>(null);
  const [processingId, setProcessingId] = useState<number | null>(null);

  const handleApprove = async (id: number) => {
    if (processingId === id) return;
    setProcessingId(id);
    try {
      await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/approve-meeting`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ meeting_id: id })
      });
      // Refresh Data
      const appRes = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/pending-approvals?email=${account?.username}`, { credentials: "include" });
      if (appRes.ok) setPendingMeetings(await appRes.json());
      const meetingsRes = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/meetings?email=${account?.username}`, { credentials: "include" });
      if (meetingsRes.ok) setMeetings(await meetingsRes.json());
    } catch (err) {
      console.error(err);
    } finally {
      setProcessingId(null);
    }
  };

  const refreshMeetings = async () => {
    try {
      const appRes = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/pending-approvals?email=${account?.username}`, { credentials: "include" });
      if (appRes.ok) setPendingMeetings(await appRes.json());
      const meetingsRes = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/meetings?email=${account?.username}`, { credentials: "include" });
      if (meetingsRes.ok) setMeetings(await meetingsRes.json());
    } catch (err) {
      console.error(err);
    }
  };

  const handleInvite = async (invite_id: number | string, status: string) => {
    try {
      await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/projects/invites/${invite_id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status })
      });
      const invRes = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/projects/invites/pending`, { credentials: "include" });
      if (invRes.ok) setPendingInvites(await invRes.json());
    } catch (err) {
      console.error(err);
    }
  };

  const handleTaskToggle = async (id: number, currentStatus: string) => {
    const newStatus = currentStatus === "done" ? "todo" : "done";
    await updateTaskStatus(String(id), newStatus);
  };

  const greeting = (() => {
    const h = now?.getHours() ?? 9;
    return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  })();
  
  const firstName = account?.name?.split(" ")[0] || "VIP";

  const todaysEvents = meetings
    .filter((m: any) => !m.status?.includes('Cancelled'))
    .filter((m: any) => new Date(m.start_time).toDateString() === new Date().toDateString())
    .sort((a: any, b: any) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime());

  const activeTasks = tasks.filter(t => t.status !== "done" && !(t.status || "").toLowerCase().includes("cancel"));
  const doneTasks = tasks.filter(t => t.status === "done");
  const allDisplayTasks = [...activeTasks, ...doneTasks].slice(0, 8); // Just show top 8 in widget

  const handleTaskApprove = async (task_id: number) => {
    try {
      await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/project-tasks/${task_id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include"
      });
      const tskRes = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/project-tasks/pending-approvals?email=${account?.username}`, { credentials: "include" });
      if (tskRes.ok) setPendingTasks(await tskRes.json());
      
      const tasksRes = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/tasks?email=${account?.username}`, { credentials: "include" });
      if (tasksRes.ok) setTasks(await tasksRes.json());
    } catch (err) {
      console.error(err);
    }
  };

  const unreadNotifs = notifications.filter((n) => !n.is_read).length;
  const completionPct = tasks.length ? Math.round((doneTasks.length / tasks.length) * 100) : 0;

  const stats = [
    { label: "Meetings Today", value: todaysEvents.length.toString(), hint: "Open meetings hub", icon: CalendarDays, href: "/meetings" },
    { label: "Tasks Due", value: activeTasks.length.toString(), hint: `${completionPct}% complete overall`, icon: ListTodo, href: "/tasks" },
    { label: "Unread Alerts", value: unreadNotifs.toString(), hint: "Open notification inbox", icon: MessageSquare, href: "/notifications" },
  ];

  const quickActions = [
    { label: "Schedule meeting", href: "/meetings/create", hint: "Find a slot & book" },
    { label: "New task", href: "/tasks", hint: "Jump to your board" },
    { label: "Team calendars", href: "/team", hint: "Chat or request week view" },
    { label: "Your profile", href: "/profile", hint: "Photo, bio & log out" },
  ];

  if (loading) {
    return <LoadingScreen />;
  }

  return (
    <div className="w-full">
      <div
        aria-hidden
        className="pointer-events-none fixed -left-32 top-40 -z-10 h-96 w-96 rounded-full opacity-40 blur-3xl animate-float-slow"
        style={{ background: "var(--gradient-rust)" }}
      />

      <div className="mx-auto w-full max-w-[1800px] px-4 pb-20 pt-8 sm:px-6 lg:px-10">
        {/* Welcome */}
        <Reveal>
          <section className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4 sm:flex sm:flex-wrap sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm font-medium text-primary">Dashboard overview</p>
              <h1 className="mt-2 truncate text-3xl font-bold sm:text-4xl">{greeting}, {firstName}</h1>
              <p className="mt-2 text-sm text-muted-foreground">
                Here's everything that needs you today.
              </p>
            </div>
            <div className="neu-inset shrink-0 rounded-2xl px-5 py-3 text-right">
              <p className="font-display text-xl font-semibold tabular-nums">
                {now
                  ? now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
                  : "--:--"}
              </p>
              <p className="text-xs text-muted-foreground">
                {now
                  ? now.toLocaleDateString(undefined, {
                      weekday: "long",
                      day: "numeric",
                      month: "long",
                    })
                  : "\u00a0"}
              </p>
            </div>
          </section>
        </Reveal>

        {/* KPI Stats (Top Row) */}
        <Reveal delay={30}>
          <section className="grid grid-cols-1 gap-5 sm:grid-cols-3">
            {stats.map((s, i) => (
              <article
                key={s.label}
                onClick={() => router.push(s.href)}
                className="neu-raised group rounded-3xl p-6 transition-transform duration-300 hover:-translate-y-1 cursor-pointer flex flex-col justify-between h-full min-h-[140px]"
              >
                <div className="flex items-center justify-between gap-4">
                  <span className="neu-inset grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-primary">
                    <s.icon className="h-5 w-5" />
                  </span>
                  <div className="text-right">
                    <p className="font-display text-3xl font-bold tabular-nums">{s.value}</p>
                  </div>
                </div>
                <div className="mt-4">
                  <p className="text-sm font-semibold">{s.label}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{s.hint}</p>
                </div>
              </article>
            ))}
          </section>
        </Reveal>

        {/* Middle Row Split View */}
        <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-12 items-start">
          
          {/* Left Column (5 cols): Quick Actions + Agenda */}
          <div className="xl:col-span-5 flex flex-col gap-6">
            
            <Reveal delay={60}>
              <section className="neu-raised rounded-3xl p-5 sm:p-6">
                <div className="flex items-center justify-between gap-3 mb-4">
                  <h2 className="text-lg font-bold">Quick actions</h2>
                  <span className="text-xs text-muted-foreground">Tap to jump in</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {quickActions.map((a) => (
                    <button
                      key={a.label}
                      type="button"
                      onClick={() => router.push(a.href)}
                      className="neu-inset rounded-2xl p-4 text-left transition hover:-translate-y-0.5 hover:shadow-md"
                    >
                      <p className="text-sm font-bold text-foreground">{a.label}</p>
                      <p className="mt-1 text-[11px] text-muted-foreground">{a.hint}</p>
                    </button>
                  ))}
                </div>
                {tasks.length > 0 && (
                  <div className="mt-5">
                    <div className="mb-2 flex items-center justify-between text-xs font-semibold text-muted-foreground">
                      <span>Task progress</span>
                      <span className="tabular-nums text-primary">{completionPct}%</span>
                    </div>
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-secondary">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{ width: `${completionPct}%`, background: "var(--gradient-rust)" }}
                      />
                    </div>
                  </div>
                )}
              </section>
            </Reveal>

            <Reveal delay={80}>
              <section className="neu-raised rounded-3xl p-5 sm:p-7">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-xl font-bold">Today's Agenda</h2>
                    <p className="text-xs text-muted-foreground">{todaysEvents.length} meetings today</p>
                  </div>
                  <span className="neu-inset shrink-0 rounded-full px-3 py-1.5 text-xs font-medium text-muted-foreground">
                    Chronological
                  </span>
                </div>

                <ol className="mt-6 space-y-4">
                  {todaysEvents.length === 0 && (
                    <p className="text-sm text-muted-foreground italic">No meetings scheduled for today.</p>
                  )}
                  {todaysEvents.map((m: any) => (
                    <li key={m.id} className="relative pl-6 sm:pl-8">
                      <span className="absolute left-1.5 top-6 h-full w-px bg-border last:hidden" />
                      <span className="absolute left-0 top-5 h-3 w-3 rounded-full border-2 border-primary bg-background" />
                      <article 
                        className="neu-inset rounded-2xl p-4 sm:p-5 transition-all duration-300 hover:shadow-lg hover:-translate-y-1 cursor-pointer"
                        onClick={(e) => {
                          if ((e.target as HTMLElement).closest('button')) return;
                          router.push('/calendar');
                        }}
                      >
                        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                              <Clock className="h-3.5 w-3.5 shrink-0" />
                              <span className="tabular-nums">
                                {new Date(m.start_time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                              </span>
                              <span className="text-muted-foreground font-normal">· {m.duration_minutes || "30"}m</span>
                            </div>
                            <h3 className="mt-2 text-base font-semibold leading-snug group-hover:text-primary transition-colors">{m.title}</h3>
                          </div>
                          <span className="shrink-0 rounded-full border-2 border-primary/20 bg-primary/10 px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-primary">
                            {m.status}
                          </span>
                        </div>

                        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap gap-2">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                window.open(m.teams_join_url || "https://teams.microsoft.com", "_blank");
                              }}
                              className="neu-press inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-primary-foreground"
                              style={{ background: "var(--gradient-rust)" }}
                            >
                              <Video className="h-3.5 w-3.5" /> Join Teams
                            </button>
                            <button 
                              onClick={(e) => { e.stopPropagation(); router.push('/calendar'); }} 
                              className="neu-press inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-semibold text-muted-foreground hover:text-foreground"
                            >
                              <ArrowUpRight className="h-3.5 w-3.5" /> Details
                            </button>
                          </div>
                        </div>
                      </article>
                    </li>
                  ))}
                </ol>
              </section>
            </Reveal>

          </div>

          {/* Right Column (7 cols): Gadget Screen */}
          <Reveal delay={120} className="xl:col-span-7 xl:sticky xl:top-6">
            <AnnouncementScreen />
          </Reveal>

        </div>


      </div>

      {declineMeetingId && (
        <DeclineModal
          meetingId={declineMeetingId}
          open={!!declineMeetingId}
          onOpenChange={(open) => {
            if (!open) setDeclineMeetingId(null);
          }}
          onSuccess={refreshMeetings}
        />
      )}
    </div>
  );
}
