"use client";

import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { CheckCircle2, Building2, Mail, Send } from "lucide-react";

const TRACKS = [
  {
    id: "Supply-Side" as const,
    title: "We host equipment",
    detail: "Other labs can use instruments at our facility.",
  },
  {
    id: "Demand-Side" as const,
    title: "We need access",
    detail: "We are looking for equipment and lab time elsewhere.",
  },
  {
    id: "Both" as const,
    title: "Both",
    detail: "We host some instruments and also need access to others.",
  },
];

const SCALES = [
  { value: "1-3 Units", label: "1 to 3 instruments or labs" },
  { value: "4-10 Units", label: "4 to 10 major instruments" },
  { value: "10+ Units", label: "A campus-wide central facility" },
  { value: "Seeking Access Only", label: "We only need access, we are not listing equipment" },
];

function SurveyIntentContent() {
  const searchParams = useSearchParams();
  const projectId = searchParams.get("project_id") || "11";
  const leadId = searchParams.get("lead_id") || "";

  const [lead, setLead] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const [participationIntent, setParticipationIntent] = useState("interested");
  const [track, setTrack] = useState<"Supply-Side" | "Demand-Side" | "Both">("Supply-Side");
  const [facilityCount, setFacilityCount] = useState("1-3 Units");
  const [comments, setComments] = useState("");

  useEffect(() => {
    if (!leadId) {
      setLoading(false);
      return;
    }
    const fetchLead = async () => {
      try {
        const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
        const res = await fetch(`${baseUrl}/leads/${leadId}`, { credentials: "include" });
        if (res.ok) {
          const data = await res.json();
          setLead(data);
          if (data.category === "Supply-Side" || data.category === "Demand-Side" || data.category === "Both") {
            setTrack(data.category);
          }
        }
      } catch (err) {
        console.error("Failed to load lead details", err);
      } finally {
        setLoading(false);
      }
    };
    fetchLead();
  }, [leadId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError("");

    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const replyText = `[Online Screening Intent Confirmation] Track: ${track}, Facilities: ${facilityCount}. Notes: ${comments || "Confirmed intent via online portal."}`;

      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/inbound-reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          sender_email: lead?.email || "participant@example.org",
          subject: "Sync demo: I want to try it",
          reply_text: replyText,
          lead_id: leadId ? parseInt(leadId, 10) : undefined,
          override_intent: participationIntent === "interested" ? "interested" : "needs_info",
        }),
      });

      if (res.ok) {
        setSubmitted(true);
      } else {
        setError("The response did not save. Please try again.");
      }
    } catch (err) {
      console.error(err);
      setError("The network request failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const fullName = [lead?.first_name, lead?.last_name].filter(Boolean).join(" ");

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <p className="text-sm text-muted-foreground">Loading your invitation…</p>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
        <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-8 text-center shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700">
            <CheckCircle2 className="h-7 w-7" />
          </div>
          <h1 className="mt-5 text-2xl font-semibold tracking-tight text-foreground">Response saved</h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            Thank you{fullName ? `, ${fullName}` : ""}. Sync has your answer
            {lead?.organization ? ` for ${lead.organization}` : ""}. You can close this page.
          </p>
          <dl className="mt-6 space-y-3 rounded-xl bg-secondary px-4 py-4 text-left text-sm">
            <div className="flex items-start justify-between gap-4">
              <dt className="text-muted-foreground">Answer</dt>
              <dd className="font-medium text-foreground">
                {participationIntent === "interested" ? "Count us in" : "Send more detail first"}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-4">
              <dt className="text-muted-foreground">Track</dt>
              <dd className="font-medium text-foreground">{TRACKS.find((item) => item.id === track)?.title}</dd>
            </div>
          </dl>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background px-4 py-10 sm:px-6">
      <form onSubmit={handleSubmit} className="mx-auto max-w-xl">
        <p className="text-sm font-medium text-primary">Sync Sync</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">Tell us if you want to take part</h1>
        <p className="mt-3 text-base leading-relaxed text-muted-foreground">
          This short form records your interest. The equipment survey comes in a later email.
        </p>

        <section className="mt-8 rounded-2xl border border-border bg-card p-5">
          {fullName ? (
            <div className="space-y-3">
              <div>
                <p className="text-lg font-semibold text-foreground">{fullName}</p>
                <p className="text-sm text-muted-foreground">{lead?.designation || "Invited contact"}</p>
              </div>
              <div className="flex flex-col gap-2 text-sm text-foreground">
                <p className="flex items-start gap-2">
                  <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <span>{lead?.organization || "Organization not listed"}</span>
                </p>
                {lead?.email ? (
                  <p className="flex items-start gap-2">
                    <Mail className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <span>{lead.email}</span>
                  </p>
                ) : null}
              </div>
            </div>
          ) : (
            <p className="text-sm leading-relaxed text-muted-foreground">
              This invitation could not be matched to a contact. You can still submit, and the team will match it to project {projectId}.
            </p>
          )}
        </section>

        <fieldset className="mt-8">
          <legend className="text-base font-semibold text-foreground">Do you want to be included?</legend>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Choice
              selected={participationIntent === "interested"}
              title="Count us in"
              detail="We want the next survey and a place in this cycle."
              onClick={() => setParticipationIntent("interested")}
            />
            <Choice
              selected={participationIntent === "needs_info"}
              title="Send more detail first"
              detail="We have a question before we decide."
              onClick={() => setParticipationIntent("needs_info")}
            />
          </div>
        </fieldset>

        <fieldset className="mt-8">
          <legend className="text-base font-semibold text-foreground">Which side fits you?</legend>
          <div className="mt-3 grid gap-3">
            {TRACKS.map((item) => (
              <Choice
                key={item.id}
                selected={track === item.id}
                title={item.title}
                detail={item.detail}
                onClick={() => setTrack(item.id)}
              />
            ))}
          </div>
        </fieldset>

        <fieldset className="mt-8">
          <legend className="text-base font-semibold text-foreground">How much equipment should we expect?</legend>
          <div className="mt-3 grid gap-3">
            {SCALES.map((item) => (
              <Choice
                key={item.value}
                selected={facilityCount === item.value}
                title={item.label}
                onClick={() => setFacilityCount(item.value)}
              />
            ))}
          </div>
        </fieldset>

        <label className="mt-8 block">
          <span className="text-base font-semibold text-foreground">Anything we should know?</span>
          <span className="mt-1 block text-sm text-muted-foreground">Optional. Name an instrument, a lab, or a question.</span>
          <textarea
            rows={4}
            value={comments}
            onChange={(e) => setComments(e.target.value)}
            placeholder="For example: HR-TEM, NMR, or cleanroom time"
            className="mt-3 w-full rounded-xl border border-input bg-card px-4 py-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </label>

        {error ? <p className="mt-4 text-sm text-red-700">{error}</p> : null}

        <button
          type="submit"
          disabled={submitting}
          className="mt-8 flex w-full items-center justify-center gap-2 rounded-xl bg-primary px-6 py-3.5 text-base font-semibold text-primary-foreground hover:opacity-95 disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
          {submitting ? "Saving…" : "Submit response"}
        </button>
      </form>
    </div>
  );
}

function Choice({
  selected,
  title,
  detail,
  onClick,
}: {
  selected: boolean;
  title: string;
  detail?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`rounded-xl border px-4 py-3 text-left transition-colors ${
        selected
          ? "border-primary bg-accent text-foreground ring-2 ring-primary/30"
          : "border-border bg-card text-foreground hover:bg-secondary"
      }`}
    >
      <span className="block text-sm font-semibold">{title}</span>
      {detail ? <span className="mt-1 block text-sm font-normal text-muted-foreground">{detail}</span> : null}
    </button>
  );
}

export default function SurveyIntentPage() {
  return (
    <Suspense fallback={<div className="p-12 text-center text-sm text-muted-foreground">Loading your invitation…</div>}>
      <SurveyIntentContent />
    </Suspense>
  );
}
