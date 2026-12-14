"use client";

import { useEffect, useState } from "react";
import {
  MessageSquare,
  HelpCircle,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Edit3,
  Check,
  X,
  Plus,
  Trash2,
  FileText,
  Upload,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface LeadData {
  first_name: string;
  last_name?: string;
  organization?: string;
  designation?: string;
  city?: string;
  state?: string;
  nabl_code?: string;
  current_node_key?: string;
  category?: string;
}

interface CallScriptPanelProps {
  lead: LeadData;
  callerName?: string;
  projectName?: string;
  projectId?: number;
}

interface ScriptConfig {
  sections: {
    greeting: string;
    greeting_assistant: string;
    purpose: string;
    survey_intro: string;
    closing: string;
  };
  faqs: Array<{ question: string; answer: string }>;
  highlights: string[];
}

const DEFAULT_CONFIG: ScriptConfig = {
  sections: {
    greeting:
      "Good morning / afternoon, {name}. My name is {caller} from the Sync National Portal (Govt. of India / organisation Bangalore).",
    greeting_assistant:
      "May I speak with {designation_or_dr} regarding their research facility at {organization}?",
    purpose:
      "I am reaching out regarding {campaign}. We are connecting premier testing facilities like {organization} with nationwide industrial equipment testing and R&D demands.",
    survey_intro:
      "I just have a few quick screening questions to record your technical preferences directly into our portal. Would you have 90 seconds right now?",
    closing:
      "Thank you very much for your time, {name}. Our Operations team will follow up with your official participation credentials and track reservation.",
  },
  faqs: [
    {
      question: "What is Sync?",
      answer:
        "Sync is a national web portal initiative funded by the Office of the Principal Scientific Adviser (PSA) to the Government of India, hosted at organisation Bangalore, linking researchers and labs with equipment nationwide.",
    },
    {
      question: "Is participation or conclave entry free?",
      answer:
        "Yes, academic and registered laboratory delegates have complimentary entry to all scientific tracks and equipment matchmaking panels.",
    },
    {
      question: "What if our facility has confidential or proprietary instruments?",
      answer:
        "You retain 100% operational autonomy over your facility rules, pricing slots, and testing schedules. Sync simply directs verified user demands to you.",
    },
  ],
  highlights: [
    "National S&T Conclave 2026: 5,000+ Institutional & Industrial Leaders",
    "Direct Equipment Sharing & Testing Contracts",
    "Dedicated Exhibition Stalls & Live Facility Demonstrations",
    "Keynote Sessions with Ministry & Scientific Leadership",
  ],
};

export function CallScriptPanel({ lead, callerName, projectName, projectId }: CallScriptPanelProps) {
  const [config, setConfig] = useState<ScriptConfig>(DEFAULT_CONFIG);
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState<ScriptConfig>(DEFAULT_CONFIG);
  const [isSaving, setIsSaving] = useState(false);
  const [expandedFaqIndex, setExpandedFaqIndex] = useState<number | null>(null);
  const [showFaqs, setShowFaqs] = useState(false);
  const [showHighlights, setShowHighlights] = useState(false);

  // Load custom script from backend if projectId is available
  useEffect(() => {
    if (!projectId) return;
    const fetchScript = async () => {
      try {
        const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
        const res = await fetch(`${baseUrl}/projects/${projectId}/telecalling-script`, {
          credentials: "include",
        });
        if (res.ok) {
          const data = await res.json();
          if (data && data.sections) {
            setConfig({
              sections: { ...DEFAULT_CONFIG.sections, ...data.sections },
              faqs: data.faqs || DEFAULT_CONFIG.faqs,
              highlights: data.highlights || DEFAULT_CONFIG.highlights,
            });
          }
        }
      } catch (err) {
        console.error("Error loading telecalling script:", err);
      }
    };
    fetchScript();
  }, [projectId]);

  const handleOpenEdit = () => {
    setEditForm(JSON.parse(JSON.stringify(config)));
    setIsEditing(true);
  };

  const handleSaveConfig = async () => {
    setIsSaving(true);
    try {
      if (projectId) {
        const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
        const res = await fetch(`${baseUrl}/projects/${projectId}/telecalling-script`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(editForm),
        });
        if (res.ok) {
          toast.success("Speaking guide updated & saved for project!");
        }
      } else {
        toast.success("Speaking guide updated!");
      }
      setConfig(editForm);
      setIsEditing(false);
    } catch (err) {
      toast.error("Failed to save speaking guide");
    } finally {
      setIsSaving(false);
    }
  };

  // String interpolation helper
  const interpolate = (text: string) => {
    const caller = callerName || "our outreach team";
    const campaign = projectName || "the National R&D & Equipment Access Conclave";
    const name = `${lead.first_name || "Sir/Madam"} ${lead.last_name || ""}`.trim();
    const org = lead.organization || "your institution";
    const designation_or_dr = lead.designation ? `${lead.designation} ${name}` : `Dr. ${name}`;

    return text
      .replace(/{name}/g, name)
      .replace(/{caller}/g, caller)
      .replace(/{campaign}/g, campaign)
      .replace(/{organization}/g, org)
      .replace(/{designation_or_dr}/g, designation_or_dr);
  };

  return (
    <div className="flex h-full flex-col rounded-2xl neu-flat border border-border/60 bg-card p-4 shadow-sm">
      {/* Script Header Bar */}
      <div className="flex items-center justify-between border-b border-border/40 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="neu-inset grid h-8 w-8 place-items-center rounded-xl text-primary bg-primary/5">
            <MessageSquare className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold tracking-tight text-foreground">Interactive Speaking Guide</h3>
            <p className="text-[11px] text-muted-foreground">Natural vertical scroll • Context-aware</p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleOpenEdit}
          className="neu-press flex items-center gap-1.5 rounded-xl border border-border/60 bg-secondary/40 px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-secondary cursor-pointer transition-all"
          title="Edit script, FAQs, or conclave highlights"
        >
          <Edit3 className="h-3 w-3 text-primary" />
          <span>Edit Guide</span>
        </button>
      </div>

      {/* Main Single Smooth-Scrollable Guide Body */}
      <div className="mt-3 flex-1 overflow-y-auto space-y-4 pr-1 text-xs">
        {/* Section 1: Greeting & Verification */}
        <div className="neu-inset rounded-2xl p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-primary">
              1. Opening &amp; Identity Verification
            </span>
            <span className="text-[10px] text-muted-foreground font-mono">Read Verbatim</span>
          </div>
          <p className="text-xs sm:text-sm font-medium text-foreground leading-relaxed">
            &ldquo;{interpolate(config.sections.greeting)}&rdquo;
          </p>
          <p className="text-[11px] text-muted-foreground italic border-t border-border/30 pt-1.5">
            If receptionist/assistant answers: &ldquo;{interpolate(config.sections.greeting_assistant)}&rdquo;
          </p>
        </div>

        {/* Section 2: Conclave Purpose & Value Proposition */}
        <div className="neu-inset rounded-2xl p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-primary">
              2. Conclave Purpose &amp; Value Proposition
            </span>
          </div>
          <p className="text-xs sm:text-sm font-medium text-foreground leading-relaxed">
            &ldquo;{interpolate(config.sections.purpose)}&rdquo;
          </p>
          {lead.nabl_code && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/20 p-2 text-[11px] text-foreground">
              Mention NABL Accredited status: <strong>{lead.nabl_code}</strong>
            </div>
          )}
        </div>

        {/* Section 3: Transition to Screening Form */}
        <div className="neu-inset rounded-2xl p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-primary">
              3. Screening Transition
            </span>
          </div>
          <p className="text-xs sm:text-sm font-medium text-foreground leading-relaxed">
            &ldquo;{interpolate(config.sections.survey_intro)}&rdquo;
          </p>
          <p className="text-[11px] text-muted-foreground italic">
            👉 If YES: Tap responses directly in the <strong>Survey Questionnaire on the right</strong>.
          </p>
        </div>

        {/* Section 4: Wrap-up & Next Steps */}
        <div className="neu-inset rounded-2xl p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-primary">
              4. Wrap-up &amp; Closing
            </span>
          </div>
          <p className="text-xs sm:text-sm font-medium text-foreground leading-relaxed">
            &ldquo;{interpolate(config.sections.closing)}&rdquo;
          </p>
        </div>

        {/* Collapsible Section: FAQs & Objections */}
        <div className="rounded-2xl neu-flat border border-border/50 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowFaqs(!showFaqs)}
            className="w-full flex items-center justify-between p-3 bg-secondary/30 text-xs font-bold text-foreground cursor-pointer hover:bg-secondary/50 transition-colors"
          >
            <span className="flex items-center gap-1.5">
              <HelpCircle className="h-3.5 w-3.5 text-primary" />
              <span>Common FAQs &amp; Objections ({config.faqs.length})</span>
            </span>
            {showFaqs ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          {showFaqs && (
            <div className="p-3 space-y-2 bg-card">
              {config.faqs.map((faq, idx) => (
                <div key={idx} className="neu-inset rounded-xl p-2.5 space-y-1">
                  <div
                    onClick={() => setExpandedFaqIndex(expandedFaqIndex === idx ? null : idx)}
                    className="flex items-center justify-between cursor-pointer font-bold text-foreground"
                  >
                    <span>Q: {faq.question}</span>
                    <span className="text-muted-foreground">{expandedFaqIndex === idx ? "−" : "+"}</span>
                  </div>
                  {(expandedFaqIndex === idx || true) && (
                    <p className="text-muted-foreground text-[11px] leading-relaxed pt-1 border-t border-border/20">
                      A: {faq.answer}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Collapsible Section: Conclave Highlights */}
        <div className="rounded-2xl neu-flat border border-border/50 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowHighlights(!showHighlights)}
            className="w-full flex items-center justify-between p-3 bg-secondary/30 text-xs font-bold text-foreground cursor-pointer hover:bg-secondary/50 transition-colors"
          >
            <span className="flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-primary" />
              <span>Conclave Highlights &amp; Pitch Points ({config.highlights.length})</span>
            </span>
            {showHighlights ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          {showHighlights && (
            <div className="p-3 space-y-1.5 bg-card">
              {config.highlights.map((h, idx) => (
                <div key={idx} className="flex items-start gap-2 text-[11px] text-foreground/90">
                  <span className="text-primary mt-0.5">•</span>
                  <span>{h}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Edit Speaking Guide Modal */}
      {isEditing && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 pt-20 sm:pt-24 backdrop-blur-xs animate-in fade-in-50 duration-200">
          <div className="flex flex-col h-[85vh] max-h-[780px] w-full max-w-2xl overflow-hidden rounded-3xl neu-flat border border-border/70 bg-card shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-border/50 bg-secondary/30 p-4">
              <div className="flex items-center gap-2">
                <Edit3 className="h-4 w-4 text-primary" />
                <h3 className="font-bold text-foreground text-sm">Edit Speaking Guide &amp; FAQs</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="neu-press rounded-xl p-1.5 text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-foreground block">Greeting Template:</label>
                <textarea
                  rows={2}
                  value={editForm.sections.greeting}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      sections: { ...editForm.sections, greeting: e.target.value },
                    })
                  }
                  className="neu-inset w-full rounded-xl p-2.5 text-xs text-foreground focus:outline-none"
                />
                <span className="text-[10px] text-muted-foreground">Available tags: &#123;name&#125;, &#123;caller&#125;, &#123;organization&#125;</span>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-foreground block">Purpose &amp; Value Proposition:</label>
                <textarea
                  rows={3}
                  value={editForm.sections.purpose}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      sections: { ...editForm.sections, purpose: e.target.value },
                    })
                  }
                  className="neu-inset w-full rounded-xl p-2.5 text-xs text-foreground focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-foreground block">Screening Pitch / Introduction:</label>
                <textarea
                  rows={2}
                  value={editForm.sections.survey_intro}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      sections: { ...editForm.sections, survey_intro: e.target.value },
                    })
                  }
                  className="neu-inset w-full rounded-xl p-2.5 text-xs text-foreground focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-foreground block">Closing / Wrap-Up:</label>
                <textarea
                  rows={2}
                  value={editForm.sections.closing}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      sections: { ...editForm.sections, closing: e.target.value },
                    })
                  }
                  className="neu-inset w-full rounded-xl p-2.5 text-xs text-foreground focus:outline-none"
                />
              </div>

              {/* FAQs Editor */}
              <div className="space-y-2 pt-2 border-t border-border/40">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-foreground">Common FAQs / Objections:</label>
                  <button
                    type="button"
                    onClick={() =>
                      setEditForm({
                        ...editForm,
                        faqs: [...editForm.faqs, { question: "New Question", answer: "Answer here" }],
                      })
                    }
                    className="neu-press flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-bold text-primary cursor-pointer"
                  >
                    <Plus className="h-3 w-3" />
                    <span>Add FAQ</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {editForm.faqs.map((faq, idx) => (
                    <div key={idx} className="neu-inset rounded-xl p-3 space-y-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={faq.question}
                          onChange={(e) => {
                            const updated = [...editForm.faqs];
                            updated[idx].question = e.target.value;
                            setEditForm({ ...editForm, faqs: updated });
                          }}
                          placeholder="Question..."
                          className="w-full bg-transparent font-bold text-xs text-foreground focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const updated = editForm.faqs.filter((_, i) => i !== idx);
                            setEditForm({ ...editForm, faqs: updated });
                          }}
                          className="text-destructive p-1 hover:bg-destructive/10 rounded cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={faq.answer}
                        onChange={(e) => {
                          const updated = [...editForm.faqs];
                          updated[idx].answer = e.target.value;
                          setEditForm({ ...editForm, faqs: updated });
                        }}
                        placeholder="Answer..."
                        className="w-full bg-transparent text-[11px] text-muted-foreground focus:outline-none"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between border-t border-border/50 bg-secondary/30 p-4">
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="neu-press rounded-xl px-4 py-2 text-xs font-semibold text-muted-foreground hover:text-foreground cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={isSaving}
                onClick={handleSaveConfig}
                className="flex items-center gap-1.5 rounded-xl bg-primary px-5 py-2 text-xs font-bold text-primary-foreground shadow-md shadow-primary/20 hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{isSaving ? "Saving..." : "Save Speaking Guide"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
