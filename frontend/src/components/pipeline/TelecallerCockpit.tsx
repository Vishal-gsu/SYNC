"use client";

import { useEffect, useRef, useState } from "react";
import { PhoneCall, CheckCircle2, RefreshCw, Layers, Sparkles, UserCheck, Phone } from "lucide-react";
import { CallScriptPanel } from "./CallScriptPanel";
import { CallDispositionBar } from "./CallDispositionBar";
import { InlineSurveyCard } from "./InlineSurveyCard";
import { LeadContextCard } from "./LeadContextCard";
import { LeadDetailModal } from "./LeadDetailModal";
import { toast } from "sonner";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { useAuth } from "@/components/AuthProvider";

interface LeadItem {
  id: number;
  project_id: number;
  first_name: string;
  last_name?: string;
  email?: string;
  phone?: string;
  organization?: string;
  designation?: string;
  nabl_code?: string;
  city?: string;
  state?: string;
  current_node_id?: number;
  current_node_name?: string;
  current_step?: number | null;
  current_node_key?: string;
  next_node_id?: number;
  category?: string;
  call_count?: number;
  last_call_at?: string;
  next_followup_at?: string;
  disposition?: string;
  shared_phone?: { id: number; name: string; email?: string; organization?: string }[];
  custom_data?: Record<string, any>;
  remarks?: Array<{ id: number; author: string; content: string; flagged?: boolean }>;
}

interface TelecallerCockpitProps {
  projectId?: number;
  projectTitle?: string;
  onBack?: () => void;
  focusLeadIds?: number[];
  canPickPeople?: boolean;
}

