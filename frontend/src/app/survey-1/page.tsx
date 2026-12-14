"use client";

import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  Building2,
  User,
  Mail,
  Send,
  Award,
  Star,
  Sparkles,
  ClipboardList,
  Layers,
  Phone,
  Plus,
  Trash2,
  HelpCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";

const DOMAIN_OPTIONS = [
  "Tasks and meetings",
  "Lead follow-up",
  "Outlook mail",
  "Team roles",
  "Surveys",
  "Dashboards",
];

function Survey1Content() {
  const searchParams = useSearchParams();
  const leadId = searchParams.get("lead_id") || "";
  const surveyToken = searchParams.get("token") || "";
  const projectId = searchParams.get("project_id") || "11";

  const [lead, setLead] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Form State
  const [familiar, setFamiliar] = useState<string>("Yes");
  const [track, setTrack] = useState<"Demand-Side" | "Supply-Side" | "Both">("Demand-Side");
  const [selectedDomains, setSelectedDomains] = useState<string[]>(["Tasks and meetings"]);
  const [interestLevel, setInterestLevel] = useState<number>(5);
  const [sponsorship, setSponsorship] = useState<string>("Maybe Later");
  const [remark, setRemark] = useState<string>("");

  // Dynamic Custom Questions
  const [customQuestions, setCustomQuestions] = useState<{ question: string; answer: string }[]>([]);

  useEffect(() => {
    if (!leadId) {
      setLoading(false);
      return;
    }
    const fetchLeadData = async () => {
      try {
        const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
        // Attempt public screening endpoint first
        let res = surveyToken
          ? await fetch(`${baseUrl}/public/surveys/screening/${leadId}?token=${encodeURIComponent(surveyToken)}`)
          : new Response(null, { status: 404 });
        if (!res.ok) {
          // Fallback to internal lead route
          res = await fetch(`${baseUrl}/leads/${leadId}`, { credentials: "include" });
        }
        if (res.ok) {
          const data = await res.json();
          setLead(data);
          if (data.existing_track || data.category) {
            setTrack((data.existing_track || data.category) as any);
          }
          if (data.existing_answers) {
            const ans = data.existing_answers;
            if (ans.familiar_with_sync) setFamiliar(ans.familiar_with_sync);
            if (ans.equipment_domains) setSelectedDomains(ans.equipment_domains);
            if (ans.conclave_interest_level) setInterestLevel(ans.conclave_interest_level);
            if (ans.sponsorship_or_exhibition) setSponsorship(ans.sponsorship_or_exhibition);
            if (ans.custom_questions && Array.isArray(ans.custom_questions)) {
              setCustomQuestions(ans.custom_questions);
            }
          }
        }
      } catch (err) {
        console.error("Failed to load lead details", err);
      } finally {
        setLoading(false);
      }
    };
    fetchLeadData();
  }, [leadId]);

  const toggleDomain = (domain: string) => {
    if (selectedDomains.includes(domain)) {
      if (selectedDomains.length > 1) {
        setSelectedDomains(selectedDomains.filter((d) => d !== domain));
      }
    } else {
      setSelectedDomains([...selectedDomains, domain]);
    }
  };

  const addCustomQuestion = () => {
    setCustomQuestions([...customQuestions, { question: "", answer: "" }]);
  };

  const updateCustomQuestion = (index: number, field: "question" | "answer", value: string) => {
    const updated = [...customQuestions];
    updated[index][field] = value;
    setCustomQuestions(updated);
  };

  const removeCustomQuestion = (index: number) => {
    setCustomQuestions(customQuestions.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);

    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const payload = {
        survey_type: "survey_1",
        track: track,
        answers: {
          familiar_with_sync: familiar,
          equipment_domains: selectedDomains,
          conclave_interest_level: interestLevel,
          sponsorship_or_exhibition: sponsorship,
        },
        custom_questions: customQuestions.filter((q) => q.question.trim()),
        remark: remark.trim() || undefined,
        summary_verdict: `Survey 1 Completed: ${track} (${selectedDomains.join(", ")})`,
      };

      // Try public route first
      let res = surveyToken
        ? await fetch(`${baseUrl}/public/surveys/screening/${leadId}?token=${encodeURIComponent(surveyToken)}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        : new Response(null, { status: 404 });

      if (!res.ok) {
        // Fallback to internal authenticated survey submission
        res = await fetch(`${baseUrl}/leads/${leadId}/surveys`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(payload),
        });
      }

      if (res.ok) {
        setSubmitted(true);
      } else {
        alert("Failed to submit screening survey. Please verify and try again.");
      }
    } catch (err) {
      console.error(err);
      alert("Network error submitting Survey 1 form.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-purple-600 border-t-transparent" />
          <p className="text-sm font-medium text-muted-foreground">Loading Survey 1 Screening Form...</p>
        </div>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950 p-4">
        <div className="w-full max-w-lg rounded-3xl border border-purple-500/30 bg-card p-8 text-center shadow-xl backdrop-blur-md space-y-5 animate-in fade-in-50 duration-300">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-purple-500/15 text-purple-600 dark:text-purple-400">
            <CheckCircle2 className="h-10 w-10" />
          </div>
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-foreground">
              Survey 1 Screening Received
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              Thank you, <strong>{lead?.first_name || "there"}</strong>. Your answer about using Sync has been saved.
            </p>
          </div>

          <div className="rounded-2xl bg-secondary/50 p-4 text-xs text-left space-y-2.5 border border-border/60">
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">Assigned Track:</span>
              <span className="rounded-md bg-purple-500/20 px-2.5 py-0.5 font-bold text-purple-700 dark:text-purple-300 border border-purple-500/30">
                {track}
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">Parts of Sync:</span>
              <span className="text-foreground font-medium text-right max-w-[240px] truncate">
                {selectedDomains.join(", ")}
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">Want to use Sync:</span>
              <span className="text-orange-600 dark:text-orange-400 font-bold flex items-center gap-1">
                {"★".repeat(interestLevel)} ({interestLevel}/5)
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-muted-foreground">Operations Review:</span>
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                <Award className="h-3 w-3" /> Escalated to Operations Review Desk
              </span>
            </div>
          </div>

          <p className="text-xs text-muted-foreground pt-1">
            The next note is based on this answer and will go to <strong>{lead?.email || "your email"}</strong>.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 py-10 px-4 flex flex-col items-center justify-center">
      <div className="w-full max-w-2xl space-y-6">
        {/* Header Banner */}
        <div className="overflow-hidden rounded-3xl border border-purple-500/30 bg-gradient-to-br from-purple-700 via-indigo-700 to-primary p-6 text-white shadow-xl relative">
          <div className="relative z-10 space-y-2">
            <div className="flex items-center gap-2">
              <span className="rounded-full bg-white/20 px-3 py-0.5 text-xs font-bold tracking-wider uppercase backdrop-blur-md">
                Sync Sync • Survey 1
              </span>
              <span className="rounded-full bg-emerald-400/20 px-2.5 py-0.5 text-xs font-semibold text-emerald-200 border border-emerald-300/30">
                Step 4: Survey 1
              </span>
            </div>
            <h1 className="text-2xl font-black tracking-tight sm:text-3xl">
              How would you use Sync?
            </h1>
            <p className="text-xs text-white/80 max-w-xl leading-relaxed">
              You already said you want to try Sync. This form tells us which parts you would use, and whether you want a walkthrough.
            </p>
          </div>

          {/* Lead Context Pill */}
          {lead && (
            <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl bg-black/25 p-3 text-xs backdrop-blur-md border border-white/10">
              <div className="flex items-center gap-1.5">
                <User className="h-3.5 w-3.5 text-white/70" />
                <span className="font-semibold text-white">
                  {lead.first_name} {lead.last_name || ""}
                </span>
              </div>
              <span className="text-white/40">•</span>
              <div className="flex items-center gap-1.5">
                <Building2 className="h-3.5 w-3.5 text-white/70" />
                <span className="text-white/90">{lead.organization || "Research Organization"}</span>
              </div>
              {lead.email && (
                <>
                  <span className="text-white/40">•</span>
                  <div className="flex items-center gap-1.5">
                    <Mail className="h-3.5 w-3.5 text-white/70" />
                    <span className="text-white/80">{lead.email}</span>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Survey Form Card */}
        <form
          onSubmit={handleSubmit}
          className="rounded-3xl border border-border/60 bg-card p-6 sm:p-8 shadow-sm space-y-6"
        >
          {/* Q1: Familiarity with Sync */}
          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <span>1. Have you opened Sync before?</span>
              <span className="text-rose-500">*</span>
            </label>
            <div className="grid grid-cols-3 gap-2.5">
              {["Yes", "Somewhat", "No"].map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setFamiliar(option)}
                  className={cn(
                    "rounded-2xl border py-2.5 px-3 text-center text-xs font-semibold transition-all cursor-pointer",
                    familiar === option
                      ? "border-purple-600 bg-purple-600 text-white shadow-sm ring-1 ring-purple-500"
                      : "border-border/60 bg-secondary/30 text-muted-foreground hover:bg-secondary hover:text-foreground"
                  )}
                >
                  {option}
                </button>
              ))}
            </div>
          </div>

          {/* Q2: Ops Segregation Track */}
          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              <span className="flex items-center gap-1.5">
                <span>2. How do you want to try Sync?</span>
                <span className="text-rose-500">*</span>
              </span>
              <span className="text-[11px] font-normal text-purple-600 dark:text-purple-400">
                Determines Step 5 Ops Segregation
              </span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {[
                {
                  key: "Demand-Side",
                  title: "On my own work",
                  desc: "I want to try Sync for my own tasks first.",
                  badge: "Personal trial",
                },
                {
                  key: "Supply-Side",
                  title: "With my team",
                  desc: "I can run Sync for the people I work with.",
                  badge: "Team trial",
                },
                {
                  key: "Both",
                  title: "Both",
                  desc: "I will try it myself and help others start.",
                  badge: "Trial and onboard",
                },
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setTrack(opt.key as any)}
                  className={cn(
                    "flex flex-col text-left rounded-2xl border p-3.5 transition-all cursor-pointer relative",
                    track === opt.key
                      ? "border-purple-600 bg-purple-500/10 text-foreground ring-1 ring-purple-500 shadow-sm"
                      : "border-border/60 bg-secondary/30 text-muted-foreground hover:bg-secondary hover:text-foreground"
                  )}
                >
                  <span className="font-bold text-xs">{opt.title}</span>
                  <span className="text-[11px] text-muted-foreground mt-0.5 leading-snug">{opt.desc}</span>
                  <span
                    className={cn(
                      "mt-2 text-[10px] font-bold px-2 py-0.5 rounded-md inline-block w-fit",
                      track === opt.key
                        ? "bg-purple-600 text-white"
                        : "bg-secondary text-muted-foreground"
                    )}
                  >
                    {opt.badge}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Q3: Equipment Domains (Multi-Select) */}
          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              <span>3. Which parts of Sync matter to you?</span>
              <span className="text-[11px] font-normal text-muted-foreground">Select all that apply</span>
            </label>
            <div className="flex flex-wrap gap-2">
              {DOMAIN_OPTIONS.map((domain) => {
                const selected = selectedDomains.includes(domain);
                return (
                  <button
                    key={domain}
                    type="button"
                    onClick={() => toggleDomain(domain)}
                    className={cn(
                      "rounded-xl border px-3 py-1.5 text-xs font-medium transition-all cursor-pointer",
                      selected
                        ? "border-purple-600 bg-purple-600 text-white shadow-xs"
                        : "border-border/60 bg-secondary/30 text-muted-foreground hover:bg-secondary hover:text-foreground"
                    )}
                  >
                    {domain}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Q4: REACH 2026 Interest Level (1-5) */}
          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground block">
              4. How much do you want to use Sync this month?
            </label>
            <div className="flex items-center gap-2">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => setInterestLevel(star)}
                  className={cn(
                    "flex h-11 w-11 items-center justify-center rounded-2xl border text-sm transition-all cursor-pointer",
                    interestLevel >= star
                      ? "border-amber-500/50 bg-amber-500/15 text-amber-500 shadow-xs scale-105"
                      : "border-border/60 bg-secondary/30 text-muted-foreground/40 hover:text-muted-foreground"
                  )}
                >
                  <Star className={cn("h-5 w-5", interestLevel >= star ? "fill-amber-500" : "")} />
                </button>
              ))}
              <span className="text-xs font-semibold text-muted-foreground ml-3">
                {interestLevel === 5 ? "Ready to start" : interestLevel >= 3 ? "Interested" : "Not sure yet"}
              </span>
            </div>
          </div>

          {/* Q5: Sponsorship / Exhibition Interest */}
          <div className="space-y-2">
            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground block">
              5. Do you want a short walkthrough after this?
            </label>
            <div className="grid grid-cols-3 gap-2.5">
              {["Yes", "Maybe Later", "No"].map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setSponsorship(opt)}
                  className={cn(
                    "rounded-2xl border py-2.5 px-3 text-center text-xs font-semibold transition-all cursor-pointer",
                    sponsorship === opt
                      ? "border-emerald-600 bg-emerald-600 text-white shadow-sm ring-1 ring-emerald-500"
                      : "border-border/60 bg-secondary/30 text-muted-foreground hover:bg-secondary hover:text-foreground"
                  )}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>

          {/* Dynamic Custom Questions: User Requirement "get option to add new question asked" */}
          <div className="space-y-3 pt-2 border-t border-border/50">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <HelpCircle className="h-3.5 w-3.5 text-purple-500" />
                <span>Custom Questions &amp; Specific Requirements</span>
              </label>
              <button
                type="button"
                onClick={addCustomQuestion}
                className="flex items-center gap-1 text-xs font-bold text-purple-600 dark:text-purple-400 hover:underline cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Question</span>
              </button>
            </div>

            {customQuestions.length > 0 && (
              <div className="space-y-2.5">
                {customQuestions.map((q, idx) => (
                  <div
                    key={idx}
                    className="flex flex-col sm:flex-row items-center gap-2 rounded-2xl bg-secondary/30 p-2.5 border border-border/50"
                  >
                    <input
                      type="text"
                      placeholder="e.g., Specific Instrument Model or Turnaround Requirement"
                      value={q.question}
                      onChange={(e) => updateCustomQuestion(idx, "question", e.target.value)}
                      className="w-full sm:w-1/2 rounded-xl border border-border bg-background px-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground"
                    />
                    <input
                      type="text"
                      placeholder="Answer / Specification"
                      value={q.answer}
                      onChange={(e) => updateCustomQuestion(idx, "answer", e.target.value)}
                      className="w-full sm:w-1/2 rounded-xl border border-border bg-background px-3 py-1.5 text-xs text-foreground placeholder:text-muted-foreground"
                    />
                    <button
                      type="button"
                      onClick={() => removeCustomQuestion(idx)}
                      className="rounded-xl p-2 text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                      title="Remove custom question"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Remarks & Notes */}
          <div className="space-y-2 pt-2 border-t border-border/50">
            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground block">
              Additional Remarks &amp; Lab Notes
            </label>
            <textarea
              rows={2}
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder="Provide any additional specifications, facility scheduling constraints, or notes for Operations Review team..."
              className="w-full rounded-2xl border border-border bg-background p-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-1 focus:ring-purple-500"
            />
          </div>

          {/* Submit CTA */}
          <div className="pt-4 border-t border-border/60">
            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 via-indigo-600 to-primary py-3.5 text-sm font-bold text-white shadow-lg shadow-purple-600/20 hover:opacity-95 active:scale-98 disabled:opacity-50 transition-all cursor-pointer"
            >
              {submitting ? (
                <>
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  <span>Submitting Survey 1 Screening...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-4 w-4" />
                  <span>Submit Survey 1 &amp; Proceed to Operations Segregation &rarr;</span>
                </>
              )}
            </button>
          </div>
        </form>

        {/* Footer */}
        <div className="text-center text-xs text-muted-foreground space-y-1">
          <p>© 2026 Indian Science, Technology and Engineering facilities Map (Sync)</p>
          <p>Office of the Principal Scientific Adviser to the Government of India</p>
        </div>
      </div>
    </div>
  );
}

export default function Survey1Page() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-purple-600 border-t-transparent" />
        </div>
      }
    >
      <Survey1Content />
    </Suspense>
  );
}
