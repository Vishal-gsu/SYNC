"use client";

import { useState } from "react";
import { Plus, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { getBasePath } from "@/lib/utils";

export type FormQuestion = {
  id: string;
  label: string;
  type: "short_text" | "long_text" | "single" | "multi";
  required: boolean;
  records: "" | "intent" | "group";
  options: { label: string; intent: string }[];
};

export type CampaignForm = {
  id: number;
  title: string;
  kind: "intent" | "survey" | "general";
  description: string;
  questions: FormQuestion[];
  question_count: number;
};

const EMPTY_QUESTION = (): FormQuestion => ({
  id: `q${Date.now()}`,
  label: "",
  type: "short_text",
  required: false,
  records: "",
  options: [{ label: "", intent: "" }],
});

type FormLibraryProps = {
  projectId: number;
  forms: CampaignForm[];
  onClose: () => void;
  onChanged: () => void;
  suggestedKind?: "intent" | "survey" | "general";
};

export function FormLibrary({ projectId, forms, onClose, onChanged, suggestedKind = "general" }: FormLibraryProps) {
  const [editing, setEditing] = useState<CampaignForm | null>(null);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<"intent" | "survey" | "general">(suggestedKind);
  const [description, setDescription] = useState("");
  const [questions, setQuestions] = useState<FormQuestion[]>([EMPTY_QUESTION()]);
  const [saving, setSaving] = useState(false);

  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";

  const startNew = () => {
    setEditing(null);
    setTitle("");
    setKind(suggestedKind);
    setDescription("");
    setQuestions([EMPTY_QUESTION()]);
  };

  const startEdit = (form: CampaignForm) => {
    setEditing(form);
    setTitle(form.title);
    setKind(form.kind);
    setDescription(form.description || "");
    setQuestions(
      form.questions.length
        ? form.questions.map((question) => ({
            ...question,
            records: question.records || "",
            options: question.options?.length ? question.options : [{ label: "", intent: "" }],
          }))
        : [EMPTY_QUESTION()]
    );
  };

  const save = async () => {
    setSaving(true);
    try {
      const payload = {
        title,
        kind,
        description,
        questions: questions.map((question) => ({
          ...question,
          records: question.records || null,
          options: question.options.filter((option) => option.label.trim()),
        })),
      };
      const url = editing
        ? `${baseUrl}/projects/${projectId}/forms/${editing.id}`
        : `${baseUrl}/projects/${projectId}/forms`;
      const res = await fetch(url, {
        method: editing ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        toast.error("The form did not save.");
        return;
      }
      toast.success("Form saved. You can attach it from the email step.");
      startNew();
      onChanged();
    } finally {
      setSaving(false);
    }
  };

  const uploadCsv = async (file: File) => {
    const data = new FormData();
    data.append("file", file);
    const res = await fetch(
      `${baseUrl}/projects/${projectId}/forms/from-csv?kind=${kind}&title=${encodeURIComponent(title)}`,
      { method: "POST", credentials: "include", body: data }
    );
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      toast.error(err.detail || "The CSV did not import.");
      return;
    }
    toast.success("Form created from the CSV.");
    onChanged();
  };

  const remove = async (formId: number) => {
    await fetch(`${baseUrl}/projects/${projectId}/forms/${formId}`, { method: "DELETE", credentials: "include" });
    if (editing?.id === formId) startNew();
    onChanged();
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-end justify-center bg-black/65 p-2 sm:items-center sm:p-4 sm:pt-16">
      <div className="grid max-h-[calc(100vh-1rem)] w-full max-w-5xl grid-cols-1 overflow-hidden rounded-3xl border border-border bg-card shadow-2xl md:grid-cols-[220px_1fr]">
        <div className="max-h-40 overflow-y-auto border-b border-border p-4 md:max-h-none md:border-b-0 md:border-r">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-bold">Forms</h3>
            <button type="button" onClick={startNew} className="text-[11px] font-semibold text-primary">
              New
            </button>
          </div>
          <p className="mb-3 text-[11px] leading-relaxed text-muted-foreground">
            Build a form here, then attach it on an email step. Each step remembers its own message.
          </p>
          <div className="space-y-1">
            {forms.length === 0 && <p className="text-[11px] text-muted-foreground">No forms yet.</p>}
            {forms.map((form) => (
              <button
                key={form.id}
                type="button"
                onClick={() => startEdit(form)}
                className="block w-full rounded-xl px-2 py-2 text-left text-xs hover:bg-secondary"
              >
                <span className="font-semibold">{form.title || "Untitled form"}</span>
                <span className="mt-0.5 block text-[10px] text-muted-foreground">
                  {form.kind} · {form.question_count} questions
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 overflow-y-auto p-4 text-xs sm:p-5">
          <div className="mb-4 flex items-start justify-between">
            <div>
              <h3 className="text-sm font-bold">{editing ? "Edit form" : "New form"}</h3>
              <p className="mt-1 text-[11px] text-muted-foreground">
                Add questions yourself, or upload a CSV. Download the template first. It lists every column, the four question types, and how to write choices.
              </p>
            </div>
            <button type="button" onClick={onClose} className="text-muted-foreground">
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Form name"
              className="rounded-xl border border-border bg-secondary/30 p-2.5"
            />
            <select
              value={kind}
              onChange={(event) => setKind(event.target.value as "intent" | "survey" | "general")}
              className="rounded-xl border border-border bg-secondary/30 p-2.5"
            >
              <option value="intent">Intent — a choice can move the person to step 3</option>
              <option value="survey">Survey — answers are stored on the lead</option>
              <option value="general">General — answers are stored only</option>
            </select>
          </div>
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={2}
            placeholder="Short note shown above the questions. Leave blank if you do not need one."
            className="mt-3 w-full rounded-xl border border-border bg-secondary/30 p-2.5"
          />

          <div className="mt-4 space-y-3">
            {questions.map((question, index) => (
              <div key={question.id} className="rounded-2xl border border-border p-3">
                <div className="mb-2 flex gap-2">
                  <input
                    value={question.label}
                    onChange={(event) => {
                      const next = [...questions];
                      next[index] = { ...question, label: event.target.value };
                      setQuestions(next);
                    }}
                    placeholder={`Question ${index + 1}`}
                    className="flex-1 rounded-xl border border-border bg-background p-2"
                  />
                  <button
                    type="button"
                    onClick={() => setQuestions(questions.filter((_, item) => item !== index))}
                    className="text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="grid gap-2 sm:grid-cols-3">
                  <select
                    value={question.type}
                    onChange={(event) => {
                      const next = [...questions];
                      next[index] = { ...question, type: event.target.value as FormQuestion["type"] };
                      setQuestions(next);
                    }}
                    className="rounded-xl border border-border bg-background p-2"
                  >
                    <option value="short_text">Short answer</option>
                    <option value="long_text">Long answer</option>
                    <option value="single">One choice</option>
                    <option value="multi">Several choices</option>
                  </select>
                  <select
                    value={question.records}
                    onChange={(event) => {
                      const next = [...questions];
                      next[index] = { ...question, records: event.target.value as FormQuestion["records"] };
                      setQuestions(next);
                    }}
                    className="rounded-xl border border-border bg-background p-2"
                  >
                    <option value="">Just store the answer</option>
                    <option value="intent">This choice sets intent</option>
                    <option value="group">This choice sets a group</option>
                  </select>
                  <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={question.required}
                      onChange={(event) => {
                        const next = [...questions];
                        next[index] = { ...question, required: event.target.checked };
                        setQuestions(next);
                      }}
                    />
                    Required
                  </label>
                </div>
                {(question.type === "single" || question.type === "multi") && (
                  <div className="mt-2 space-y-1">
                    {question.options.map((option, optionIndex) => (
                      <div key={optionIndex} className="flex gap-2">
                        <input
                          value={option.label}
                          onChange={(event) => {
                            const next = [...questions];
                            const options = [...question.options];
                            options[optionIndex] = { ...option, label: event.target.value };
                            next[index] = { ...question, options };
                            setQuestions(next);
                          }}
                          placeholder="Choice"
                          className="flex-1 rounded-lg border border-border bg-background p-1.5"
                        />
                        {question.records === "intent" && (
                          <select
                            value={option.intent}
                            onChange={(event) => {
                              const next = [...questions];
                              const options = [...question.options];
                              options[optionIndex] = { ...option, intent: event.target.value };
                              next[index] = { ...question, options };
                              setQuestions(next);
                            }}
                            className="rounded-lg border border-border bg-background p-1.5"
                          >
                            <option value="">No move</option>
                            <option value="interested">Interested</option>
                            <option value="needs_info">Needs detail</option>
                            <option value="declined">Declined</option>
                          </select>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        const next = [...questions];
                        next[index] = { ...question, options: [...question.options, { label: "", intent: "" }] };
                        setQuestions(next);
                      }}
                      className="text-[11px] font-semibold text-primary"
                    >
                      Add a choice
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="sticky bottom-0 mt-4 flex flex-wrap items-center gap-2 bg-card py-3">
            <button
              type="button"
              onClick={() => setQuestions([...questions, EMPTY_QUESTION()])}
              className="inline-flex items-center gap-1 rounded-xl border border-border px-3 py-2 font-semibold"
            >
              <Plus className="h-3.5 w-3.5" /> Add a question
            </button>
            <a
              href={`${getBasePath()}/form-questions-template.csv`}
              download="form-questions-template.csv"
              className="inline-flex items-center gap-1 rounded-xl border border-border px-3 py-2 font-semibold"
            >
              Download CSV template
            </a>
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-border px-3 py-2 font-semibold">
              <Upload className="h-3.5 w-3.5" /> Upload question CSV
              <input
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) uploadCsv(file);
                }}
              />
            </label>
            <button
              type="button"
              disabled={saving}
              onClick={save}
              className="rounded-xl bg-primary px-4 py-2 font-bold text-primary-foreground disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save form"}
            </button>
            {editing && (
              <button type="button" onClick={() => remove(editing.id)} className="font-semibold text-rose-600">
                Delete form
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
