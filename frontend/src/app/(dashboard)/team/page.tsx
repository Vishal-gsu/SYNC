"use client";

import { useState, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/AuthProvider";
import {
  X,
  MessageSquare,
  Clock,
  User,
  Calendar,
  Eye,
  EyeOff,
  Shield,
  CalendarRange,
  Search,
} from "lucide-react";
import { ChatWidget } from "@/components/team/ChatWidget";
import { LoadingInline } from "@/components/ui/LoadingInline";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { avatarSrc } from "@/components/notifications/NotificationBell";
import { SyncPersonPicker } from "@/components/pipeline/SyncPersonPicker";

const API = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";

interface OrgMember {
  id: string;
  displayName: string;
  realName?: string;
  mail: string;
  jobTitle: string;
  userPrincipalName?: string;
  visible_in_teams?: boolean;
  has_hub_account?: boolean;
  photoUrl?: string;
}

interface BusyBlock {
  start: string;
  end: string;
}

type AccessStatus = {
  status: "none" | "pending" | "approved" | "rejected" | "expired";
  days?: number;
  expires_at?: string | null;
  request_id?: number | null;
  self?: boolean;
  rejection_reason?: string | null;
};

function parseTime(isoString: string) {
  const date = new Date(isoString);
  return date.getHours() + date.getMinutes() / 60;
}

function sameDay(a: Date, b: Date) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function DailyTimeline({ blocks }: { blocks: BusyBlock[] }) {
  const startHour = 9.5;
  const endHour = 17.5;
  const totalHours = endHour - startHour;

  const now = new Date();
  const currentHours = now.getHours() + now.getMinutes() / 60;
  const showCurrentTime = currentHours >= startHour && currentHours <= endHour;
  const currentLeftPercent = ((currentHours - startHour) / totalHours) * 100;

  const todayBlocks = blocks.filter((b) => sameDay(new Date(b.start), now));

  return (
    <div className="mt-6">
      <div className="flex items-center justify-between mb-3">
        <h4 className="text-[11px] font-extrabold uppercase tracking-widest text-slate-400 flex items-center gap-1.5">
          <Clock className="size-3.5 text-rust-500" /> Today&apos;s Availability
        </h4>
        <span className="text-[11px] font-bold text-slate-400 bg-slate-100 px-2 py-0.5 rounded-md">9:30 AM - 5:30 PM</span>
      </div>

      <div className="relative h-14 w-full neu-inset rounded-2xl overflow-hidden flex bg-slate-50 border border-slate-200/60 shadow-inner">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="flex-1 border-r border-slate-200/60 h-full opacity-60" />
        ))}

        {showCurrentTime && (
          <div
            className="absolute top-0 bottom-0 z-20 w-0.5 bg-rust-500 shadow-[0_0_8px_rgba(234,88,12,0.8)]"
            style={{ left: `${currentLeftPercent}%` }}
          >
            <div className="absolute -top-1 -translate-x-1/2 w-2 h-2 rounded-full bg-rust-500 animate-pulse" />
          </div>
        )}

        {todayBlocks.map((block, idx) => {
          const start = Math.max(startHour, parseTime(block.start));
          const end = Math.min(endHour, block.end ? parseTime(block.end) : start + 0.5);
          if (start >= endHour || end <= startHour) return null;
          const leftPercent = ((start - startHour) / totalHours) * 100;
          const widthPercent = ((end - start) / totalHours) * 100;
          return (
            <div
              key={idx}
              className="absolute top-1 bottom-1 z-10 rounded-xl shadow-sm flex items-center justify-center overflow-hidden"
              style={{
                left: `${leftPercent}%`,
                width: `${widthPercent}%`,
                background: "linear-gradient(135deg, #f97316 0%, #c2410c 100%)",
                opacity: 0.9,
              }}
              title={`Busy: ${new Date(block.start).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} - ${block.end ? new Date(block.end).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "..."}`}
            >
              {widthPercent > 12 && (
                <span className="text-[9px] font-bold text-white/90 whitespace-nowrap px-1 select-none">
                  {new Date(block.start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} -{" "}
                  {block.end ? new Date(block.end).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex justify-between mt-3 text-[10px] font-extrabold text-slate-400 uppercase px-1">
        <span>9:30 AM</span>
        <span>1:30 PM</span>
        <span>5:30 PM</span>
      </div>

      <div className="mt-5 border-t border-slate-100/60 pt-4">
        {todayBlocks.length > 0 ? (
          <div className="space-y-2">
            <h5 className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Busy today</h5>
            <div className="flex flex-wrap gap-2">
              {todayBlocks.map((block, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rust-50/50 text-rust-700 text-xs font-semibold border border-rust-100/50"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-rust-500" />
                  {new Date(block.start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} -{" "}
                  {block.end ? new Date(block.end).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""}
                </span>
              ))}
            </div>
          </div>
        ) : (
          <div className="text-xs font-medium text-emerald-600 flex items-center gap-1.5 bg-emerald-50/50 px-3 py-2 rounded-lg border border-emerald-100/50 w-fit">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> No meetings scheduled today!
          </div>
        )}
      </div>
    </div>
  );
}

function WeekBusyBoard({ blocks, days }: { blocks: BusyBlock[]; days: number }) {
  const startHour = 9.5;
  const endHour = 17.5;
  const totalHours = endHour - startHour;
  const dayList = useMemo(() => {
    const out: Date[] = [];
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    for (let i = 0; i < days; i++) {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      out.push(d);
    }
    return out;
  }, [days]);

  return (
    <div className="mt-6 space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="text-[11px] font-extrabold uppercase tracking-widest text-slate-400 flex items-center gap-1.5">
          <CalendarRange className="size-3.5 text-rust-500" /> Next {days} days · busy only
        </h4>
        <span className="text-[11px] font-bold text-slate-400 bg-slate-100 px-2 py-0.5 rounded-md">9:30–17:30</span>
      </div>
      <div className={cn("grid gap-2", days === 7 ? "grid-cols-7" : "grid-cols-5")}>
        {dayList.map((day) => {
          const dayBlocks = blocks.filter((b) => sameDay(new Date(b.start), day));
          return (
            <div key={day.toISOString()} className="neu-inset rounded-2xl p-2 min-h-[140px] flex flex-col">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 text-center mb-2">
                {day.toLocaleDateString("en-IN", { weekday: "short" })}
                <span className="block text-slate-600 normal-case tracking-normal font-bold">{day.getDate()}</span>
              </p>
              <div className="relative flex-1 rounded-xl bg-slate-50/80 overflow-hidden min-h-[90px]">
                {dayBlocks.map((block, idx) => {
                  const start = Math.max(startHour, parseTime(block.start));
                  const end = Math.min(endHour, block.end ? parseTime(block.end) : start + 0.5);
                  if (start >= endHour || end <= startHour) return null;
                  const top = ((start - startHour) / totalHours) * 100;
                  const height = Math.max(((end - start) / totalHours) * 100, 6);
                  return (
                    <div
                      key={idx}
                      className="absolute left-1 right-1 rounded-md"
                      style={{
                        top: `${top}%`,
                        height: `${height}%`,
                        background: "linear-gradient(135deg, #f97316 0%, #c2410c 100%)",
                        opacity: 0.85,
                      }}
                      title={`${new Date(block.start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} – ${block.end ? new Date(block.end).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""}`}
                    />
                  );
                })}
                {dayBlocks.length === 0 && (
                  <p className="absolute inset-0 grid place-items-center text-[9px] font-semibold text-emerald-600">Free</p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function memberDisplayName(member: { displayName?: string; mail?: string; userPrincipalName?: string }) {
  return member.displayName || member.mail || member.userPrincipalName || "Unknown";
}

function MemberHoverCalendar({ email }: { email: string }) {
  const [blocks, setBlocks] = useState<BusyBlock[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch(`${API}/members/${encodeURIComponent(email)}/availability?days=1`, { credentials: "include" })
      .then(res => res.json())
      .then(data => setBlocks(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [email]);

  if (loading) return <div className="h-14 mt-4 bg-slate-50/50 border border-slate-100 rounded-xl animate-pulse" />;
  return <DailyTimeline blocks={blocks} />;
}

function MemberCard({ member, isAdmin, toggleVisibility, savingEmail, onClick }: any) {
  const [hovered, setHovered] = useState(false);
  const email = member.mail || member.userPrincipalName || "";
  
  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onClick={onClick}
      className="relative overflow-hidden neu-raised bg-white rounded-[2rem] p-6 cursor-pointer hover:shadow-2xl hover:shadow-rust-500/5 hover:-translate-y-1 transition-all duration-300 group border border-slate-100/60"
    >
      <div className="absolute top-0 right-0 w-32 h-32 bg-gradient-to-br from-rust-100/40 to-transparent rounded-full -mr-12 -mt-12 transition-transform group-hover:scale-[1.8] duration-500 ease-out opacity-0 group-hover:opacity-100" />
      <div className={`relative flex items-center gap-5 z-10 ${isAdmin ? "pr-8" : ""}`}>
        <div className="relative shrink-0">
          <div className="h-16 w-16 rounded-[1.25rem] neu-inset flex items-center justify-center bg-slate-50/50 group-hover:bg-white transition-colors duration-300 overflow-hidden">
            {member.photoUrl ? (
              <img src={avatarSrc(member.photoUrl) || undefined} alt="" className="h-full w-full object-cover" />
            ) : (
              <span className="text-2xl font-black bg-clip-text text-transparent bg-gradient-to-br from-rust-500 to-rust-700">
                {memberDisplayName(member).charAt(0)}
              </span>
            )}
          </div>
          <div className="absolute -bottom-1 -right-1 h-4 w-4 rounded-full border-[3px] border-white bg-emerald-500 shadow-sm" />
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-[17px] font-extrabold text-slate-800 tracking-tight truncate group-hover:text-rust-600 transition-colors">
            {memberDisplayName(member)}
          </h3>
          {member.realName && member.realName !== member.displayName && (
            <p className="text-[11px] font-medium text-slate-400 truncate">
              {member.realName}
            </p>
          )}
          <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide truncate mt-0.5">
            {member.jobTitle || "Team Member"}
          </p>
        </div>
      </div>
      
      <div className={`relative z-10 grid transition-[grid-template-rows] duration-500 ${hovered ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
        <div className="overflow-hidden">
          <div className="pt-2">
            {hovered && <MemberHoverCalendar email={email} />}
          </div>
        </div>
      </div>

      {isAdmin && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleVisibility(member, !member.visible_in_teams);
          }}
          disabled={savingEmail === email}
          title={member.visible_in_teams ? "Visible in Teams" : "Hidden from Teams"}
          aria-label={member.visible_in_teams ? "Hide from Teams" : "Show in Teams"}
          className="absolute top-3 right-3 z-20 h-8 w-8 rounded-full neu-inset flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
        >
          {member.visible_in_teams ? (
            <Eye className="size-3.5 text-emerald-600" />
          ) : (
            <EyeOff className="size-3.5 text-slate-400" />
          )}
        </button>
      )}
    </div>
  );
}

export default function TeamPage() {
  const { user: account } = useAuth();
  const router = useRouter();
  const isAdmin = !!account?.is_admin;
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingEmail, setSavingEmail] = useState<string | null>(null);

  const [selectedMember, setSelectedMember] = useState<OrgMember | null>(null);
  const [busyBlocks, setBusyBlocks] = useState<BusyBlock[]>([]);
  const [weekBlocks, setWeekBlocks] = useState<BusyBlock[]>([]);
  const [loadingAvailability, setLoadingAvailability] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [access, setAccess] = useState<AccessStatus | null>(null);
  const [requesting, setRequesting] = useState<5 | 7 | null>(null);
  const [loadingWeek, setLoadingWeek] = useState(false);
  const [groups, setGroups] = useState<{ id: number; name: string; member_emails: string[] }[]>([]);
  const [groupName, setGroupName] = useState("");
  const [groupMembers, setGroupMembers] = useState("");

  const viewerEmail = (account?.username || account?.mail || "").toLowerCase();
  const selectedEmail = selectedMember
    ? (selectedMember.mail || selectedMember.userPrincipalName || "").toLowerCase()
    : "";
  const isSelf = !!selectedEmail && selectedEmail === viewerEmail;
  const granted = access?.status === "approved" || !!access?.self || isSelf || isAdmin;
  const grantedDays = access?.days || (isSelf || isAdmin ? 7 : 0);

  useEffect(() => {
    const fetchMembers = async () => {
      try {
        if (!account) return;
        const apiResponse = await fetch(`${API}/org-members`, { credentials: "include" });
        if (!apiResponse.ok) throw new Error("Failed to fetch members");
        const data = await apiResponse.json();
        setMembers(Array.isArray(data) ? data : []);
      } catch (err: any) {
        setError(err.message || "An error occurred");
      } finally {
        setLoading(false);
      }
    };
    fetchMembers();
    if (account?.is_admin) {
      fetch(`${API}/outreach-groups`, { credentials: "include" })
        .then((r) => r.json())
        .then((d) => setGroups(d.groups || []))
        .catch(() => {});
    }
  }, [account]);

  useEffect(() => {
    if (!selectedMember) return;
    const email = selectedMember.mail || selectedMember.userPrincipalName;
    if (!email) return;

    setBusyBlocks([]);
    setWeekBlocks([]);
    setAccess(null);
    setLoadingAvailability(true);

    const load = async () => {
      try {
        const [todayRes, statusRes] = await Promise.all([
          fetch(`${API}/members/${encodeURIComponent(email)}/availability?days=1`, { credentials: "include" }),
          fetch(`${API}/calendar-access/status?owner_email=${encodeURIComponent(email)}`, { credentials: "include" }),
        ]);
        if (todayRes.ok) setBusyBlocks(await todayRes.json());
        if (statusRes.ok) setAccess(await statusRes.json());
      } catch (err) {
        console.error(err);
      } finally {
        setLoadingAvailability(false);
      }
    };
    void load();
  }, [selectedMember]);

  useEffect(() => {
    if (!selectedMember || !granted || grantedDays < 5) {
      setWeekBlocks([]);
      return;
    }
    const email = selectedMember.mail || selectedMember.userPrincipalName;
    if (!email) return;
    setLoadingWeek(true);
    fetch(`${API}/members/${encodeURIComponent(email)}/availability?days=${grantedDays}`, { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) {
          setWeekBlocks([]);
          return;
        }
        setWeekBlocks(await res.json());
      })
      .catch(console.error)
      .finally(() => setLoadingWeek(false));
  }, [selectedMember, granted, grantedDays]);

  const toggleVisibility = async (member: OrgMember, visible: boolean) => {
    const email = member.mail || member.userPrincipalName;
    if (!email) return;
    setSavingEmail(email);
    try {
      const res = await fetch(`${API}/admin/team-visibility`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, visible }),
      });
      if (!res.ok) throw new Error("Could not update visibility");
      setMembers((prev) =>
        prev.map((m) => ((m.mail || m.userPrincipalName) === email ? { ...m, visible_in_teams: visible } : m)),
      );
      toast.success(visible ? "Visible to everyone in Teams" : "Hidden from other users");
    } catch {
      toast.error("Failed to update Teams visibility.");
    } finally {
      setSavingEmail(null);
    }
  };

  const requestAccess = async (days: 5 | 7) => {
    if (!selectedEmail) return;
    setRequesting(days);
    try {
      const res = await fetch(`${API}/calendar-access/request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ owner_email: selectedEmail, days }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(typeof data.detail === "string" ? data.detail : "Could not request calendar access");
        return;
      }
      toast.success(data.status === "approved" ? "Calendar access already granted" : `Requested ${days}-day calendar view`);
      const statusRes = await fetch(
        `${API}/calendar-access/status?owner_email=${encodeURIComponent(selectedEmail)}`,
        { credentials: "include" },
      );
      if (statusRes.ok) setAccess(await statusRes.json());
    } finally {
      setRequesting(null);
    }
  };

  const goSchedule = (findSlots = false) => {
    if (!selectedEmail) return;
    const params = new URLSearchParams({ attendee: selectedEmail });
    if (findSlots) params.set("find", "1");
    router.push(`/meetings/create?${params.toString()}`);
  };

  if (loading) {
    return <LoadingScreen />;
  }

  const showWideModal = granted && grantedDays >= 5;

  return (
    <div className="max-w-screen-xl mx-auto pb-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold text-foreground tracking-tight">Team Hub</h1>
          <p className="text-muted-foreground mt-2 text-sm font-medium">
            {isAdmin
              ? "Full Microsoft directory. Choose who other people can see in Teams."
              : "People an admin has made visible in Teams."}
          </p>
        </div>
        {isAdmin && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-bold uppercase tracking-wider text-primary">
            <Shield className="size-3.5" /> Admin directory
          </span>
        )}
      </div>

      {isAdmin && (
        <div className="mb-8 rounded-3xl border border-border bg-card p-5">
          <h2 className="text-sm font-bold">Calling groups</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            A group shows up when you assign a step. The leads are split across the members, so each person does their own share.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="Group name" className="rounded-xl border border-border bg-background px-3 py-2 text-xs" />
            <div className="min-w-[280px] flex-1">
              <SyncPersonPicker
                value=""
                onChange={(mail) => {
                  if (!mail || mail.startsWith("group:")) return;
                  setGroupMembers((prev) => (prev.split(",").map((item) => item.trim()).filter(Boolean).includes(mail) ? prev : (prev ? `${prev}, ${mail}` : mail)));
                }}
                placeholder="Add someone who has signed in"
              />
            </div>
            {groupMembers && <p className="w-full text-xs text-muted-foreground">{groupMembers}</p>}
            <button
              type="button"
              className="rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground"
              onClick={async () => {
                const res = await fetch(`${API}/outreach-groups`, {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    name: groupName,
                    member_emails: groupMembers.split(",").map((item) => item.trim()).filter(Boolean),
                  }),
                });
                if (!res.ok) {
                  toast.error("Could not create that group");
                  return;
                }
                const created = await res.json();
                setGroups((prev) => [...prev, created]);
                setGroupName("");
                setGroupMembers("");
              }}
            >
              Create group
            </button>
          </div>
          <ul className="mt-3 space-y-1 text-xs">
            {groups.map((group) => (
              <li key={group.id} className="text-foreground">
                <span className="font-semibold">{group.name}</span>
                <span className="text-muted-foreground"> — {group.member_emails.join(", ") || "no members yet"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && <p className="mb-4 text-sm text-destructive">{error}</p>}

      {members.length === 0 ? (
        <div className="neu-flat rounded-3xl p-10 text-center text-sm text-muted-foreground">
          {isAdmin ? "No usable directory accounts found." : "No teammates have been published to Teams yet."}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 items-start">
          {members.map((member) => (
            <MemberCard 
              key={member.mail || member.id}
              member={member} 
              isAdmin={isAdmin} 
              toggleVisibility={toggleVisibility} 
              savingEmail={savingEmail}
              onClick={() => setSelectedMember(member)}
            />
          ))}
        </div>
      )}

      {selectedMember && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 pt-20 sm:pt-24 bg-background/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div
            className={cn(
              "neu-raised bg-background rounded-3xl w-full overflow-hidden flex flex-col relative animate-in zoom-in-95 duration-300 max-h-[90vh]",
              showWideModal ? "max-w-3xl" : "max-w-lg",
            )}
          >
            <div className="p-6 pb-0 flex justify-between items-start shrink-0">
              <div className="flex gap-5 items-center">
                <div className="h-20 w-20 rounded-[28px] neu-inset flex items-center justify-center bg-background shrink-0 overflow-hidden">
                  {selectedMember.photoUrl ? (
                    <img src={avatarSrc(selectedMember.photoUrl) || undefined} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="text-3xl font-black text-rust-600">{memberDisplayName(selectedMember).charAt(0)}</span>
                  )}
                </div>
                <div>
                  <h2 className="text-2xl font-black tracking-tight text-foreground">{memberDisplayName(selectedMember)}</h2>
                  {selectedMember.realName && selectedMember.realName !== selectedMember.displayName && (
                    <p className="text-xs font-semibold text-muted-foreground mt-0.5">
                      Official: {selectedMember.realName}
                    </p>
                  )}
                  <p className="text-sm font-bold uppercase tracking-wider text-muted-foreground mt-1">
                    {selectedMember.jobTitle || "Team Member"}
                  </p>
                </div>
              </div>
              <button
                onClick={() => {
                  setSelectedMember(null);
                  setChatOpen(false);
                }}
                className="h-8 w-8 rounded-full neu-inset flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto">
              <div className="flex items-center gap-3 text-sm font-medium text-slate-600 bg-slate-50/50 p-3 rounded-2xl border border-slate-100">
                <User className="size-4 shrink-0 text-rust-500" />
                <span className="truncate">
                  {selectedMember.mail || selectedMember.userPrincipalName || "No email provided"}
                </span>
              </div>

              {loadingAvailability ? (
                <div className="h-24 mt-6 neu-inset rounded-xl flex items-center justify-center">
                  <LoadingInline />
                </div>
              ) : (
                <>
                  <DailyTimeline blocks={busyBlocks} />

                  {!isSelf && (
                    <div className="mt-6 neu-inset rounded-2xl p-4 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h4 className="text-sm font-bold text-foreground">Calendar view</h4>
                          <p className="text-xs text-muted-foreground mt-1">
                            Request 5 or 7 days of busy times (no meeting titles). They — or an admin — approve it.
                          </p>
                        </div>
                        {access?.status === "pending" && (
                          <span className="shrink-0 rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-amber-700">
                            Pending
                          </span>
                        )}
                        {access?.status === "approved" && (
                          <span className="shrink-0 rounded-full bg-emerald-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                            Granted · {grantedDays}d
                          </span>
                        )}
                        {access?.status === "rejected" && (
                          <span className="shrink-0 rounded-full bg-destructive/10 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-destructive">
                            Rejected
                          </span>
                        )}
                        {access?.status === "expired" && (
                          <span className="shrink-0 rounded-full bg-slate-200 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-600">
                            Expired
                          </span>
                        )}
                      </div>

                      {access?.status === "rejected" && access.rejection_reason && (
                        <p className="text-xs text-destructive">{access.rejection_reason}</p>
                      )}

                      {!granted && access?.status !== "pending" && (
                        <div className="flex gap-2">
                          {([5, 7] as const).map((d) => (
                            <button
                              key={d}
                              type="button"
                              disabled={requesting !== null}
                              onClick={() => requestAccess(d)}
                              className="neu-press flex-1 rounded-xl px-3 py-2.5 text-xs font-bold text-foreground hover:text-primary disabled:opacity-60"
                            >
                              {requesting === d ? "Requesting…" : `Next ${d} days`}
                            </button>
                          ))}
                        </div>
                      )}

                      {access?.status === "pending" && (
                        <p className="text-xs text-muted-foreground">Waiting for them to approve in Approvals.</p>
                      )}
                    </div>
                  )}

                  {granted && grantedDays >= 5 && (
                    loadingWeek ? (
                      <div className="h-32 mt-6 neu-inset rounded-xl flex items-center justify-center">
                        <LoadingInline />
                      </div>
                    ) : (
                      <WeekBusyBoard blocks={weekBlocks} days={grantedDays === 5 ? 5 : 7} />
                    )
                  )}
                </>
              )}
            </div>

            <div className="p-6 pt-4 mt-auto border-t border-slate-100/50 bg-slate-50/30 flex flex-col gap-3 sm:flex-row shrink-0">
              <button
                onClick={() => setChatOpen(true)}
                className="flex-1 neu-press inline-flex items-center justify-center gap-2 rounded-2xl px-6 py-3.5 text-sm font-bold text-white transition-transform hover:scale-105"
                style={{ background: "#5b5fc7", boxShadow: "0 8px 20px -6px rgba(91, 95, 199, 0.5)" }}
              >
                <MessageSquare className="size-4" /> Chat on Teams
              </button>
              {granted && (
                <button
                  onClick={() => goSchedule(true)}
                  className="flex-1 neu-press inline-flex items-center justify-center gap-2 rounded-2xl px-6 py-3.5 text-sm font-bold text-muted-foreground hover:text-foreground bg-white"
                >
                  <Search className="size-4" /> Find free slots
                </button>
              )}
              <button
                onClick={() => goSchedule(false)}
                className="flex-1 neu-press inline-flex items-center justify-center gap-2 rounded-2xl px-6 py-3.5 text-sm font-bold text-muted-foreground hover:text-foreground bg-white"
              >
                <Calendar className="size-4" /> Schedule Meeting
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedMember && chatOpen && (
        <ChatWidget
          email={selectedMember.mail || selectedMember.userPrincipalName || ""}
          name={memberDisplayName(selectedMember)}
          onClose={() => setChatOpen(false)}
        />
      )}
    </div>
  );
}
