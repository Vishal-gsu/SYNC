export type ExtraLink = { label: string; url: string; tag?: string };

export type MailAsset = {
  name: string;
  tag: string;
  kind: "image" | "file";
  base64: string;
  type: string;
  size?: number;
};

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function tagFromName(prefix: string, name: string, taken: string[]) {
  const stem = name.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "item";
  let tag = `{${prefix}_${stem}}`;
  let n = 2;
  while (taken.includes(tag)) {
    tag = `{${prefix}_${stem}_${n}}`;
    n += 1;
  }
  return tag;
}

export function applyMailTags(
  value: string,
  sample: { name: string; organization: string; designation: string; projectTitle: string; formUrl: string }
) {
  const first = sample.name.split(" ")[0] || sample.name;
  return value
    .replaceAll("{lead_name}", sample.name)
    .replaceAll("{first_name}", first)
    .replaceAll("{organization}", sample.organization)
    .replaceAll("{designation}", sample.designation)
    .replaceAll("{project_title}", sample.projectTitle)
    .replaceAll("{form_url}", sample.formUrl)
    .replaceAll("{intent_form_url}", sample.formUrl)
    .replaceAll("{survey_url}", sample.formUrl);
}

export function plainSubject(subject: string, sample: { name: string; organization: string; designation: string; projectTitle: string; formUrl: string }) {
  const merged = applyMailTags(subject, sample);
  return merged.replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").trim();
}

function buttonHtml(href: string, label: string) {
  return `<p style="margin:18px 0;"><a href="${href}" style="background:#9a3412;color:#ffffff;padding:12px 22px;text-decoration:none;font-weight:bold;display:inline-block;">${escapeHtml(label)}</a></p>`;
}

export function stripMailFrame(raw: string) {
  const pad = '<div style="padding:28px 32px;">';
  if (!raw.includes('data-sync-mail="1"') || !raw.includes(pad)) return raw;
  const start = raw.indexOf(pad) + pad.length;
  const foot = raw.lastIndexOf('<div style="padding:14px 32px;');
  if (foot <= start) return raw;
  return raw.slice(start, foot).replace(/<\/div>\s*$/, "").trim();
}

export function composeCampaignHtml(
  body: string,
  options: { includeCta: boolean; ctaTitle: string; links: ExtraLink[]; assets?: MailAsset[] }
) {
  const raw = stripMailFrame(body.trim());
  const isHtml = raw.startsWith("<");
  let inner = isHtml ? raw : escapeHtml(raw).replace(/\n/g, "<br>");
  const assets = options.assets || [];

  for (const asset of assets) {
    if (!asset.tag || !inner.includes(asset.tag)) continue;
    if (asset.kind === "image") {
      const img = `<img src="cid:${asset.tag.replace(/[{}]/g, "")}" alt="${escapeHtml(asset.name)}" style="max-width:220px;height:auto;display:block;margin:12px 0;" />`;
      inner = inner.replaceAll(asset.tag, img);
    } else {
      const note = `<p style="margin:12px 0;">Attached: ${escapeHtml(asset.name)}</p>`;
      inner = inner.replaceAll(asset.tag, note);
    }
  }

  const title = options.ctaTitle.trim();
  if (options.includeCta && title) {
    const button = buttonHtml("{form_url}", title);
    if (inner.includes("{form_url}") || inner.includes("{intent_form_url}") || inner.includes("{survey_url}")) {
      inner = inner.replaceAll("{form_url}", button).replaceAll("{intent_form_url}", button).replaceAll("{survey_url}", button);
    } else if (inner) {
      inner += button;
    } else {
      inner = button;
    }
  }

  options.links.forEach((link, index) => {
    const tag = link.tag || `{link_${index + 1}}`;
    if (!link.label.trim() || !link.url.trim() || !inner.includes(tag)) return;
    inner = inner.replaceAll(tag, buttonHtml(escapeHtml(link.url), link.label.trim()));
  });

  const unusedLinks = options.links.filter((link, index) => {
    const tag = link.tag || `{link_${index + 1}}`;
    return link.label.trim() && link.url.trim() && !body.includes(tag);
  });
  if (unusedLinks.length) {
    inner += unusedLinks.map((link) => buttonHtml(escapeHtml(link.url), link.label.trim())).join("");
  }

  if (!inner) return "";
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1c1917;">${inner}</div>`;
}

export function previewCampaignHtml(
  html: string,
  sample: { name: string; organization: string; designation: string; formUrl: string; projectTitle?: string },
  assets: MailAsset[] = []
) {
  let next = applyMailTags(html, {
    name: sample.name,
    organization: sample.organization,
    designation: sample.designation,
    projectTitle: sample.projectTitle || "",
    formUrl: sample.formUrl,
  });
  for (const asset of assets) {
    if (asset.kind !== "image" || !asset.base64) continue;
    const cid = `cid:${asset.tag.replace(/[{}]/g, "")}`;
    const src = asset.base64.startsWith("data:") ? asset.base64 : `data:${asset.type || "image/png"};base64,${asset.base64}`;
    next = next.replaceAll(cid, src);
  }
  return next;
}

export function chatgptMailPrompt(input: {
  step: number;
  buttonLabel: string;
  links: ExtraLink[];
  assets: MailAsset[];
}) {
  const linkLines = input.links
    .filter((link) => link.label.trim())
    .map((link, index) => `- ${link.tag || `{link_${index + 1}}`} is a button labelled “${link.label.trim()}”. Place the tag where that button belongs. Do not invent the URL.`)
    .join("\n");
  const imageLines = input.assets
    .filter((asset) => asset.kind === "image")
    .map((asset) => `- ${asset.tag} is an image already uploaded (${asset.name}). Place the tag where the image belongs. Do not attach it and do not use an external image URL.`)
    .join("\n");
  const fileLines = input.assets
    .filter((asset) => asset.kind === "file")
    .map((asset) => `- ${asset.tag} is a real email attachment (${asset.name}). Place the tag where the reader should see that file.`)
    .join("\n");
  return `Draft one HTML email body for step ${input.step} of an Sync outreach. Reply with HTML only. No markdown, no explanation, and no full document wrapper.

Write it as a normal letter. Do not add an outer card, border, coloured bar, or footer.

Use these tags exactly. Do not replace them with sample text or URLs.

People, used where the words should change for each recipient:
- {lead_name}
- {first_name}
- {organization}
- {designation}
- {project_title}

Form button: put {form_url} where the button belongs. The button label is already “${input.buttonLabel.trim() || "Open the form"}”. Do not write the button HTML yourself.

${linkLines || "No extra link tags yet."}

${imageLines || "No image tags yet. Do not add a logo image unless a tag is listed above."}

${fileLines || "No file tags yet."}

Subject, as a separate first line starting with Subject:, plain text, and it may use {lead_name}, {organization}, and {project_title}. Then a blank line, then the HTML.`;
}
