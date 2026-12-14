"use client";

import { FormEvent, Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";

type Question = {
  id: string;
  label: string;
  type: "short_text" | "long_text" | "single" | "multi";
  required: boolean;
  options: { label: string; intent?: string | null }[];
};

export default function PublicFormPage() {
  return (
    <Suspense fallback={<main className="mx-auto max-w-xl px-4 py-16 text-sm text-muted-foreground">Loading the form…</main>}>
      <PublicFormBody />
    </Suspense>
  );
}

function PublicFormBody() {
  const params = useParams<{ formId: string }>();
  const search = useSearchParams();
  const formId = params.formId;
  const projectId = search.get("project_id") || "";
  const leadId = search.get("lead_id") || "";
  const token = search.get("token") || "";

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({});
  const [leadName, setLeadName] = useState("");
  const [canSubmit, setCanSubmit] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
    const query = new URLSearchParams();
    if (projectId) query.set("project_id", projectId);
    if (leadId) query.set("lead_id", leadId);
    if (token) query.set("token", token);
    fetch(`${baseUrl}/public/forms/${formId}?${query.toString()}`)
      .then(async (res) => {
        if (!res.ok) throw new Error("missing");
        return res.json();
      })
      .then((data) => {
        setTitle(data.title || "Form");
        setDescription(data.description || "");
        setQuestions(data.questions || []);
        setLeadName(data.lead_name || "");
        setCanSubmit(Boolean(data.can_submit));
        setDone(Boolean(data.already_submitted));
      })
      .catch(() => setError("This form could not be opened."))
      .finally(() => setLoading(false));
  }, [formId, projectId, leadId, token]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
    const query = new URLSearchParams();
    if (projectId) query.set("project_id", projectId);
    if (leadId) query.set("lead_id", leadId);
    if (token) query.set("token", token);
    const res = await fetch(`${baseUrl}/public/forms/${formId}?${query.toString()}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ answers }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setError(err.detail || "The answers did not save.");
      return;
    }
    setDone(true);
  };

  if (loading) {
    return <main className="min-h-screen bg-[#f6f1ea] px-4 py-16 text-sm text-stone-600">Loading the form…</main>;
  }
  if (error && !title) {
    return <main className="min-h-screen bg-[#f6f1ea] px-4 py-16 text-sm text-stone-800">{error}</main>;
  }
  if (done) {
    return (
      <main className="min-h-screen bg-[#f6f1ea] px-4 py-16">
        <div className="mx-auto max-w-xl rounded-3xl border border-stone-200 bg-white p-8 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-orange-800">Saved on this project</p>
          <h1 className="mt-2 text-2xl font-bold text-stone-900">{title}</h1>
          <p className="mt-3 text-sm text-stone-600">Your answers were saved.</p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#f6f1ea] px-4 py-10">
      <form onSubmit={submit} className="mx-auto max-w-xl overflow-hidden rounded-3xl border border-stone-200 bg-white shadow-sm">
        <div className="h-2 bg-orange-800" />
        <div className="space-y-5 p-8">
      <p className="text-xs font-semibold uppercase tracking-wide text-orange-800">Form #{formId}{projectId ? ` · project ${projectId}` : ""}</p>
      <h1 className="text-2xl font-bold text-stone-900">{title}</h1>
      {leadName && <p className="text-sm text-stone-600">For {leadName}</p>}
      {description && <p className="text-sm leading-relaxed text-stone-700">{description}</p>}
      {!canSubmit && (
        <p className="rounded-xl bg-stone-100 px-3 py-2 text-xs text-stone-600">
          This is a preview. Answers are stored on this form when someone opens their own link from the email.
        </p>
      )}
      <div className="space-y-5">
        {questions.map((question, index) => (
          <fieldset key={question.id} className="space-y-2 rounded-2xl border border-stone-200 bg-stone-50 p-4">
            <legend className="px-1 text-sm font-semibold text-stone-900">
              <span className="mr-2 text-orange-800">{index + 1}.</span>
              {question.label}
              {question.required ? " *" : ""}
            </legend>
            {question.type === "short_text" && (
              <input
                required={question.required}
                value={(answers[question.id] as string) || ""}
                onChange={(event) => setAnswers({ ...answers, [question.id]: event.target.value })}
                className="w-full rounded-xl border border-stone-300 bg-white p-2.5 text-sm text-stone-900"
              />
            )}
            {question.type === "long_text" && (
              <textarea
                required={question.required}
                rows={4}
                value={(answers[question.id] as string) || ""}
                onChange={(event) => setAnswers({ ...answers, [question.id]: event.target.value })}
                className="w-full rounded-xl border border-stone-300 bg-white p-2.5 text-sm text-stone-900"
              />
            )}
            {question.type === "single" &&
              question.options.map((option) => (
                <label key={option.label} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name={question.id}
                    required={question.required}
                    checked={answers[question.id] === option.label}
                    onChange={() => setAnswers({ ...answers, [question.id]: option.label })}
                  />
                  {option.label}
                </label>
              ))}
            {question.type === "multi" &&
              question.options.map((option) => {
                const selected = Array.isArray(answers[question.id]) ? (answers[question.id] as string[]) : [];
                return (
                  <label key={option.label} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={selected.includes(option.label)}
                      onChange={(event) => {
                        const next = event.target.checked
                          ? [...selected, option.label]
                          : selected.filter((item) => item !== option.label);
                        setAnswers({ ...answers, [question.id]: next });
                      }}
                    />
                    {option.label}
                  </label>
                );
              })}
          </fieldset>
        ))}
        {questions.length === 0 && <p className="text-sm text-muted-foreground">This form has no questions yet.</p>}
        {error && <p className="text-sm text-rose-700">{error}</p>}
        <button
          type="submit"
          disabled={!canSubmit || questions.length === 0}
          className="rounded-xl bg-orange-800 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50"
        >
          Submit
        </button>
      </div>
        </div>
      </form>
    </main>
  );
}
