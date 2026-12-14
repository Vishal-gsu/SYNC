"use client";

import { useEffect, useState } from "react";
import { ClipboardList, CheckCircle2, Star, Send, Edit3, Check, MessageSquare } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface SurveyQuestion {
  key: string;
  label: string;
  type: "single_choice" | "multi_chips" | "rating" | "text" | "long";
  options?: string[];
  default?: any;
}

interface CallForm {
  id: number;
  title: string;
  kind: string;
  step_number?: number;
  on_your_step: boolean;
  filled?: boolean;
  filled_by?: string | null;
  items?: Array<{ label: string; value: string }>;
  questions: Array<{ id: string; label: string; type: string; options?: Array<{ label: string } | string> }>;
}

interface InlineSurveyCardProps {
  leadId: number;
  leadName: string;
  surveyType?: "survey_1" | "survey_2";
  stepNumber?: number | null;
  onDraft?: (draft: { form_id?: number; answers: Record<string, any>; remark?: string }) => void;
  onSubmitSurvey: (payload: {
    survey_type: string;
    form_id?: number;
    track: string;
    answers: Record<string, any>;
    advance_to_next: boolean;
    remark?: string;
  }) => Promise<boolean>;
  isLoading: boolean;
  projectId?: number;
  onRemarkSaved?: () => void;
}

function answersComplete(questions: SurveyQuestion[], answers: Record<string, any>) {
  if (!questions.length) return false;
  return questions.every((question) => {
    const value = answers[question.key];
    if (Array.isArray(value)) return value.some((item) => String(item).trim());
    if (typeof value === "number") return value > 0;
    return String(value ?? "").trim().length > 0;
  });
}

function asCardQuestion(question: CallForm["questions"][number], index: number): SurveyQuestion {
  const rawOptions = question.options || [];
  const options = rawOptions
    .map((option) => (typeof option === "string" ? option : option?.label))
    .filter((label): label is string => Boolean(label));
  const key = question.id || `q${index + 1}`;
  const label = question.label || `Question ${index + 1}`;
  if (question.type === "single") return { key, label, type: "single_choice", options };
  if (question.type === "multi") return { key, label, type: "multi_chips", options, default: [] };
  if (question.type === "long_text") return { key, label, type: "long", default: "" };
  return { key, label, type: "text", default: "" };
}

