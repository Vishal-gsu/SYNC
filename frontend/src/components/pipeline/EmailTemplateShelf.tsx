"use client";

export type SavedMailTemplate = {
  id: number;
  name: string;
  subject: string;
  editor_html?: string;
  template_html?: string;
  survey_url?: string;
  cta_title?: string;
  include_cta?: boolean;
  extra_links?: { label: string; url: string; tag?: string }[];
  form_id?: number | null;
  is_default?: boolean;
  admin_approved?: boolean;
  body_format?: "html" | "text";
  attachment_column?: string;
  created_by?: string;
  assets?: { name: string; tag: string; kind: "image" | "file"; base64: string; type: string; size?: number }[];
};

type EmailTemplateShelfProps = {
  templates: SavedMailTemplate[];
  name: string;
  onName: (value: string) => void;
  activeId: number | null;
  onPick: (template: SavedMailTemplate) => void;
  onSaveAs: () => void;
  onSaveDefault: () => void;
  saving: boolean;
};

export function EmailTemplateShelf({
  templates,
  name,
  onName,
  activeId,
  onPick,
  onSaveAs,
  onSaveDefault,
  saving,
}: EmailTemplateShelfProps) {
  return (
    <div className="rounded-xl border border-border bg-secondary/30 p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-foreground">Saved templates for this step</p>
        <p className="text-[10px] text-muted-foreground">Visible to everyone. Send works after admin approval.</p>
      </div>
      {templates.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">No templates saved on this step yet.</p>
      ) : (
        <div className="flex max-h-28 flex-col gap-1 overflow-y-auto pr-1">
          {templates.map((template) => (
            <button
              key={template.id}
              type="button"
              onClick={() => onPick(template)}
              className={`flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-left text-[11px] ${
                activeId === template.id ? "border-primary bg-primary/10" : "border-border bg-card"
              }`}
            >
              <span className="truncate font-semibold text-foreground">
                {template.name}
                {template.is_default ? " · default" : ""}
              </span>
              <span className={template.admin_approved ? "text-emerald-600" : "text-amber-600"}>
                {template.admin_approved ? "Approved" : "Needs approval"}
              </span>
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={name}
          onChange={(event) => onName(event.target.value)}
          placeholder="Template name"
          className="min-w-[10rem] flex-1 rounded-lg border border-border bg-card px-2 py-1.5 text-xs text-foreground"
        />
        <button
          type="button"
          disabled={saving}
          onClick={onSaveAs}
          className="rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-semibold text-foreground"
        >
          {saving ? "Saving..." : "Save this template as"}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={onSaveDefault}
          className="rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] font-semibold text-foreground"
        >
          Save as default
        </button>
      </div>
    </div>
  );
}
