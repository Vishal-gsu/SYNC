"use client";

import { FormEvent, useEffect, useState } from "react";
import { Copy, Eye, ImagePlus, Paperclip, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { getBasePath } from "@/lib/utils";
import {
  chatgptMailPrompt,
  composeCampaignHtml,
  ExtraLink,
  MailAsset,
  plainSubject,
  previewCampaignHtml,
  tagFromName,
} from "./composeCampaignMail";

export type MailFormOption = {
  id: number;
  title: string;
  kind: string;
  question_count: number;
};

type StepMailComposerProps = {
  projectId: number;
  step: number;
  subject: string;
  onSubject: (value: string) => void;
  body: string;
  onBody: (value: string) => void;
  ctaTitle: string;
  onCtaTitle: (value: string) => void;
  includeCta: boolean;
  onIncludeCta: (value: boolean) => void;
  formId: number | null;
  onFormId: (value: number | null) => void;
  forms: MailFormOption[];
  onManageForms: () => void;
  links: ExtraLink[];
  onLinks: (value: ExtraLink[]) => void;
  assets: MailAsset[];
  onAssets: (value: MailAsset[]) => void;
  showPreview: boolean;
  onTogglePreview: () => void;
  projectTitle?: string;
  bodyFormat?: "html" | "text";
  onBodyFormat?: (value: "html" | "text") => void;
  attachmentColumn?: string;
  onAttachmentColumn?: (value: string) => void;
  leadIds?: number[];
  nodeId?: number | null;
};

type MergeTag = { key: string; label: string; tag: string };
type LibraryFile = { name: string; size: number };

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("read"));
    reader.readAsDataURL(file);
  });
}