export function InlineSurveyCard({
  leadId,
  leadName,
  surveyType = "survey_1",
  stepNumber,
  onDraft,
  onSubmitSurvey,
  isLoading,
  projectId,
  onRemarkSaved,
}: InlineSurveyCardProps) {
  const [forms, setForms] = useState<CallForm[]>([]);
  const [formId, setFormId] = useState<number | null>(null);
  const [questions, setQuestions] = useState<SurveyQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [remark, setRemark] = useState("");
  const [savingRemark, setSavingRemark] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState<boolean>(false);

  const applyForm = (form: CallForm | undefined) => {
    if (!form) {
      setFormId(null);
      setQuestions([]);
      setAnswers({});
      return;
    }
    const next = (form.questions || []).map(asCardQuestion);
    const init: Record<string, any> = {};
    next.forEach((question) => {
      init[question.key] = question.default !== undefined ? question.default : "";
    });
    setFormId(form.id);
    setQuestions(next);
    setAnswers(init);
  };

  useEffect(() => {
    setRemark("");
    setIsSubmitted(false);
  }, [leadId]);

  useEffect(() => {
    if (!projectId) return;
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
    const params = new URLSearchParams();
    if (stepNumber) params.set("step", String(stepNumber));
    if (leadId) params.set("lead_id", String(leadId));
    fetch(`${baseUrl}/projects/${projectId}/call-forms?${params.toString()}`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : { forms: [], suggested_form_id: null }))
      .then((data) => {
        const list: CallForm[] = Array.isArray(data.forms) ? data.forms : [];
        setForms(list);
        const suggested = list.find((form) => form.id === data.suggested_form_id) || list[0];
        applyForm(suggested);
      })
      .catch(() => {
        setForms([]);
        applyForm(undefined);
      });
  }, [projectId, stepNumber, leadId]);

  useEffect(() => {
    if (!formId) return;
    onDraft?.({ form_id: formId, answers, remark: remark.trim() || undefined });
  }, [formId, answers, remark]);

  const handleToggleChip = (key: string, option: string) => {
    const current = (answers[key] as string[]) || [];
    if (current.includes(option)) {
      setAnswers({ ...answers, [key]: current.filter((o) => o !== option) });
    } else {
      setAnswers({ ...answers, [key]: [...current, option] });
    }
  };

  const handleSaveQuickRemark = async () => {
    if (!leadId || !remark.trim()) return;
    setSavingRemark(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/leads/${leadId}/remarks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ content: remark.trim() }),
      });
      if (res.ok) {
        toast.success("Telecaller remark saved to lead history!");
        setRemark("");
        if (onRemarkSaved) onRemarkSaved();
      } else {
        toast.error("Failed to save remark");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error saving remark");
    } finally {
      setSavingRemark(false);
    }
  };

  const selectedForm = forms.find((form) => form.id === formId);
  const ready = !formId || Boolean(selectedForm?.filled) || answersComplete(questions, answers);

  const goNext = async () => {
    if (formId && !selectedForm?.filled && !answersComplete(questions, answers)) {
      toast.error("Fill this step's form before moving them on.");
      return;
    }
    const ok = await onSubmitSurvey({
      survey_type: surveyType,
      form_id: formId || undefined,
      track: "",
      answers: selectedForm?.filled ? {} : answers,
      advance_to_next: true,
      remark: remark.trim() || undefined,
    });
    if (ok) setIsSubmitted(false);
  };

  return (
    <div className="flex w-full flex-col rounded-2xl neu-flat border border-border/60 bg-card p-4 shadow-sm">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-border/40 pb-3">
        <div className="flex items-center gap-2">
          <div className="neu-inset grid h-8 w-8 place-items-center rounded-xl text-primary bg-primary/5">
            <ClipboardList className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold tracking-tight text-foreground">
              {selectedForm?.title || "Survey"}
            </h3>
            <p className="text-[11px] text-muted-foreground">
              {selectedForm?.filled
                ? "Already filled. The answers are below."
                : selectedForm?.step_number
                ? `Step ${selectedForm.step_number} form`
                : "Form for this call"}
            </p>
          </div>
        </div>
      </div>

      {/* Conditional Rendering: Submitted State vs. Active Questionnaire */}
      {isSubmitted ? (
        <div className="mt-3 flex-1 flex flex-col justify-between space-y-4 text-xs animate-in fade-in-50 duration-200">
          <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-5 space-y-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                <span className="font-bold text-sm text-foreground">
                  Survey Response Successfully Recorded
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsSubmitted(false)}
                className="flex items-center gap-1.5 rounded-xl border border-border/60 bg-background/90 px-3 py-1.5 text-xs font-bold text-foreground hover:bg-secondary cursor-pointer shadow-xs transition-all"
                title="Click to modify survey answers"
              >
                <Edit3 className="h-3.5 w-3.5 text-primary" />
                <span>Change Content</span>
              </button>
            </div>

            <p className="text-xs text-muted-foreground">
              Saved on <strong className="text-foreground">{leadName}</strong>. The project owner can open this lead and see the same answers.
            </p>
            <div className="space-y-2 pt-2 border-t border-border/40">
              {questions.map((question) => {
                const value = answers[question.key];
                const shown = Array.isArray(value) ? value.join(", ") : (value === "" || value == null ? "—" : String(value));
                return (
                  <div key={question.key} className="rounded-xl bg-background/60 p-2.5 border border-border/40">
                    <span className="text-[10px] uppercase font-bold text-muted-foreground block">{question.label}</span>
                    <span className="font-medium text-foreground text-xs mt-0.5 block">{shown}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Quick Remarks Box */}
          <div className="space-y-1.5 pt-3 border-t border-border/50">
            <div className="flex items-center justify-between">
              <label className="font-bold text-foreground text-xs flex items-center gap-1.5">
                <MessageSquare className="h-3.5 w-3.5 text-primary" />
                <span>Additional Telecaller Remark</span>
              </label>
              <button
                type="button"
                onClick={handleSaveQuickRemark}
                disabled={!leadId || !remark.trim() || savingRemark}
                className="text-[11px] font-bold text-primary hover:underline disabled:opacity-40 cursor-pointer flex items-center gap-1"
                title="Save remark to lead audit trail"
              >
                <Check className="h-3 w-3" />
                <span>{savingRemark ? "Saving..." : "Save Remark"}</span>
              </button>
            </div>
            <textarea
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder="Type post-call remark (e.g. Person requested call on Friday, confirmed interest in testing lab, etc.)..."
              rows={2}
              className="w-full rounded-xl border border-border/70 bg-secondary/30 p-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none neu-inset resize-none"
            />
          </div>
        </div>
      ) : (
        /* Point & Click Questions Body */
        <form onSubmit={(event) => { event.preventDefault(); void goNext(); }} className="mt-3 flex w-full flex-col space-y-4 text-sm">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
            {selectedForm?.filled && (
              <div className="space-y-2 rounded-xl border border-border bg-secondary/30 p-3">
                <p className="text-sm font-semibold text-foreground">This form is already filled{selectedForm.filled_by === "online_form" ? " by the person" : ""}.</p>
                {(selectedForm.items || []).map((item, index) => (
                  <div key={`${item.label}-${index}`}>
                    <p className="text-[11px] font-semibold text-muted-foreground">{item.label}</p>
                    <p className="text-sm text-foreground">{item.value || "—"}</p>
                  </div>
                ))}
              </div>
            )}
            {!selectedForm?.filled && questions.length === 0 && (
              <p className="rounded-xl border border-border bg-secondary/30 p-3 text-xs text-foreground">
                No form is attached to your step yet. If you still need to ask something, pick another form above.
              </p>
            )}
            {!selectedForm?.filled && questions.map((q) => (
              <div key={q.key} className="space-y-1.5">
                <label className="font-bold text-foreground block text-sm">
                  {q.label}
                </label>

                {/* Single Choice Pill Selector */}
                {q.type === "single_choice" && q.options && (
                  <div
                    className={cn(
                      "grid gap-2",
                      "grid-cols-1 sm:grid-cols-2"
                    )}
                  >
                    {q.options.map((option) => {
                      const isSelected = answers[q.key] === option;
                      return (
                        <button
                          key={option}
                          type="button"
                          onClick={() => setAnswers({ ...answers, [q.key]: option })}
                          className={cn(
                            "rounded-xl py-2 px-1 text-center font-bold text-xs transition-all cursor-pointer shadow-2xs",
                            isSelected
                              ? "bg-primary text-primary-foreground font-extrabold shadow-md ring-2 ring-primary/40"
                              : "bg-secondary/70 text-foreground border border-border/80 hover:bg-secondary hover:text-foreground"
                          )}
                        >
                          {option}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Multi-Chips Selector */}
                {q.type === "multi_chips" && q.options && (
                  <div className="flex flex-wrap gap-1.5">
                    {q.options.map((chip) => {
                      const isChecked = ((answers[q.key] as string[]) || []).includes(chip);
                      return (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => handleToggleChip(q.key, chip)}
                          className={cn(
                            "rounded-xl px-2.5 py-1.5 text-xs transition-all cursor-pointer font-semibold shadow-2xs",
                            isChecked
                              ? "bg-primary text-primary-foreground font-extrabold shadow-md ring-2 ring-primary/40"
                              : "bg-secondary/70 text-foreground border border-border/80 hover:bg-secondary hover:text-foreground"
                          )}
                        >
                          {chip}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Rating 1 to 5 Stars */}
                {q.type === "rating" && (
                  <div className="flex items-center gap-2 neu-inset rounded-xl p-2 w-fit">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setAnswers({ ...answers, [q.key]: star })}
                        className="p-1 cursor-pointer transition-transform hover:scale-125"
                      >
                        <Star
                          className={cn(
                            "h-5 w-5",
                            star <= (answers[q.key] || 0)
                              ? "fill-primary text-primary"
                              : "text-muted-foreground opacity-30"
                          )}
                        />
                      </button>
                    ))}
                    <span className="font-mono text-xs font-bold text-foreground ml-1">
                      {answers[q.key] || 5}/5
                    </span>
                  </div>
                )}

                {/* Free Text Field */}
                {(q.type === "text" || q.type === "long") && (
                  q.type === "long" ? (
                    <textarea
                      value={answers[q.key] || ""}
                      onChange={(e) => setAnswers({ ...answers, [q.key]: e.target.value })}
                      rows={3}
                      placeholder="Enter response..."
                      className="neu-inset w-full rounded-xl p-3 text-sm text-foreground focus:outline-none"
                    />
                  ) : (
                    <input
                      type="text"
                      value={answers[q.key] || ""}
                      onChange={(e) => setAnswers({ ...answers, [q.key]: e.target.value })}
                      placeholder="Enter response..."
                      className="neu-inset w-full rounded-xl p-3 text-sm text-foreground focus:outline-none"
                    />
                  )
                )}
              </div>
            ))}

            {/* Telecaller Remark / Post-Call Notes Section */}
            <div className="space-y-1.5 pt-3 border-t border-border/60">
              <div className="flex items-center justify-between">
                <label className="font-bold text-foreground text-xs flex items-center gap-1.5">
                  <MessageSquare className="h-3.5 w-3.5 text-primary" />
                  <span>Telecaller Post-Call Remark</span>
                </label>
                <span className="text-[11px] text-muted-foreground">Saved with this profile</span>
              </div>
              <textarea
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                placeholder="Type post-call remark (e.g. Person requested call on Friday, confirmed interest in testing lab, etc.)..."
                rows={2}
                className="w-full rounded-xl border border-border/70 bg-secondary/30 p-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none neu-inset resize-none"
              />
            </div>
          </div>

          {/* Submit Button */}
          <div className="border-t border-border/40 pt-3">
            <button
              type="button"
              disabled={isLoading || !leadId || !ready}
              onClick={() => { void goNext(); }}
              className="w-full flex items-center justify-center gap-2 rounded-xl bg-primary py-2.5 text-xs font-bold text-primary-foreground shadow-md shadow-primary/20 hover:opacity-90 disabled:opacity-50 transition-all cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Go to next step</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
