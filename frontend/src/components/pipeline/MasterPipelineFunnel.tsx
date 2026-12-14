"use client";

import { useEffect, useRef, useState } from "react";
import {
  Layers,
  UploadCloud,
  Plus,
  ArrowRight,
  Sparkles,
  Search,
  CheckCircle2,
  Users,
  Building2,
  FileSpreadsheet,
  TrendingUp,
  RefreshCw,
  Clock,
  Shield,
  Phone,
  Download,
  UserCheck,
  UserPlus,
  User,
  X,
  CheckSquare,
  Square,
  Mail,
  Send,
  ExternalLink,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Lock,
  MessageSquare,
  Eye,
  Archive,
  Check,
  Inbox,
  ClipboardList,
  FileUp,
  Star,
  HelpCircle,
  Trash2,
  Tag,
  Paperclip,
  FileText,
  Upload,
} from "lucide-react";
import { cn, getBasePath } from "@/lib/utils";
import { useAuth } from "@/components/AuthProvider";
import { toast } from "sonner";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { ImportReview, ImportReport } from "./ImportReview";
import { StepMailComposer } from "./StepMailComposer";
import { CampaignForm, FormLibrary } from "./FormLibrary";
import { composeCampaignHtml, ExtraLink, MailAsset, stripMailFrame } from "./composeCampaignMail";
import { EmailTemplateShelf, type SavedMailTemplate } from "./EmailTemplateShelf";
import { SyncPersonPicker } from "./SyncPersonPicker";

interface PipelineNodeItem {
  id: number;
  step_number: number;
  node_key: string;
  name: string;
  description?: string;
  node_type: string;
  assigned_role?: string;
  assigned_to?: string;
  granted_to?: string[];
  lead_count: number;
}

interface LeadRow {
  id: number;
  first_name: string;
  last_name?: string;
  email?: string;
  survey_access_token?: string;
  phone?: string;
  organization?: string;
  nabl_code?: string;
  current_node_name: string;
  current_node_id: number;
  node_status?: string;
  category?: string;
  assigned_to?: string;
  disposition?: string;
  participation_status?: string;
  sponsorship_tier?: string;
  latest_inbound_reply?: {
    snippet: string;
    intent: string;
    sender: string;
    created_at?: string;
  } | null;
  survey_1?: {
    id: number;
    track?: string;
    answers?: Record<string, any>;
    verdict?: string;
    conducted_by?: string;
    submitted_at?: string;
  } | null;
  forward_via?: "mail" | "telecaller" | "both" | null;
  form_slots?: Partial<Record<"intent" | "survey_1" | "survey_2", {
    form_id: number;
    title?: string;
    channels: string[];
    items: { label: string; value: string }[];
    submissions?: { channel: string; by?: string; items: { label: string; value: string }[] }[];
    filled: boolean;
  }>>;
  custom_data?: Record<string, unknown>;
  shared_phone?: { id: number; name: string; email?: string; organization?: string; phone?: string }[];
}

const IDENTITY_FIELDS = new Set([
  "first_name",
  "last_name",
  "name",
  "full_name",
  "email",
  "email_address",
  "mail",
  "e_mail",
  "phone",
  "mobile",
  "contact_number",
  "contact_no",
  "phone_number",
  "contact",
  "contact_person",
]);

function importedFieldTags(lead: LeadRow) {
  const custom = lead.custom_data || {};
  const labels = custom._labels && typeof custom._labels === "object" ? (custom._labels as Record<string, string>) : {};
  const tags: { label: string; value: string }[] = [];
  for (const [key, value] of Object.entries(custom)) {
    if (IDENTITY_FIELDS.has(key) || key.startsWith("_") || value == null || value === "" || typeof value === "object") continue;
    tags.push({ label: labels[key] || key, value: String(value) });
  }
  if (!tags.length) {
    if (lead.organization) tags.push({ label: "organization", value: lead.organization });
    if (lead.nabl_code) tags.push({ label: "nabl_code", value: lead.nabl_code });
  }
  return tags.slice(0, 8);
}

function outgoingMail(
  format: "html" | "text",
  editor: string,
  options: { includeCta: boolean; ctaTitle: string; links: ExtraLink[]; assets: MailAsset[] }
) {
  if (format === "text") return editor;
  return composeCampaignHtml(editor, options);
}