export function StepMailComposer({
  projectId,
  step,
  subject,
  onSubject,
  body,
  onBody,
  ctaTitle,
  onCtaTitle,
  includeCta,
  onIncludeCta,
  formId,
  onFormId,
  forms,
  onManageForms,
  links,
  onLinks,
  assets,
  onAssets,
  showPreview,
  onTogglePreview,
  projectTitle = "",
  bodyFormat = "html",
  onBodyFormat,
  attachmentColumn = "",
  onAttachmentColumn,
  leadIds,
  nodeId,
}: StepMailComposerProps) {
  const [promptOpen, setPromptOpen] = useState(false);
  const [columnTags, setColumnTags] = useState<MergeTag[]>([]);
  const [libraryFiles, setLibraryFiles] = useState<LibraryFile[]>([]);
  const [matchNote, setMatchNote] = useState("");
  const [libraryBusy, setLibraryBusy] = useState(false);
  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";

  const loadLibrary = () => {
    fetch(`${baseUrl}/projects/${projectId}/lead-files`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : { files: [] }))
      .then((data) => setLibraryFiles(Array.isArray(data.files) ? data.files : []))
      .catch(() => setLibraryFiles([]));
  };

  useEffect(() => {
    let ignore = false;
    fetch(`${baseUrl}/projects/${projectId}/leads/merge-tags`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : { columns: [] }))
      .then((data) => {
        if (ignore) return;
        const columns = Array.isArray(data.columns) ? data.columns : [];
        setColumnTags(columns);
      })
      .catch(() => {
        if (!ignore) setColumnTags([]);
      });
    loadLibrary();
    return () => {
      ignore = true;
    };
  }, [projectId]);

  useEffect(() => {
    if (attachmentColumn || !columnTags.length || !onAttachmentColumn) return;
    const hint = ["certificate", "attachment", "file", "certificate_name", "certificate_no", "serial_no"].find((key) =>
      columnTags.some((tag) => tag.key === key)
    );
    if (hint) onAttachmentColumn(hint);
  }, [columnTags, attachmentColumn, onAttachmentColumn]);
  const previewUrl =
    typeof window !== "undefined" && formId
      ? `${window.location.origin}${getBasePath()}/forms/${formId}?project_id=${projectId}`
      : "https://example.invalid/form";
  const sample = {
    name: "Sample person",
    organization: "Their organisation",
    designation: "Their role",
    projectTitle,
    formUrl: previewUrl,
  };
  const html = bodyFormat === "text" ? body : composeCampaignHtml(body, { includeCta, ctaTitle, links, assets });
  const textPreview = body
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const previewHtml = bodyFormat === "text"
    ? `<pre style="white-space:pre-wrap;font-family:Arial,sans-serif;padding:16px;margin:0">${textPreview || ""}</pre>`
    : previewCampaignHtml(html, sample, assets);
  const subjectPreview = plainSubject(subject, sample);
  const prompt = chatgptMailPrompt({ step, buttonLabel: ctaTitle, links, assets });

  const insertTag = (tag: string) => onBody(`${body}${body && !body.endsWith(" ") && !body.endsWith("\n") ? " " : ""}${tag}`);

  const addFiles = async (files: FileList | null, kind: "image" | "file") => {
    if (!files?.length) return;
    const next = [...assets];
    let draft = body;
    for (const file of Array.from(files)) {
      if (file.size > 5 * 1024 * 1024) {
        toast.error(`${file.name} is larger than 5MB`);
        continue;
      }
      const dataUrl = await readFile(file);
      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
      const tag = tagFromName(kind === "image" ? "image" : "file", file.name, next.map((item) => item.tag));
      const lower = file.name.toLowerCase();
      const guessed = lower.endsWith(".pdf") ? "application/pdf"
        : lower.endsWith(".png") ? "image/png"
        : lower.endsWith(".jpg") || lower.endsWith(".jpeg") ? "image/jpeg"
        : lower.endsWith(".gif") ? "image/gif"
        : lower.endsWith(".webp") ? "image/webp"
        : kind === "image" ? "image/png" : "application/octet-stream";
      next.push({ name: file.name, tag, kind, base64, type: file.type || guessed, size: file.size });
      if (!draft.includes(tag)) draft = `${draft}${draft ? "\n" : ""}${tag}`;
    }
    onBody(draft);
    onAssets(next);
  };

  const peopleTags = ["{lead_name}", "{first_name}", "{email}", "{phone}", "{organization}", "{organisation}", "{designation}", "{project_title}", "{form_url}"];

  const uploadLibrary = async (list: FileList | null) => {
    if (!list?.length) return;
    setLibraryBusy(true);
    setMatchNote("");
    try {
      const form = new FormData();
      Array.from(list).forEach((file) => form.append("files", file));
      const res = await fetch(`${baseUrl}/projects/${projectId}/lead-files`, { method: "POST", credentials: "include", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.detail || "Could not store those files");
        return;
      }
      setLibraryFiles(Array.isArray(data.files) ? data.files : []);
      toast.success(`Stored ${Array.isArray(data.stored) ? data.stored.length : list.length} file(s)`);
    } catch {
      toast.error("Could not store those files");
    } finally {
      setLibraryBusy(false);
    }
  };

  const checkMatches = async () => {
    if (!attachmentColumn) {
      toast.error("Choose the column that names each file");
      return;
    }
    setLibraryBusy(true);
    try {
      const res = await fetch(`${baseUrl}/projects/${projectId}/lead-files/match`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          column: attachmentColumn,
          lead_ids: leadIds && leadIds.length ? leadIds : undefined,
          node_id: nodeId || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.detail || "Could not check the files");
        return;
      }
      const sample = Array.isArray(data.examples) ? data.examples.map((item: { name: string; file: string }) => `${item.name} → ${item.file}`).slice(0, 3).join("; ") : "";
      setMatchNote(`${data.matched || 0} matched, ${data.missing || 0} missing.${sample ? ` ${sample}` : ""}`);
    } catch {
      toast.error("Could not check the files");
    } finally {
      setLibraryBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border bg-secondary/40 p-3 text-[11px] leading-relaxed text-foreground">
        This copy is stored only for step {step}. HTML can include images and a button. Plain text is sent as written. Extra columns from the import appear as tags, such as {"{certificate}"}.
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className="font-semibold text-foreground">Subject</label>
          <span className="text-[10px] text-muted-foreground">Tags in the subject are filled for each person</span>
        </div>
        <input
          type="text"
          required
          value={subject}
          onChange={(event) => onSubject(event.target.value)}
          placeholder="Invitation for {organization}"
          className="w-full rounded-xl border border-border bg-background p-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
        />
        {subject && <p className="mt-1 text-[10px] text-muted-foreground">Preview: {subjectPreview || "Empty subject"}</p>}
      </div>

      <div className="rounded-2xl border border-border bg-background p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-foreground">Tags for this step</p>
          <button
            type="button"
            onClick={() => setPromptOpen((open) => !open)}
            className="rounded-lg border border-border px-2 py-1 text-[10px] font-semibold text-foreground"
          >
            {promptOpen ? "Hide ChatGPT prompt" : "Copy prompt for ChatGPT"}
          </button>
        </div>
        <div className="flex flex-wrap gap-1">
          {peopleTags.map((tag) => (
            <button key={tag} type="button" onClick={() => insertTag(tag)} className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[9px] text-primary">
              {tag}
            </button>
          ))}
          {links.map((link, index) => (
            <button key={link.tag || index} type="button" onClick={() => insertTag(link.tag || `{link_${index + 1}}`)} className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[9px] text-primary">
              {link.tag || `{link_${index + 1}}`}
            </button>
          ))}
          {assets.map((asset) => (
            <button key={asset.tag} type="button" onClick={() => insertTag(asset.tag)} className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[9px] text-primary">
              {asset.tag}
            </button>
          ))}
          {columnTags.map((item) => (
            <button key={item.tag} type="button" onClick={() => insertTag(item.tag)} title={item.label} className="rounded bg-secondary px-1.5 py-0.5 font-mono text-[9px] text-primary">
              {item.tag}
            </button>
          ))}
        </div>
        {promptOpen && (
          <div className="mt-2 space-y-2">
            <textarea readOnly rows={8} value={prompt} className="w-full rounded-xl border border-border bg-secondary/30 p-2 font-mono text-[10px] text-foreground" />
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(prompt);
                toast.success("Prompt copied. Paste it into ChatGPT, then paste the HTML back here.");
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1.5 text-[10px] font-bold text-primary-foreground"
            >
              <Copy className="h-3 w-3" /> Copy prompt
            </button>
          </div>
        )}
      </div>

      {onBodyFormat && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => onBodyFormat("html")} className={`rounded-xl border px-3 py-1.5 text-xs font-semibold ${bodyFormat === "html" ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground"}`}>
            HTML
          </button>
          <button type="button" onClick={() => onBodyFormat("text")} className={`rounded-xl border px-3 py-1.5 text-xs font-semibold ${bodyFormat === "text" ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground"}`}>
            Plain text
          </button>
        </div>
      )}

      <div>
        <label className="mb-1 block font-semibold text-foreground">{bodyFormat === "text" ? "Plain text message" : "HTML message"}</label>
        <textarea
          rows={10}
          value={body}
          onChange={(event) => onBody(event.target.value)}
          placeholder={'<p>Dear {lead_name},</p>\n<p>{form_url}</p>'}
          className="w-full rounded-xl border border-border bg-background p-2.5 font-mono text-xs text-foreground focus:border-primary focus:outline-none"
        />
      </div>

      {bodyFormat === "html" && <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block font-semibold text-foreground">Button name</label>
          <input
            type="text"
            value={ctaTitle}
            onChange={(event) => onCtaTitle(event.target.value)}
            placeholder="Open the form"
            className="w-full rounded-xl border border-border bg-background p-2.5 text-xs text-foreground"
          />
          <label className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
            <input type="checkbox" checked={includeCta} onChange={(event) => onIncludeCta(event.target.checked)} />
            Turn {`{form_url}`} into this button
          </label>
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label className="font-semibold text-foreground">Form stored on this project</label>
            <button type="button" onClick={onManageForms} className="text-[10px] font-semibold text-primary">
              Create or edit forms
            </button>
          </div>
          <select
            value={formId ?? ""}
            onChange={(event) => onFormId(event.target.value ? Number(event.target.value) : null)}
            className="w-full rounded-xl border border-border bg-background p-2.5 text-xs text-foreground"
          >
            <option value="">No form</option>
            {forms.map((form) => (
              <option key={form.id} value={form.id}>
                #{form.id} {form.title || "Untitled form"} · {form.kind} · {form.question_count} questions
              </option>
            ))}
          </select>
          {formId && (
            <a href={previewUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block text-[10px] text-primary">
              Open form #{formId}
            </a>
          )}
        </div>
      </div>}

      {bodyFormat === "html" && <div>
        <div className="mb-1 flex items-center justify-between">
          <label className="font-semibold text-foreground">Links</label>
          <button
            type="button"
            onClick={() => {
              const tag = tagFromName("link", `link_${links.length + 1}`, links.map((link) => link.tag || ""));
              onLinks([...links, { label: "", url: "", tag }]);
            }}
            className="inline-flex items-center gap-1 text-[10px] font-semibold text-primary"
          >
            <Plus className="h-3 w-3" /> Add a link
          </button>
        </div>
        <div className="space-y-2">
          {links.map((link, index) => (
            <div key={link.tag || index} className="grid grid-cols-[90px_1fr_1.4fr_auto] gap-2">
              <code className="self-center text-[10px] text-primary">{link.tag || `{link_${index + 1}}`}</code>
              <input
                value={link.label}
                onChange={(event) => {
                  const next = [...links];
                  next[index] = { ...link, label: event.target.value };
                  onLinks(next);
                }}
                placeholder="Button name"
                className="rounded-xl border border-border bg-background p-2 text-xs"
              />
              <input
                value={link.url}
                onChange={(event) => {
                  const next = [...links];
                  next[index] = { ...link, url: event.target.value };
                  onLinks(next);
                }}
                placeholder="https://"
                className="rounded-xl border border-border bg-background p-2 text-xs"
              />
              <button type="button" onClick={() => onLinks(links.filter((_, item) => item !== index))} className="text-rose-600" aria-label="Remove link">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>}

      {bodyFormat === "html" && <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex cursor-pointer flex-col items-center rounded-2xl border border-dashed border-border bg-secondary/20 p-4 text-center">
          <ImagePlus className="mb-1 h-4 w-4 text-primary" />
          <span className="text-xs font-semibold text-foreground">Add a logo or image</span>
          <span className="text-[10px] text-muted-foreground">Goes inside the HTML. It is not attached as a file.</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            className="hidden"
            onChange={(event: FormEvent<HTMLInputElement>) => {
              const input = event.target as HTMLInputElement;
              void addFiles(input.files, "image");
              input.value = "";
            }}
          />
        </label>
        <label className="flex cursor-pointer flex-col items-center rounded-2xl border border-dashed border-border bg-secondary/20 p-4 text-center">
          <Paperclip className="mb-1 h-4 w-4 text-primary" />
          <span className="text-xs font-semibold text-foreground">Add an attachment</span>
          <span className="text-[10px] text-muted-foreground">PDF or image. It is attached to the email.</span>
          <input
            type="file"
            multiple
            accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,application/pdf,image/png,image/jpeg,image/gif,image/webp"
            className="hidden"
            onChange={(event: FormEvent<HTMLInputElement>) => {
              const input = event.target as HTMLInputElement;
              void addFiles(input.files, "file");
              input.value = "";
            }}
          />
        </label>
      </div>}
      {bodyFormat === "html" && assets.length > 0 && (
        <ul className="space-y-1">
          {assets.map((asset) => (
            <li key={asset.tag} className="flex items-center justify-between rounded-xl border border-border px-3 py-2 text-xs">
              <span>
                <code className="text-primary">{asset.tag}</code> · {asset.kind === "image" ? "Inside the message" : "Attachment"} · {asset.name}
              </span>
              <button type="button" onClick={() => onAssets(assets.filter((item) => item.tag !== asset.tag))} className="text-rose-600">
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {onAttachmentColumn && (
        <div className="space-y-2 rounded-2xl border border-border bg-secondary/20 p-3">
          <p className="text-xs font-semibold text-foreground">A different file for each person</p>
          <p className="text-[10px] text-muted-foreground">
            Upload one zip, or several files. A column in the sheet should match the file name, with or without the extension. A shared attachment above still goes to everyone.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={attachmentColumn}
              onChange={(event) => onAttachmentColumn(event.target.value)}
              className="rounded-xl border border-border bg-background px-2 py-1.5 text-xs text-foreground"
            >
              <option value="">No per-person file</option>
              {columnTags.map((item) => (
                <option key={item.key} value={item.key}>{item.label} ({item.tag})</option>
              ))}
            </select>
            <label className="cursor-pointer rounded-xl border border-border bg-card px-2.5 py-1.5 text-[11px] font-semibold text-foreground">
              {libraryBusy ? "Working..." : "Upload zip or files"}
              <input
                type="file"
                multiple
                accept=".zip,.pdf,.png,.jpg,.jpeg,.doc,.docx"
                className="hidden"
                onChange={(event: FormEvent<HTMLInputElement>) => {
                  const input = event.target as HTMLInputElement;
                  void uploadLibrary(input.files);
                  input.value = "";
                }}
              />
            </label>
            <button type="button" onClick={() => void checkMatches()} className="rounded-xl border border-border px-2.5 py-1.5 text-[11px] font-semibold text-foreground">
              Check matches
            </button>
          </div>
          {libraryFiles.length > 0 && (
            <p className="text-[10px] text-muted-foreground">
              {libraryFiles.length} file(s) stored. {libraryFiles.slice(0, 4).map((file) => file.name).join(", ")}
              {libraryFiles.length > 4 ? "…" : ""}
            </p>
          )}
          {matchNote && <p className="text-[11px] text-foreground">{matchNote}</p>}
        </div>
      )}

      <button type="button" onClick={onTogglePreview} className="inline-flex items-center gap-1.5 rounded-xl border border-border px-3 py-1.5 text-xs font-semibold">
        <Eye className="h-3.5 w-3.5" />
        {showPreview ? "Hide preview" : "Preview this message"}
      </button>
      {showPreview && (
        <div className="rounded-2xl border border-stone-300 bg-stone-100 p-4">
          <p className="mb-2 text-[11px] font-semibold text-stone-700">Subject: {subjectPreview || "(no subject)"}</p>
          <iframe title="Message preview" sandbox="" srcDoc={previewHtml || "<p style='font-family:Arial;color:#78716c'>Nothing to preview yet.</p>"} className="h-80 w-full rounded-xl border border-stone-200 bg-white" />
        </div>
      )}
    </div>
  );
}