export function TelecallerCockpit({ projectId, projectTitle, onBack, focusLeadIds, canPickPeople }: TelecallerCockpitProps = {}) {
  const { user } = useAuth();
  const [queue, setQueue] = useState<LeadItem[]>([]);
  const [catalog, setCatalog] = useState<LeadItem[]>([]);
  const [showPicker, setShowPicker] = useState(Boolean(canPickPeople));
  const [draftIds, setDraftIds] = useState<number[]>(focusLeadIds || []);
  const chosenRef = useRef<number[] | null>(focusLeadIds && focusLeadIds.length ? focusLeadIds : null);
  const draftReady = useRef(false);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [callsCompletedToday, setCallsCompletedToday] = useState(0);
  const [surveysCompletedToday, setSurveysCompletedToday] = useState(0);

  const loadWork = () => {
    if (!projectId) return;
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
    fetch(`${baseUrl}/projects/${projectId}/work`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : { people: [] }))
      .then((data) => {
        const mine = (data.people || [])[0];
        if (!mine) return;
        setCallsCompletedToday(mine.calls || 0);
        setSurveysCompletedToday(mine.surveys || 0);
      })
      .catch(() => {});
  };

  // Call in progress state (Idle until caller explicitly clicks Start Call)
  const [isCallInProgress, setIsCallInProgress] = useState(false);
  const [lastContactNote, setLastContactNote] = useState(false);

  // 360-degree Lead Detail Inspection Modal
  const [detailModalLeadId, setDetailModalLeadId] = useState<number | null>(null);

  const seenAlerts = useState<string[]>([])[0];
  const fetchQueue = async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const params = new URLSearchParams();
      if (projectId) params.set("project_id", projectId.toString());
      if (canPickPeople) {
        params.set("view", "oversight");
        params.set("limit", "200");
      }
      const res = await fetch(`${baseUrl}/calling-queue/leads?${params.toString()}`, {
        credentials: "include",
      });
      if (res.ok) {
        const data = await res.json();
        let people: LeadItem[] = data.queue || [];
        const focus = (focusLeadIds || []).filter((id) => Number.isFinite(id));
        if (canPickPeople && projectId && focus.length) {
          const extra = new URLSearchParams();
          extra.set("project_id", String(projectId));
          extra.set("lead_ids", focus.join(","));
          extra.set("limit", "200");
          const extraRes = await fetch(`${baseUrl}/calling-queue/leads?${extra.toString()}`, { credentials: "include" });
          if (extraRes.ok) {
            const extraData = await extraRes.json();
            const have = new Set(people.map((person) => person.id));
            (extraData.queue || []).forEach((person: LeadItem) => {
              if (!have.has(person.id)) people.push(person);
            });
          }
        }
        setCatalog(people);
        if (chosenRef.current === null && focus.length) chosenRef.current = focus;
        const active = chosenRef.current;
        const dial = active && active.length ? people.filter((person) => active.includes(person.id)) : people;
        setQueue(dial.length ? dial : people);
        if (!draftReady.current) {
          draftReady.current = true;
          setDraftIds(active && active.length ? active : people.map((person) => person.id));
        }
        if (!quiet) {
          setCurrentIndex(0);
          setIsCallInProgress(false);
        }
        (data.alerts || []).forEach((alert: { lead_id: number; name: string; at: string }) => {
          const key = `${alert.lead_id}:${alert.at}`;
          if (seenAlerts.includes(key)) return;
          seenAlerts.push(key);
          toast.warning(`Call ${alert.name} at ${alert.at}.`);
        });
      } else {
        toast.error("Failed to load calling queue");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error loading queue");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchQueue();
    loadWork();
    const timer = window.setInterval(() => { void fetchQueue(true); }, 30000);
    return () => window.clearInterval(timer);
  }, [projectId, canPickPeople]);

  const releaseCurrentLead = (leadId: number) => {
    setIsCallInProgress(false);
    setQueue((prev) => prev.filter((item) => item.id !== leadId));
    setCurrentIndex(0);
    loadWork();
  };

  const isLater = (lead: LeadItem) => {
    if (lead.disposition !== "Callback Scheduled" || !lead.next_followup_at) return false;
    const raw = lead.next_followup_at;
    const when = new Date(raw.endsWith("Z") || raw.includes("+") ? raw : `${raw}Z`);
    return when.getTime() > Date.now();
  };
  const formatWhen = (raw?: string) => {
    if (!raw) return "";
    const when = new Date(raw.endsWith("Z") || raw.includes("+") ? raw : `${raw}Z`);
    return when.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
  };
  const later = queue.filter(isLater);
  const callable = queue.filter((lead) => !isLater(lead));
  const safeIndex = Math.min(currentIndex, Math.max(callable.length - 1, 0));
  const currentLead = callable[safeIndex] || null;

  const handleStartCall = () => {
    if (!currentLead) return;
    setIsCallInProgress(true);
    toast.info(`Connected with ${currentLead.first_name}. Timer started.`);
  };

  const [pendingSeconds, setPendingSeconds] = useState(0);
  const [pendingDisposition, setPendingDisposition] = useState("Connected");
  const [pendingCallback, setPendingCallback] = useState("");
  const [pendingTag, setPendingTag] = useState("");
  const [draft, setDraft] = useState<{ form_id?: number; answers: Record<string, any>; remark?: string } | null>(null);

  const handleCancelCall = (seconds = 0) => {
    setIsCallInProgress(false);
    setPendingSeconds(seconds);
    if (seconds <= 0) toast.info("Call disconnected.");
  };

  const logCall = async (info: { disposition: string; durationSeconds: number; scheduledCallback?: string; tag?: string }) => {
    if (!currentLead) return;
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
    const res = await fetch(`${baseUrl}/calling-queue/leads/${currentLead.id}/complete-call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        disposition: info.disposition,
        duration_seconds: info.durationSeconds,
        scheduled_callback: info.disposition === "Callback Scheduled" ? info.scheduledCallback : undefined,
        log_only: true,
        remark: [info.tag, draft?.remark].filter(Boolean).join(". ") || undefined,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast.error(typeof err.detail === "string" ? err.detail : "Could not save this call on the person");
      return;
    }
    const data = await res.json().catch(() => ({}));
    setQueue((prev) => prev.map((item) => item.id === currentLead.id ? {
      ...item,
      disposition: info.disposition,
      call_count: (item.call_count || 0) + 1,
      next_followup_at: data.next_followup_at || (info.disposition === "Callback Scheduled" ? info.scheduledCallback : undefined),
      remarks: [{ id: Date.now(), author: "You", content: info.disposition }, ...(item.remarks || [])].slice(0, 3),
    } : item));
    toast.success(info.disposition === "Callback Scheduled"
      ? "Callback saved. They stay assigned to you, and they are not in today's call list."
      : `${info.disposition} saved on this person.`);
    loadWork();
  };

  const handleCompleteCall = async (payload: {
    disposition: string;
    duration_seconds: number;
    scheduled_callback?: string;
    advance_to_next: boolean;
    remark?: string;
  }) => {
    if (!currentLead) return;
    setActionLoading(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(
        `${baseUrl}/calling-queue/leads/${currentLead.id}/complete-call`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            disposition: payload.disposition,
            duration_seconds: payload.duration_seconds,
            scheduled_callback: payload.scheduled_callback,
            advance_to_next: payload.advance_to_next,
            remark: payload.remark,
          }),
        }
      );

      if (res.ok) {
        toast.success(`Call logged: ${payload.disposition}`);
        if (queue.length <= 1) {
          setIsCallInProgress(false);
          setLastContactNote(true);
          loadWork();
        } else {
          setLastContactNote(false);
          releaseCurrentLead(currentLead.id);
        }
      } else {
        toast.error("Failed to record call");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error");
    } finally {
      setActionLoading(false);
    }
  };

  const handleSubmitSurvey = async (payload: {
    survey_type: string;
    form_id?: number;
    track: string;
    answers: Record<string, any>;
    advance_to_next: boolean;
    remark?: string;
  }): Promise<boolean> => {
    if (!currentLead) return false;
    setActionLoading(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(
        `${baseUrl}/calling-queue/leads/${currentLead.id}/complete-call`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            disposition: pendingDisposition || "Connected",
            duration_seconds: pendingSeconds,
            survey_data: payload.answers,
            survey_type: payload.survey_type,
            form_id: payload.form_id,
            track: payload.track,
            save_form: !payload.advance_to_next,
            advance_to_next: payload.advance_to_next,
            remark: payload.remark,
          }),
        }
      );

      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(data.current_step ? `Moved to step ${data.current_step}.` : "Moved to the next step.");
        setQueue((prev) => prev.map((item) => item.id === currentLead.id ? {
          ...item,
          current_step: data.current_step ?? item.current_step,
          current_node_id: data.current_node_id ?? item.current_node_id,
          current_node_name: data.current_node_name ?? item.current_node_name,
          current_node_key: data.current_node_key ?? item.current_node_key,
        } : item));
        return true;
      } else {
        toast.error(typeof data.detail === "string" ? data.detail : "Fill the form before sending this person on.");
      }
      return false;
    } catch (err) {
      console.error(err);
      toast.error("Network error submitting survey");
      return false;
    } finally {
      setActionLoading(false);
    }
  };

  const applySelection = (ids: number[]) => {
    if (!ids.length) {
      toast.error("Select at least one person to call");
      return;
    }
    chosenRef.current = ids;
    const dial = catalog.filter((person) => ids.includes(person.id));
    setQueue(dial.length ? dial : catalog);
    setCurrentIndex(0);
    setIsCallInProgress(false);
    setShowPicker(false);
  };

  const peoplePicker = canPickPeople && showPicker ? (
    <div className="rounded-2xl border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-bold text-foreground">Choose who to call</p>
          <p className="text-[11px] text-muted-foreground">Tick the people for this sitting, then start. The script in the middle uses Edit Guide, and that save is for the whole project.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => setDraftIds(catalog.map((person) => person.id))} className="rounded-xl border border-border px-3 py-1.5 text-[11px] font-semibold">
            Select all
          </button>
          <button type="button" onClick={() => applySelection(draftIds)} className="rounded-xl bg-primary px-3 py-1.5 text-[11px] font-bold text-primary-foreground">
            Call {draftIds.length || ""} selected
          </button>
        </div>
      </div>
      <div className="mt-3 max-h-40 space-y-1 overflow-y-auto">
        {catalog.length === 0 && <p className="text-xs text-muted-foreground">Nobody is in the calling list yet. You can still edit the script below.</p>}
        {catalog.map((person) => (
          <label key={person.id} className="flex items-center gap-2 rounded-lg px-1 py-1 text-xs text-foreground">
            <input
              type="checkbox"
              checked={draftIds.includes(person.id)}
              onChange={() => setDraftIds((prev) => prev.includes(person.id) ? prev.filter((id) => id !== person.id) : [...prev, person.id])}
            />
            <span>{person.first_name} {person.last_name || ""} · {person.organization || person.phone || "No organisation"}</span>
          </label>
        ))}
      </div>
    </div>
  ) : null;

  if (loading) {
    return <LoadingScreen label="Loading calling queue..." />;
  }

  // Empty Queue State
  if (!currentLead) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-4 px-4 py-8 text-center">
        <div className="flex w-full items-center justify-between gap-2">
          {onBack ? (
            <button type="button" onClick={onBack} className="rounded-xl border border-border px-3 py-2 text-xs font-bold text-foreground">
              Back to calling list
            </button>
          ) : <span />}
          {canPickPeople && (
            <button type="button" onClick={() => setShowPicker((open) => !open)} className="rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground">
              {showPicker ? "Hide people" : "Choose people"}
            </button>
          )}
        </div>
        <div className="w-full text-left">{peoplePicker}</div>
        <div className="neu-inset grid h-16 w-16 place-items-center rounded-3xl text-primary bg-primary/5">
          <CheckCircle2 className="h-8 w-8" />
        </div>
        <h2 className="text-2xl font-bold tracking-tight text-foreground">
          {later.length ? "Nobody to call right now" : lastContactNote ? "That's all for now" : canPickPeople ? "Pick someone, or edit the script" : "Queue is clear"}
        </h2>
        <p className="mt-2 text-xs sm:text-sm text-muted-foreground max-w-md">
          {later.length
            ? "These people have a callback at a later time. Do not call them before that."
            : lastContactNote
            ? "This call is saved. We will notify you if anyone else is added to your queue."
            : canPickPeople
            ? "Use Edit Guide on the script to change the greeting, the pitch, and the answers. Choose people above when you are ready to call."
            : "No one is waiting. When more people are assigned to you, they will show up here."}
        </p>
        <div className="w-full text-left">
          <CallScriptPanel
            lead={{ first_name: "the person", organization: "their organisation" }}
            callerName={user?.name || user?.username?.split("@")[0] || "our outreach team"}
            projectName={projectTitle}
            projectId={projectId}
          />
        </div>
        {later.length > 0 && (
          <ul className="mt-4 w-full max-w-md space-y-2 text-left text-xs">
            {later.map((item) => (
              <li key={item.id} className="rounded-xl border border-border bg-card px-3 py-2 text-foreground">
                <span className="font-semibold">{item.first_name} {item.last_name || ""}</span>
                <span className="mt-1 block text-muted-foreground">Callback {formatWhen(item.next_followup_at)}. Do not call before then.</span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex items-center gap-4 text-xs font-semibold text-muted-foreground">
          <span>Calls completed today: <strong className="text-foreground font-mono">{callsCompletedToday}</strong></span>
          <span>•</span>
          <span>Surveys completed: <strong className="text-foreground font-mono">{surveysCompletedToday}</strong></span>
        </div>
        <button
          type="button"
          onClick={() => { void fetchQueue(); }}
          className="mt-6 flex items-center gap-2 rounded-2xl bg-primary px-6 py-3 text-xs font-bold text-primary-foreground shadow-md shadow-primary/20 hover:opacity-90 active:scale-95 transition-all cursor-pointer"
        >
          <RefreshCw className="h-4 w-4" />
          <span>Check for New Assigned Leads</span>
        </button>
      </div>
    );
  }

  const currentLeadName = `${currentLead.first_name || ""} ${currentLead.last_name || ""}`.trim();

  return (
    <div className="mx-auto flex w-full max-w-[1900px] flex-col gap-4 px-2 pb-8 sm:px-4">
      {/* Top Telecaller Metrics Bar - Warm Neumorphic Tokens */}
      <div className="flex flex-col gap-3 rounded-3xl neu-flat border border-border/60 bg-card p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="neu-inset grid h-10 w-10 place-items-center rounded-2xl text-primary bg-primary/5">
            <PhoneCall className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-bold text-foreground tracking-tight">Telecaller Calling Cockpit</h1>
            <p className="text-xs text-muted-foreground">
              {canPickPeople ? "Edit Guide on the script changes it for every caller. Choose people, then start the call." : "High-velocity, zero-typing dialer & screening workspace"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 sm:gap-3 text-xs flex-wrap">
          {onBack && (
            <button type="button" onClick={onBack} className="rounded-xl border border-border px-3 py-1.5 text-xs font-bold text-foreground">
              Back to calling list
            </button>
          )}
          {canPickPeople && (
            <button type="button" onClick={() => setShowPicker((open) => !open)} className="rounded-xl bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground">
              {showPicker ? "Hide people" : "Choose people"}
            </button>
          )}
          <div className="neu-inset rounded-2xl px-3.5 py-1.5 flex items-center gap-2">
            <span className="text-muted-foreground">Calls Logged:</span>
            <strong className="font-mono text-foreground font-bold">{callsCompletedToday}</strong>
          </div>

          <div className="neu-inset rounded-2xl px-3.5 py-1.5 flex items-center gap-2">
            <span className="text-muted-foreground">Surveys Done:</span>
            <strong className="font-mono text-primary font-bold">{surveysCompletedToday}</strong>
          </div>

          <div className="neu-inset rounded-2xl px-3.5 py-1.5 flex items-center gap-2">
            <span className="text-muted-foreground">In Queue:</span>
            <strong className="font-mono text-foreground font-bold">{callable.length}</strong>
          </div>

          <button
            type="button"
            onClick={() => { void fetchQueue(); }}
            className="neu-press grid h-8 w-8 place-items-center rounded-xl border border-border/50 text-muted-foreground hover:text-foreground cursor-pointer transition-all"
            title="Refresh queue"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {peoplePicker}

      {later.length > 0 && (
        <div className="rounded-2xl border border-border bg-card p-3">
          <p className="text-xs font-bold text-foreground">Do not call before the callback time</p>
          <ul className="mt-2 space-y-1 text-xs">
            {later.map((item) => (
              <li key={item.id} className="flex flex-col gap-0.5 text-foreground sm:flex-row sm:justify-between">
                <span>{item.first_name} {item.last_name || ""} · {item.organization || "No organisation"}</span>
                <span className="text-muted-foreground">Callback {formatWhen(item.next_followup_at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Main 3-Column Work Cockpit */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-3">
          <LeadContextCard
            lead={currentLead}
            currentIndex={safeIndex}
            totalLeads={callable.length}
            onPrevLead={() => {
              setIsCallInProgress(false);
              setCurrentIndex((c) => Math.max(0, c - 1));
            }}
            onNextLead={() => {
              setIsCallInProgress(false);
              setCurrentIndex((c) => Math.min(callable.length - 1, c + 1));
            }}
            onOpenLeadDetail={(id) => setDetailModalLeadId(id)}
            onDump={(projectId || currentLead.project_id) ? async (ids, reason) => {
              const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
              const res = await fetch(`${baseUrl}/projects/${projectId || currentLead.project_id}/leads/dump`, {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ lead_ids: ids, reason }),
              });
              const data = await res.json().catch(() => ({}));
              if (!res.ok) {
                toast.error(typeof data.detail === "string" ? data.detail : "Could not dump");
                return;
              }
              toast.success(data.message || "Dumped");
              const gone = new Set(ids);
              setQueue((prev) => prev.filter((item) => !gone.has(item.id)));
              setCatalog((prev) => prev.filter((item) => !gone.has(item.id)));
              setIsCallInProgress(false);
            } : undefined}
          />
        </div>

        {/* Middle Column: Interactive Dynamic Call Script (5 cols) - Smooth Scroll & Editable */}
        <div className="min-w-0 xl:col-span-5">
          <CallScriptPanel
            lead={currentLead}
            callerName={user?.name || user?.username?.split("@")[0] || "our outreach team"}
            projectName={projectTitle}
            projectId={projectId}
          />
        </div>

        {/* Right Column: Embedded Point & Click Survey Form (4 cols) - Editable Questions */}
        <div className="min-w-0 xl:col-span-4">
          <InlineSurveyCard
            leadId={currentLead.id}
            leadName={currentLeadName}
            stepNumber={currentLead.current_step}
            surveyType={currentLead.current_node_key?.includes("step_6") ? "survey_2" : "survey_1"}
            onDraft={setDraft}
            onSubmitSurvey={handleSubmitSurvey}
            isLoading={actionLoading}
            projectId={projectId}
          />
        </div>
      </div>

      {pendingCallback && (
        <p className="text-xs text-foreground">Callback time kept for Next: {new Date(pendingCallback).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</p>
      )}
      {/* Docked Call Disposition & Keyboard Bar - Manual Start Timer & Neumorphic Styling */}
      {lastContactNote && (
        <p className="rounded-2xl border border-border bg-card px-4 py-3 text-sm text-foreground">
          That&apos;s all for now. We will notify you once we get another contact.
        </p>
      )}
      <div className="shrink-0">
        <CallDispositionBar
          onCompleteCall={handleCompleteCall}
          isLoading={actionLoading}
          leadName={currentLeadName}
          isCallInProgress={isCallInProgress}
          onStartCall={handleStartCall}
          onCancelCall={handleCancelCall}
          onRememberOutcome={(info) => {
            setPendingDisposition(info.disposition);
            setPendingCallback(info.scheduledCallback || "");
            setPendingTag(info.tag || "");
            if (info.durationSeconds > 0) setPendingSeconds(info.durationSeconds);
            void logCall(info);
          }}
          onNextLead={() => {
            setIsCallInProgress(false);
            setCurrentIndex((prev) => Math.min(callable.length - 1, prev + 1));
          }}
          onPrevLead={() => {
            setIsCallInProgress(false);
            setCurrentIndex((prev) => Math.max(0, prev - 1));
          }}
          hasNextLead={safeIndex < callable.length - 1}
          hasPrevLead={safeIndex > 0}
          callBlocked={currentLead && isLater(currentLead) ? `Callback is ${formatWhen(currentLead.next_followup_at)}. Do not call before then.` : undefined}
        />
      </div>

      {/* Universal 360-Degree Lead Profile & Interaction Modal */}
      {detailModalLeadId && (
        <LeadDetailModal
          leadId={detailModalLeadId}
          onClose={() => setDetailModalLeadId(null)}
          onLeadUpdated={fetchQueue}
        />
      )}
    </div>
  );
}