function formatMailBytes(n: number) {
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n || 0} B`;
}

function attachmentBytes(value?: string) {
  if (!value) return 0;
  const raw = value.includes(",") && value.trim().toLowerCase().startsWith("data:") ? value.split(",")[1] : value;
  const pad = raw.endsWith("==") ? 2 : raw.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((raw.length * 3) / 4) - pad);
}

function letterSizeBytes(html: string, assets: MailAsset[], extra?: { name?: string; base64?: string } | null) {
  let total = 0;
  try {
    total = new TextEncoder().encode(html || "").length;
  } catch {
    total = (html || "").length;
  }
  const names = new Set<string>();
  for (const asset of assets || []) {
    total += attachmentBytes(asset.base64);
    if (asset.name) names.add(asset.name);
  }
  if (extra?.base64 && (!extra.name || !names.has(extra.name))) total += attachmentBytes(extra.base64);
  return total;
}

type MailSenderChoice = { email: string; name: string; signed_in: boolean };
type MailPersonRow = { id: number; name: string; email: string; status: string; error: string; sender_email: string };
type MailDispatchView = {
  sent_today: number;
  queued: number;
  failed: number;
  waiting_for_signin: number;
  message: string;
  people: MailPersonRow[];
  mailboxes: {
    email: string;
    name: string;
    signed_in: boolean;
    paused: boolean;
    window_used_bytes: number;
    window_room_bytes: number;
    daily_remaining: number;
    daily_limit: number;
  }[];
};

export function ProjectMailPace({ projectId }: { projectId: number }) {
  const [view, setView] = useState<MailDispatchView | null>(null);
  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
        const res = await fetch(`${baseUrl}/projects/${projectId}/mail-dispatch`, { credentials: "include" });
        if (!stop && res.ok) setView(await res.json());
      } catch {
        /* the mail strip stays quiet when the request fails */
      }
    };
    load();
    const timer = window.setInterval(load, 8000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [projectId]);
  if (!view) return null;
  return (
    <div className="rounded-2xl border border-border/60 bg-card/70 px-4 py-3 text-xs">
      <div className="flex flex-wrap gap-x-4 gap-y-1 font-semibold text-foreground">
        <span>Sent today {view.sent_today || 0}</span>
        <span>Queued {view.queued || 0}</span>
        <span>Failed {view.failed || 0}</span>
        <span>Waiting for sign-in {view.waiting_for_signin || 0}</span>
      </div>
      {(view.mailboxes || []).map((box) => (
        <p key={box.email} className="mt-1 text-[11px] text-muted-foreground">
          {box.name} ({box.email}) · {formatMailBytes(box.window_used_bytes || 0)} used in this 5-minute window · {box.daily_remaining ?? 0} of {box.daily_limit || 10000} sends left today
          {box.paused ? " · Microsoft paused this mailbox" : ""}
          {!box.signed_in ? " · this person needs to sign in" : ""}
        </p>
      ))}
      {view.message ? <p className="mt-1 text-[11px] text-foreground">{view.message}</p> : null}
    </div>
  );
}

function MailPeopleList({ people }: { people: MailPersonRow[] }) {
  const groups = [
    { label: "Sent", rows: people.filter((row) => row.status === "sent") },
    { label: "Still waiting", rows: people.filter((row) => row.status === "queued" || row.status === "sending") },
    { label: "Waiting for sign-in", rows: people.filter((row) => row.status === "waiting_for_signin") },
    { label: "Failed", rows: people.filter((row) => row.status === "failed") },
  ].filter((group) => group.rows.length);
  if (!groups.length) return null;
  return (
    <div className="rounded-xl border border-border/60 bg-secondary/30 p-3 space-y-2">
      {groups.map((group) => (
        <div key={group.label}>
          <p className="font-semibold text-foreground">{group.label} ({group.rows.length})</p>
          <ul className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
            {group.rows.slice(0, 8).map((row) => (
              <li key={row.id}>
                {row.name} {row.email ? `· ${row.email}` : ""} {row.sender_email ? `· ${row.sender_email}` : ""}
                {row.error ? ` — ${row.error}` : ""}
              </li>
            ))}
            {group.rows.length > 8 ? <li>and {group.rows.length - 8} more</li> : null}
          </ul>
        </div>
      ))}
    </div>
  );
}


interface MasterPipelineFunnelProps {
  projectId: number;
  editableSteps?: number[] | null;
}

const ROLE_PRESETS = [
  "Telecalling Specialist",
  "Operations Lead",
  "Data Analyst Team",
  "Marketing & Outreach Lead",
  "Campaign Manager",
];

const TEST_RECIPIENT_OPTIONS = [
  { email: "intern3@example.org", label: "intern3@example.org (Primary Test Inbox)" },
  { email: "events@example.org", label: "events@example.org (Events Test Inbox)" },
];

const LEAD_IMPORT_COLUMNS = ["name", "email", "phone", "certificate"] as const;

export function MasterPipelineFunnel({ projectId, editableSteps = null }: MasterPipelineFunnelProps) {
  const { user } = useAuth();
  const [pipeline, setPipeline] = useState<any>(null);
  const [nodes, setNodes] = useState<PipelineNodeItem[]>([]);
  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [totalLeads, setTotalLeads] = useState(0);
  const [totalFilteredLeads, setTotalFilteredLeads] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [search, setSearch] = useState("");
  const [selectedNodeId, setSelectedNodeId] = useState<number | null>(null);

  // Bulk Upload State
  const [isUploading, setIsUploading] = useState(false);
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [updateExistingLeads, setUpdateExistingLeads] = useState(true);
  const [importReport, setImportReport] = useState<ImportReport | null>(null);
  const [showImportReview, setShowImportReview] = useState(false);
  const [showDumped, setShowDumped] = useState(false);
  const [showDumpModal, setShowDumpModal] = useState(false);
  const [dumpReason, setDumpReason] = useState("Number not working");
  const [phoneBundles, setPhoneBundles] = useState<ImportReport["phone_bundles"]>([]);
  const [showPhoneBundles, setShowPhoneBundles] = useState(false);

  // Dynamic Node Add State
  const [showAddNodeModal, setShowAddNodeModal] = useState(false);
  const [newNodeTitle, setNewNodeTitle] = useState("");
  const [newNodeRole, setNewNodeRole] = useState("Operations Lead");
  const [newNodeType, setNewNodeType] = useState("manual_ops");

  // Node Assignment State
  const [assigningNode, setAssigningNode] = useState<PipelineNodeItem | null>(null);
  const [assignToPerson, setAssignToPerson] = useState("");
  const [assignRole, setAssignRole] = useState("");
  const [autoAssignLeads, setAutoAssignLeads] = useState(false);
  const [isSavingAssignment, setIsSavingAssignment] = useState(false);
  const [teamMembers, setTeamMembers] = useState<{ email: string; label: string }[]>([]);
  const [outreachGroups, setOutreachGroups] = useState<{ id: number; name: string; member_emails: string[] }[]>([]);

  // Bulk Leads Selection State
  const [selectedLeadIds, setSelectedLeadIds] = useState<number[]>([]);
  const [bulkAssignee, setBulkAssignee] = useState("");
  const [isBulkAssigning, setIsBulkAssigning] = useState(false);

  // Step 2: Email Outreach Blast State
  const [showEmailBlastModal, setShowEmailBlastModal] = useState(false);
  const [showEmailBlastConfirmDialog, setShowEmailBlastConfirmDialog] = useState(false);
  const [blastSubject, setBlastSubject] = useState("");
  const [blastSurveyUrl, setBlastSurveyUrl] = useState("");
  const [blastAttachment, setBlastAttachment] = useState<{
    name: string;
    size: number;
    base64: string;
    type: string;
  } | null>(null);
  const [hasSavedBlastTemplate, setHasSavedBlastTemplate] = useState(false);
  const [mailStep, setMailStep] = useState(2);
  const [dispatchMethod, setDispatchMethod] = useState<"power_automate" | "graph_api">("graph_api");
  const [powerAutomateUrl, setPowerAutomateUrl] = useState("");
  const [testRecipient, setTestRecipient] = useState("intern3@example.org");
  const [isBlasting, setIsBlasting] = useState(false);
  const [isSendingSingleTest, setIsSendingSingleTest] = useState(false);

  // Inbound Email Reply Testing State (events@example.org <-> intern3@example.org)
  const [showReplyTestModal, setShowReplyTestModal] = useState(false);
  const [replySender, setReplySender] = useState("intern3@example.org");
  const [replySubject, setReplySubject] = useState("Re: Sync Sync demo");
  const [replyBody, setReplyBody] = useState(
    "Yes, we confirm we will participate and try Sync with our team. Looking forward to it."
  );
  const [replyLeadId, setReplyLeadId] = useState<string>("");
  const [replyOverrideIntent, setReplyOverrideIntent] = useState<string>("auto");
  const [isSubmittingReply, setIsSubmittingReply] = useState(false);

  // Developer Mode Toggle (Off by default in production)
  const [isDevMode, setIsDevMode] = useState<boolean>(false);

  // Step 1 Sourcing Sub-Filter
  const [step1SubFilter, setStep1SubFilter] = useState<"all" | "unassigned">("all");

  // Step 2 Persistent Outreach Template State
  const [blastTemplateBody, setBlastTemplateBody] = useState<string>("");
  const [blastCtaTitle, setBlastCtaTitle] = useState("");
  const [blastIncludeCta, setBlastIncludeCta] = useState(true);
  const [blastFormId, setBlastFormId] = useState<number | null>(null);
  const [blastLinks, setBlastLinks] = useState<ExtraLink[]>([]);
  const [blastAssets, setBlastAssets] = useState<MailAsset[]>([]);
  const [mailSenders, setMailSenders] = useState<MailSenderChoice[]>([]);
  const [mailSender, setMailSender] = useState("");
  const mailSenderPicked = useRef(false);
  const [mailQueue, setMailQueue] = useState<MailDispatchView | null>(null);
  const [isSendingSelf, setIsSendingSelf] = useState(false);
  const [isRequestingApproval, setIsRequestingApproval] = useState(false);
  const [mailApprovalLabel, setMailApprovalLabel] = useState("");
  const [showBlastPreview, setShowBlastPreview] = useState(false);
  const [campaignForms, setCampaignForms] = useState<CampaignForm[]>([]);
  const [showFormLibrary, setShowFormLibrary] = useState(false);
  const [formLibraryKind, setFormLibraryKind] = useState<"intent" | "survey" | "general">("intent");
  const [showTemplateEditor, setShowTemplateEditor] = useState<boolean>(false);
  const [isSavingTemplate, setIsSavingTemplate] = useState<boolean>(false);
  const [savedTemplates, setSavedTemplates] = useState<SavedMailTemplate[]>([]);
  const [templateName, setTemplateName] = useState("");
  const [activeTemplateId, setActiveTemplateId] = useState<number | null>(null);
  const [bodyFormat, setBodyFormat] = useState<"html" | "text">("html");
  const [attachmentColumn, setAttachmentColumn] = useState("");
  const [surveyBodyFormat, setSurveyBodyFormat] = useState<"html" | "text">("html");
  const [surveyAttachmentColumn, setSurveyAttachmentColumn] = useState("");

  // Step 3 Triage & Lead Email Inspection State
  const [viewingLeadDetail, setViewingLeadDetail] = useState<any | null>(null);
  const [isLoadingLeadDetail, setIsLoadingLeadDetail] = useState(false);
  const [isSeedingReplies, setIsSeedingReplies] = useState(false);
  const [isSyncingMailbox, setIsSyncingMailbox] = useState(false);
  const [isExecutingStep3Action, setIsExecutingStep3Action] = useState(false);
  const [step3SubFilter, setStep3SubFilter] = useState<"all" | "unread" | "interested" | "needs_call" | "dropped">("all");
  const [modalReplyText, setModalReplyText] = useState("");
  const [isSendingModalReply, setIsSendingModalReply] = useState(false);
  const [modalAssignee, setModalAssignee] = useState("");

  // Step 3 Automated Follow-Up / Re-send Schedule State
  const [followupEnabled, setFollowupEnabled] = useState<boolean>(true);
  const [followupDelayDays, setFollowupDelayDays] = useState<number>(3);
  const [followupUnit, setFollowupUnit] = useState<"hours" | "days">("days");
  const [followupSubject, setFollowupSubject] = useState<string>("");
  const [followupBody, setFollowupBody] = useState<string>("");
  const [followupFormId, setFollowupFormId] = useState<number | null>(null);
  const [followupUnreadCount, setFollowupUnreadCount] = useState<number>(0);
  const [isSavingFollowup, setIsSavingFollowup] = useState<boolean>(false);
  const [isTriggeringFollowup, setIsTriggeringFollowup] = useState<boolean>(false);
  const [showFollowupSettings, setShowFollowupSettings] = useState<boolean>(false);

  // Step 4: Survey 1 Screening & Telecalling State
  const [isBlastingSurvey1, setIsBlastingSurvey1] = useState(false);
  const [isSeedingSurveys, setIsSeedingSurveys] = useState(false);
  const [isExecutingStep4Action, setIsExecutingStep4Action] = useState(false);
  const [step4SubFilter, setStep4SubFilter] = useState<"all" | "completed" | "pending">("all");
  const [showSurveyBlastModal, setShowSurveyBlastModal] = useState(false);
  const [showSurveyBlastConfirmDialog, setShowSurveyBlastConfirmDialog] = useState(false);
  const [surveyBlastSubject, setSurveyBlastSubject] = useState("");
  const [surveyBlastBody, setSurveyBlastBody] = useState("");
  const [surveyCtaTitle, setSurveyCtaTitle] = useState("");
  const [surveyIncludeCta, setSurveyIncludeCta] = useState(true);
  const [surveyFormId, setSurveyFormId] = useState<number | null>(null);
  const [surveyLinks, setSurveyLinks] = useState<ExtraLink[]>([]);
  const [surveyAssets, setSurveyAssets] = useState<MailAsset[]>([]);
  const [showSurveyPreview, setShowSurveyPreview] = useState(false);
  const [surveyBlastUrl, setSurveyBlastUrl] = useState("");
  const [surveyBlastAttachment, setSurveyBlastAttachment] = useState<{
    name: string;
    size: number;
    base64: string;
    type: string;
  } | null>(null);
  const [hasSavedSurveyTemplate, setHasSavedSurveyTemplate] = useState(false);

  // Step 4: Interactive Survey 1 & Telecalling Modal State
  const [viewingSurveyLead, setViewingSurveyLead] = useState<LeadRow | null>(null);
  const [openFormSlot, setOpenFormSlot] = useState<{ lead: LeadRow; slot: "intent" | "survey_1" | "survey_2" } | null>(null);
  const [surveyTrack, setSurveyTrack] = useState<"Demand-Side" | "Supply-Side" | "Both">("Demand-Side");
  const [surveyFamiliar, setSurveyFamiliar] = useState<string>("Yes");
  const [surveyDomains, setSurveyDomains] = useState<string[]>(["Analytical / Spectroscopy"]);
  const [surveyInterest, setSurveyInterest] = useState<number>(5);
  const [surveySponsorship, setSurveySponsorship] = useState<string>("Maybe Later");
  const [surveyRemark, setSurveyRemark] = useState<string>("");
  const [surveyCustomQuestions, setSurveyCustomQuestions] = useState<{ question: string; answer: string }[]>([]);
  const [isSubmittingSurveyModal, setIsSubmittingSurveyModal] = useState(false);

  // Step 4: Teammate Bulk CSV Upload Modal State
  const [showSurveyUploadModal, setShowSurveyUploadModal] = useState(false);
  const [surveyUploadFile, setSurveyUploadFile] = useState<File | null>(null);
  const [isUploadingSurveyCsv, setIsUploadingSurveyCsv] = useState(false);

  // Step 5 Operations Review & Allocation Desk State
  const [opsReviewLead, setOpsReviewLead] = useState<any | null>(null);
  const [opsCluster, setOpsCluster] = useState<string>("Analytical Instrumentation & Spectroscopy");
  const [opsStallSlot, setOpsStallSlot] = useState<string>("");
  const [opsTrack, setOpsTrack] = useState<string>("Both");
  const [opsRemark, setOpsRemark] = useState<string>("");
  const [opsAdvanceStep6, setOpsAdvanceStep6] = useState<boolean>(true);
  const [isSavingOpsReview, setIsSavingOpsReview] = useState<boolean>(false);
  const [showBulkClassifyModal, setShowBulkClassifyModal] = useState<boolean>(false);
  const [bulkCluster, setBulkCluster] = useState<string>("Analytical Instrumentation & Spectroscopy");
  const [bulkStallPrefix, setBulkStallPrefix] = useState<string>("Stall A");
  const [isExecutingStep5Action, setIsExecutingStep5Action] = useState<boolean>(false);
  const [step5SubFilter, setStep5SubFilter] = useState<"all" | "Demand-Side" | "Supply-Side" | "Both" | "unsegregated">("all");

  // PM Telecaller Bulk Assignment Modal State
  const [showTelecallerAssignModal, setShowTelecallerAssignModal] = useState<boolean>(false);
  const [selectedTelecaller, setSelectedTelecaller] = useState<string>("");
  const [telecallerNote, setTelecallerNote] = useState<string>("");

  // Load saved settings, templates & schedules from localStorage and backend
  useEffect(() => {
    const handleOpenEmailBlastEvent = () => {
      setShowEmailBlastConfirmDialog(true);
    };
    if (typeof window !== "undefined") {
      window.addEventListener("open-email-blast", handleOpenEmailBlastEvent);

      const savedUrl = localStorage.getItem("power_automate_webhook_url");
      if (savedUrl) setPowerAutomateUrl(savedUrl);

      // Check cached email template
      const cachedTpl = localStorage.getItem(`sync_email_template_${projectId}`);
      if (cachedTpl) {
        try {
          const parsed = JSON.parse(cachedTpl);
          if (parsed.subject) {
            setBlastSubject(parsed.subject);
            setHasSavedBlastTemplate(true);
          }
          if (parsed.template_html) setBlastTemplateBody(parsed.template_html);
          if (parsed.survey_url) setBlastSurveyUrl(parsed.survey_url);
          if (parsed.attachment_filename && parsed.attachment_base64) {
            setBlastAttachment({
              name: parsed.attachment_filename,
              size: 0,
              base64: parsed.attachment_base64,
              type: parsed.attachment_content_type || "application/pdf",
            });
          }
          if (parsed.dispatch_method) setDispatchMethod(parsed.dispatch_method);
        } catch {}
      }

      // Check cached survey template
      const cachedSurvey = localStorage.getItem(`sync_survey_template_${projectId}`);
      if (cachedSurvey) {
        try {
          const parsed = JSON.parse(cachedSurvey);
          if (parsed.subject) {
            setSurveyBlastSubject(parsed.subject);
            setHasSavedSurveyTemplate(true);
          }
          if (parsed.template_html) setSurveyBlastBody(parsed.template_html);
          if (parsed.survey_url) setSurveyBlastUrl(parsed.survey_url);
          if (parsed.attachment_filename && parsed.attachment_base64) {
            setSurveyBlastAttachment({
              name: parsed.attachment_filename,
              size: 0,
              base64: parsed.attachment_base64,
              type: parsed.attachment_content_type || "application/pdf",
            });
          }
        } catch {}
      }

      // Check cached followup schedule
      const cachedFup = localStorage.getItem(`sync_followup_schedule_${projectId}`);
      if (cachedFup) {
        try {
          const parsed = JSON.parse(cachedFup);
          if (parsed.delay_days) setFollowupDelayDays(parsed.delay_days);
          if (parsed.subject) setFollowupSubject(parsed.subject);
          if (parsed.enabled !== undefined) setFollowupEnabled(parsed.enabled);
        } catch {}
      }
    }

    // Also fetch saved template from backend
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
    fetch(`${baseUrl}/outreach-groups`, { credentials: "include" })
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.groups)) setOutreachGroups(d.groups);
      })
      .catch(() => {});
    fetch(`${baseUrl}/projects/${projectId}/campaign/email-template`, { credentials: "include" })
      .then((r) => r.json())
      .then((d) => {
        if (d?.template) {
          if (d.template.subject) {
            setBlastSubject(d.template.subject);
            setHasSavedBlastTemplate(true);
          }
          if (d.template.editor_html) setBlastTemplateBody(d.template.editor_html);
          else if (d.template.template_html) setBlastTemplateBody(d.template.template_html);
          if (d.template.body_format === "text") setBodyFormat("text");
          if (d.template.attachment_column) setAttachmentColumn(d.template.attachment_column);
          if (d.template.survey_url) setBlastSurveyUrl(d.template.survey_url);
          if (d.template.attachment_filename && d.template.attachment_base64) {
            setBlastAttachment({
              name: d.template.attachment_filename,
              size: 0,
              base64: d.template.attachment_base64,
              type: d.template.attachment_content_type || "application/pdf",
            });
          }
          if (d.template.dispatch_method) setDispatchMethod(d.template.dispatch_method);
          if (d.template.cta_title) setBlastCtaTitle(d.template.cta_title);
          if (typeof d.template.include_cta === "boolean") setBlastIncludeCta(d.template.include_cta);
          if (d.template.form_id) setBlastFormId(d.template.form_id);
          if (Array.isArray(d.template.extra_links)) setBlastLinks(d.template.extra_links);
        }
      })
      .catch(() => {});

    // Fetch saved survey template from backend
    fetch(`${baseUrl}/projects/${projectId}/campaign/survey-template`, { credentials: "include" })
      .then((r) => r.json())
      .then((d) => {
        if (d?.template) {
          if (d.template.subject) {
            setSurveyBlastSubject(d.template.subject);
            setHasSavedSurveyTemplate(true);
          }
          if (d.template.template_html) setSurveyBlastBody(d.template.template_html);
          if (d.template.survey_url) setSurveyBlastUrl(d.template.survey_url);
          if (d.template.cta_title) setSurveyCtaTitle(d.template.cta_title);
          if (typeof d.template.include_cta === "boolean") setSurveyIncludeCta(d.template.include_cta);
          if (d.template.form_id) setSurveyFormId(d.template.form_id);
          if (Array.isArray(d.template.extra_links)) setSurveyLinks(d.template.extra_links);
          if (d.template.attachment_filename && d.template.attachment_base64) {
            setSurveyBlastAttachment({
              name: d.template.attachment_filename,
              size: 0,
              base64: d.template.attachment_base64,
              type: d.template.attachment_content_type || "application/pdf",
            });
          }
        }
      })
      .catch(() => {});

    // Also fetch saved followup schedule from backend
    fetch(`${baseUrl}/projects/${projectId}/forms`, { credentials: "include" })
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.forms)) setCampaignForms(d.forms);
      })
      .catch(() => {});

    fetch(`${baseUrl}/projects/${projectId}/campaign/followup-schedule`, { credentials: "include" })
      .then((r) => r.json())
      .then((d) => {
        if (d?.schedule) {
          if (d.schedule.delay_days) setFollowupDelayDays(d.schedule.delay_days);
          if (d.schedule.subject) setFollowupSubject(d.schedule.subject);
          if (d.schedule.template_body) setFollowupBody(d.schedule.template_body);
          if (d.schedule.form_id) setFollowupFormId(d.schedule.form_id);
          if (d.schedule.enabled !== undefined) setFollowupEnabled(d.schedule.enabled);
          if (d.schedule.unread_leads_count !== undefined) setFollowupUnreadCount(d.schedule.unread_leads_count);
        }
      })
      .catch(() => {});

    return () => {
      if (typeof window !== "undefined") {
        window.removeEventListener("open-email-blast", handleOpenEmailBlastEvent);
      }
    };
  }, [projectId]);

  useEffect(() => {
    let stop = false;
    const loadMailQueue = async () => {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      try {
        const [sendersRes, queueRes] = await Promise.all([
          fetch(`${baseUrl}/projects/${projectId}/mail-senders`, { credentials: "include" }),
          fetch(`${baseUrl}/projects/${projectId}/mail-dispatch`, { credentials: "include" }),
        ]);
        if (stop) return;
        if (sendersRes.ok) {
          const data = await sendersRes.json();
          const rows = Array.isArray(data.senders) ? data.senders : [];
          setMailSenders(rows);
          const me = (user?.username || user?.email || "").toLowerCase();
          setMailSender((current) => {
            if (mailSenderPicked.current && current) return current;
            return rows.find((row: MailSenderChoice) => row.email === me)?.email
              || rows.find((row: MailSenderChoice) => row.signed_in)?.email
              || rows[0]?.email
              || "";
          });
        }
        if (queueRes.ok) setMailQueue(await queueRes.json());
      } catch {
        /* queue status refreshes on the next pass */
      }
    };
    loadMailQueue();
    const timer = window.setInterval(loadMailQueue, 8000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [projectId, user?.username, user?.email]);

  const fetchTeamMembers = async () => {
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/sync-users`, { credentials: "include" });
      if (res.ok) {
        const people = await res.json();
        const list: { email: string; label: string }[] = [];
        for (const person of Array.isArray(people) ? people : []) {
          if (!person.email) continue;
          const name = person.name && person.name !== person.email ? `${person.name} (${person.email})` : person.email;
          list.push({ email: person.email, label: name });
        }
        setTeamMembers(list);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const fetchPipelineData = async () => {
    setLoading(true);
    try {
      let res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api"}/projects/${projectId}/pipeline`, {
        credentials: "include",
      });
      let data = await res.json();

      if (!data.exists) {
        const initRes = await fetch(
          `${process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api"}/projects/${projectId}/pipeline/init`,
          { method: "POST", credentials: "include" }
        );
        data = await initRes.json();
      }

      setPipeline(data.pipeline);
      setNodes(data.nodes || []);
      setTotalLeads(data.pipeline?.total_leads || 0);

      fetchLeads(1, selectedNodeId, search, pageSize);
    } catch (err) {
      console.error(err);
      toast.error("Failed to load pipeline");
    } finally {
      setLoading(false);
    }
  };

  const fetchLeads = async (
    page: number,
    nodeId?: number | null,
    searchTerm?: string,
    limitVal?: number,
    statusFilter?: string | null
  ) => {
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const actualLimit = limitVal || pageSize;
      const effectiveNodeId = nodeId !== undefined ? nodeId : selectedNodeId;
      const effectiveSearch = searchTerm !== undefined ? searchTerm : search;

      const params = new URLSearchParams({
        page: page.toString(),
        limit: actualLimit.toString(),
      });
      if (effectiveNodeId) params.set("node_id", effectiveNodeId.toString());
      if (effectiveSearch && effectiveSearch.trim()) params.set("search", effectiveSearch.trim());

      let effectiveStatus: string | null = null;
      if (statusFilter !== undefined) {
        effectiveStatus = statusFilter === "all" ? null : statusFilter;
      } else if (effectiveNodeId && step3Node && effectiveNodeId === step3Node.id) {
        effectiveStatus = step3SubFilter === "all" ? null : step3SubFilter;
      } else if (effectiveNodeId && step4Node && effectiveNodeId === step4Node.id) {
        effectiveStatus =
          step4SubFilter === "all"
            ? null
            : step4SubFilter === "completed"
            ? "survey_completed"
            : "pending";
      }
      if (effectiveStatus) {
        params.set("node_status", effectiveStatus);
      }

      const res = await fetch(`${baseUrl}/projects/${projectId}/leads?${params.toString()}`, { credentials: "include" });
      if (res.ok) {
        const d = await res.json();
        setLeads(d.leads || []);
        setTotalPages(d.total_pages || 1);
        setCurrentPage(d.page || 1);
        setTotalFilteredLeads(d.total || 0);
      }
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    fetchPipelineData();
    fetchTeamMembers();
  }, [projectId]);

  const handleBulkUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile) return;

    setIsUploading(true);
    const formData = new FormData();
    formData.append("file", uploadFile);

    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api"}/projects/${projectId}/leads/bulk-import?update_existing=${updateExistingLeads}`,
        {
          method: "POST",
          credentials: "include",
          body: formData,
        }
      );

      if (res.ok) {
        const d = await res.json();
        toast.success(d.message || `Imported ${d.imported_count} leads! (${d.duplicate_count} skipped)`);
        setImportReport(d);
        setShowImportReview(true);
        setShowUploadModal(false);
        setUploadFile(null);
        fetchPipelineData();
        fetchLeads(1, selectedNodeId, search, pageSize);
      } else {
        const errData = await res.json().catch(() => null);
        toast.error(errData?.detail || "Failed to upload leads");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error during upload");
    } finally {
      setIsUploading(false);
    }
  };

  const handleDownloadLeadImportTemplate = () => {
    const header = LEAD_IMPORT_COLUMNS.join(",");
    const example = "Priya Sharma,priya.sharma@nabl-lab.org,9876543210,TC-1042";
    const csvContent = `\uFEFF${header}\n${example}\n`;
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", "lead_import_template.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleAddCustomNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNodeTitle) return;

    try {
      const payload = {
        step_number: nodes.length + 1,
        node_key: `custom_${Date.now()}`,
        name: newNodeTitle,
        assigned_role: newNodeRole,
        node_type: newNodeType,
      };

      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api"}/projects/${projectId}/pipeline/nodes`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(payload),
        }
      );

      if (res.ok) {
        toast.success(`Attached new node: ${newNodeTitle}`);
        setShowAddNodeModal(false);
        setNewNodeTitle("");
        fetchPipelineData();
      } else {
        toast.error("Failed to attach node");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error");
    }
  };

  const openAssignModal = (node: PipelineNodeItem) => {
    setAssigningNode(node);
    setAssignToPerson(node.assigned_to || "");
    setAssignRole(node.assigned_role || "Operations Lead");
    setAutoAssignLeads(false);
  };

  const handleSaveNodeAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assigningNode) return;

    setIsSavingAssignment(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(
        `${baseUrl}/projects/${projectId}/pipeline/nodes/${assigningNode.id}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            assigned_to: assignToPerson.trim() || null,
            assigned_role: assignRole.trim() || null,
            auto_assign_leads: autoAssignLeads,
          }),
        }
      );

      if (res.ok) {
        toast.success(
          `Assigned Step ${assigningNode.step_number} to ${
            assignToPerson || assignRole
          }!`
        );
        setAssigningNode(null);
        fetchPipelineData();
      } else {
        toast.error("Failed to update node assignment");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error saving assignment");
    } finally {
      setIsSavingAssignment(false);
    }
  };

  const handleBulkAssignLeads = async () => {
    if (selectedLeadIds.length === 0 || !bulkAssignee) return;

    setIsBulkAssigning(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/leads/bulk-assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          lead_ids: selectedLeadIds,
          assigned_to: bulkAssignee,
        }),
      });

      if (res.ok) {
        const d = await res.json();
        toast.success(`Assigned ${d.count} leads to ${bulkAssignee.split("@")[0]}!`);
        setSelectedLeadIds([]);
        fetchLeads(currentPage, selectedNodeId, search, pageSize);
      } else {
        toast.error("Failed to bulk assign leads");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error assigning leads");
    } finally {
      setIsBulkAssigning(false);
    }
  };

  const handleAttachmentUpload = (file: File, type: "blast" | "survey") => {
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Attachment size exceeds 5MB limit. Please upload a smaller document.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      const base64Content = result.includes(",") ? result.split(",")[1] : result;
      const item = {
        name: file.name,
        size: file.size,
        base64: base64Content,
        type: file.type || "application/pdf",
      };
      if (type === "blast") {
        setBlastAttachment(item);
        toast.success(`Attached "${file.name}" to Email Blast!`);
      } else {
        setSurveyBlastAttachment(item);
        toast.success(`Attached "${file.name}" to Survey 1 Screening Blast!`);
      }
    };
    reader.onerror = () => {
      toast.error("Failed to read file.");
    };
    reader.readAsDataURL(file);
  };

  const handleInitiateEmailBlast = () => {
    if (hasSavedBlastTemplate) {
      setShowEmailBlastConfirmDialog(true);
    } else {
      setShowEmailBlastModal(true);
    }
  };

  const handleTriggerEmailBlast = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setIsBlasting(true);

    if (powerAutomateUrl && typeof window !== "undefined") {
      localStorage.setItem("power_automate_webhook_url", powerAutomateUrl);
    }

    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const mailNode = nodes.find((n) => n.step_number === mailStep) || nodes.find((n) => n.step_number === 2);
      const sourceNode = nodes.find((n) => n.step_number === (mailNode?.step_number || mailStep) - 1) || nodes.find((n) => n.step_number === 1);

      const payload = {
        source_node_id: sourceNode ? sourceNode.id : undefined,
        target_node_id: mailNode ? mailNode.id : undefined,
        lead_ids: selectedLeadIds.length > 0 ? selectedLeadIds : undefined,
        subject: blastSubject,
        template_html: outgoingMail(bodyFormat, blastTemplateBody, {
          includeCta: blastIncludeCta,
          ctaTitle: blastCtaTitle,
          links: blastLinks,
          assets: blastAssets,
        }),
        body_format: bodyFormat,
        attachment_column: attachmentColumn || undefined,
        assets: blastAssets,
        survey_url: blastSurveyUrl.trim() || undefined,
        form_id: blastFormId,
        attachment_filename: blastAssets.find((asset) => asset.kind === "file")?.name || blastAttachment?.name || undefined,
        attachment_base64: blastAssets.find((asset) => asset.kind === "file")?.base64 || blastAttachment?.base64 || undefined,
        attachment_content_type: blastAssets.find((asset) => asset.kind === "file")?.type || blastAttachment?.type || undefined,
        dispatch_method: dispatchMethod,
        power_automate_url: powerAutomateUrl.trim() || undefined,
        test_recipient: testRecipient,
        template_id: activeTemplateId,
        sender_email: mailSender || undefined,
      };

      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/email-blast`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        const data = await res.json();
        toast.success(data.message || `Queued ${data.queued || 0} people. Sync will keep sending.`);
        setShowEmailBlastModal(false);
        setShowEmailBlastConfirmDialog(false);
        setHasSavedBlastTemplate(true);
        setSelectedLeadIds([]);
        fetchPipelineData();
      } else {
        const errData = await res.json().catch(() => ({}));
        toast.error(errData.detail || "Failed to trigger email blast");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error triggering outreach blast");
    } finally {
      setIsBlasting(false);
    }
  };

  const loadTemplateLibrary = async (step: number) => {
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
    try {
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/email-templates?step=${step}`, { credentials: "include" });
      const data = res.ok ? await res.json() : {};
      const rows = Array.isArray(data.templates) ? data.templates : [];
      setSavedTemplates(rows);
      const chosen = rows.find((row: SavedMailTemplate) => row.is_default) || rows[0];
      if (chosen) setActiveTemplateId(chosen.id);
    } catch {
      setSavedTemplates([]);
    }
  };

  const applySavedTemplate = (template: SavedMailTemplate, target: "mail" | "survey") => {
    setActiveTemplateId(template.id);
    setTemplateName(template.name || "");
    const body = stripMailFrame(template.editor_html || template.template_html || "");
    const loadedAssets = Array.isArray(template.assets) ? template.assets : [];
    if (target === "survey") {
      setSurveyBlastSubject(template.subject || "");
      setSurveyBlastBody(body);
      setSurveyAssets(loadedAssets);
      setSurveyBodyFormat(template.body_format === "text" ? "text" : "html");
      setSurveyAttachmentColumn(template.attachment_column || "");
      setSurveyBlastUrl(template.survey_url || "");
      setSurveyCtaTitle(template.cta_title || "");
      setSurveyIncludeCta(template.include_cta !== false);
      setSurveyFormId(template.form_id || null);
      setSurveyLinks(Array.isArray(template.extra_links) ? template.extra_links : []);
      return;
    }
    setBlastSubject(template.subject || "");
    setBlastTemplateBody(body);
    setBlastAssets(loadedAssets);
    setBodyFormat(template.body_format === "text" ? "text" : "html");
    setAttachmentColumn(template.attachment_column || "");
    setBlastSurveyUrl(template.survey_url || "");
    setBlastCtaTitle(template.cta_title || "");
    setBlastIncludeCta(template.include_cta !== false);
    setBlastFormId(template.form_id || null);
    setBlastLinks(Array.isArray(template.extra_links) ? template.extra_links : []);
    setMailApprovalLabel(template.admin_approved ? "Approved. You can send this template." : "Waiting for the admin");
  };

  const saveNamedTemplate = async (step: number, asDefault: boolean, target: "mail" | "survey" = "mail") => {
    const label = templateName.trim() || (asDefault ? "Default" : "");
    if (!asDefault && !templateName.trim()) {
      toast.error("Type a name, then choose Save this template as.");
      return;
    }
    const survey = target === "survey";
    const subject = survey ? surveyBlastSubject : blastSubject;
    const editor = survey ? surveyBlastBody : blastTemplateBody;
    const format = survey ? surveyBodyFormat : bodyFormat;
    const composed = outgoingMail(format, editor, {
      includeCta: survey ? surveyIncludeCta : blastIncludeCta,
      ctaTitle: survey ? surveyCtaTitle : blastCtaTitle,
      links: survey ? surveyLinks : blastLinks,
      assets: survey ? surveyAssets : blastAssets,
    });
    setIsSavingTemplate(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/email-template`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: label,
          is_default: asDefault,
          step_number: step,
          subject,
          template_html: composed,
          editor_html: editor,
          survey_url: (survey ? surveyBlastUrl : blastSurveyUrl).trim(),
          cta_title: survey ? surveyCtaTitle : blastCtaTitle,
          include_cta: survey ? surveyIncludeCta : blastIncludeCta,
          form_id: survey ? surveyFormId : blastFormId,
          extra_links: survey ? surveyLinks : blastLinks,
          assets: survey ? surveyAssets : blastAssets,
          body_format: format,
          attachment_column: (survey ? surveyAttachmentColumn : attachmentColumn) || undefined,
          dispatch_method: dispatchMethod,
          power_automate_url: powerAutomateUrl,
          test_recipient: testRecipient,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.detail || "Could not save the template");
        return;
      }
      if (survey) setHasSavedSurveyTemplate(true);
      else setHasSavedBlastTemplate(true);
      if (data.template?.id) setActiveTemplateId(data.template.id);
      setMailApprovalLabel(data.template?.admin_approved ? "Approved. You can send this template." : "Waiting for the admin");
      toast.success(asDefault ? `Saved “${label}” as the default. It is visible to everyone.` : `Saved “${label}”. It is visible to everyone.`);
      await loadTemplateLibrary(step);
    } catch {
      toast.error("Network error saving the template");
    } finally {
      setIsSavingTemplate(false);
    }
  };

  const handleSaveEmailTemplate = async () => {
    await saveNamedTemplate(mailStep, true);
  };

  const handleInitiateStep4SurveyBlast = () => {
    loadTemplateLibrary(4);
    if (hasSavedSurveyTemplate) {
      setShowSurveyBlastConfirmDialog(true);
    } else {
      setShowSurveyBlastModal(true);
    }
  };

  const handleTriggerSurveyBlast = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setIsBlastingSurvey1(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const payload = {
        subject: surveyBlastSubject,
        template_html: outgoingMail(surveyBodyFormat, surveyBlastBody, {
          includeCta: surveyIncludeCta,
          ctaTitle: surveyCtaTitle,
          links: surveyLinks,
          assets: surveyAssets,
        }),
        body_format: surveyBodyFormat,
        attachment_column: surveyAttachmentColumn || undefined,
        assets: surveyAssets,
        survey_url: surveyBlastUrl.trim() || undefined,
        form_id: surveyFormId,
        attachment_filename: surveyAssets.find((asset) => asset.kind === "file")?.name || surveyBlastAttachment?.name || undefined,
        attachment_base64: surveyAssets.find((asset) => asset.kind === "file")?.base64 || surveyBlastAttachment?.base64 || undefined,
        attachment_content_type: surveyAssets.find((asset) => asset.kind === "file")?.type || surveyBlastAttachment?.type || undefined,
        test_recipient: testRecipient,
        template_id: activeTemplateId,
        dispatch_method: dispatchMethod,
        power_automate_url: powerAutomateUrl.trim() || undefined,
        sender_email: mailSender || undefined,
      };

      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/step4-survey-blast`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(data.message || `Queued ${data.queued || 0} people. Sync will keep sending.`);
        setShowSurveyBlastModal(false);
        setShowSurveyBlastConfirmDialog(false);
        setHasSavedSurveyTemplate(true);
        fetchPipelineData();
        fetchLeads(1, selectedNodeId, search, pageSize);
      } else {
        toast.error(data.detail || "Failed to dispatch Survey 1 emails");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error sending Survey 1 blast");
    } finally {
      setIsBlastingSurvey1(false);
    }
  };

  const handleSaveFollowupSchedule = async () => {
    setIsSavingFollowup(true);
    try {
      const scheduleData = {
        enabled: followupEnabled,
        delay_days: followupUnit === "days" ? followupDelayDays : 0,
        delay_hours: followupUnit === "hours" ? followupDelayDays : 0,
        subject: followupSubject,
        template_body: followupBody,
        form_id: followupFormId,
        dispatch_method: dispatchMethod,
        power_automate_url: powerAutomateUrl,
      };

      if (typeof window !== "undefined") {
        localStorage.setItem(`sync_followup_schedule_${projectId}`, JSON.stringify(scheduleData));
      }

      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/followup-schedule`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(scheduleData),
      });

      if (res.ok) {
        toast.success(`Follow-up schedule saved: Re-send after ${followupDelayDays} days.`);
      } else {
        toast.info("Follow-up schedule saved locally.");
      }
    } catch (err) {
      console.error(err);
      toast.info("Follow-up schedule saved locally.");
    } finally {
      setIsSavingFollowup(false);
    }
  };

  const handleTriggerFollowupNow = async () => {
    setIsTriggeringFollowup(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/trigger-followup-now`, {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(data.message || `Dispatched follow-up reminders to unread leads!`);
        fetchPipelineData();
      } else {
        toast.error(data.detail || "Failed to trigger follow-up");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error triggering follow-up");
    } finally {
      setIsTriggeringFollowup(false);
    }
  };

  const mailPreview = async (mode: "self" | "admin") => {
    if (mode === "self") setIsSendingSelf(true);
    else setIsRequestingApproval(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/email-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          mode,
          step_number: mailStep,
          subject: blastSubject,
          template_html: outgoingMail(bodyFormat, blastTemplateBody, {
            includeCta: blastIncludeCta,
            ctaTitle: blastCtaTitle,
            links: blastLinks,
            assets: blastAssets,
          }),
          body_format: bodyFormat,
          assets: blastAssets,
          form_id: blastFormId,
          power_automate_url: dispatchMethod === "power_automate" ? powerAutomateUrl.trim() : undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.detail || "The preview did not send");
        return;
      }
      if (mode === "admin") setMailApprovalLabel("Waiting for the admin");
      toast.success(mode === "self" ? "Sent to your inbox." : "Sent to the admin. They approve it in Admin → Security, then assign the second person.");
    } catch {
      toast.error("Network error sending the preview");
    } finally {
      setIsSendingSelf(false);
      setIsRequestingApproval(false);
    }
  };

  const handleSendSingleTestEmail = async () => {
    setIsSendingSingleTest(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/test-single-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          to_email: testRecipient,
          sender_email: "events@example.org",
          subject: blastSubject,
          power_automate_url: dispatchMethod === "power_automate" ? powerAutomateUrl.trim() : undefined,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(`Live test email dispatched to ${testRecipient}!`);
      } else {
        toast.error(data.detail || "Failed to send test email");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error sending test email");
    } finally {
      setIsSendingSingleTest(false);
    }
  };

  const handleProcessInboundReply = async (presetText?: string, override?: string) => {
    setIsSubmittingReply(true);
    const bodyToSend = presetText || replyBody;
    const intentToSend = override || replyOverrideIntent;

    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/inbound-reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          sender_email: replySender,
          subject: replySubject,
          reply_text: bodyToSend,
          lead_id: replyLeadId ? parseInt(replyLeadId, 10) : undefined,
          override_intent: intentToSend === "auto" ? undefined : intentToSend,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(
          `Processed reply from ${replySender}! Intent: ${data.intent?.toUpperCase()} -> Moved '${data.lead_name}' to ${data.node_name}`
        );
        setShowReplyTestModal(false);
        fetchPipelineData();
      } else {
        toast.error(data.detail || "Failed to process reply");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error processing inbound reply");
    } finally {
      setIsSubmittingReply(false);
    }
  };

  const handleSeedDiverseReplies = async () => {
    setIsSeedingReplies(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/seed-diverse-replies`, {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(data.message || "Seeded realistic inbound replies!");
        fetchPipelineData();
        const step3 = nodes.find((n) => n.step_number === 3);
        if (step3) setSelectedNodeId(step3.id);
      } else {
        toast.error(data.detail || "Failed to seed replies");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error seeding replies");
    } finally {
      setIsSeedingReplies(false);
    }
  };

  const handleSyncMailbox = async () => {
    setIsSyncingMailbox(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/sync-mailbox-replies`, {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.info(data.message || "Synced mailbox replies.");
        fetchPipelineData();
      } else {
        toast.error(data.detail || "Failed to sync mailbox");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error syncing mailbox");
    } finally {
      setIsSyncingMailbox(false);
    }
  };

  const handleStep3BulkAction = async (action: string, assignTo?: string) => {
    setIsExecutingStep3Action(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/step3-bulk-action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action, assign_to: assignTo }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(data.message || `Action '${action}' completed!`);
        fetchPipelineData();
      } else {
        toast.error(data.detail || `Failed to execute ${action}`);
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error executing action");
    } finally {
      setIsExecutingStep3Action(false);
    }
  };

  const handleOpenLeadDetail = async (leadId: number) => {
    setIsLoadingLeadDetail(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/leads/${leadId}`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        setViewingLeadDetail(data);
        setModalReplyText("");
        setModalAssignee(data.assigned_to || "");
      } else {
        toast.error("Failed to load lead details");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error loading lead details");
    } finally {
      setIsLoadingLeadDetail(false);
    }
  };

  const handleTriageLeadFromModal = async (targetStepNumber: number, nodeStatus: string, disposition: string) => {
    const leadId = viewingLeadDetail?.id || viewingLeadDetail?.lead?.id;
    if (!leadId) {
      toast.error("No active lead selected");
      return;
    }
    const targetNode = nodes.find((n) => n.step_number === targetStepNumber);
    if (!targetNode) {
      toast.error(`Step ${targetStepNumber} not found in pipeline`);
      return;
    }

    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/leads/${leadId}/stage`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          node_id: targetNode.id,
          node_status: nodeStatus,
          disposition: disposition,
          participation_status:
            nodeStatus === "interested"
              ? "confirmed"
              : nodeStatus === "dropped"
              ? "declined"
              : undefined,
        }),
      });

      if (res.ok) {
        toast.success(`Advanced lead to ${targetNode.name}!`);
        setViewingLeadDetail(null);
        fetchPipelineData();
      } else {
        toast.error("Failed to advance lead stage");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error updating lead stage");
    }
  };

  const handleAssignLeadFromModal = async (assigneeEmail: string) => {
    const leadId = viewingLeadDetail?.id || viewingLeadDetail?.lead?.id;
    if (!leadId || !assigneeEmail) return;

    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/leads/${leadId}/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ assigned_to: assigneeEmail }),
      });

      if (res.ok) {
        toast.success(`Assigned lead to ${assigneeEmail.split("@")[0]}!`);
        handleOpenLeadDetail(leadId);
        fetchPipelineData();
      } else {
        toast.error("Failed to assign lead");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error assigning lead");
    }
  };

  const handleSendQuickReplyFromModal = async () => {
    const leadId = viewingLeadDetail?.id || viewingLeadDetail?.lead?.id;
    if (!leadId || !modalReplyText.trim()) return;

    setIsSendingModalReply(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/leads/${leadId}/communications`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          channel: "email",
          direction: "outbound",
          summary: `Direct email reply from events@example.org: ${modalReplyText.slice(0, 80)}`,
          content: modalReplyText,
          disposition: "Replied",
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(
          data.test_redirected
            ? `Reply saved. Test mode sent it to ${data.actual_recipient || "the test inbox"}.`
            : "Reply sent and saved on this person."
        );
        setModalReplyText("");
        handleOpenLeadDetail(leadId);
        fetchPipelineData();
      } else {
        toast.error(typeof data.detail === "string" ? data.detail : "Failed to send reply");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error sending reply");
    } finally {
      setIsSendingModalReply(false);
    }
  };

  const toggleSelectAll = () => {
    if (selectedLeadIds.length === leads.length && leads.length > 0) {
      setSelectedLeadIds([]);
    } else {
      setSelectedLeadIds(leads.map((l) => l.id));
    }
  };

  const toggleSelectLead = (id: number) => {
    setSelectedLeadIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleStep4SurveyBlast = () => {
    handleInitiateStep4SurveyBlast();
  };

  const handleStep4SeedSurveys = async () => {
    setIsSeedingSurveys(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/step4-seed-surveys`, {
        method: "POST",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(data.message || "Seeded realistic Survey 1 responses!");
        fetchPipelineData();
        fetchLeads(1, selectedNodeId, search, pageSize);
      } else {
        toast.error(data.detail || "Failed to seed surveys");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error seeding surveys");
    } finally {
      setIsSeedingSurveys(false);
    }
  };

  const handleStep4BulkAction = async (action: string) => {
    setIsExecutingStep4Action(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/step4-bulk-action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(data.message || `Action '${action}' completed!`);
        fetchPipelineData();
        if (action === "advance_to_step5") {
          const step5 = nodes.find((n) => n.step_number === 5);
          if (step5) {
            setSelectedNodeId(step5.id);
            fetchLeads(1, step5.id, search, pageSize);
          }
        } else {
          fetchLeads(1, selectedNodeId, search, pageSize);
        }
      } else {
        toast.error(data.detail || `Failed to execute ${action}`);
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error executing Step 4 bulk action");
    } finally {
      setIsExecutingStep4Action(false);
    }
  };

  const handleOpenSurveyModal = (lead: LeadRow) => {
    setViewingSurveyLead(lead);
    const existing = lead.survey_1;
    const ans = existing?.answers || {};
    setSurveyTrack((existing?.track || lead.category || "Demand-Side") as any);
    setSurveyFamiliar(ans.familiar_with_sync || "Yes");
    setSurveyDomains(ans.equipment_domains || ["Analytical / Spectroscopy"]);
    setSurveyInterest(ans.conclave_interest_level || 5);
    setSurveySponsorship(ans.sponsorship_or_exhibition || "Maybe Later");
    setSurveyRemark("");
    setSurveyCustomQuestions(ans.custom_questions || []);
  };

  const toggleDomainInModal = (domain: string) => {
    if (surveyDomains.includes(domain)) {
      if (surveyDomains.length > 1) {
        setSurveyDomains(surveyDomains.filter((d) => d !== domain));
      }
    } else {
      setSurveyDomains([...surveyDomains, domain]);
    }
  };

  const addCustomQuestionInModal = () => {
    setSurveyCustomQuestions([...surveyCustomQuestions, { question: "", answer: "" }]);
  };

  const updateCustomQuestionInModal = (index: number, field: "question" | "answer", val: string) => {
    const updated = [...surveyCustomQuestions];
    updated[index][field] = val;
    setSurveyCustomQuestions(updated);
  };

  const removeCustomQuestionInModal = (index: number) => {
    setSurveyCustomQuestions(surveyCustomQuestions.filter((_, i) => i !== index));
  };

  const handleSubmitSurveyModal = async (advanceToStep5: boolean = false) => {
    if (!viewingSurveyLead) return;
    setIsSubmittingSurveyModal(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const payload = {
        survey_type: "survey_1",
        track: surveyTrack,
        answers: {
          familiar_with_sync: surveyFamiliar,
          equipment_domains: surveyDomains,
          conclave_interest_level: surveyInterest,
          sponsorship_or_exhibition: surveySponsorship,
        },
        custom_questions: surveyCustomQuestions.filter((q) => q.question.trim()),
        remark: surveyRemark.trim() || undefined,
        advance_to_next: advanceToStep5,
        summary_verdict: `Survey 1 Completed: ${surveyTrack} (${surveyDomains.join(", ")})`,
      };

      const res = await fetch(`${baseUrl}/leads/${viewingSurveyLead.id}/surveys`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(
          advanceToStep5
            ? "Survey 1 recorded & advanced to Step 5 (Operations Review)!"
            : "Survey 1 response successfully saved!"
        );
        setViewingSurveyLead(null);
        fetchPipelineData();
        fetchLeads(currentPage, selectedNodeId, search, pageSize);
      } else {
        toast.error(data.detail || "Failed to record survey response");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error submitting survey");
    } finally {
      setIsSubmittingSurveyModal(false);
    }
  };

  const handleUploadSurveyCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!surveyUploadFile) return;
    setIsUploadingSurveyCsv(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const formData = new FormData();
      formData.append("file", surveyUploadFile);
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/step4-upload-surveys`, {
        method: "POST",
        credentials: "include",
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        toast.success(data.message || "Survey 1 CSV responses imported!");
        setShowSurveyUploadModal(false);
        setSurveyUploadFile(null);
        fetchPipelineData();
        fetchLeads(1, selectedNodeId, search, pageSize);
      } else {
        toast.error(data.detail || "Failed to upload survey responses");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error uploading survey CSV");
    } finally {
      setIsUploadingSurveyCsv(false);
    }
  };

  const handleDownloadSampleSurveyCsv = () => {
    const csvContent =
      "lead_id,email,track,familiar_with_sync,equipment_domains,interest_level,sponsorship,remarks,custom_question,custom_answer\n" +
      ",director@materials-lab.org,Demand-Side,Yes,Electron Microscopy (SEM/TEM);Analytical / Spectroscopy,5,Maybe Later,Urgent thin film HR-TEM characterization required,Instrument Model,JEOL JEM-2100F HRTEM\n" +
      ",head@central-facility.edu,Supply-Side,Yes,Analytical / Spectroscopy;Thermal / Metrology,5,Yes,Offers 500MHz NMR and TGA/DSC slots for external booking,NABL Status,ISO 17025 Accredited\n";
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", "survey_1_upload_template.csv");
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleOpenOpsReviewModal = (lead: any) => {
    setOpsReviewLead(lead);
    setOpsTrack((lead.category || lead.survey_1?.track || "Both") as any);
    const custom = lead.custom_data || {};
    setOpsCluster(lead.technical_cluster || custom.technical_cluster || "Analytical Instrumentation & Spectroscopy");
    setOpsStallSlot(lead.stall_slot || custom.stall_slot || "");
    setOpsRemark("");
    setOpsAdvanceStep6(true);
  };

  const handleSaveOpsReview = async () => {
    if (!opsReviewLead) return;
    setIsSavingOpsReview(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/ops-segregation/leads/${opsReviewLead.id}/classify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          category: opsTrack,
          technical_cluster: opsCluster,
          stall_slot: opsStallSlot,
          remark: opsRemark.trim() || undefined,
          advance_to_survey_2: opsAdvanceStep6,
        }),
      });

      if (res.ok) {
        toast.success(`Ops Review saved for ${opsReviewLead.organization || "Lead"}! ${opsAdvanceStep6 ? "Promoted to Step 6." : ""}`);
        setOpsReviewLead(null);
        fetchPipelineData();
      } else {
        const err = await res.json().catch(() => ({}));
        toast.error(err.detail || "Failed to save Ops review");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error saving Ops review");
    } finally {
      setIsSavingOpsReview(false);
    }
  };

  const handleBulkFastTrackToStep4 = async () => {
    if (selectedLeadIds.length === 0) return;
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/step3-bulk-action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "fast_track_all" }),
      });
      if (res.ok) {
        toast.success("Fast-tracked confirmed leads to Step 4!");
        setSelectedLeadIds([]);
        fetchPipelineData();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleBulkArchiveDeclined = async () => {
    if (selectedLeadIds.length === 0) return;
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/step3-bulk-action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "archive_declined" }),
      });
      if (res.ok) {
        toast.success("Archived declined leads!");
        setSelectedLeadIds([]);
        fetchPipelineData();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleBulkAdvanceStep4ToStep5 = async () => {
    if (selectedLeadIds.length === 0) return;
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/step4-bulk-action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ action: "advance_to_step5" }),
      });
      if (res.ok) {
        toast.success("Advanced screened leads to Step 5 (Operations Review)!");
        setSelectedLeadIds([]);
        fetchPipelineData();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleBulkAdvanceStep5ToStep6 = async () => {
    if (selectedLeadIds.length === 0) return;
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/ops-segregation/bulk-classify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          lead_ids: selectedLeadIds,
          category: "Both",
          advance_to_survey_2: true,
        }),
      });
      if (res.ok) {
        toast.success(`Approved ${selectedLeadIds.length} leads to Step 6!`);
        setSelectedLeadIds([]);
        fetchPipelineData();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleSendToCallingQueue = async () => {
    if (selectedLeadIds.length === 0) return;
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/leads/send-to-calling-queue`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lead_ids: selectedLeadIds }),
      });
      if (!res.ok) {
        toast.error("Could not send those people to the calling queue");
        return;
      }
      const data = await res.json();
      toast.success(`${data.count} people are in the calling queue. Assign them from the calling list.`);
      setSelectedLeadIds([]);
      fetchPipelineData();
    } catch {
      toast.error("Could not send those people to the calling queue");
    }
  };

  const handleConfirmTelecallerAssign = async () => {
    if (selectedLeadIds.length === 0 || !selectedTelecaller) return;
    setIsBulkAssigning(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/projects/${projectId}/leads/bulk-assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          lead_ids: selectedLeadIds,
          assigned_to: selectedTelecaller,
        }),
      });

      if (res.ok) {
        const d = await res.json();
        const displayTarget = selectedTelecaller.split("@")[0];
        toast.success(`Assigned ${d.count} leads to ${displayTarget}! Populated their calling queue.`);
        setSelectedLeadIds([]);
        setShowTelecallerAssignModal(false);
        fetchPipelineData();
      } else {
        toast.error("Failed to assign leads to telecaller");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error assigning leads");
    } finally {
      setIsBulkAssigning(false);
    }
  };

  const handleStep5AdvanceAll = async () => {
    setIsExecutingStep5Action(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      // Find all leads currently in Step 5
      const step5LeadIds = leads.map(l => l.id);
      if (step5LeadIds.length === 0) {
        toast.info("No leads currently in Step 5 to advance");
        return;
      }
      const res = await fetch(`${baseUrl}/ops-segregation/bulk-classify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          lead_ids: step5LeadIds,
          category: "Both",
          advance_to_survey_2: true,
        }),
      });
      if (res.ok) {
        toast.success(`Approved ${step5LeadIds.length} categorized leads to Step 6!`);
        fetchPipelineData();
      } else {
        toast.error("Failed to advance leads to Step 6");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error advancing to Step 6");
    } finally {
      setIsExecutingStep5Action(false);
    }
  };

  const step1Node = nodes.find((n) => n.step_number === 1);
  const step1LeadCount = step1Node?.lead_count || 0;
  const mailSourceNode = nodes.find((n) => n.step_number === mailStep - 1) || step1Node;
  const mailWaitingCount = mailSourceNode?.lead_count || 0;
  const mailboxPace = (mailQueue?.mailboxes || []).find((box) => box.email === mailSender);
  const renderMailMeter = (html: string, assets: MailAsset[], extra: { name?: string; base64?: string } | null, count: number) => {
    const letter = letterSizeBytes(html, assets, extra);
    const batch = letter * Math.max(count, 0);
    const room = mailboxPace?.window_room_bytes ?? 150 * 1024 * 1024;
    const dailyLeft = mailboxPace?.daily_remaining ?? 10000;
    const dailyLimit = mailboxPace?.daily_limit ?? 10000;
    const over = count > 0 && batch > room;
    return (
      <div className="rounded-xl border border-border/60 bg-secondary/30 p-3 space-y-2">
        <label className="font-semibold text-foreground block">Sending mailbox</label>
        <select
          value={mailSender}
          onChange={(event) => {
            mailSenderPicked.current = true;
            setMailSender(event.target.value);
          }}
          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs"
        >
          {mailSenders.length === 0 ? <option value="">Sign in to choose a mailbox</option> : null}
          {mailSenders.map((sender) => (
            <option key={sender.email} value={sender.email}>
              {sender.name} ({sender.email}){sender.signed_in ? "" : " — needs sign-in"}
            </option>
          ))}
        </select>
        <p className="text-[11px] text-muted-foreground">
          Choose a project member. That person signs in once, then can leave. Select another group and another mailbox to run a second queue at the same time.
        </p>
        <p className="text-[11px] text-foreground">
          Letter {formatMailBytes(letter)}. This batch is {formatMailBytes(letter)} × {count} = {formatMailBytes(batch)}.
        </p>
        <p className="text-[11px] text-foreground">
          {formatMailBytes(room)} fits in the next 5 minutes. This mailbox has {dailyLeft} sends left today out of {dailyLimit}.
        </p>
        {over ? (
          <p className="text-[11px] font-semibold text-foreground">
            This batch is over the 150 MB window. Sync will send a safe portion, then continue on its own.
          </p>
        ) : null}
        <MailPeopleList people={mailQueue?.people || []} />
      </div>
    );
  };
  const blastDraftHtml = outgoingMail(bodyFormat, blastTemplateBody, {
    includeCta: blastIncludeCta,
    ctaTitle: blastCtaTitle,
    links: blastLinks,
    assets: blastAssets,
  });
  const blastPeople = selectedLeadIds.length > 0 ? selectedLeadIds.length : mailWaitingCount;
  const blastBatchBytes = letterSizeBytes(blastDraftHtml, blastAssets, blastAttachment) * Math.max(blastPeople, 0);
  const blastOverWindow = blastPeople > 0 && blastBatchBytes > (mailboxPace?.window_room_bytes ?? 150 * 1024 * 1024);
  const step2Node = nodes.find((n) => n.step_number === 2);
  const step3Node = nodes.find((n) => n.step_number === 3);
  const step4Node = nodes.find((n) => n.step_number === 4);
  const step5Node = nodes.find((n) => n.step_number === 5);
  const step6Node = nodes.find((n) => n.step_number === 6);
  const step8Node = nodes.find((n) => n.step_number === 8);
  const selectedNode = nodes.find((n) => n.id === selectedNodeId);
  const mailNodes = [step2Node, step4Node, step6Node, step8Node].filter(Boolean);

  const openStepMail = async (step: number, launch: boolean) => {
    setMailStep(step);
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
    try {
      const res = await fetch(`${baseUrl}/projects/${projectId}/campaign/email-template?step=${step}`, { credentials: "include" });
      const data = res.ok ? await res.json() : {};
      const template = data.template || {};
      setBlastSubject(template.subject || "");
      setBlastTemplateBody(stripMailFrame(template.editor_html || template.template_html || ""));
      setBodyFormat(template.body_format === "text" ? "text" : "html");
      setAttachmentColumn(template.attachment_column || "");
      setBlastSurveyUrl(template.survey_url || "");
      setBlastCtaTitle(template.cta_title || "");
      setBlastIncludeCta(template.include_cta !== false);
      setBlastFormId(template.form_id || null);
      setBlastLinks(Array.isArray(template.extra_links) ? template.extra_links : []);
      setBlastAssets(Array.isArray(template.assets) ? template.assets : []);
      const approvalRes = await fetch(`${baseUrl}/projects/${projectId}/campaign/email-approval?step=${step}`, { credentials: "include" });
      const approval = approvalRes.ok ? await approvalRes.json() : {};
      setMailApprovalLabel(approval.label || "");
      setHasSavedBlastTemplate(Boolean(template.subject || template.template_html));
      await loadTemplateLibrary(step);
      if (template.attachment_filename && template.attachment_base64) {
        setBlastAttachment({
          name: template.attachment_filename,
          size: 0,
          base64: template.attachment_base64,
          type: template.attachment_content_type || "application/pdf",
        });
      } else {
        setBlastAttachment(null);
      }
    } catch {
      setBlastSubject("");
      setBlastTemplateBody("");
    }
    if (launch) setShowEmailBlastConfirmDialog(true);
    else setShowEmailBlastModal(true);
  };

  if (loading) {
    return <LoadingScreen label="Loading Pipeline Funnel..." />;
  }

  return (
    <div className="flex flex-col gap-6 w-full max-w-[1900px] mx-auto pb-24">
      {/* Top Banner & Streamlined Production Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground">
          <strong className="text-foreground">{totalLeads.toLocaleString()}</strong> leads
        </p>

        <div className="flex items-center flex-wrap gap-2.5">
          {/* Sync Outlook Inbox Button */}
          <button
            onClick={handleSyncMailbox}
            disabled={isSyncingMailbox}
            className="neu-press flex items-center gap-1.5 rounded-2xl border border-border/60 bg-background/60 px-3.5 py-2.5 text-xs font-semibold text-foreground hover:bg-secondary/60 active:scale-95 transition-all disabled:opacity-50 cursor-pointer"
            title="Poll live Outlook mailbox (events@example.org) for new incoming emails"
          >
            <Inbox className="h-3.5 w-3.5 text-muted-foreground" />
            <span>{isSyncingMailbox ? "Syncing..." : "Sync Outlook"}</span>
          </button>

          {/* Refresh Pipeline Button */}
          <button
            onClick={fetchPipelineData}
            className="neu-press flex h-10 w-10 items-center justify-center rounded-2xl border border-border/60 bg-background/60 text-muted-foreground hover:text-foreground hover:bg-secondary/60 transition-all cursor-pointer"
            title="Refresh pipeline"
          >
            <RefreshCw className="h-4 w-4" />
          </button>

        </div>
      </div>

      {(mailQueue?.people || []).length > 0 ? <MailPeopleList people={mailQueue?.people || []} /> : null}

      {/* Developer Simulation Bar (Only visible when Dev Mode is toggled ON) */}
      {isDevMode && (
        <div className="rounded-3xl border border-amber-500/30 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-foreground animate-in fade-in-50 duration-200 shadow-xs">
          <div className="flex items-center gap-2.5">
            <span className="neu-inset px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-500/20 text-foreground uppercase tracking-wider">
              Simulation &amp; QA Testing
            </span>
            <span className="text-[11px] font-medium text-muted-foreground">
              Mock testing tools active for local verification. Turn off before final production handover.
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={handleSeedDiverseReplies}
              disabled={isSeedingReplies}
              className="flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/20 px-3 py-1.5 text-xs font-bold text-foreground hover:bg-amber-500/30 active:scale-95 transition-all disabled:opacity-50 cursor-pointer"
              title="Populate 30 realistic diverse inbound replies to test Step 3 Response Filtering"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{isSeedingReplies ? "Seeding..." : "Seed Replies (Step 3)"}</span>
            </button>

            <button
              onClick={() => setShowReplyTestModal(true)}
              className="flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/20 px-3 py-1.5 text-xs font-bold text-foreground hover:bg-amber-500/30 active:scale-95 transition-all cursor-pointer"
              title="Simulate a single test incoming email reply"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span>Simulate Inbound Reply</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                if (!window.confirm("Clear every lead on this project? You can import the CSV again after this.")) return;
                const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
                const res = await fetch(`${baseUrl}/projects/${projectId}/leads`, { method: "DELETE", credentials: "include" });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) {
                  toast.error(data.detail || "Could not clear leads");
                  return;
                }
                toast.success(data.message || "Leads cleared.");
                setSelectedLeadIds([]);
                fetchPipelineData();
                fetchLeads(1, selectedNodeId, search, pageSize);
              }}
              className="flex items-center gap-1.5 rounded-xl border border-border bg-background px-3 py-1.5 text-xs font-bold text-foreground hover:bg-secondary active:scale-95 transition-all cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear leads</span>
            </button>

            <button
              onClick={handleStep4SeedSurveys}
              disabled={isSeedingSurveys}
              className="flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/20 px-3 py-1.5 text-xs font-bold text-foreground hover:bg-amber-500/30 active:scale-95 transition-all disabled:opacity-50 cursor-pointer"
              title="Seed realistic Survey 1 responses (Demand, Supply, Both)"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{isSeedingSurveys ? "Seeding..." : "Seed Surveys (Step 4)"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Visual 8-Step Funnel Matrix with Node Assignment */}
      <div className="space-y-2">
        {selectedNodeId && (
          <div className="flex justify-end">
            <button
              onClick={() => {
                setSelectedNodeId(null);
                fetchLeads(1, null, search, pageSize);
              }}
              className="text-xs text-primary font-semibold hover:underline"
            >
              Show all
            </button>
          </div>
        )}

        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-2.5">
          {nodes.map((node) => {
            const isSelected = selectedNodeId === node.id;
            const canEditStep = editableSteps == null || editableSteps.includes(node.step_number);
            return (
              <div
                key={node.id}
                onClick={() => {
                  if (!canEditStep) return;
                  const newId = isSelected ? null : node.id;
                  setSelectedNodeId(newId);
                  fetchLeads(1, newId, search, pageSize);
                }}
                className={cn(
                  "group relative flex flex-col justify-between rounded-2xl border p-3 text-left transition-all backdrop-blur-sm min-h-[112px]",
                  canEditStep ? "cursor-pointer" : "cursor-default",
                  isSelected
                    ? "border-primary bg-primary/10 shadow-md ring-1 ring-primary"
                    : "border-border/50 bg-card/60 hover:bg-secondary/40"
                )}
              >
                <div>
                  <span className="font-mono text-[10px] font-bold text-muted-foreground uppercase">
                    Step {node.step_number}
                  </span>
                  <h4 className="mt-1 font-bold text-foreground text-xs leading-snug line-clamp-2" title={node.name}>
                    {node.name.replace(/^Step \d+:\s*/, "")}
                  </h4>
                  <p className="mt-1 truncate text-[10px] text-muted-foreground">
                    {(node.granted_to || []).length > 0 ? (node.granted_to || []).map((mail) => mail.split("@")[0]).join(", ") : "Open"}
                  </p>
                </div>

                <div className="mt-3 flex items-center justify-between pt-2 border-t border-border/30">
                  <div className="flex items-baseline gap-1">
                    <span className="font-mono text-lg font-extrabold text-primary">
                      {node.lead_count.toLocaleString()}
                    </span>
                    <span className="text-[10px] text-muted-foreground font-medium">Leads</span>
                  </div>

                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Step 1: Lead Database Sourcing & Ingestion Desk */}
      {selectedNodeId === step1Node?.id && (
        <div className="neu-flat rounded-3xl border border-border/60 bg-card/60 p-5 shadow-sm backdrop-blur-md space-y-4 animate-in fade-in-50 duration-300">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="neu-inset grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-primary bg-primary/5">
                <UploadCloud className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-bold text-foreground text-sm flex items-center gap-2">
                  <span>Step 1: Lead Database Sourcing &amp; Ingestion Desk</span>
                  <span className="neu-inset rounded-full px-2.5 py-0.5 text-[10px] font-bold text-primary">
                    Initial Sourcing Stage
                  </span>
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Import prospective research partners, NABL accredited laboratories, and institutional leads. Once ingested, leads are staged in the database for campaign email dispatch.
                </p>
              </div>
            </div>

            {/* Step 1 Actions */}
            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={handleDownloadLeadImportTemplate}
                className="flex items-center gap-1.5 rounded-2xl border border-border bg-card px-4 py-2.5 text-xs font-bold text-foreground shadow-sm hover:bg-secondary/60 active:scale-95 transition-all cursor-pointer"
                title="Download CSV with the required column names"
              >
                <Download className="h-4 w-4" />
                <span>Download Import Template</span>
              </button>
              <button
                type="button"
                onClick={() => setShowUploadModal(true)}
                className="flex items-center gap-1.5 rounded-2xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground shadow-md shadow-primary/20 hover:opacity-90 active:scale-95 transition-all cursor-pointer"
                title="Upload CSV roster of leads"
              >
                <UploadCloud className="h-4 w-4" />
                <span>Import Leads (CSV / Roster)</span>
              </button>
            </div>
          </div>

          {false && (
          <div className="flex items-center gap-2 pt-3 border-t border-border/30 overflow-x-auto">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider shrink-0 mr-1">
              Lead Status:
            </span>
            <button
              type="button"
              onClick={() => {
                setStep1SubFilter("all");
                fetchLeads(1, selectedNodeId, search, pageSize, "all");
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                step1SubFilter === "all"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "neu-flat border border-border/40 text-muted-foreground hover:text-foreground hover:bg-secondary/40"
              )}
            >
              <span>All Sourced Leads</span>
              <span className="neu-inset text-[10px] px-1.5 py-0.2 rounded-md font-mono">
                {step1Node?.lead_count}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setStep1SubFilter("unassigned");
                fetchLeads(1, selectedNodeId, search, pageSize, "pending");
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                step1SubFilter === "unassigned"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "neu-flat border border-border/40 text-muted-foreground hover:text-foreground hover:bg-secondary/40"
              )}
            >
              <span>Awaiting Outreach Dispatch</span>
            </button>
          </div>
          )}
        </div>
      )}

      {/* Step 2: Outreach Campaign & Email Blast Desk */}
      {selectedNodeId === step2Node?.id && (
        <div className="neu-flat rounded-3xl border border-border/60 bg-card/60 p-5 shadow-sm backdrop-blur-md space-y-4 animate-in fade-in-50 duration-300">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="neu-inset grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-primary bg-primary/5">
                <Mail className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-bold text-foreground text-sm">
                  {step2Node?.name || "Step 2"}
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  This step keeps its own message and form. Steps 4, 6, and 8 each keep a separate one.
                </p>
              </div>
            </div>

            {/* Step 2 Actions */}
            <div className="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                onClick={() => openStepMail(2, true)}
                className="flex items-center gap-1.5 rounded-2xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground shadow-md shadow-primary/20 hover:opacity-90 active:scale-95 transition-all cursor-pointer"
                title="Launch outreach email blast"
              >
                <Send className="h-4 w-4" />
                <span>Send this step&apos;s email ({step2Node?.lead_count || 0})</span>
              </button>

              <button
                type="button"
                onClick={() => openStepMail(2, false)}
                className={cn(
                  "neu-press flex items-center gap-1.5 rounded-2xl border border-border/60 px-3.5 py-2.5 text-xs font-semibold active:scale-95 transition-all cursor-pointer",
                  showTemplateEditor
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-background/60 text-foreground hover:bg-secondary/60"
                )}
                title="Configure persistent outreach template"
              >
                <ClipboardList className="h-3.5 w-3.5" />
                <span>Edit this step&apos;s email</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setFormLibraryKind("intent");
                  setShowFormLibrary(true);
                }}
                className="neu-press flex items-center gap-1.5 rounded-2xl border border-border/60 bg-background/60 px-3.5 py-2.5 text-xs font-semibold text-foreground hover:bg-secondary/60 transition-all cursor-pointer"
              >
                <ClipboardList className="h-3.5 w-3.5" />
                <span>Forms</span>
              </button>

            </div>
          </div>

          {/* Persistent Template Editor Panel */}
          {showTemplateEditor && (
            <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4 space-y-3 animate-in fade-in-50 duration-200">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-foreground flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-primary" />
                  <span>Persistent Campaign Email Template &amp; Script</span>
                </span>
                <span className="text-[10px] text-muted-foreground">
                  Saved automatically to pipeline engine
                </span>
              </div>

              <div className="space-y-2">
                <div>
                  <label className="text-[11px] font-semibold text-foreground block mb-1">
                    Campaign Subject Line:
                  </label>
                  <input
                    type="text"
                    value={blastSubject}
                    onChange={(e) => setBlastSubject(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background p-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                    placeholder="Invitation to REACH 2026: National R&D & Equipment Collaboration Conclave"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-[11px] font-semibold text-foreground">
                      Email Body Script &amp; Messaging:
                    </label>
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] text-muted-foreground mr-1">Insert Tags:</span>
                      {["{lead_name}", "{organization}", "{designation}", "{intent_form_url}"].map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setBlastTemplateBody((prev) => prev + " " + tag)}
                          className="neu-inset px-1.5 py-0.5 rounded text-[9px] font-mono text-primary hover:bg-primary/20 transition-all cursor-pointer"
                        >
                          {tag}
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    rows={5}
                    value={blastTemplateBody}
                    onChange={(e) => setBlastTemplateBody(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background p-2.5 text-xs text-foreground focus:border-primary focus:outline-none font-mono"
                    placeholder="Enter email content with placeholders..."
                  />
                </div>

                <div className="flex items-center justify-between pt-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-muted-foreground">Engine:</span>
                    <button
                      type="button"
                      onClick={() => setDispatchMethod("graph_api")}
                      className={cn(
                        "px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer",
                        dispatchMethod === "graph_api"
                          ? "bg-primary text-primary-foreground shadow-xs"
                          : "neu-flat border border-border/40 text-muted-foreground"
                      )}
                    >
                      Microsoft Graph API
                    </button>
                    <button
                      type="button"
                      onClick={() => setDispatchMethod("power_automate")}
                      className={cn(
                        "px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all cursor-pointer",
                        dispatchMethod === "power_automate"
                          ? "bg-primary text-primary-foreground shadow-xs"
                          : "neu-flat border border-border/40 text-muted-foreground"
                      )}
                    >
                      Power Automate
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={isSavingTemplate}
                    onClick={handleSaveEmailTemplate}
                    className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 disabled:opacity-50 transition-all shadow-sm cursor-pointer"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>{isSavingTemplate ? "Saving..." : "Save Template (Permanent)"}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Step 3: Automated Response Filtering & Smart Triage Cockpit */}
      {selectedNodeId === step3Node?.id && (
        <div className="neu-flat rounded-3xl border border-border/60 bg-card/60 p-5 shadow-sm backdrop-blur-md space-y-4 animate-in fade-in-50 duration-300">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="neu-inset grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-primary bg-primary/5">
                <MessageSquare className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-bold text-foreground text-sm flex items-center gap-2">
                  <span>Step 3: Response Filtering &amp; Smart Triage Cockpit</span>
                  <span className="neu-inset rounded-full px-2.5 py-0.5 text-[10px] font-bold text-primary">
                    Automated Inbound Analysis
                  </span>
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Replies land here. Select people, then send them to the calling queue or on to the next step.
                </p>
              </div>
            </div>
          </div>

          {false && (
          <div className="flex items-center gap-2 pt-3 border-t border-border/30 overflow-x-auto">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider shrink-0 mr-1">
              Filter Responses:
            </span>
            <button
              type="button"
              onClick={() => {
                setStep3SubFilter("all");
                fetchLeads(1, selectedNodeId, search, pageSize, "all");
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                step3SubFilter === "all"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "neu-flat border border-border/40 text-muted-foreground hover:text-foreground hover:bg-secondary/40"
              )}
            >
              <span>All Inbound Replies</span>
              <span className="neu-inset text-[10px] px-1.5 py-0.2 rounded-md font-mono">
                {step3Node?.lead_count}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStep3SubFilter("unread");
                fetchLeads(1, selectedNodeId, search, pageSize, "unread");
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                step3SubFilter === "unread"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "neu-flat border border-border/40 text-muted-foreground hover:text-foreground hover:bg-secondary/40"
              )}
            >
              <Clock className="h-3.5 w-3.5 text-foreground" />
              <span>Unread / Awaiting Response</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStep3SubFilter("interested");
                fetchLeads(1, selectedNodeId, search, pageSize, "interested");
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                step3SubFilter === "interested"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "neu-flat border border-border/40 text-muted-foreground hover:text-foreground hover:bg-secondary/40"
              )}
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              <span>Positive / Ready for Fast-Track</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStep3SubFilter("needs_call");
                fetchLeads(1, selectedNodeId, search, pageSize, "needs_call");
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                step3SubFilter === "needs_call"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "neu-flat border border-border/40 text-muted-foreground hover:text-foreground hover:bg-secondary/40"
              )}
            >
              <Phone className="h-3.5 w-3.5 text-primary" />
              <span>Inquiries / Telecalling Follow-Up</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStep3SubFilter("dropped");
                fetchLeads(1, selectedNodeId, search, pageSize, "dropped");
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                step3SubFilter === "dropped"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "neu-flat border border-border/40 text-muted-foreground hover:text-foreground hover:bg-secondary/40"
              )}
            >
              <Archive className="h-3.5 w-3.5" />
              <span>Declined / Opt-outs</span>
            </button>
          </div>
          )}

          {/* Automated Re-Send Follow-up Section */}
          <div className="mt-3 rounded-2xl border border-border/50 bg-secondary/20 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="neu-inset p-2 rounded-xl text-primary bg-primary/10">
                  <RefreshCw className="h-4 w-4" />
                </div>
                <div>
                  <h4 className="text-xs font-bold text-foreground flex items-center gap-2">
                    <span>Automated Follow-Up Re-Send Engine</span>
                    <span className={cn(
                      "px-2 py-0.5 rounded-full text-[9px] font-bold",
                      followupEnabled ? "bg-emerald-500/15 text-emerald-600 border border-emerald-500/30" : "bg-muted text-muted-foreground"
                    )}>
                      {followupEnabled ? "Active Automated Sequence" : "Paused"}
                    </span>
                  </h4>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Automatically re-sends invitations to unread / non-responsive recipients after selected days.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowFollowupSettings(!showFollowupSettings)}
                  className="neu-press px-3 py-1.5 rounded-xl text-xs font-semibold border border-border/60 bg-background/60 hover:bg-secondary/60 transition-all cursor-pointer"
                >
                  {showFollowupSettings ? "Hide Settings" : "Configure Schedule"}
                </button>
                <button
                  type="button"
                  disabled={isTriggeringFollowup}
                  onClick={handleTriggerFollowupNow}
                  className="flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-1.5 text-xs font-bold text-primary-foreground hover:opacity-90 disabled:opacity-50 transition-all shadow-xs cursor-pointer"
                  title="Trigger immediate follow-up to unread leads"
                >
                  <Send className="h-3 w-3" />
                  <span>{isTriggeringFollowup ? "Triggering..." : "Run Sequence Now"}</span>
                </button>
              </div>
            </div>

            {showFollowupSettings && (
              <div className="pt-3 border-t border-border/40 space-y-3 animate-in fade-in-50 duration-200">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="font-semibold text-foreground block mb-1">
                      Auto-Resend Follow-Up Delay:
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        value={followupDelayDays}
                        onChange={(e) => setFollowupDelayDays(Math.max(1, Number(e.target.value) || 1))}
                        className="w-20 rounded-xl border border-border bg-background px-3 py-1.5 text-xs"
                      />
                      <select
                        value={followupUnit}
                        onChange={(e) => setFollowupUnit(e.target.value === "hours" ? "hours" : "days")}
                        className="rounded-xl border border-border bg-background px-3 py-1.5 text-xs"
                      >
                        <option value="hours">Hours</option>
                        <option value="days">Days</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="font-semibold text-foreground block mb-1">
                      Automation Status:
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setFollowupEnabled(true)}
                        className={cn(
                          "px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer",
                          followupEnabled
                            ? "bg-emerald-600 text-white shadow-sm"
                            : "neu-flat border border-border/40 text-muted-foreground"
                        )}
                      >
                        Enabled (Auto-Run)
                      </button>
                      <button
                        type="button"
                        onClick={() => setFollowupEnabled(false)}
                        className={cn(
                          "px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer",
                          !followupEnabled
                            ? "bg-muted text-foreground font-bold shadow-sm"
                            : "neu-flat border border-border/40 text-muted-foreground"
                        )}
                      >
                        Disabled
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-foreground block mb-1">
                    Follow-Up Subject Line:
                  </label>
                  <input
                    type="text"
                    value={followupSubject}
                    onChange={(e) => setFollowupSubject(e.target.value)}
                    className="w-full rounded-xl border border-border bg-background p-2 text-xs text-foreground focus:border-primary focus:outline-none"
                    placeholder="Subject for the reminder only"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-foreground block mb-1">
                    Reminder message
                  </label>
                  <textarea
                    rows={4}
                    value={followupBody}
                    onChange={(e) => setFollowupBody(e.target.value)}
                    placeholder="Write the reminder. It is saved apart from the step 2 email. Use {lead_name} and {form_url} if you need them."
                    className="w-full rounded-xl border border-border bg-background p-2 text-xs text-foreground focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-foreground block mb-1">
                    Form on this reminder
                  </label>
                  <select
                    value={followupFormId ?? ""}
                    onChange={(e) => setFollowupFormId(e.target.value ? Number(e.target.value) : null)}
                    className="w-full rounded-xl border border-border bg-background p-2 text-xs"
                  >
                    <option value="">No form</option>
                    {campaignForms.map((form) => (
                      <option key={form.id} value={form.id}>
                        {form.title} · {form.kind}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-muted-foreground">
                    Estimated unread recipients: <strong className="text-foreground font-mono">{followupUnreadCount} leads</strong>
                  </span>
                  <button
                    type="button"
                    disabled={isSavingFollowup}
                    onClick={handleSaveFollowupSchedule}
                    className="flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-1.5 text-xs font-bold text-primary-foreground hover:opacity-90 disabled:opacity-50 transition-all cursor-pointer"
                  >
                    <Check className="h-3 w-3" />
                    <span>{isSavingFollowup ? "Saving..." : "Save Automation Schedule"}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {(selectedNodeId === step6Node?.id || selectedNodeId === step8Node?.id) && selectedNode && (
        <div className="neu-flat rounded-3xl border border-border/60 bg-card/60 p-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h3 className="font-bold text-foreground text-sm">{selectedNode.name}</h3>
              <p className="text-xs text-muted-foreground mt-0.5">This step keeps its own message and form. It does not reuse an earlier email.</p>
            </div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <button type="button" onClick={() => openStepMail(selectedNode.step_number, true)} className="flex items-center gap-1.5 rounded-2xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground">
                <Send className="h-4 w-4" />
                <span>Send this step&apos;s email ({selectedNode.lead_count || 0})</span>
              </button>
              <button type="button" onClick={() => openStepMail(selectedNode.step_number, false)} className="neu-press rounded-2xl border border-border/60 bg-background/60 px-3.5 py-2.5 text-xs font-semibold text-foreground">
                Edit this step&apos;s email
              </button>
              <button type="button" onClick={() => setShowFormLibrary(true)} className="neu-press rounded-2xl border border-border/60 bg-background/60 px-3.5 py-2.5 text-xs font-semibold text-foreground">
                Forms
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Step 4: Survey 1 Screening, Telecalling & Escalation Cockpit */}
      {selectedNodeId === step4Node?.id && (
        <div className="neu-flat rounded-3xl border border-border/60 bg-card/60 p-5 shadow-sm backdrop-blur-md space-y-4 animate-in fade-in-50 duration-300">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="neu-inset grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-primary bg-primary/5">
                <ClipboardList className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-bold text-foreground text-sm">{step4Node?.name || "Step 4"}</h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  This step keeps its own message and form. It does not reuse step 2.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <button type="button" onClick={() => openStepMail(4, true)} className="flex items-center gap-1.5 rounded-2xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground">
                <Send className="h-4 w-4" />
                <span>Send this step&apos;s email ({step4Node?.lead_count || 0})</span>
              </button>
              <button type="button" onClick={() => openStepMail(4, false)} className="neu-press flex items-center gap-1.5 rounded-2xl border border-border/60 bg-background/60 px-3.5 py-2.5 text-xs font-semibold text-foreground">
                <ClipboardList className="h-3.5 w-3.5" />
                <span>Edit this step&apos;s email</span>
              </button>
              <button type="button" onClick={() => setShowFormLibrary(true)} className="neu-press flex items-center gap-1.5 rounded-2xl border border-border/60 bg-background/60 px-3.5 py-2.5 text-xs font-semibold text-foreground">
                <ClipboardList className="h-3.5 w-3.5" />
                <span>Forms</span>
              </button>
            </div>
            {false && (
            <div className="flex items-center gap-2 flex-wrap">
              {/* Advance Completed to Step 5 (Operations Review) */}
              <button
                type="button"
                disabled={isExecutingStep4Action}
                onClick={() => handleStep4BulkAction("advance_to_step5")}
                className="flex items-center gap-1.5 rounded-2xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground hover:opacity-90 disabled:opacity-50 transition-all shadow-md shadow-primary/20 active:scale-95 cursor-pointer"
                title="Advance all leads with completed Survey 1 directly into Step 5: Operations Review & Track Allocation"
              >
                <Check className="h-3.5 w-3.5" />
                <span>1-Click Advance Completed &rarr; Step 5 (Operations Review)</span>
              </button>

              {/* Dispatch Survey 1 Blast */}
              <button
                type="button"
                disabled={isBlastingSurvey1}
                onClick={handleStep4SurveyBlast}
                className="neu-press flex items-center gap-1.5 rounded-2xl border border-border/60 bg-background/60 px-3.5 py-2.5 text-xs font-semibold text-foreground hover:bg-secondary/60 disabled:opacity-50 transition-all shadow-xs active:scale-95 cursor-pointer"
                title="Send personalized Survey 1 screening emails to leads in Step 4"
              >
                <Mail className="h-3.5 w-3.5 text-primary" />
                <span>{isBlastingSurvey1 ? "Sending..." : "Dispatch Survey 1 Blast"}</span>
              </button>

              {/* Seed Realistic Survey Responses (Dev Mode Only) */}
              {isDevMode && (
                <button
                  type="button"
                  disabled={isSeedingSurveys}
                  onClick={handleStep4SeedSurveys}
                  className="neu-press flex items-center gap-1.5 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs font-semibold text-foreground hover:bg-amber-500/20 disabled:opacity-50 transition-all shadow-xs active:scale-95 cursor-pointer"
                  title="Seed realistic diverse Survey 1 responses (Demand, Supply, Both) with telecaller remarks"
                >
                  <Sparkles className="h-3.5 w-3.5 text-foreground" />
                  <span>{isSeedingSurveys ? "Seeding..." : "Seed Realistic Surveys"}</span>
                </button>
              )}

              {/* Teammate CSV Upload for Offline Surveys */}
              <button
                type="button"
                onClick={() => setShowSurveyUploadModal(true)}
                className="neu-press flex items-center gap-1.5 rounded-2xl border border-border/60 bg-background/60 px-3.5 py-2.5 text-xs font-semibold text-foreground hover:bg-secondary/60 transition-all shadow-xs active:scale-95 cursor-pointer"
                title="Upload offline or Google Forms Survey 1 CSV responses"
              >
                <FileUp className="h-3.5 w-3.5 text-primary" />
                <span>Upload Survey CSV</span>
              </button>
            </div>
            )}
          </div>

          {false && (
          <div className="flex items-center gap-2 pt-3 border-t border-border/30 overflow-x-auto">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider shrink-0 mr-1">
              Screening Status:
            </span>
            <button
              type="button"
              onClick={() => {
                setStep4SubFilter("all");
                fetchLeads(1, selectedNodeId, search, pageSize, "all");
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                step4SubFilter === "all"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "neu-flat border border-border/40 text-muted-foreground hover:text-foreground hover:bg-secondary/40"
              )}
            >
              <span>All Step 4 Leads</span>
              <span className="neu-inset text-[10px] px-1.5 py-0.2 rounded-md font-mono">
                {step4Node?.lead_count}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStep4SubFilter("completed");
                fetchLeads(1, selectedNodeId, search, pageSize, "survey_completed");
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                step4SubFilter === "completed"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "neu-flat border border-border/40 text-muted-foreground hover:text-foreground hover:bg-secondary/40"
              )}
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              <span>Survey 1 Completed (Ready for Step 5 Ops)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStep4SubFilter("pending");
                fetchLeads(1, selectedNodeId, search, pageSize, "pending");
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                step4SubFilter === "pending"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "neu-flat border border-border/40 text-muted-foreground hover:text-foreground hover:bg-secondary/40"
              )}
            >
              <Phone className="h-3.5 w-3.5 text-primary" />
              <span>Awaiting Survey / Needs Tele-Follow-up</span>
            </button>
          </div>
          )}
        </div>
      )}

      {/* Step 5: Operations Review & Track Allocation Cockpit */}
      {selectedNodeId === step5Node?.id && (
        <div className="neu-flat rounded-3xl border border-border/60 bg-card/60 p-5 shadow-sm backdrop-blur-md space-y-4 animate-in fade-in-50 duration-300">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="neu-inset grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-primary bg-primary/5">
                <Layers className="h-5 w-5" />
              </div>
              <div>
                <h3 className="font-bold text-foreground text-sm flex items-center gap-2">
                  <span>Step 5: Operations Review &amp; Track Allocation Desk</span>
                  <span className="neu-inset rounded-full px-2.5 py-0.5 text-[10px] font-bold text-primary">
                    Operations Desk
                  </span>
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Screened respondents are validated into Demand-Side, Supply-Side, or Both. Assign technical clusters, allocate exhibition stalls, and promote to Step 6.
                </p>
              </div>
            </div>

            {/* Quick 1-Click Action Buttons for Step 5 */}
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={isExecutingStep5Action}
                onClick={handleStep5AdvanceAll}
                className="flex items-center gap-1.5 rounded-2xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground hover:opacity-90 shadow-md shadow-primary/20 active:scale-95 transition-all cursor-pointer"
                title="Advance all categorized Step 5 leads to Step 6 (Survey 2 Detailed Assessment)"
              >
                <ArrowRight className="h-3.5 w-3.5" />
                <span>1-Click Approve Categorized &rarr; Step 6</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (selectedLeadIds.length === 0) {
                    toast.info("Select leads below first using checkboxes");
                    return;
                  }
                  setShowBulkClassifyModal(true);
                }}
                className="neu-press flex items-center gap-1.5 rounded-2xl border border-border/60 bg-background/60 px-3.5 py-2.5 text-xs font-semibold text-foreground hover:bg-secondary/60 active:scale-95 transition-all cursor-pointer"
              >
                <Tag className="h-3.5 w-3.5 text-primary" />
                <span>Bulk Allocate Track / Stall</span>
              </button>
            </div>
          </div>

          {/* Sub-Filter Tabs for Step 5 */}
          <div className="flex items-center gap-2 pt-3 border-t border-border/30 overflow-x-auto">
            <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider shrink-0 mr-1">
              Filter Track:
            </span>
            <button
              type="button"
              onClick={() => {
                setStep5SubFilter("all");
                fetchLeads(1, selectedNodeId, search, pageSize, "all");
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                step5SubFilter === "all"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "neu-flat border border-border/40 text-muted-foreground hover:text-foreground hover:bg-secondary/40"
              )}
            >
              <span>All Step 5 Leads</span>
              <span className="neu-inset text-[10px] px-1.5 py-0.2 rounded-md font-mono">
                {step5Node.lead_count}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStep5SubFilter("Demand-Side");
                fetchLeads(1, selectedNodeId, search, pageSize, "demand");
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                step5SubFilter === "Demand-Side"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "neu-flat border border-border/40 text-muted-foreground hover:text-foreground hover:bg-secondary/40"
              )}
            >
              <span>Demand-Side (Equipment Seekers)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStep5SubFilter("Supply-Side");
                fetchLeads(1, selectedNodeId, search, pageSize, "supply");
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                step5SubFilter === "Supply-Side"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "neu-flat border border-border/40 text-muted-foreground hover:text-foreground hover:bg-secondary/40"
              )}
            >
              <span>Supply-Side (Facilities / Labs)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setStep5SubFilter("Both");
                fetchLeads(1, selectedNodeId, search, pageSize, "both");
              }}
              className={cn(
                "px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer",
                step5SubFilter === "Both"
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "neu-flat border border-border/40 text-muted-foreground hover:text-foreground hover:bg-secondary/40"
              )}
            >
              <span>Both (Dual-Role Institutions)</span>
            </button>
          </div>
        </div>
      )}


      {/* Leads Table Header & Filter Bar with Scalable Pagination Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-border/40 bg-card/40 px-4 py-3">
        <div className="flex items-center gap-3 flex-1 max-w-lg">
          <div className="relative w-full">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search leads across repository (name, lab, phone, NABL)..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && fetchLeads(1, selectedNodeId, search, pageSize)}
              className="w-full rounded-xl border border-border/50 bg-secondary/30 py-2 pl-9 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
            />
          </div>
          <select
            value={step3SubFilter}
            onChange={(e) => {
              const next = e.target.value;
              setStep3SubFilter(next as typeof step3SubFilter);
              fetchLeads(1, selectedNodeId, search, pageSize, next);
            }}
            className="rounded-xl border border-border bg-background px-3 py-2 text-xs text-foreground"
          >
            <option value="all">All</option>
            <option value="unread">Waiting</option>
            <option value="interested">Replied</option>
            <option value="needs_call">Needs a call</option>
            <option value="dropped">Declined</option>
          </select>
          <button
            onClick={() => fetchLeads(1, showDumped ? null : selectedNodeId, search, pageSize, showDumped ? "dumped" : undefined)}
            className="rounded-xl bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90"
          >
            Filter
          </button>
          <button
            type="button"
            onClick={() => {
              const next = !showDumped;
              setShowDumped(next);
              fetchLeads(1, next ? null : selectedNodeId, search, pageSize, next ? "dumped" : "all");
            }}
            className={cn(
              "rounded-xl px-3 py-2 text-xs font-semibold",
              showDumped ? "bg-primary text-primary-foreground" : "border border-border text-foreground"
            )}
          >
            Dumped
          </button>
          <button
            type="button"
            onClick={() => {
              const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
              fetch(`${baseUrl}/projects/${projectId}/phone-bundles`, { credentials: "include" })
                .then((res) => (res.ok ? res.json() : { bundles: [] }))
                .then((data) => {
                  setPhoneBundles(data.bundles || []);
                  setShowPhoneBundles(true);
                })
                .catch(() => toast.error("Could not load shared numbers"));
            }}
            className="rounded-xl border border-border px-3 py-2 text-xs font-semibold text-foreground"
          >
            Same numbers
          </button>
        </div>

        {/* Scalable Pagination Bar */}
        <div className="flex items-center flex-wrap gap-3 text-xs text-muted-foreground">
          {/* Page Size Selector */}
          <div className="flex items-center gap-1.5">
            <span>Show:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                const newSize = parseInt(e.target.value, 10);
                setPageSize(newSize);
                fetchLeads(1, selectedNodeId, search, newSize);
              }}
              className="rounded-lg border border-border/50 bg-secondary/40 px-2 py-1 text-xs text-foreground focus:border-primary focus:outline-none"
            >
              <option value="10">10 / page</option>
              <option value="25">25 / page</option>
              <option value="50">50 / page</option>
              <option value="100">100 / page</option>
            </select>
          </div>

          <div className="h-4 w-px bg-border/60" />

          {/* Records Counter */}
          <span>
            Showing{" "}
            <strong className="text-foreground">
              {totalFilteredLeads === 0 ? 0 : (currentPage - 1) * pageSize + 1}
            </strong>
            -
            <strong className="text-foreground">
              {Math.min(currentPage * pageSize, totalFilteredLeads)}
            </strong>{" "}
            of <strong className="text-foreground font-mono">{totalFilteredLeads}</strong> leads
          </span>

          <div className="h-4 w-px bg-border/60" />

          {/* Navigation Controls */}
          <div className="flex items-center gap-1">
            <button
              disabled={currentPage <= 1}
              onClick={() => fetchLeads(1, selectedNodeId, search, pageSize)}
              className="p-1 rounded-lg border border-border/50 bg-secondary/40 text-muted-foreground disabled:opacity-30 hover:bg-secondary hover:text-foreground"
              title="First Page"
            >
              <ChevronsLeft className="h-3.5 w-3.5" />
            </button>
            <button
              disabled={currentPage <= 1}
              onClick={() => fetchLeads(currentPage - 1, selectedNodeId, search, pageSize)}
              className="p-1 rounded-lg border border-border/50 bg-secondary/40 text-muted-foreground disabled:opacity-30 hover:bg-secondary hover:text-foreground"
              title="Previous Page"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>

            <span className="px-2 font-mono font-semibold text-foreground">
              {currentPage} / {totalPages}
            </span>

            <button
              disabled={currentPage >= totalPages}
              onClick={() => fetchLeads(currentPage + 1, selectedNodeId, search, pageSize)}
              className="p-1 rounded-lg border border-border/50 bg-secondary/40 text-muted-foreground disabled:opacity-30 hover:bg-secondary hover:text-foreground"
              title="Next Page"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              disabled={currentPage >= totalPages}
              onClick={() => fetchLeads(totalPages, selectedNodeId, search, pageSize)}
              className="p-1 rounded-lg border border-border/50 bg-secondary/40 text-muted-foreground disabled:opacity-30 hover:bg-secondary hover:text-foreground"
              title="Last Page"
            >
              <ChevronsRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {importReport && !showImportReview && (
        <button
          type="button"
          onClick={() => setShowImportReview(true)}
          className="w-full rounded-2xl border border-primary/30 bg-primary/10 px-4 py-3 text-left text-xs font-semibold text-foreground"
        >
          Last import: {importReport.imported_count} added, {(importReport.duplicate_count || 0) + (importReport.skipped_count || 0)} not added as new people{(importReport.phone_bundles || []).length ? `, ${(importReport.phone_bundles || []).length} shared phone numbers kept` : ""}. Open the report to see why, edit rows, and remove a category.
        </button>
      )}

      {showImportReview && importReport && (
        <ImportReview
          projectId={projectId}
          report={importReport}
          onClose={() => {
            setShowImportReview(false);
            fetchLeads(1, selectedNodeId, search, pageSize);
            fetchPipelineData();
          }}
        />
      )}

      {/* High-Velocity Leads Table with Bulk Selection Checkboxes */}
      <div className="overflow-hidden rounded-2xl border border-border/50 bg-card/60 shadow-sm backdrop-blur-md">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="border-b border-border/50 bg-secondary/40 text-muted-foreground font-semibold">
              <th className="py-3 px-3 w-8">
                <input
                  type="checkbox"
                  checked={selectedLeadIds.length > 0 && selectedLeadIds.length === leads.length}
                  onChange={toggleSelectAll}
                  className="rounded border-border text-primary focus:ring-primary h-3.5 w-3.5 cursor-pointer"
                  title="Select all on this page"
                />
              </th>
              <th className="py-3 px-4">Name, email, phone</th>
              <th className="py-3 px-4">Other fields</th>
              <th className="py-3 px-4">Current Stage</th>
              <th className="py-3 px-4">Ops Track</th>
              <th className="py-3 px-4 min-w-[180px]">How they moved</th>
              <th className="py-3 px-4">Assigned To</th>
              <th className="py-3 px-4 text-center">Conclave Status</th>
              <th className="py-3 px-4 text-center">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40 text-foreground/90">
            {leads.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-10 text-center text-muted-foreground space-y-2">
                  <p>No leads found in this view.</p>
                  <p className="text-[11px]">
                    Use <strong>Import Leads</strong> or <strong>Download Import Template</strong> to add records. The template already has the required column names.
                  </p>
                </td>
              </tr>
            ) : (
              leads.map((l) => (
                <tr
                  key={l.id}
                  className={cn(
                    "hover:bg-secondary/30 transition-colors",
                    selectedLeadIds.includes(l.id) && "bg-primary/5"
                  )}
                >
                  <td className="py-3 px-3 w-8">
                    <input
                      type="checkbox"
                      checked={selectedLeadIds.includes(l.id)}
                      onChange={() => toggleSelectLead(l.id)}
                      className="rounded border-border text-primary focus:ring-primary h-3.5 w-3.5 cursor-pointer"
                    />
                  </td>

                  <td className="py-3 px-4">
                    <div className="font-bold text-foreground text-xs">
                      {l.first_name} {l.last_name || ""}
                    </div>
                    <div className="text-[11px] text-muted-foreground font-mono">{l.email || "No email"}</div>
                    <div className="text-[11px] text-muted-foreground font-mono">{l.phone || "No phone"}</div>
                    {(l.shared_phone || []).length > 0 && (
                      <div className="mt-1 text-[10px] text-foreground">
                        Same number: {l.shared_phone?.map((person) => person.name).join(", ")}
                      </div>
                    )}
                    {showDumped && (
                      <div className="mt-1 text-[10px] text-rose-700 dark:text-rose-300">
                        {String((l.custom_data || {})._dump_reason || "Dumped")}
                      </div>
                    )}
                  </td>

                  <td className="py-3 px-4">
                    <div className="flex max-w-[280px] flex-wrap gap-1">
                      {importedFieldTags(l).map((tag) => (
                        <span key={`${l.id}-${tag.label}`} className="rounded-md bg-secondary px-1.5 py-0.5 text-[10px] text-foreground" title={tag.value}>
                          <span className="font-semibold">{tag.label}:</span> {tag.value}
                        </span>
                      ))}
                      {importedFieldTags(l).length === 0 && (
                        <span className="text-[11px] italic text-muted-foreground">No extra columns</span>
                      )}
                    </div>
                  </td>

                  <td className="py-3 px-4 font-semibold text-foreground">{l.current_node_name}</td>

                  <td className="py-3 px-4">
                    {l.category ? (
                      <span
                        className={cn(
                          "rounded-md px-2 py-0.5 text-[10px] font-bold inline-block",
                          l.category === "Demand-Side"
                            ? "bg-blue-500/15 text-blue-600 dark:text-blue-300"
                            : l.category === "Supply-Side"
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                            : "bg-purple-500/15 text-purple-600 dark:text-purple-300"
                        )}
                      >
                        {l.category}
                      </span>
                    ) : (
                      <span className="text-muted-foreground italic text-[11px]">Unsegregated</span>
                    )}
                  </td>

                  <td className="py-3 px-4">
                    {l.forward_via ? (
                      <span className="inline-flex rounded-md bg-secondary px-2 py-0.5 text-[10px] font-bold text-foreground">
                        {l.forward_via === "both" ? "Mail and telecaller" : l.forward_via === "telecaller" ? "Telecaller" : "Mail"}
                      </span>
                    ) : (
                      <span className="text-[11px] text-muted-foreground italic">Not moved yet</span>
                    )}
                    {l.latest_inbound_reply ? (
                      <div
                        onClick={() => handleOpenLeadDetail(l.id)}
                        className="cursor-pointer group/reply flex flex-col gap-1 rounded-xl p-1.5 hover:bg-secondary/60 transition-all border border-transparent hover:border-border/50"
                        title="Click to view full email conversation thread"
                      >
                        <div className="flex items-center gap-1.5">
                          {l.latest_inbound_reply.intent === "interested" ? (
                            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                              Positive / Ready
                            </span>
                          ) : l.latest_inbound_reply.intent === "needs_info" ? (
                            <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[10px] font-bold text-foreground">
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                              Inquiry / Needs Call
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-md bg-rose-500/15 border border-rose-500/30 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                              <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                              Declined / Opt-out
                            </span>
                          )}
                          <span className="text-[10px] text-muted-foreground font-mono">
                            {l.latest_inbound_reply.created_at
                              ? new Date(l.latest_inbound_reply.created_at).toLocaleDateString([], {
                                  month: "short",
                                  day: "numeric",
                                })
                              : ""}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground line-clamp-1 italic group-hover/reply:text-foreground transition-colors">
                          "{l.latest_inbound_reply.snippet}"
                        </p>
                      </div>
                    ) : l.forward_via === "telecaller" ? null : (
                      <span className="text-[11px] text-muted-foreground italic flex items-center gap-1">
                        <Clock className="h-3 w-3 opacity-60" />
                        <span>Awaiting reply</span>
                      </span>
                    )}
                  </td>

                  <td className="py-3 px-4 text-muted-foreground font-mono text-[11px]">
                    {l.assigned_to ? (
                      <span className="text-foreground font-semibold flex items-center gap-1">
                        <User className="h-3 w-3 text-primary" />
                        <span>
                          {l.assigned_to.split("@")[0]}
                        </span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground italic">General Pool</span>
                    )}
                  </td>

                  <td className="py-3 px-4 text-center">
                    <span
                      className={cn(
                        "rounded-full px-2.5 py-0.5 text-[10px] font-bold inline-block",
                        l.participation_status === "confirmed" || l.participation_status === "pass_issued"
                          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                          : l.sponsorship_tier
                          ? "bg-amber-500/15 text-foreground"
                          : "bg-secondary text-muted-foreground"
                      )}
                    >
                      {l.participation_status || "In Pipeline"}
                    </span>
                  </td>

                  <td className="py-3 px-4 text-center whitespace-nowrap">
                    {/* Step 3 Email / Triage button */}
                    <button
                      type="button"
                      onClick={() => handleOpenLeadDetail(l.id)}
                      className="neu-press inline-flex items-center gap-1 rounded-xl border border-primary/30 bg-primary/10 px-2.5 py-1.5 text-xs font-bold text-primary hover:bg-primary/20 active:scale-95 transition-all shadow-xs cursor-pointer"
                      title="Inspect full email thread, triage & execute 1-click stage advancement"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Email</span>
                    </button>

                    {(["intent", "survey_1", "survey_2"] as const).map((slot) => {
                      const saved = l.form_slots?.[slot];
                      if (!saved?.form_id) return null;
                      const label = slot === "intent" ? "Intent" : slot === "survey_1" ? "Survey 1" : "Survey 2";
                      return (
                        <button
                          key={slot}
                          type="button"
                          onClick={() => setOpenFormSlot({ lead: l, slot })}
                          className={cn(
                            "neu-press inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-bold transition-all shadow-xs ml-1.5 cursor-pointer",
                            saved.filled
                              ? "border border-primary/40 bg-primary/15 text-primary hover:bg-primary/25"
                              : "border border-border/60 bg-secondary/50 text-foreground/80 hover:bg-secondary"
                          )}
                          title={saved.title || label}
                        >
                          <ClipboardList className="h-3.5 w-3.5" />
                          <span>{label}</span>
                        </button>
                      );
                    })}

                    {/* Step 5 Ops Segregation Review button */}
                    {(selectedNodeId === step5Node?.id || l.category || l.current_node_id === step5Node?.id) && (
                      <button
                        type="button"
                        onClick={() => handleOpenOpsReviewModal(l)}
                        className="inline-flex items-center gap-1 rounded-xl bg-primary px-2.5 py-1.5 text-xs font-bold text-primary-foreground shadow-sm hover:opacity-90 active:scale-95 transition-all ml-1.5 cursor-pointer"
                        title="Operations Team review: categorize track, allocate conclave stalls, and advance to Step 6"
                      >
                        <Layers className="h-3.5 w-3.5" />
                        <span>Ops Review</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Floating Step-Contextual Bulk Action Bar for Selected Leads */}
      {selectedLeadIds.length > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2.5 rounded-2xl neu-raised border border-primary/30 bg-card/95 px-5 py-3 shadow-2xl backdrop-blur-md flex-wrap sm:flex-nowrap">
          <div className="text-xs font-bold text-foreground shrink-0">
            <span className="text-primary font-mono">{selectedLeadIds.length}</span> selected
          </div>

          <div className="h-4 w-px bg-border/60 shrink-0" />

          {(editableSteps == null || nodes.some((node) => node.id === selectedNodeId && editableSteps.includes(node.step_number))) && (
            <>
              <button
                onClick={handleSendToCallingQueue}
                className="flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-1.5 text-xs font-bold text-primary-foreground shadow-sm hover:opacity-90 transition-all cursor-pointer"
              >
                <Phone className="h-3.5 w-3.5" />
                <span>Send to calling queue</span>
              </button>
              <button
                onClick={async () => {
                  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
                  const res = await fetch(`${baseUrl}/projects/${projectId}/leads/advance`, {
                    method: "POST",
                    credentials: "include",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ lead_ids: selectedLeadIds }),
                  });
                  if (!res.ok) {
                    toast.error("Could not move those people to the next step");
                    return;
                  }
                  const data = await res.json();
                  toast.success(`${data.count} moved to the next step`);
                  setSelectedLeadIds([]);
                  fetchPipelineData();
                }}
                className="neu-press flex items-center gap-1.5 rounded-xl border border-border px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-secondary transition-all cursor-pointer"
              >
                <ArrowRight className="h-3.5 w-3.5" />
                <span>Send to next step</span>
              </button>
            </>
          )}

          <div className="h-4 w-px bg-border/60 shrink-0" />

          {showDumped ? (
            <button
              type="button"
              onClick={async () => {
                const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
                const res = await fetch(`${baseUrl}/projects/${projectId}/leads/restore-dump`, {
                  method: "POST",
                  credentials: "include",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ lead_ids: selectedLeadIds }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) {
                  toast.error(typeof data.detail === "string" ? data.detail : "Could not restore those people");
                  return;
                }
                toast.success(data.message || "Restored");
                setSelectedLeadIds([]);
                fetchLeads(1, null, search, pageSize, "dumped");
                fetchPipelineData();
              }}
              className="rounded-xl border border-border px-3 py-1.5 text-xs font-bold text-foreground"
            >
              Put back on the main list
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowDumpModal(true)}
              className="rounded-xl border border-rose-500/40 px-3 py-1.5 text-xs font-bold text-rose-700 dark:text-rose-300"
            >
              Dump
            </button>
          )}

          <button
            onClick={() => setSelectedLeadIds([])}
            className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors cursor-pointer"
            title="Deselect all"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Step 2: Email Blast Confirmation Dialog */}
      {showEmailBlastConfirmDialog && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-4 pt-20 sm:pt-24 backdrop-blur-xs animate-in fade-in-50">
          <div className="w-full max-w-lg rounded-3xl border border-border/80 bg-card p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-border/40 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary/10 text-primary shadow-xs">
                  <Mail className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-foreground">
                    Confirm Email Outreach Blast (Step 2)
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    A saved campaign configuration is available for this project.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowEmailBlastConfirmDialog(false)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Saved Configuration Summary Card */}
            <div className="rounded-2xl neu-inset p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between pb-1 border-b border-border/30">
                <span className="font-bold text-foreground uppercase tracking-wider text-[10px]">
                  Last Used Outreach Configuration
                </span>
                <span className="font-mono font-bold text-primary">
                  {selectedLeadIds.length > 0 ? selectedLeadIds.length : step1LeadCount} Recipients
                </span>
              </div>
              <div>
                <span className="text-muted-foreground text-[11px] block">Subject:</span>
                <p className="font-semibold text-foreground truncate mt-0.5">{blastSubject}</p>
              </div>
              <div>
                <span className="text-muted-foreground text-[11px] block">Survey / Intent Link:</span>
                <p className="font-mono text-[11px] text-primary truncate mt-0.5">
                  {blastSurveyUrl || "(Auto-generated personalized intent link per lead)"}
                </p>
              </div>
              <div>
                <span className="text-muted-foreground text-[11px] block">Attachment:</span>
                {blastAttachment ? (
                  <div className="inline-flex items-center gap-1.5 rounded-lg border border-border/60 bg-background/80 px-2.5 py-1 text-xs font-medium text-foreground mt-0.5">
                    <Paperclip className="h-3.5 w-3.5 text-primary" />
                    <span>{blastAttachment.name}</span>
                    {blastAttachment.size > 0 && (
                      <span className="text-muted-foreground text-[10px]">
                        ({Math.round(blastAttachment.size / 1024)} KB)
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="text-muted-foreground italic text-[11px]">No attachment attached</span>
                )}
              </div>
              <div className="pt-1 text-[11px] text-muted-foreground">
                Letter {formatMailBytes(letterSizeBytes(blastDraftHtml, blastAssets, blastAttachment))}. This batch is {formatMailBytes(blastBatchBytes)}. {formatMailBytes(mailboxPace?.window_room_bytes ?? 150 * 1024 * 1024)} fits in the next 5 minutes.
                {blastOverWindow ? " Sync will send a safe portion, then continue on its own." : ""}
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowEmailBlastConfirmDialog(false);
                  setShowEmailBlastModal(true);
                }}
                className="w-full sm:w-auto rounded-xl border border-border/60 bg-secondary/40 px-4 py-2 text-xs font-semibold text-foreground hover:bg-secondary transition-all cursor-pointer"
              >
                Edit Template &amp; Attachments
              </button>
              <button
                type="button"
                disabled={isBlasting || (selectedLeadIds.length === 0 && step1LeadCount === 0)}
                onClick={() => handleTriggerEmailBlast()}
                className="w-full sm:w-auto flex items-center justify-center gap-1.5 rounded-xl bg-primary px-5 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 active:scale-95 transition-all shadow-md cursor-pointer disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>
                  {isBlasting
                    ? "Queuing..."
                    : blastOverWindow
                      ? `Queue ${blastPeople}, then continue`
                      : `Queue ${blastPeople}`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showFormLibrary && (
        <FormLibrary
          projectId={projectId}
          forms={campaignForms}
          suggestedKind={formLibraryKind}
          onClose={() => setShowFormLibrary(false)}
          onChanged={() => {
            const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
            fetch(`${baseUrl}/projects/${projectId}/forms`, { credentials: "include" })
              .then((r) => r.json())
              .then((d) => {
                if (Array.isArray(d?.forms)) setCampaignForms(d.forms);
              })
              .catch(() => {});
          }}
        />
      )}

      {/* Step 2: Full Email Outreach Blast Composer Modal */}
      {showEmailBlastModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-4 pt-20 sm:pt-24 backdrop-blur-xs">
          <div className="w-full max-w-3xl rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-border/40 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-blue-500/10 text-blue-600 dark:text-blue-400">
                  <Mail className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-foreground">
                    Email for step {mailStep}
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    This subject, HTML, form, and files are saved only on step {mailStep}.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowEmailBlastModal(false)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleTriggerEmailBlast} className="space-y-3.5 text-xs">
              {mailApprovalLabel && (
                <div className="rounded-xl border border-border bg-secondary/40 px-3 py-2 text-xs font-semibold text-foreground">
                  This step: {mailApprovalLabel}
                </div>
              )}
              <EmailTemplateShelf
                templates={savedTemplates}
                name={templateName}
                onName={setTemplateName}
                activeId={activeTemplateId}
                onPick={(template) => applySavedTemplate(template, "mail")}
                onSaveAs={() => saveNamedTemplate(mailStep, false, "mail")}
                onSaveDefault={() => saveNamedTemplate(mailStep, true, "mail")}
                saving={isSavingTemplate}
              />
              {/* Target Leads Summary */}
              <div className="rounded-xl bg-secondary/40 p-3 border border-border/50 flex items-center justify-between">
                <div>
                  <span className="font-semibold text-foreground">Target Recipients:</span>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {selectedLeadIds.length > 0
                      ? `${selectedLeadIds.length} individually selected leads`
                      : `People waiting on step ${mailSourceNode?.step_number || 1}`}
                  </p>
                </div>
                <span className="font-mono text-sm font-bold text-primary">
                  {selectedLeadIds.length > 0 ? selectedLeadIds.length : mailWaitingCount} Leads
                </span>
              </div>

              <StepMailComposer
                projectId={projectId}
                step={mailStep}
                subject={blastSubject}
                onSubject={setBlastSubject}
                body={blastTemplateBody}
                onBody={setBlastTemplateBody}
                ctaTitle={blastCtaTitle}
                onCtaTitle={setBlastCtaTitle}
                includeCta={blastIncludeCta}
                onIncludeCta={setBlastIncludeCta}
                formId={blastFormId}
                onFormId={setBlastFormId}
                forms={campaignForms}
                onManageForms={() => {
                  setFormLibraryKind(mailStep === 2 ? "intent" : "survey");
                  setShowFormLibrary(true);
                }}
                links={blastLinks}
                onLinks={setBlastLinks}
                assets={blastAssets}
                onAssets={setBlastAssets}
                showPreview={showBlastPreview}
                onTogglePreview={() => setShowBlastPreview((open) => !open)}
                bodyFormat={bodyFormat}
                onBodyFormat={setBodyFormat}
                attachmentColumn={attachmentColumn}
                onAttachmentColumn={setAttachmentColumn}
                leadIds={selectedLeadIds}
                nodeId={mailSourceNode?.id || null}
              />

              <div className="grid grid-cols-1 gap-3 pt-1">
                <div>
                  <label className="font-semibold text-foreground block mb-1">
                    Dispatch Engine:
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setDispatchMethod("power_automate")}
                      className={cn(
                        "rounded-xl border p-2 text-center transition-all cursor-pointer",
                        dispatchMethod === "power_automate"
                          ? "border-blue-500 bg-blue-500/10 font-bold text-blue-600 dark:text-blue-300"
                          : "border-border/60 bg-secondary/20 text-muted-foreground"
                      )}
                    >
                      Power Automate
                    </button>
                    <button
                      type="button"
                      onClick={() => setDispatchMethod("graph_api")}
                      className={cn(
                        "rounded-xl border p-2 text-center transition-all cursor-pointer",
                        dispatchMethod === "graph_api"
                          ? "border-blue-500 bg-blue-500/10 font-bold text-blue-600 dark:text-blue-300"
                          : "border-border/60 bg-secondary/20 text-muted-foreground"
                      )}
                    >
                      Graph API
                    </button>
                  </div>
                </div>
              </div>

              {renderMailMeter(blastDraftHtml, blastAssets, blastAttachment, blastPeople)}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border/40">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isSendingSelf}
                    onClick={() => mailPreview("self")}
                    className="rounded-xl border border-border px-3 py-2 text-xs font-semibold text-foreground"
                  >
                    {isSendingSelf ? "Sending..." : "Send to myself"}
                  </button>
                  <button
                    type="button"
                    disabled={isRequestingApproval}
                    onClick={() => mailPreview("admin")}
                    className="rounded-xl border border-border px-3 py-2 text-xs font-semibold text-foreground"
                  >
                    {isRequestingApproval ? "Sending..." : "Get approval from admin"}
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowEmailBlastModal(false)}
                    className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-secondary cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isBlasting || (selectedLeadIds.length === 0 && mailWaitingCount === 0)}
                    className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50 transition-all shadow-md cursor-pointer"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>
                      {isBlasting
                        ? "Queuing..."
                        : blastOverWindow
                          ? `Queue ${blastPeople}, then continue`
                          : `Queue ${blastPeople}`}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Step 4: Survey 1 Screening Confirmation Dialog */}
      {showSurveyBlastConfirmDialog && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-4 pt-20 sm:pt-24 backdrop-blur-xs animate-in fade-in-50">
          <div className="w-full max-w-lg rounded-3xl border border-border/80 bg-card p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-border/40 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-purple-500/10 text-purple-600 dark:text-purple-400 shadow-xs">
                  <ClipboardList className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-foreground">
                    Confirm Survey 1 Screening Blast (Step 4)
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    A saved Survey 1 screening template is available for this project.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowSurveyBlastConfirmDialog(false)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Saved Configuration Summary Card */}
            <div className="rounded-2xl neu-inset p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between pb-1 border-b border-border/30">
                <span className="font-bold text-foreground uppercase tracking-wider text-[10px]">
                  Last Used Survey 1 Configuration
                </span>
                <span className="font-mono font-bold text-purple-600 dark:text-purple-400">
                  Step 4 Screening Queue
                </span>
              </div>
              <div>
                <span className="text-muted-foreground text-[11px] block">Subject:</span>
                <p className="font-semibold text-foreground truncate mt-0.5">{surveyBlastSubject}</p>
              </div>
              <div>
                <span className="text-muted-foreground text-[11px] block">Screening Form Link:</span>
                <p className="font-mono text-[11px] text-purple-600 dark:text-purple-400 truncate mt-0.5">
                  {surveyBlastUrl || "(Default Portal Survey 1 Form URL /sync/survey-1/?lead_id=...)"}
                </p>
              </div>
              <div>
                <span className="text-muted-foreground text-[11px] block">Attachment:</span>
                {surveyBlastAttachment ? (
                  <div className="inline-flex items-center gap-1.5 rounded-lg border border-border/60 bg-background/80 px-2.5 py-1 text-xs font-medium text-foreground mt-0.5">
                    <Paperclip className="h-3.5 w-3.5 text-purple-600" />
                    <span>{surveyBlastAttachment.name}</span>
                    {surveyBlastAttachment.size > 0 && (
                      <span className="text-muted-foreground text-[10px]">
                        ({Math.round(surveyBlastAttachment.size / 1024)} KB)
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="text-muted-foreground italic text-[11px]">No attachment attached</span>
                )}
              </div>
              <div className="pt-1 text-[11px] text-muted-foreground">
                Delivering via: <strong className="text-foreground">Automated Campaign Engine</strong> &bull; Test safety mode active.
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-col sm:flex-row items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowSurveyBlastConfirmDialog(false);
                  loadTemplateLibrary(4);
                  setShowSurveyBlastModal(true);
                }}
                className="w-full sm:w-auto rounded-xl border border-border/60 bg-secondary/40 px-4 py-2 text-xs font-semibold text-foreground hover:bg-secondary transition-all cursor-pointer"
              >
                Edit Template &amp; Attachments
              </button>
              <button
                type="button"
                disabled={isBlastingSurvey1}
                onClick={() => handleTriggerSurveyBlast()}
                className="w-full sm:w-auto flex items-center justify-center gap-1.5 rounded-xl bg-purple-600 px-5 py-2 text-xs font-bold text-white hover:bg-purple-700 active:scale-95 transition-all shadow-md cursor-pointer disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>
                  {isBlastingSurvey1 ? "Dispatching..." : "Send with Last Used Template"}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Step 4: Full Survey 1 Screening Composer Modal */}
      {showSurveyBlastModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-4 pt-20 sm:pt-24 backdrop-blur-xs">
          <div className="w-full max-w-3xl rounded-3xl border border-border bg-card p-6 shadow-2xl space-y-4 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-border/40 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-purple-500/10 text-purple-600 dark:text-purple-400">
                  <ClipboardList className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-foreground">
                    Configure Survey 1 Screening Outreach (Step 4)
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    Write a separate message for this step and attach one of your forms. It is not the step 2 email.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowSurveyBlastModal(false)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleTriggerSurveyBlast} className="space-y-3.5 text-xs">
              <EmailTemplateShelf
                templates={savedTemplates}
                name={templateName}
                onName={setTemplateName}
                activeId={activeTemplateId}
                onPick={(template) => applySavedTemplate(template, "survey")}
                onSaveAs={() => saveNamedTemplate(4, false, "survey")}
                onSaveDefault={() => saveNamedTemplate(4, true, "survey")}
                saving={isSavingTemplate}
              />
              <StepMailComposer
                projectId={projectId}
                step={4}
                subject={surveyBlastSubject}
                onSubject={setSurveyBlastSubject}
                body={surveyBlastBody}
                onBody={setSurveyBlastBody}
                ctaTitle={surveyCtaTitle}
                onCtaTitle={setSurveyCtaTitle}
                includeCta={surveyIncludeCta}
                onIncludeCta={setSurveyIncludeCta}
                formId={surveyFormId}
                onFormId={setSurveyFormId}
                forms={campaignForms}
                onManageForms={() => {
                  setFormLibraryKind("survey");
                  setShowFormLibrary(true);
                }}
                links={surveyLinks}
                onLinks={setSurveyLinks}
                assets={surveyAssets}
                onAssets={setSurveyAssets}
                showPreview={showSurveyPreview}
                onTogglePreview={() => setShowSurveyPreview((open) => !open)}
                bodyFormat={surveyBodyFormat}
                onBodyFormat={setSurveyBodyFormat}
                attachmentColumn={surveyAttachmentColumn}
                onAttachmentColumn={setSurveyAttachmentColumn}
                leadIds={selectedLeadIds}
                nodeId={step4Node?.id || null}
              />

              {renderMailMeter(
                outgoingMail(surveyBodyFormat, surveyBlastBody, {
                  includeCta: surveyIncludeCta,
                  ctaTitle: surveyCtaTitle,
                  links: surveyLinks,
                  assets: surveyAssets,
                }),
                surveyAssets,
                surveyBlastAttachment,
                selectedLeadIds.length > 0 ? selectedLeadIds.length : (step4Node?.lead_count || 0)
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-border/40">
                  <button
                    type="button"
                    onClick={() => setShowSurveyBlastModal(false)}
                    className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-secondary cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isBlastingSurvey1}
                    className="flex items-center gap-1.5 rounded-xl bg-purple-600 px-5 py-2 text-xs font-bold text-white hover:bg-purple-700 disabled:opacity-50 transition-all shadow-md cursor-pointer"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{isBlastingSurvey1 ? "Queuing..." : "Queue this survey mail"}</span>
                  </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Inbound Email Reply Testing & Simulation Modal */}
      {showReplyTestModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-4 pt-20 sm:pt-24 backdrop-blur-xs">
          <div className="w-full max-w-xl rounded-2xl border border-border bg-card p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-border/40 pb-3">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-purple-500/10 text-purple-600 dark:text-purple-400">
                  <MessageSquare className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-foreground">
                    Inbound Email Reply Testing & Simulation
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    Simulate incoming email replies from <code className="font-mono text-primary font-bold">intern3@example.org</code> to <code className="font-mono text-primary font-bold">events@example.org</code>
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowReplyTestModal(false)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* 1-Click Quick Scenario Testing */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-foreground block">
                1-Click Preset Reply Scenarios:
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={isSubmittingReply}
                  onClick={() =>
                    handleProcessInboundReply(
                      "Yes, we are delighted to participate and showcase 3 facility units! Looking forward to the conclave.",
                      "interested"
                    )
                  }
                  className="rounded-2xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-left hover:bg-emerald-500/20 transition-all"
                >
                  <div className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
                    Positive / Interested
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-1 line-clamp-2">
                    "Delighted to participate and showcase 3 facility units!"
                  </p>
                  <span className="inline-block mt-2 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                    &rarr; Moves to Step 3 Fast Track
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isSubmittingReply}
                  onClick={() =>
                    handleProcessInboundReply(
                      "Can you please share the registration fees, equipment slots and detailed conclave agenda?",
                      "needs_info"
                    )
                  }
                  className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-3 text-left hover:bg-amber-500/20 transition-all"
                >
                  <div className="text-xs font-bold text-foreground">
                    Question / Inquiry
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-1 line-clamp-2">
                    "Please share fees, equipment slots and agenda."
                  </p>
                  <span className="inline-block mt-2 text-[10px] font-bold text-foreground">
                    &rarr; Routes to Step 3 Telecalling
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isSubmittingReply}
                  onClick={() =>
                    handleProcessInboundReply(
                      "Thank you for the invitation, but unfortunately our department cannot attend this year.",
                      "declined"
                    )
                  }
                  className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3 text-left hover:bg-rose-500/20 transition-all"
                >
                  <div className="text-xs font-bold text-rose-700 dark:text-rose-300">
                    Decline / Reject
                  </div>
                  <p className="text-[10px] text-muted-foreground mt-1 line-clamp-2">
                    "Unfortunately our department cannot attend."
                  </p>
                  <span className="inline-block mt-2 text-[10px] font-bold text-rose-600 dark:text-rose-400">
                    &rarr; Marks Status: Declined
                  </span>
                </button>
              </div>
            </div>

            {/* Custom Reply Form */}
            <div className="space-y-3 pt-2 border-t border-border/40">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="font-semibold text-foreground block mb-1">
                    Reply From:
                  </label>
                  <input
                    type="email"
                    value={replySender}
                    onChange={(e) => setReplySender(e.target.value)}
                    className="w-full rounded-xl border border-border bg-secondary/30 p-2 text-xs text-foreground focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="font-semibold text-foreground block mb-1">
                    Target Lead (Optional):
                  </label>
                  <select
                    value={replyLeadId}
                    onChange={(e) => setReplyLeadId(e.target.value)}
                    className="w-full rounded-xl border border-border bg-secondary/30 p-2 text-xs text-foreground focus:border-primary focus:outline-none"
                  >
                    <option value="">-- Auto-Pick Lead in Step 2 --</option>
                    {leads.map((l) => (
                      <option key={l.id} value={String(l.id)}>
                        #{l.id} - {l.first_name} {l.last_name || ""} ({l.organization || "No Org"})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="font-semibold text-foreground block mb-1 text-xs">
                  Custom Reply Text (Analyzed via NLP Intent Classifier):
                </label>
                <textarea
                  rows={3}
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  placeholder="Type any custom email reply text..."
                  className="w-full rounded-xl border border-border bg-secondary/30 p-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-between pt-2">
                <span className="text-[10px] text-muted-foreground">
                  Simulates reply received at events@example.org
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setShowReplyTestModal(false)}
                    className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-secondary"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    disabled={isSubmittingReply || !replyBody.trim()}
                    onClick={() => handleProcessInboundReply()}
                    className="flex items-center gap-1.5 rounded-xl bg-purple-600 px-5 py-2 text-xs font-bold text-white hover:bg-purple-700 disabled:opacity-50 transition-all shadow-md"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{isSubmittingReply ? "Processing..." : "Process Custom Reply"}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Assign Node Modal */}
      {assigningNode && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 pt-20 sm:pt-24 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                <UserCheck className="h-5 w-5 text-primary" />
                <span>Assign Step {assigningNode.step_number} to Person</span>
              </h3>
              <button
                onClick={() => setAssigningNode(null)}
                className="p-1 rounded-lg text-muted-foreground hover:text-foreground"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl bg-secondary/40 p-3 border border-border/50">
              <div className="text-xs font-bold text-foreground">{assigningNode.name}</div>
              <div className="text-[11px] text-muted-foreground mt-0.5">
                {assigningNode.description || "Sequential campaign workflow stage."}
              </div>
              <div className="mt-2 text-[11px] font-mono text-primary">
                Current Leads in this Step: <strong>{assigningNode.lead_count}</strong>
              </div>
            </div>

            <form onSubmit={handleSaveNodeAssignment} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-foreground block mb-1">
                  Assign to Team Member:
                </label>
                <SyncPersonPicker
                  value={assignToPerson}
                  onChange={setAssignToPerson}
                  groups={outreachGroups}
                  allowEmpty
                  emptyLabel="Unassigned"
                  placeholder="Assign to someone"
                />
                <div className="mt-1 flex items-center gap-2">
                  <span className="text-[10px] text-muted-foreground shrink-0">
                    {teamMembers.length > 0 ? "Or custom email:" : "Enter email:"}
                  </span>
                  <input
                    type="email"
                    placeholder="e.g. colleague@example.org"
                    value={assignToPerson}
                    onChange={(e) => setAssignToPerson(e.target.value)}
                    className="flex-1 rounded-lg border border-border/60 bg-secondary/20 px-2 py-1 text-[11px] text-foreground focus:border-primary focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="font-semibold text-foreground block mb-1">
                  Step Role / Responsibility:
                </label>
                <select
                  value={assignRole}
                  onChange={(e) => setAssignRole(e.target.value)}
                  className="w-full rounded-xl border border-border bg-secondary/30 p-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                >
                  {ROLE_PRESETS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              {assigningNode.lead_count > 0 && assignToPerson && (
                <div className="rounded-xl border border-primary/20 bg-primary/5 p-3">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoAssignLeads}
                      onChange={(e) => setAutoAssignLeads(e.target.checked)}
                      className="rounded border-border text-primary focus:ring-primary h-4 w-4 mt-0.5"
                    />
                    <span className="text-[11px] text-foreground font-medium">
                      Also assign all <strong>{assigningNode.lead_count}</strong> leads currently in this step to{" "}
                      <strong>{assignToPerson}</strong>
                    </span>
                  </label>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAssigningNode(null)}
                  className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingAssignment}
                  className="rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {isSavingAssignment ? "Saving..." : "Save Assignment"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showPhoneBundles && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 pt-20 backdrop-blur-xs">
          <div className="w-full max-w-lg max-h-[80vh] overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-foreground">People who share a phone number</h3>
              <button type="button" onClick={() => setShowPhoneBundles(false)} className="text-xs font-semibold text-muted-foreground">Close</button>
            </div>
            <p className="text-[11px] text-muted-foreground">Each person still gets their own email. On a call, these names appear together.</p>
            {(phoneBundles || []).length === 0 && <p className="text-xs text-muted-foreground">No shared numbers in the active list.</p>}
            {(phoneBundles || []).map((bundle) => (
              <div key={`${bundle.phone}-${bundle.count}`} className="rounded-xl border border-border p-3">
                <p className="text-xs font-bold text-foreground">{bundle.phone} · {bundle.count}</p>
                <ul className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
                  {bundle.people.map((person) => (
                    <li key={person.id}>{person.name} · {person.email || "No email"} · {person.organization || "No organisation"}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {showDumpModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 pt-20 backdrop-blur-xs">
          <form
            className="w-full max-w-md rounded-2xl border border-border bg-card p-5 shadow-2xl space-y-3"
            onSubmit={async (event) => {
              event.preventDefault();
              const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
              const res = await fetch(`${baseUrl}/projects/${projectId}/leads/dump`, {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ lead_ids: selectedLeadIds, reason: dumpReason.trim() }),
              });
              const data = await res.json().catch(() => ({}));
              if (!res.ok) {
                toast.error(typeof data.detail === "string" ? data.detail : "Could not dump those people");
                return;
              }
              toast.success(data.message || "Dumped");
              setShowDumpModal(false);
              setSelectedLeadIds([]);
              fetchLeads(1, selectedNodeId, search, pageSize);
              fetchPipelineData();
            }}
          >
            <h3 className="text-sm font-bold text-foreground">Dump {selectedLeadIds.length} people</h3>
            <p className="text-[11px] text-muted-foreground">They leave the main list and the calling queue. You can put them back from Dumped.</p>
            <select value={dumpReason} onChange={(event) => setDumpReason(event.target.value)} className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs">
              <option>Number not working</option>
              <option>Email not working</option>
              <option>Wrong person</option>
              <option>Asked not to be contacted</option>
              <option>Duplicate we do not need</option>
            </select>
            <input
              value={dumpReason}
              onChange={(event) => setDumpReason(event.target.value)}
              placeholder="Or type a reason"
              className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowDumpModal(false)} className="rounded-xl border border-border px-3 py-2 text-xs">Cancel</button>
              <button type="submit" className="rounded-xl bg-primary px-3 py-2 text-xs font-bold text-primary-foreground">Dump</button>
            </div>
          </form>
        </div>
      )}

      {/* Bulk Upload Modal */}
      {showUploadModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 pt-20 sm:pt-24 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto">
            <h3 className="text-base font-bold text-foreground flex items-center gap-2">
              <UploadCloud className="h-5 w-5 text-primary" />
              <span>Bulk Ingest Leads (100 to 50k Rows)</span>
            </h3>
            <p className="text-xs text-muted-foreground">
              Download the template first so column names match the importer. The same email is one person. The same phone is kept as separate people and grouped for calling.
            </p>

            <button
              type="button"
              onClick={handleDownloadLeadImportTemplate}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-border bg-secondary/40 px-4 py-2.5 text-xs font-bold text-foreground hover:bg-secondary transition-colors cursor-pointer"
            >
              <Download className="h-4 w-4 text-primary" />
              <span>Download CSV template</span>
            </button>

            <div className="rounded-xl border border-border/60 bg-secondary/30 p-3 space-y-1.5">
              <p className="text-[11px] font-bold text-foreground">Starter columns (any extra column is kept):</p>
              <p className="font-mono text-[10px] leading-relaxed text-foreground/80 break-all">
                {LEAD_IMPORT_COLUMNS.join(", ")}
              </p>
              <p className="text-[10px] text-muted-foreground">
                Each row needs an email, phone, or NABL code. Other headers become mail tags, so a column named certificate can be used as {"{certificate}"}.
              </p>
            </div>

            <form onSubmit={handleBulkUpload} className="space-y-4">
              <div className="rounded-xl border-2 border-dashed border-border/70 p-6 text-center hover:border-primary/50 transition-colors">
                <FileSpreadsheet className="h-8 w-8 text-muted-foreground mx-auto mb-2" />
                <input
                  type="file"
                  accept=".csv,.xlsx"
                  required
                  onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                  className="text-xs text-muted-foreground file:mr-2 file:py-1 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-primary file:text-primary-foreground cursor-pointer"
                />
              </div>

              <label className="flex items-center gap-2 cursor-pointer text-xs text-foreground font-medium select-none">
                <input
                  type="checkbox"
                  checked={updateExistingLeads}
                  onChange={(e) => setUpdateExistingLeads(e.target.checked)}
                  className="rounded border-border text-primary focus:ring-primary h-4 w-4 cursor-pointer"
                />
                <span>When a row matches someone already kept, refresh that person instead of skipping the row</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowUploadModal(false)}
                  className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUploading || !uploadFile}
                  className="rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {isUploading ? "Ingesting..." : "Start Ingestion"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Custom Node Modal (Extensible Node Architecture) */}
      {showAddNodeModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 pt-20 sm:pt-24 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto">
            <h3 className="text-base font-bold text-foreground flex items-center gap-2">
              <Plus className="h-5 w-5 text-primary" />
              <span>Attach Custom Pipeline Node</span>
            </h3>
            <p className="text-xs text-muted-foreground">
              Insert a custom stage into this project&apos;s REACH pipeline at runtime without writing any code.
            </p>

            <form onSubmit={handleAddCustomNode} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-foreground block mb-1">Step Title:</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. VIP Conclave Dinner RSVP, Pre-Briefing Call"
                  value={newNodeTitle}
                  onChange={(e) => setNewNodeTitle(e.target.value)}
                  className="w-full rounded-xl border border-border bg-secondary/30 p-2 text-xs text-foreground focus:border-primary focus:outline-none"
                />
              </div>

              <div>
                <label className="font-semibold text-foreground block mb-1">Assigned Role:</label>
                <select
                  value={newNodeRole}
                  onChange={(e) => setNewNodeRole(e.target.value)}
                  className="w-full rounded-xl border border-border bg-secondary/30 p-2 text-xs text-foreground focus:border-primary focus:outline-none"
                >
                  {ROLE_PRESETS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-semibold text-foreground block mb-1">Node Type:</label>
                <select
                  value={newNodeType}
                  onChange={(e) => setNewNodeType(e.target.value)}
                  className="w-full rounded-xl border border-border bg-secondary/30 p-2 text-xs text-foreground focus:border-primary focus:outline-none"
                >
                  <option value="telecalling">Telecalling Queue</option>
                  <option value="manual_ops">Operations Review</option>
                  <option value="survey">Screening / Survey</option>
                  <option value="automated">Automated Notification</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setShowAddNodeModal(false)}
                  className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:opacity-90"
                >
                  Attach Node
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 360-Degree Lead Profile, Inbound Email Thread & Automated Step 3 Triage Modal */}
      {viewingLeadDetail && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 pt-20 sm:pt-24 backdrop-blur-xs">
          <div className="w-full max-w-4xl rounded-2xl border border-border bg-card shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in fade-in-50 zoom-in-95 duration-200">
            {/* Modal Header */}
            <div className="p-5 border-b border-border/50 bg-secondary/30 flex items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h3 className="text-lg font-bold text-foreground">
                    {viewingLeadDetail.first_name} {viewingLeadDetail.last_name || ""}
                  </h3>
                  {viewingLeadDetail.designation && (
                    <span className="text-xs text-muted-foreground font-medium">
                      ({viewingLeadDetail.designation})
                    </span>
                  )}
                  {viewingLeadDetail.category && (
                    <span
                      className={cn(
                        "rounded-md px-2 py-0.5 text-[10px] font-bold",
                        viewingLeadDetail.category === "Demand-Side"
                          ? "bg-blue-500/15 text-blue-600 dark:text-blue-300"
                          : viewingLeadDetail.category === "Supply-Side"
                          ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300"
                          : "bg-purple-500/15 text-purple-600 dark:text-purple-300"
                      )}
                    >
                      {viewingLeadDetail.category}
                    </span>
                  )}
                  <span className="rounded-full px-2.5 py-0.5 text-[10px] font-bold bg-primary/10 text-primary border border-primary/20">
                    {viewingLeadDetail.current_node_name || "Active Node"}
                  </span>
                </div>

                <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
                  <span className="font-semibold text-foreground flex items-center gap-1">
                    <Building2 className="h-3.5 w-3.5 text-primary" />
                    {viewingLeadDetail.organization || "Independent"}
                  </span>
                  {viewingLeadDetail.nabl_code && (
                    <span className="font-mono text-foreground font-bold">
                      NABL: {viewingLeadDetail.nabl_code}
                    </span>
                  )}
                  {viewingLeadDetail.email && (
                    <span className="font-mono flex items-center gap-1">
                      <Mail className="h-3 w-3" />
                      {viewingLeadDetail.email}
                    </span>
                  )}
                  {viewingLeadDetail.phone && (
                    <span className="font-mono flex items-center gap-1">
                      <Phone className="h-3 w-3" />
                      {viewingLeadDetail.phone}
                    </span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => setViewingLeadDetail(null)}
                className="p-1.5 rounded-xl border border-border/50 text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
                title="Close dialog"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
              {false && (() => {
                const inbound = (viewingLeadDetail.communications || []).find((c: any) => c.direction === "inbound");
                if (!inbound) return null;
                const isPos = inbound.disposition === "interested" || viewingLeadDetail.node_status === "interested";
                const isReq = inbound.disposition === "needs_info" || viewingLeadDetail.node_status === "needs_call";

                return (
                  <div
                    className={cn(
                      "rounded-2xl border p-4 space-y-2",
                      isPos
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-900 dark:text-emerald-100"
                        : isReq
                        ? "border-amber-500/40 bg-amber-500/10 text-foreground"
                        : "border-rose-500/40 bg-rose-500/10 text-rose-900 dark:text-rose-100"
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 font-bold text-xs">
                        <Sparkles className="h-4 w-4" />
                        <span>
                          AI / NLP Classification:{" "}
                          {isPos
                            ? "Positive Intent (High Priority Confirmation)"
                            : isReq
                            ? "Inquiry / Needs Clarification"
                            : "Declined / Opt-out"}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono opacity-80">
                        {inbound.created_at ? new Date(inbound.created_at).toLocaleString() : "Recently"}
                      </span>
                    </div>
                    <p className="text-[11px] leading-relaxed opacity-90">
                      {isPos &&
                        "The recipient confirmed enthusiasm to participate in REACH 2026. Recommended action: 1-Click Fast-Track directly into Step 4 (Survey 1 Screening)."}
                      {isReq &&
                        "The recipient requested clarification regarding agenda, fees, or scheduling. Recommended action: Route to Telecalling Specialist for priority phone brief."}
                      {!isPos && !isReq &&
                        "The recipient requested not to attend or asked to be removed from campaign. Recommended action: Archive as dropped to prevent future emails."}
                    </p>
                  </div>
                );
              })()}

              <div className="space-y-3">
                <h4 className="font-bold text-foreground text-xs uppercase tracking-wider">360 profile</h4>
                <div className="rounded-xl border border-border bg-secondary/20 p-3 text-xs text-foreground space-y-1">
                  <p>{viewingLeadDetail.organization || "No organisation"} · {viewingLeadDetail.designation || "No title"}</p>
                  <p>{viewingLeadDetail.email || "No email"} · {viewingLeadDetail.phone || "No phone"}</p>
                  <p>Step: {viewingLeadDetail.current_node_name || "—"} · Calls: {viewingLeadDetail.call_count || 0}</p>
                </div>
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-foreground text-xs uppercase tracking-wider flex items-center gap-1.5">
                    <Mail className="h-3.5 w-3.5 text-primary" />
                    <span>Past mail</span>
                  </h4>
                  <span className="text-[10px] text-muted-foreground">
                    Connected to Outlook / Office 365
                  </span>
                </div>

                <div className="space-y-3 rounded-2xl border border-border/50 bg-secondary/20 p-4">
                  {(() => {
                    const inboundReplies = (viewingLeadDetail.communications || [])
                      .filter((c: any) => c.channel === "email" && (c.direction === "inbound" || c.direction === "outbound"))
                      .sort((a: any, b: any) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
                    if (inboundReplies.length === 0) {
                      return (
                        <div className="rounded-xl border border-dashed border-border/60 p-4 text-center text-muted-foreground text-xs">
                          <p>No campaign mail on this lead yet.</p>
                        </div>
                      );
                    }

                    return inboundReplies.map((comm: any, idx: number) => {
                      const isOut = comm.direction === "outbound";
                      const isPos = !isOut && comm.disposition === "interested";
                      const isReq = !isOut && (comm.disposition === "needs_info" || comm.disposition === "needs_call");

                      return (
                        <div
                          key={comm.id || idx}
                          className={cn(
                            "rounded-xl border p-3.5 space-y-2",
                            isOut
                              ? "border-border bg-card"
                              : isPos
                              ? "border-emerald-500/40 bg-emerald-500/5"
                              : isReq
                              ? "border-border bg-secondary/40"
                              : "border-rose-500/40 bg-rose-500/5"
                          )}
                        >
                          <div className="flex items-center justify-between text-[11px]">
                            <div className="flex items-center gap-2">
                              <span
                                className={cn(
                                  "rounded-md px-1.5 py-0.5 font-bold uppercase text-[10px]",
                                  isOut
                                    ? "bg-secondary text-foreground"
                                    : isPos
                                    ? "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"
                                    : isReq
                                    ? "bg-secondary text-foreground"
                                    : "bg-rose-500/20 text-rose-700 dark:text-rose-300"
                                )}
                              >
                                {isOut ? "SENT" : `REPLY · ${comm.disposition || "reply"}`}
                              </span>
                              <span className="font-semibold text-foreground">
                                From: {comm.actor_email || viewingLeadDetail.email || "intern3@example.org"}
                              </span>
                            </div>
                            <span className="text-muted-foreground font-mono text-[10px]">
                              {comm.created_at ? new Date(comm.created_at.endsWith("Z") ? comm.created_at : `${comm.created_at}Z`).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "Recent"}
                            </span>
                          </div>

                          <div className="rounded-lg bg-card/80 p-3 border border-border/40 text-foreground text-xs leading-relaxed font-sans">
                            <p>{String(comm.content || comm.summary || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim()}</p>
                            {comm.direction === "inbound" && comm.summary && (
                              <p className="mt-2 text-[11px] text-muted-foreground">
                                {String(comm.summary).replace(/^\[graph:[^\]]+\]\s*/, "")}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    });
                  })()}

                </div>
              </div>

              {(viewingLeadDetail.surveys || []).some((survey: any) => (survey.items || []).length > 0) && (
                <div className="space-y-2">
                  <h4 className="font-bold text-foreground text-xs uppercase tracking-wider">Forms this person submitted</h4>
                  {(viewingLeadDetail.surveys || [])
                    .filter((survey: any) => (survey.items || []).length > 0 && survey.survey_type !== "survey_1")
                    .map((survey: any) => (
                      <div key={survey.id} className="rounded-2xl border border-border/60 bg-secondary/20 p-3 space-y-1.5">
                        <p className="font-semibold text-foreground">
                          {survey.title || survey.survey_type}
                          {survey.summary_verdict ? ` · ${survey.summary_verdict}` : ""}
                        </p>
                        {survey.items.map((item: any) => (
                          <p key={item.label} className="text-[11px] text-foreground">
                            <span className="text-muted-foreground">{item.label}: </span>
                            {item.value || "—"}
                          </p>
                        ))}
                      </div>
                    ))}
                </div>
              )}

              {/* Quick Reply Form */}
              <div className="rounded-2xl border border-border/50 bg-secondary/20 p-4 space-y-2">
                <label className="font-bold text-foreground text-xs flex items-center justify-between">
                  <span>Send Direct Email Reply Back to Lead:</span>
                  <span className="text-[10px] text-muted-foreground font-mono">
                    Sender: events@example.org
                  </span>
                </label>
                <div className="flex gap-2">
                  <textarea
                    rows={2}
                    value={modalReplyText}
                    onChange={(e) => setModalReplyText(e.target.value)}
                    placeholder="Type an instant reply (e.g., Thank you for confirming! We have registered your 3 facility units for REACH 2026...)"
                    className="w-full rounded-xl border border-border bg-card p-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={isSendingModalReply || !modalReplyText.trim()}
                    onClick={handleSendQuickReplyFromModal}
                    className="self-end rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground hover:opacity-90 disabled:opacity-50 transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{isSendingModalReply ? "Sending..." : "Reply"}</span>
                  </button>
                </div>
              </div>

              {false && (
              <div className="rounded-2xl border border-primary/30 bg-primary/5 p-4 space-y-3">
                <h4 className="font-bold text-foreground text-xs uppercase tracking-wider flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  <span>1-Click Triage &amp; Stage Advancement Center</span>
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {/* Action 1: Fast-Track to Step 4 */}
                  <button
                    type="button"
                    onClick={() => handleTriageLeadFromModal(4, "interested", "Interested - Fast Track")}
                    className="flex flex-col gap-1 rounded-xl bg-emerald-600 p-3 text-left text-white hover:bg-emerald-700 active:scale-95 transition-all shadow-sm cursor-pointer"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs">Fast-Track &rarr; Step 4</span>
                      <Check className="h-4 w-4" />
                    </div>
                    <p className="text-[10px] opacity-90 leading-tight">
                      Confirm intent &amp; advance to Step 4 (Survey 1 Screening Dispatch).
                    </p>
                  </button>

                  {/* Action 2: Route to Telecalling */}
                  <button
                    type="button"
                    onClick={() => handleTriageLeadFromModal(3, "needs_call", "Needs Telecaller Clarification")}
                    className="flex flex-col gap-1 rounded-xl border border-amber-500/50 bg-amber-500/15 p-3 text-left text-foreground hover:bg-amber-500/25 active:scale-95 transition-all shadow-xs cursor-pointer"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs">Route to Telecaller</span>
                      <Phone className="h-4 w-4 text-foreground" />
                    </div>
                    <p className="text-[10px] opacity-80 leading-tight">
                      Flag as inquiring lead; queue for priority phone clarification.
                    </p>
                  </button>

                  {/* Action 3: Mark Declined */}
                  <button
                    type="button"
                    onClick={() => handleTriageLeadFromModal(3, "dropped", "Declined - Not Interested")}
                    className="flex flex-col gap-1 rounded-xl border border-rose-500/50 bg-rose-500/15 p-3 text-left text-rose-900 dark:text-rose-100 hover:bg-rose-500/25 active:scale-95 transition-all shadow-xs cursor-pointer"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-xs">Mark Declined / Drop</span>
                      <Archive className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                    </div>
                    <p className="text-[10px] opacity-80 leading-tight">
                      Respect opt-out request &amp; cease future campaign emails.
                    </p>
                  </button>
                </div>

                {/* Team Member Assignment Bar */}
                <div className="pt-2 border-t border-border/40 flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <UserCheck className="h-3.5 w-3.5 text-primary shrink-0" />
                    <span className="font-semibold text-foreground text-[11px]">Direct Assignee:</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="min-w-[220px]">
                    <SyncPersonPicker
                      value={modalAssignee}
                      onChange={(next) => {
                        setModalAssignee(next);
                        if (next) handleAssignLeadFromModal(next);
                      }}
                      groups={outreachGroups}
                      allowEmpty
                      emptyLabel="Unassigned"
                      placeholder="Assign to someone"
                    />
                    </div>
                  </div>
                </div>
              </div>
              )}

              {/* Full Audit Trail Log */}
              <div className="space-y-2">
                <h4 className="font-bold text-foreground text-xs uppercase tracking-wider flex items-center gap-1.5">
                  <Shield className="h-3.5 w-3.5 text-primary" />
                  <span>Chronological Audit Trail ({viewingLeadDetail.audit_logs?.length || 0} events)</span>
                </h4>
                <div className="rounded-xl border border-border/40 bg-secondary/10 p-3 space-y-1.5 max-h-40 overflow-y-auto">
                  {(viewingLeadDetail.audit_logs || []).length === 0 ? (
                    <p className="text-muted-foreground italic text-[11px]">No audit logs recorded yet.</p>
                  ) : (
                    (viewingLeadDetail.audit_logs || []).map((a: any, idx: number) => (
                      <div
                        key={a.id || idx}
                        className="flex items-start justify-between text-[11px] py-1 border-b border-border/20 last:border-0"
                      >
                        <div className="space-y-0.5">
                          <span className="font-semibold text-foreground font-mono">{a.action}</span>
                          <p className="text-[10px] text-muted-foreground">
                            Actor: {a.actor_email || "System"} • Transition: {a.from_state || "Start"} &rarr;{" "}
                            {a.to_state || "Current"}
                          </p>
                        </div>
                        <span className="text-[10px] text-muted-foreground font-mono shrink-0">
                          {a.created_at
                            ? new Date(a.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                            : ""}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-border/50 bg-secondary/30 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setViewingLeadDetail(null)}
                className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-secondary cursor-pointer"
              >
                Close Dialog
              </button>
            </div>
          </div>
        </div>
      )}

      {openFormSlot && (() => {
        const slot = openFormSlot.slot;
        const saved = openFormSlot.lead.form_slots?.[slot];
        const form = campaignForms.find((item) => item.id === saved?.form_id);
        const label = slot === "intent" ? "Intent" : slot === "survey_1" ? "Survey 1" : "Survey 2";
        const answered = new Map((saved?.items || []).map((item) => [item.label, item.value]));
        const via = (saved?.channels || []).includes("mail") && (saved?.channels || []).includes("telecaller")
          ? "Filled by mail and by the telecaller"
          : (saved?.channels || []).includes("telecaller")
          ? "Filled by the telecaller"
          : (saved?.channels || []).includes("mail")
          ? "Filled from the mail"
          : "Not filled yet";
        const questions = form?.questions?.length
          ? form.questions.map((question) => ({ label: question.label, value: answered.get(question.label) || "" }))
          : (saved?.items || []);
        return (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4">
            <div className="flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-border bg-card shadow-2xl">
              <div className="flex items-center justify-between border-b border-border p-4">
                <div>
                  <h3 className="text-sm font-bold text-foreground">{label}</h3>
                  <p className="text-[11px] text-muted-foreground">{form?.title || saved?.title || "No form is assigned on this step yet."}</p>
                </div>
                <button type="button" onClick={() => setOpenFormSlot(null)} className="text-muted-foreground">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-2 overflow-y-auto p-4 text-xs">
                <p className="font-semibold text-foreground">{via}</p>
                {!form && !saved?.filled && (
                  <p className="text-muted-foreground">Attach this form on the step&apos;s email. Mail and the telecaller both use that same form.</p>
                )}
                {(saved?.submissions || []).length > 0 ? (
                  (saved?.submissions || []).map((submission) => (
                    <div key={submission.channel} className="space-y-1 rounded-xl border border-border p-3">
                      <p className="font-semibold text-foreground">
                        {submission.channel === "telecaller" ? "Telecaller" : "Mail"}
                        {submission.by && submission.by !== "online_form" ? ` · ${submission.by}` : ""}
                      </p>
                      {(submission.items || []).map((item) => (
                        <p key={item.label}>
                          <span className="text-muted-foreground">{item.label}: </span>
                          {item.value || "—"}
                        </p>
                      ))}
                    </div>
                  ))
                ) : (
                  questions.map((question) => (
                    <p key={question.label} className="text-foreground">
                      <span className="text-muted-foreground">{question.label}: </span>
                      {question.value || "—"}
                    </p>
                  ))
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Step 4: Interactive Survey 1 Screening & Telecalling Modal */}
      {viewingSurveyLead && (
        <div className="hidden">
          <div className="flex flex-col max-h-[85vh] w-full max-w-3xl overflow-hidden rounded-3xl border border-purple-500/40 bg-card shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-border/50 bg-gradient-to-r from-purple-700/20 via-indigo-700/10 to-transparent p-5">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-purple-500/20 text-purple-600 dark:text-purple-300">
                  <ClipboardList className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                    <span>Survey 1 Screening &amp; Tele-Follow-up</span>
                    <span className="rounded-md bg-purple-500/20 px-2 py-0.5 text-[10px] font-bold text-purple-700 dark:text-purple-300 border border-purple-500/30">
                      Step 4 Form
                    </span>
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Point &amp; click questionnaire with custom questions, telecaller remarks, and direct escalation to Step 5 (Operations Review Desk).
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <a
                  href={`/sync/survey-1/?lead_id=${viewingSurveyLead.id}&project_id=${projectId}${viewingSurveyLead.survey_access_token ? `&token=${encodeURIComponent(viewingSurveyLead.survey_access_token)}` : ""}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hidden sm:flex items-center gap-1 text-[11px] font-bold text-purple-600 dark:text-purple-400 hover:underline px-2.5 py-1 rounded-lg bg-purple-500/10"
                  title="Open external public respondent link"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Public Form</span>
                </a>
                <button
                  type="button"
                  onClick={() => setViewingSurveyLead(null)}
                  className="rounded-xl p-2 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {/* Lead Identity Summary Card */}
              <div className="rounded-2xl bg-secondary/30 p-4 border border-border/50 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="font-bold text-foreground text-sm flex items-center gap-2">
                    <span>{viewingSurveyLead.first_name} {viewingSurveyLead.last_name || ""}</span>
                    {viewingSurveyLead.nabl_code && (
                      <span className="rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-foreground">
                        NABL: {viewingSurveyLead.nabl_code}
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground flex items-center gap-3 flex-wrap">
                    <span className="flex items-center gap-1">
                      <Building2 className="h-3.5 w-3.5" />
                      {viewingSurveyLead.organization || "Independent Researcher"}
                    </span>
                    {viewingSurveyLead.email && (
                      <span className="flex items-center gap-1">
                        <Mail className="h-3.5 w-3.5" />
                        {viewingSurveyLead.email}
                      </span>
                    )}
                    {viewingSurveyLead.phone && (
                      <span className="flex items-center gap-1 font-mono">
                        <Phone className="h-3.5 w-3.5 text-emerald-500" />
                        {viewingSurveyLead.phone}
                      </span>
                    )}
                  </div>
                </div>

                {viewingSurveyLead.survey_1 && (
                  <div className="flex items-center gap-2 rounded-xl bg-purple-500/15 border border-purple-500/30 px-3 py-1.5 text-xs">
                    <CheckCircle2 className="h-4 w-4 text-purple-600 dark:text-purple-400" />
                    <div>
                      <span className="font-bold text-purple-700 dark:text-purple-300">Previously Completed</span>
                      <p className="text-[10px] text-muted-foreground">Track: {viewingSurveyLead.survey_1.track || viewingSurveyLead.category}</p>
                    </div>
                  </div>
                )}
              </div>

              {/* Questionnaire Form */}
              <div className="space-y-5">
                {/* Q1: Familiar with Sync */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-foreground uppercase tracking-wider block">
                    1. Familiar with Sync National Portal?
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {["Yes", "Somewhat", "No"].map((option) => (
                      <button
                        key={option}
                        type="button"
                        onClick={() => setSurveyFamiliar(option)}
                        className={cn(
                          "rounded-xl border py-2 text-center text-xs font-semibold transition-all cursor-pointer",
                          surveyFamiliar === option
                            ? "border-primary bg-primary text-primary-foreground font-bold shadow-xs"
                            : "border-border/60 bg-secondary/30 text-muted-foreground hover:bg-secondary hover:text-foreground"
                        )}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Q2: Ops Segregation Track */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-foreground uppercase tracking-wider block">
                      2. Lab Orientation / Category (Step 5 Ops Segregation):
                    </label>
                    <span className="text-[11px] text-purple-600 dark:text-purple-400 font-semibold">
                      Routes to Operations Review Desk
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { key: "Demand-Side", label: "Demand-Side", desc: "Seeking equipment / testing" },
                      { key: "Supply-Side", label: "Supply-Side", desc: "Offering lab slots & equipment" },
                      { key: "Both", label: "Both", desc: "Dual role (offer & seek)" },
                    ].map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setSurveyTrack(opt.key as any)}
                        className={cn(
                          "flex flex-col items-center rounded-xl border p-2.5 text-center transition-all cursor-pointer",
                          surveyTrack === opt.key
                            ? "border-purple-600 bg-purple-500/10 text-purple-700 dark:text-purple-300 font-bold ring-1 ring-purple-500 shadow-xs"
                            : "border-border/60 bg-secondary/30 text-muted-foreground hover:bg-secondary"
                        )}
                      >
                        <span className="text-xs font-bold">{opt.label}</span>
                        <span className="text-[10px] text-muted-foreground font-normal">{opt.desc}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Q3: Equipment Domains Needed / Offered */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-foreground uppercase tracking-wider block">
                      3. Primary Scientific Equipment Domains:
                    </label>
                    <span className="text-[11px] text-muted-foreground">Select multiple</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      "Analytical / Spectroscopy",
                      "Electron Microscopy (SEM/TEM)",
                      "Cleanroom / Micro-Fab",
                      "Mechanical / NABL Testing",
                      "Biotech / Genomics",
                      "Thermal / Metrology",
                    ].map((dom) => {
                      const sel = surveyDomains.includes(dom);
                      return (
                        <button
                          key={dom}
                          type="button"
                          onClick={() => toggleDomainInModal(dom)}
                          className={cn(
                            "rounded-lg border px-2.5 py-1 text-xs transition-all cursor-pointer",
                            sel
                              ? "border-primary bg-primary text-primary-foreground font-medium shadow-xs"
                              : "border-border/60 bg-secondary/30 text-muted-foreground hover:bg-secondary hover:text-foreground"
                          )}
                        >
                          {dom}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Q4: Conclave Interest & Q5: Sponsorship */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Q4 */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-foreground uppercase tracking-wider block">
                      4. REACH 2026 Interest Level (1-5):
                    </label>
                    <div className="flex items-center gap-1.5">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          onClick={() => setSurveyInterest(star)}
                          className={cn(
                            "flex h-9 w-9 items-center justify-center rounded-xl border text-sm transition-all cursor-pointer",
                            surveyInterest >= star
                              ? "border-orange-500/40 bg-orange-500/15 text-orange-600 dark:text-orange-400 font-bold"
                              : "border-border/60 bg-secondary/30 text-muted-foreground/40"
                          )}
                        >
                          <Star className={cn("h-4 w-4", surveyInterest >= star ? "fill-orange-500 text-orange-500" : "")} />
                        </button>
                      ))}
                      <span className="text-xs font-semibold text-muted-foreground ml-2">
                        {surveyInterest === 5 ? "Very High" : surveyInterest >= 3 ? "Moderate" : "Low"}
                      </span>
                    </div>
                  </div>

                  {/* Q5 */}
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-foreground uppercase tracking-wider block">
                      5. Exhibitor / Sponsorship Pass:
                    </label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {["Yes", "Maybe Later", "No"].map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => setSurveySponsorship(opt)}
                          className={cn(
                            "rounded-xl border py-2 text-center text-xs font-semibold transition-all cursor-pointer",
                            surveySponsorship === opt
                              ? "border-primary bg-primary text-primary-foreground font-bold shadow-xs"
                              : "border-border/60 bg-secondary/30 text-muted-foreground hover:bg-secondary hover:text-foreground"
                          )}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Dynamic Custom Questions: User Requirement "get option to add new question asked" */}
                <div className="space-y-2.5 pt-3 border-t border-border/40">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-foreground uppercase tracking-wider flex items-center gap-1.5">
                      <HelpCircle className="h-3.5 w-3.5 text-purple-500" />
                      <span>Custom Questions Asked During Call</span>
                    </label>
                    <button
                      type="button"
                      onClick={addCustomQuestionInModal}
                      className="flex items-center gap-1 text-xs font-bold text-purple-600 dark:text-purple-400 hover:underline cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Question</span>
                    </button>
                  </div>

                  {surveyCustomQuestions.length === 0 ? (
                    <p className="text-[11px] text-muted-foreground italic">
                      No custom questions added yet. Click &ldquo;Add Question&rdquo; to record specific instrument specifications or lab constraints discussed on the call.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {surveyCustomQuestions.map((q, idx) => (
                        <div
                          key={idx}
                          className="flex items-center gap-2 rounded-xl bg-secondary/30 p-2 border border-border/50"
                        >
                          <input
                            type="text"
                            placeholder="Question asked (e.g., Target beamtime hours)"
                            value={q.question}
                            onChange={(e) => updateCustomQuestionInModal(idx, "question", e.target.value)}
                            className="w-1/2 rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground"
                          />
                          <input
                            type="text"
                            placeholder="Lead's response"
                            value={q.answer}
                            onChange={(e) => updateCustomQuestionInModal(idx, "answer", e.target.value)}
                            className="w-1/2 rounded-lg border border-border bg-background px-2.5 py-1 text-xs text-foreground placeholder:text-muted-foreground"
                          />
                          <button
                            type="button"
                            onClick={() => removeCustomQuestionInModal(idx)}
                            className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Operator Remark: User Requirement "keep human in the loop... in calling they can give remark too" */}
                <div className="space-y-1.5 pt-3 border-t border-border/40">
                  <label className="text-xs font-bold text-foreground uppercase tracking-wider block">
                    Telecaller / Operator Remark:
                  </label>
                  <textarea
                    rows={2}
                    value={surveyRemark}
                    onChange={(e) => setSurveyRemark(e.target.value)}
                    placeholder="Enter call outcome, respondent availability, or technical pairing notes for Operations Review team..."
                    className="w-full rounded-xl border border-border bg-background p-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-purple-500"
                  />
                </div>
              </div>
            </div>

            {/* Modal Footer Actions */}
            <div className="border-t border-border/50 bg-secondary/30 p-4 flex flex-col sm:flex-row items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setViewingSurveyLead(null)}
                className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-secondary cursor-pointer"
              >
                Cancel
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSubmittingSurveyModal}
                  onClick={() => handleSubmitSurveyModal(false)}
                  className="rounded-xl border border-purple-500/40 bg-purple-500/15 px-4 py-2 text-xs font-bold text-purple-800 dark:text-purple-200 hover:bg-purple-500/25 disabled:opacity-50 transition-all cursor-pointer"
                >
                  Save Survey Only
                </button>

                <button
                  type="button"
                  disabled={isSubmittingSurveyModal}
                  onClick={() => handleSubmitSurveyModal(true)}
                  className="flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-purple-600 to-primary px-4 py-2 text-xs font-bold text-white shadow-md hover:opacity-95 active:scale-95 disabled:opacity-50 transition-all cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Save &amp; Advance &rarr; Step 5 (Operations Review)</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Step 4: Teammate Bulk CSV Upload Modal */}
      {showSurveyUploadModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 pt-20 sm:pt-24 backdrop-blur-sm animate-in fade-in-50 duration-200">
          <div className="flex flex-col w-full max-w-lg overflow-hidden rounded-3xl border border-border/60 bg-card shadow-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-border/50 p-5 bg-secondary/30">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
                  <FileUp className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="font-bold text-foreground text-sm">Upload Survey 1 Responses (CSV)</h3>
                  <p className="text-xs text-muted-foreground">Import offline or external Google Forms responses</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSurveyUploadModal(false)}
                className="rounded-xl p-2 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleUploadSurveyCsv} className="p-6 space-y-4">
              <div className="rounded-2xl border border-dashed border-border/80 bg-secondary/20 p-6 text-center space-y-3">
                <FileSpreadsheet className="h-8 w-8 text-primary/60 mx-auto" />
                <div>
                  <label className="text-xs font-bold text-foreground block cursor-pointer">
                    Select Survey 1 CSV File
                    <input
                      type="file"
                      accept=".csv"
                      onChange={(e) => setSurveyUploadFile(e.target.files?.[0] || null)}
                      className="hidden"
                    />
                  </label>
                  <p className="text-[11px] text-muted-foreground mt-1">
                    {surveyUploadFile ? surveyUploadFile.name : "Click here to choose a CSV file from your computer"}
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-secondary/40 p-3 text-xs text-muted-foreground space-y-1.5 border border-border/40">
                <p className="font-semibold text-foreground">Supported CSV Columns:</p>
                <p className="font-mono text-[10px] text-foreground/80">
                  email (or lead_id), track, familiar_with_sync, equipment_domains, interest_level, sponsorship, remarks
                </p>
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={handleDownloadSampleSurveyCsv}
                  className="flex items-center gap-1 text-xs font-bold text-primary hover:underline cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download Sample Template</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowSurveyUploadModal(false)}
                    className="rounded-xl border border-border px-3.5 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-secondary cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!surveyUploadFile || isUploadingSurveyCsv}
                    className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-1.5 text-xs font-bold text-primary-foreground shadow-sm hover:opacity-95 disabled:opacity-50 cursor-pointer"
                  >
                    <UploadCloud className="h-3.5 w-3.5" />
                    <span>{isUploadingSurveyCsv ? "Uploading..." : "Import CSV"}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* PM Telecaller Assignment Modal */}
      {showTelecallerAssignModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 pt-20 sm:pt-24 backdrop-blur-sm animate-in fade-in-50 duration-200">
          <div className="flex flex-col w-full max-w-md overflow-hidden rounded-3xl neu-flat border border-border/60 bg-card shadow-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-border/50 p-5 bg-secondary/30">
              <div className="flex items-center gap-2.5">
                <div className="neu-inset grid h-9 w-9 place-items-center rounded-xl text-primary bg-primary/5">
                  <Phone className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="font-bold text-foreground text-sm">Assign Leads to Telecaller</h3>
                  <p className="text-xs text-muted-foreground">{selectedLeadIds.length} leads selected for outreach</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowTelecallerAssignModal(false)}
                className="rounded-xl p-2 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground block">
                  Assign To Operator / Telecaller:
                </label>
                <SyncPersonPicker
                  value={selectedTelecaller}
                  onChange={setSelectedTelecaller}
                  groups={outreachGroups}
                  placeholder="Choose a person"
                />
              </div>
              <div className="rounded-xl bg-secondary/40 p-3 text-xs text-muted-foreground space-y-1 border border-border/40">
                <p className="font-semibold text-foreground flex items-center gap-1">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  <span>Immediate Queue Population</span>
                </p>
                <p className="text-[11px] leading-relaxed">
                  These {selectedLeadIds.length} leads will immediately appear in the selected person's personal <strong>Calling Queue</strong> (<code>/calling-queue</code>) with their phone numbers, remarks history, and call script.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border/40">
                <button
                  type="button"
                  onClick={() => setShowTelecallerAssignModal(false)}
                  className="rounded-xl border border-border px-3.5 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-secondary cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isBulkAssigning || !selectedTelecaller}
                  onClick={handleConfirmTelecallerAssign}
                  className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground shadow-md shadow-primary/20 hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  <span>{isBulkAssigning ? "Assigning..." : `Confirm Assignment (${selectedLeadIds.length} Leads)`}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Step 5: Operations Review & Allocation Modal */}
      {opsReviewLead && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 pt-20 sm:pt-24 backdrop-blur-sm animate-in fade-in-50 duration-200">
          <div className="flex flex-col max-h-[85vh] w-full max-w-2xl overflow-hidden rounded-3xl neu-flat border border-primary/30 bg-card shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-border/50 bg-secondary/30 p-5">
              <div className="flex items-center gap-3">
                <div className="neu-inset grid h-10 w-10 place-items-center rounded-2xl text-primary bg-primary/5">
                  <Layers className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-foreground flex items-center gap-2">
                    <span>Ops Segregation &amp; Allocation Desk</span>
                    <span className="neu-inset rounded-full px-2.5 py-0.5 text-[10px] font-bold text-primary">
                      Operations Review Desk
                    </span>
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Classify participant track, assign technical cluster, allocate conclave stalls, and advance to Step 6.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setOpsReviewLead(null)}
                className="rounded-xl p-2 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Lead Identity Card */}
              <div className="rounded-2xl bg-secondary/30 p-4 border border-border/50 space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-foreground text-sm">
                    {opsReviewLead.organization || "Lead Organization"}
                  </h4>
                  {opsReviewLead.nabl_code && (
                    <span className="neu-inset rounded-md px-2 py-0.5 text-[10px] font-bold text-foreground">
                      NABL: {opsReviewLead.nabl_code}
                    </span>
                  )}
                </div>
                <div className="text-xs text-muted-foreground flex items-center gap-4 flex-wrap">
                  <span>Contact: <strong className="text-foreground">{opsReviewLead.first_name} {opsReviewLead.last_name || ""}</strong></span>
                  {opsReviewLead.designation && <span>Designation: {opsReviewLead.designation}</span>}
                  {opsReviewLead.phone && <span className="font-mono">Phone: {opsReviewLead.phone}</span>}
                  {opsReviewLead.email && <span>Email: {opsReviewLead.email}</span>}
                </div>
              </div>

              {/* Survey 1 Screening Snapshot */}
              {opsReviewLead.survey_1 && (
                <div className="rounded-2xl neu-inset p-4 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-foreground uppercase tracking-wider text-[11px]">
                      Survey 1 Screening Snapshot
                    </span>
                    <span className="text-orange-600 dark:text-orange-400 font-bold">
                      {"★".repeat(opsReviewLead.survey_1.answers?.conclave_interest_level || 5)} Interest
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-muted-foreground">
                    <div>Initial Track: <strong className="text-foreground">{opsReviewLead.survey_1.track || opsReviewLead.category || "Unspecified"}</strong></div>
                    <div>Sponsorship: <strong className="text-foreground">{opsReviewLead.survey_1.answers?.sponsorship_or_exhibition || "Not Indicated"}</strong></div>
                  </div>
                  {opsReviewLead.survey_1.answers?.equipment_domains && (
                    <div className="pt-1">
                      <span className="text-[11px] text-muted-foreground block mb-1">Equipment Domains:</span>
                      <div className="flex flex-wrap gap-1.5">
                        {opsReviewLead.survey_1.answers.equipment_domains.map((dom: string, idx: number) => (
                          <span key={idx} className="neu-inset rounded-lg px-2 py-0.5 text-[10px] font-medium text-foreground">
                            {dom}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Input 1: Confirmed Track */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground uppercase tracking-wider block">
                  1. Confirmed Operational Track:
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: "Demand-Side", label: "Demand-Side", desc: "Equipment Seeker / User" },
                    { id: "Supply-Side", label: "Supply-Side", desc: "Lab / Instrument Custodian" },
                    { id: "Both", label: "Both", desc: "Dual Role Institution" },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setOpsTrack(t.id as any)}
                      className={cn(
                        "rounded-2xl border p-3 text-left transition-all cursor-pointer",
                        opsTrack === t.id
                          ? "border-primary bg-primary text-primary-foreground font-bold shadow-sm"
                          : "neu-flat border-border/60 bg-secondary/30 text-muted-foreground hover:bg-secondary hover:text-foreground"
                      )}
                    >
                      <div className="text-xs font-bold">{t.label}</div>
                      <p className="text-[10px] opacity-80 mt-0.5">{t.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              {/* Input 2: Technical Cluster */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground uppercase tracking-wider block">
                  2. Technical Cluster / Discipline:
                </label>
                <select
                  value={opsCluster}
                  onChange={(e) => setOpsCluster(e.target.value)}
                  className="w-full rounded-xl border border-border bg-secondary/30 p-2.5 text-xs text-foreground focus:border-primary focus:outline-none cursor-pointer"
                >
                  <option value="Analytical Instrumentation & Spectroscopy">Analytical Instrumentation & Spectroscopy (NMR, MS, XRD)</option>
                  <option value="Advanced Materials & Nanotechnology">Advanced Materials & Nanotechnology (SEM, TEM, Cleanroom)</option>
                  <option value="Bio-Pharma, Genomics & Health Diagnostics">Bio-Pharma, Genomics & Health Diagnostics</option>
                  <option value="Semiconductor, MEMS & Micro-Fabrication">Semiconductor, MEMS & Micro-Fabrication</option>
                  <option value="High Performance Computing & AI Clusters">High Performance Computing & AI Clusters</option>
                  <option value="Academic Central Facilities & R&D Hubs">Academic Central Facilities & R&D Hubs</option>
                </select>
              </div>

              {/* Input 3: Conclave Stall / Presentation Slot Allocation */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground uppercase tracking-wider block">
                  3. Conclave Stall / Presentation Slot Allocation:
                </label>
                <input
                  type="text"
                  placeholder="e.g. Stall A-101 (Platinum), Stall B-204 (Academic), Speaker Session Track 2..."
                  value={opsStallSlot}
                  onChange={(e) => setOpsStallSlot(e.target.value)}
                  className="w-full rounded-xl border border-border bg-secondary/30 p-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
                />
              </div>

              {/* Input 4: Operations Review Remarks */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground uppercase tracking-wider block">
                  4. Operations Review Remarks:
                </label>
                <textarea
                  rows={2}
                  placeholder="Enter official verification remarks (e.g. Verified NABL certification, designated 200 sq.ft stall, keynote on morning plenary)..."
                  value={opsRemark}
                  onChange={(e) => setOpsRemark(e.target.value)}
                  className="w-full rounded-xl border border-border bg-secondary/30 p-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none resize-none"
                />
              </div>

              {/* Advance to Step 6 Checkbox */}
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="opsAdvanceStep6Check"
                  checked={opsAdvanceStep6}
                  onChange={(e) => setOpsAdvanceStep6(e.target.checked)}
                  className="rounded border-border text-primary focus:ring-primary h-4 w-4 cursor-pointer"
                />
                <label htmlFor="opsAdvanceStep6Check" className="text-xs font-medium text-foreground cursor-pointer">
                  Advance lead directly to <strong>Step 6: Survey 2 Detailed Assessment</strong>
                </label>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between border-t border-border/50 p-4 bg-secondary/30">
              <button
                type="button"
                onClick={() => setOpsReviewLead(null)}
                className="rounded-xl border border-border px-4 py-2 text-xs font-semibold text-muted-foreground hover:bg-secondary cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={isSavingOpsReview}
                onClick={handleSaveOpsReview}
                className="flex items-center gap-1.5 rounded-xl bg-primary px-5 py-2 text-xs font-bold text-primary-foreground shadow-md shadow-primary/20 hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{isSavingOpsReview ? "Saving..." : "Save Ops Segregation & Approve"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Step 5: Bulk Track & Stall Allocation Modal */}
      {showBulkClassifyModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 pt-20 sm:pt-24 backdrop-blur-sm animate-in fade-in-50 duration-200">
          <div className="flex flex-col w-full max-w-lg overflow-hidden rounded-3xl neu-flat border border-border/60 bg-card shadow-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-border/50 p-5 bg-secondary/30">
              <div className="flex items-center gap-2.5">
                <div className="neu-inset grid h-9 w-9 place-items-center rounded-xl text-primary bg-primary/5">
                  <Tag className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="font-bold text-foreground text-sm">Bulk Track &amp; Stall Allocation</h3>
                  <p className="text-xs text-muted-foreground">{selectedLeadIds.length} leads selected in Step 5</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkClassifyModal(false)}
                className="rounded-xl p-2 text-muted-foreground hover:bg-secondary hover:text-foreground cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground block">
                  Select Participant Track:
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {["Demand-Side", "Supply-Side", "Both"].map((trk) => (
                    <button
                      key={trk}
                      type="button"
                      onClick={() => setOpsTrack(trk as any)}
                      className={cn(
                        "rounded-xl border py-2 text-center text-xs font-bold transition-all cursor-pointer",
                        opsTrack === trk
                          ? "border-primary bg-primary text-primary-foreground font-bold shadow-sm"
                          : "neu-flat border-border/60 bg-secondary/30 text-muted-foreground hover:bg-secondary hover:text-foreground"
                      )}
                    >
                      {trk}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground block">
                  Assign Technical Cluster:
                </label>
                <select
                  value={bulkCluster}
                  onChange={(e) => setBulkCluster(e.target.value)}
                  className="w-full rounded-xl border border-border bg-secondary/30 p-2.5 text-xs text-foreground focus:border-primary focus:outline-none cursor-pointer"
                >
                  <option value="Analytical Instrumentation & Spectroscopy">Analytical Instrumentation & Spectroscopy</option>
                  <option value="Advanced Materials & Nanotechnology">Advanced Materials & Nanotechnology</option>
                  <option value="Bio-Pharma, Genomics & Health Diagnostics">Bio-Pharma, Genomics & Health Diagnostics</option>
                  <option value="Semiconductor, MEMS & Micro-Fabrication">Semiconductor, MEMS & Micro-Fabrication</option>
                  <option value="High Performance Computing & AI Clusters">High Performance Computing & AI Clusters</option>
                  <option value="Academic Central Facilities & R&D Hubs">Academic Central Facilities & R&D Hubs</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-foreground block">
                  Conclave Stall Section / Prefix:
                </label>
                <input
                  type="text"
                  placeholder="e.g. Stall Section B (Analytical), Academic Pavillion..."
                  value={bulkStallPrefix}
                  onChange={(e) => setBulkStallPrefix(e.target.value)}
                  className="w-full rounded-xl border border-border bg-secondary/30 p-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-border/40">
                <button
                  type="button"
                  onClick={() => setShowBulkClassifyModal(false)}
                  className="rounded-xl border border-border px-3.5 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-secondary cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
                      const res = await fetch(`${baseUrl}/ops-segregation/bulk-classify`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        credentials: "include",
                        body: JSON.stringify({
                          lead_ids: selectedLeadIds,
                          category: opsTrack,
                          advance_to_survey_2: true,
                        }),
                      });
                      if (res.ok) {
                        toast.success(`Bulk allocated ${selectedLeadIds.length} leads into ${opsTrack}! Advanced to Step 6.`);
                        setSelectedLeadIds([]);
                        setShowBulkClassifyModal(false);
                        fetchPipelineData();
                      }
                    } catch (err) {
                      toast.error("Failed to bulk allocate");
                    }
                  }}
                  className="flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-primary-foreground shadow-md shadow-primary/20 hover:opacity-90 cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Confirm Allocation ({selectedLeadIds.length} Leads)</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
