"use client";

import { useEffect, useState } from "react";
import {
  X,
  Phone,
  PhoneCall,
  Mail,
  Send,
  Building2,
  Clock,
  CheckCircle2,
  AlertCircle,
  MessageSquare,
  Sparkles,
  User,
  Calendar,
  Layers,
  FileText,
  History,
  Tag,
  Check,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { LoadingScreen } from "@/components/ui/LoadingScreen";

interface LeadDetailModalProps {
  leadId: number | null;
  onClose: () => void;
  onLeadUpdated?: () => void;
}

export function LeadDetailModal({ leadId, onClose, onLeadUpdated }: LeadDetailModalProps) {
  const [data, setData] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<"history" | "remarks" | "surveys" | "audit">("history");
  const [newRemark, setNewRemark] = useState("");
  const [isSavingRemark, setIsSavingRemark] = useState(false);
  const [modalReplyText, setModalReplyText] = useState("");
  const [isSendingReply, setIsSendingReply] = useState(false);

  const fetchDetail = async () => {
    if (!leadId) return;
    setLoading(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/leads/${leadId}`, { credentials: "include" });
      if (res.ok) {
        const json = await res.json();
        setData(json);
      } else {
        toast.error("Failed to load lead details");
      }
    } catch (err) {
      console.error(err);
      toast.error("Network error loading lead details");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (leadId) {
      fetchDetail();
      setActiveTab("history");
      setNewRemark("");
      setModalReplyText("");
    } else {
      setData(null);
    }
  }, [leadId]);

  if (!leadId) return null;

  const handleAddRemark = async () => {
    if (!newRemark.trim() || !leadId) return;
    setIsSavingRemark(true);
    try {
      const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";
      const res = await fetch(`${baseUrl}/leads/${leadId}/remarks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ content: newRemark.trim(), is_flagged: false }),
      });
      if (res.ok) {
        toast.success("Remark recorded successfully!");
        setNewRemark("");
        fetchDetail();
        onLeadUpdated?.();
      } else {
        toast.error("Failed to add remark");
      }
    } catch (err) {
      toast.error("Network error adding remark");
    } finally {
      setIsSavingRemark(false);
    }
  };

  const handleSendEmailReply = async () => {
    if (!modalReplyText.trim() || !leadId) return;
    setIsSendingReply(true);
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
      if (res.ok) {
        toast.success("Email reply dispatched & logged!");
        setModalReplyText("");
        fetchDetail();
        onLeadUpdated?.();
      } else {
        toast.error("Failed to send reply");
      }
    } catch (err) {
      toast.error("Network error sending reply");
    } finally {
      setIsSendingReply(false);
    }
  };

  const formatSeconds = (sec?: number) => {
    if (!sec) return "0s";
    const mins = Math.floor(sec / 60);
    const remainder = sec % 60;
    return mins > 0 ? `${mins}m ${remainder}s` : `${remainder}s`;
  };

  const lead = data?.lead || data;
  const comms = data?.communications || [];
  const remarks = data?.remarks || [];
  const surveys = data?.surveys || [];
  const auditLogs = data?.audit_logs || [];

  const phoneCalls = comms.filter((c: any) => c.channel === "phone");
  const emails = comms.filter((c: any) => c.channel === "email");

  return (
    <div className="fixed inset-0 z-[100] flex items-start sm:items-center justify-center bg-black/60 p-3 pt-20 sm:pt-24 pb-4 backdrop-blur-xs animate-in fade-in-50 duration-200">
      <div className="flex flex-col h-[calc(100vh-6.5rem)] max-h-[860px] w-full max-w-4xl overflow-hidden rounded-3xl neu-flat border border-border/70 bg-card shadow-2xl">
        {/* Modal Top Header */}
        <div className="flex items-start justify-between border-b border-border/50 bg-secondary/30 p-5">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="font-mono text-xs font-bold text-primary neu-inset rounded-lg px-2.5 py-0.5">
                Lead #{lead?.id}
              </span>
              <h3 className="text-lg font-bold text-foreground tracking-tight">
                {lead?.first_name} {lead?.last_name || ""}
              </h3>
              {lead?.designation && (
                <span className="text-xs text-muted-foreground font-medium">
                  • {lead.designation}
                </span>
              )}
              {lead?.category && (
                <span className="neu-inset rounded-full px-2.5 py-0.5 text-[10px] font-bold text-primary">
                  {lead.category}
                </span>
              )}
              <span className="rounded-full px-2.5 py-0.5 text-[10px] font-semibold bg-secondary text-foreground border border-border/50">
                {data?.current_node_name || lead?.current_node_name || "Active Stage"}
              </span>
            </div>

            <div className="flex items-center gap-4 text-xs text-muted-foreground flex-wrap">
              {lead?.organization && (
                <span className="font-medium text-foreground flex items-center gap-1.5">
                  <Building2 className="h-3.5 w-3.5 text-primary" />
                  {lead.organization}
                </span>
              )}
              {lead?.nabl_code && (
                <span className="font-mono font-bold text-foreground">
                  NABL: {lead.nabl_code}
                </span>
              )}
              {lead?.city && (
                <span>
                  {lead.city}, {lead.state || ""}
                </span>
              )}
              {lead?.phone && (
                <span className="font-mono flex items-center gap-1">
                  <Phone className="h-3 w-3 text-primary" />
                  {lead.phone}
                </span>
              )}
              {lead?.email && (
                <span className="font-mono flex items-center gap-1">
                  <Mail className="h-3 w-3 text-primary" />
                  {lead.email}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="neu-press rounded-xl p-2 text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
            title="Close dialog"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Metric Quick Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 border-b border-border/40 bg-card/60 text-xs">
          <div className="neu-inset rounded-2xl p-2.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">Phone Calls Made</span>
            <span className="text-base font-bold font-mono text-foreground mt-0.5 block">{phoneCalls.length} Attempts</span>
          </div>

          <div className="neu-inset rounded-2xl p-2.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">Last Disposition</span>
            <span className="text-base font-bold text-foreground mt-0.5 block truncate">
              {lead?.disposition || phoneCalls[0]?.disposition || "None"}
            </span>
          </div>

          <div className="neu-inset rounded-2xl p-2.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">Telecaller Remarks</span>
            <span className="text-base font-bold font-mono text-foreground mt-0.5 block">{remarks.length} Logged</span>
          </div>

          <div className="neu-inset rounded-2xl p-2.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">Email Communications</span>
            <span className="text-base font-bold font-mono text-foreground mt-0.5 block">{emails.length} Exchanged</span>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-2 px-5 pt-3 border-b border-border/40 bg-secondary/20 text-xs">
          <button
            type="button"
            onClick={() => setActiveTab("history")}
            className={cn(
              "flex items-center gap-1.5 pb-2.5 px-3 font-bold border-b-2 transition-all cursor-pointer",
              activeTab === "history"
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            <PhoneCall className="h-3.5 w-3.5" />
            <span>Call &amp; Email History ({comms.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("remarks")}
            className={cn(
              "flex items-center gap-1.5 pb-2.5 px-3 font-bold border-b-2 transition-all cursor-pointer",
              activeTab === "remarks"
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>Telecaller Remarks ({remarks.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("surveys")}
            className={cn(
              "flex items-center gap-1.5 pb-2.5 px-3 font-bold border-b-2 transition-all cursor-pointer",
              activeTab === "surveys"
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            <FileText className="h-3.5 w-3.5" />
            <span>Survey Screening ({surveys.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("audit")}
            className={cn(
              "flex items-center gap-1.5 pb-2.5 px-3 font-bold border-b-2 transition-all cursor-pointer",
              activeTab === "audit"
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            <History className="h-3.5 w-3.5" />
            <span>Audit Trail ({auditLogs.length})</span>
          </button>
        </div>

        {/* Modal Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 text-xs">
          {loading ? (
            <div className="grid h-48 place-items-center">
              <LoadingScreen label="Loading complete lead profile..." />
            </div>
          ) : (
            <>
              {/* TAB 1: Communications & Call History */}
              {activeTab === "history" && (
                <div className="space-y-5">
                  {/* Phone Call Log Section */}
                  <div>
                    <h4 className="font-bold text-foreground text-xs uppercase tracking-wider mb-3 flex items-center gap-1.5">
                      <PhoneCall className="h-3.5 w-3.5 text-primary" />
                      <span>Phone Outreach Logs &amp; Dispositions</span>
                    </h4>

                    {phoneCalls.length === 0 ? (
                      <div className="neu-inset rounded-2xl p-4 text-center text-muted-foreground">
                        No phone calls have been logged yet for this lead.
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {phoneCalls.map((call: any, idx: number) => (
                          <div
                            key={call.id || idx}
                            className="neu-flat rounded-2xl p-3.5 border border-border/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                          >
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <span className="neu-inset rounded-md px-2 py-0.5 text-[10px] font-bold text-foreground">
                                  Call #{phoneCalls.length - idx}
                                </span>
                                <span className="font-bold text-foreground">
                                  {call.disposition || "Logged Call"}
                                </span>
                                <span className="font-mono text-[10px] text-muted-foreground">
                                  Duration: {formatSeconds(call.duration_seconds)}
                                </span>
                              </div>
                              {call.summary && (
                                <p className="text-muted-foreground text-xs">{call.summary}</p>
                              )}
                              {call.scheduled_callback && (
                                <div className="text-[11px] text-foreground flex items-center gap-1">
                                  <Calendar className="h-3 w-3" />
                                  <span>Callback Scheduled: {new Date(call.scheduled_callback).toLocaleString()}</span>
                                </div>
                              )}
                            </div>

                            <div className="text-right text-[10px] text-muted-foreground shrink-0">
                              <span>By: {call.actor_email || "Telecaller"}</span>
                              <div className="font-mono">
                                {call.created_at ? new Date(call.created_at).toLocaleString() : "Recently"}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Two-Way Email Thread Section */}
                  <div className="pt-3 border-t border-border/40">
                    <h4 className="font-bold text-foreground text-xs uppercase tracking-wider mb-3 flex items-center gap-1.5">
                      <Mail className="h-3.5 w-3.5 text-primary" />
                      <span>Email Exchanges &amp; Inbound Replies</span>
                    </h4>

                    {emails.length === 0 ? (
                      <div className="neu-inset rounded-2xl p-4 text-center text-muted-foreground">
                        No email communications recorded yet.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {emails.map((msg: any, idx: number) => {
                          const isInbound = msg.direction === "inbound";
                          return (
                            <div
                              key={msg.id || idx}
                              className={cn(
                                "rounded-2xl p-4 border space-y-2",
                                isInbound
                                  ? "neu-flat border-primary/30 bg-primary/5"
                                  : "neu-inset border-border/50 bg-secondary/20"
                              )}
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-bold uppercase tracking-wider text-[10px] text-primary">
                                  {isInbound ? "Inbound Reply Received" : "Outbound Email Blast"}
                                </span>
                                <span className="text-[10px] font-mono text-muted-foreground">
                                  {msg.created_at ? new Date(msg.created_at).toLocaleString() : "Recently"}
                                </span>
                              </div>
                              <p className="text-xs text-foreground/90 leading-relaxed whitespace-pre-wrap">
                                {msg.content || msg.summary}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Quick Direct Email Reply */}
                    <div className="mt-4 neu-flat rounded-2xl p-3.5 border border-border/50 space-y-2">
                      <label className="text-[11px] font-bold text-foreground block">
                        Send Direct Follow-Up Email (via events@example.org):
                      </label>
                      <div className="flex gap-2">
                        <textarea
                          rows={2}
                          value={modalReplyText}
                          onChange={(e) => setModalReplyText(e.target.value)}
                          placeholder="Type an instant reply or clarification..."
                          className="neu-inset w-full rounded-xl p-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={isSendingReply || !modalReplyText.trim()}
                          onClick={handleSendEmailReply}
                          className="self-end rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground shadow-md shadow-primary/20 hover:opacity-90 disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
                        >
                          <Send className="h-3.5 w-3.5" />
                          <span>{isSendingReply ? "Sending..." : "Send"}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: Telecaller Remarks */}
              {activeTab === "remarks" && (
                <div className="space-y-4">
                  {/* Add New Remark Box */}
                  <div className="neu-flat rounded-2xl p-4 border border-border/50 space-y-2.5">
                    <label className="font-bold text-foreground text-xs block">
                      Record New Telecaller / Supervisor Remark:
                    </label>
                    <div className="flex gap-2">
                      <textarea
                        rows={2}
                        value={newRemark}
                        onChange={(e) => setNewRemark(e.target.value)}
                        placeholder="e.g., Spoke with lab director; verified willingness to participate in equipment sharing panel..."
                        className="neu-inset w-full rounded-xl p-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={isSavingRemark || !newRemark.trim()}
                        onClick={handleAddRemark}
                        className="self-end rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-primary-foreground shadow-md shadow-primary/20 hover:opacity-90 disabled:opacity-50 cursor-pointer flex items-center gap-1.5 shrink-0"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>{isSavingRemark ? "Saving..." : "Add Remark"}</span>
                      </button>
                    </div>
                  </div>

                  {/* List of Remarks */}
                  <div className="space-y-2.5">
                    {remarks.length === 0 ? (
                      <div className="neu-inset rounded-2xl p-4 text-center text-muted-foreground">
                        No remarks recorded yet for this lead.
                      </div>
                    ) : (
                      remarks.map((r: any, idx: number) => (
                        <div
                          key={r.id || idx}
                          className="neu-flat rounded-2xl p-3.5 border border-border/50 space-y-1.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-foreground">
                              {r.author_name || r.author_email || "Telecaller"}
                              {r.author_role && (
                                <span className="ml-1.5 font-normal text-muted-foreground">({r.author_role})</span>
                              )}
                            </span>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              {r.created_at ? new Date(r.created_at).toLocaleString() : "Recently"}
                            </span>
                          </div>
                          <p className="text-xs text-foreground/90 whitespace-pre-wrap leading-relaxed">
                            {r.content}
                          </p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* TAB 3: Survey Screening */}
              {activeTab === "surveys" && (
                <div className="space-y-4">
                  {surveys.length === 0 ? (
                    <div className="neu-inset rounded-2xl p-6 text-center text-muted-foreground space-y-2">
                      <p className="font-semibold text-foreground">No Survey Responses Recorded</p>
                      <p className="text-xs">
                        This lead has not completed Survey 1 screening yet. Conduct a phone call or dispatch survey invitation link.
                      </p>
                    </div>
                  ) : (
                    surveys.map((s: any, idx: number) => (
                      <div key={s.id || idx} className="neu-flat rounded-2xl p-4 border border-border/50 space-y-3">
                        <div className="flex items-center justify-between border-b border-border/40 pb-2.5">
                          <div className="flex items-center gap-2">
                            <span className="neu-inset font-bold text-primary rounded-md px-2 py-0.5 text-[10px] uppercase">
                              {s.title || (s.survey_type === "survey_2" ? "Survey 2" : "Survey")}
                            </span>
                            {s.conducted_by && (
                              <span className="text-[10px] text-muted-foreground">Filled by {s.conducted_by}</span>
                            )}
                          </div>
                          <span className="text-[10px] font-mono text-muted-foreground">
                            {s.created_at ? new Date(s.created_at).toLocaleString() : "Recently"}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                          {(s.items && s.items.length
                            ? s.items
                            : Object.entries(s.answers?.answers || s.answers || {})
                                .filter(([k, v]: [string, any]) => !["form_id", "title", "answers", "items"].includes(k) && (typeof v !== "object" || v == null || Array.isArray(v)))
                                .map(([k, v]: [string, any]) => ({ label: k.replace(/_/g, " "), value: Array.isArray(v) ? v.join(", ") : v }))
                          ).map((item: { label: string; value: any }, itemIndex: number) => (
                            <div key={`${item.label}-${itemIndex}`} className="neu-inset rounded-xl p-2.5">
                              <span className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider block">
                                {item.label}
                              </span>
                              <span className="font-medium text-foreground mt-0.5 block">
                                {item.value === "" || item.value == null ? "—" : String(item.value)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* TAB 4: Audit Trail */}
              {activeTab === "audit" && (
                <div className="space-y-2">
                  {auditLogs.length === 0 ? (
                    <div className="neu-inset rounded-2xl p-4 text-center text-muted-foreground">
                      No audit history recorded.
                    </div>
                  ) : (
                    auditLogs.map((log: any, idx: number) => (
                      <div
                        key={log.id || idx}
                        className="neu-flat rounded-xl p-3 border border-border/40 flex items-center justify-between text-xs"
                      >
                        <div className="space-y-0.5">
                          <span className="font-bold text-foreground">{log.action || "State Update"}</span>
                          <div className="text-[10px] text-muted-foreground">
                            From: <code className="font-mono text-foreground">{log.from_state || "none"}</code> &rarr; To:{" "}
                            <code className="font-mono text-primary">{log.to_state || "none"}</code>
                          </div>
                        </div>
                        <div className="text-right text-[10px] text-muted-foreground">
                          <div>By: {log.actor_email}</div>
                          <div className="font-mono">{log.created_at ? new Date(log.created_at).toLocaleString() : ""}</div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Modal Bottom Footer */}
        <div className="flex items-center justify-between border-t border-border/50 bg-secondary/30 p-4">
          <div className="text-xs text-muted-foreground">
            Lead Status: <strong className="text-foreground">{lead?.node_status || "In Funnel"}</strong>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="neu-press rounded-xl border border-border px-5 py-2 text-xs font-semibold text-foreground hover:bg-secondary cursor-pointer"
          >
            Close Details
          </button>
        </div>
      </div>
    </div>
  );
}
