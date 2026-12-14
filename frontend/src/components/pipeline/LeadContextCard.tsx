"use client";

import { useState } from "react";
import {
  User,
  Building2,
  Phone,
  Mail,
  MapPin,
  Award,
  Copy,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  MessageSquare,
  History,
  PhoneCall,
  PhoneOff,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface RemarkItem {
  id: number;
  author: string;
  content: string;
  flagged?: boolean;
}

interface LeadContextCardProps {
  lead: {
    id: number;
    first_name: string;
    last_name?: string;
    email?: string;
    phone?: string;
    organization?: string;
    designation?: string;
    nabl_code?: string;
    city?: string;
    state?: string;
    source?: string;
    current_node_name?: string;
    category?: string;
    call_count?: number;
    disposition?: string;
    last_call_at?: string;
    remarks?: RemarkItem[];
    shared_phone?: { id: number; name: string; email?: string; organization?: string }[];
  };
  currentIndex: number;
  totalLeads: number;
  onPrevLead: () => void;
  onNextLead: () => void;
  onOpenLeadDetail?: (leadId: number) => void;
  isCallInProgress?: boolean;
  onConnect?: () => void;
  onDisconnect?: () => void;
  onDump?: (leadIds: number[], reason: string) => void;
}

export function LeadContextCard({
  lead,
  currentIndex,
  totalLeads,
  onPrevLead,
  onNextLead,
  onOpenLeadDetail,
  isCallInProgress = false,
  onConnect,
  onDisconnect,
  onDump,
}: LeadContextCardProps) {
  const [copied, setCopied] = useState(false);

  const copyPhone = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (lead.phone) {
      navigator.clipboard.writeText(lead.phone);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const fullName = `${lead.first_name || ""} ${lead.last_name || ""}`.trim();

  return (
    <div className="flex h-full flex-col rounded-2xl neu-flat border border-border/60 bg-card p-4 shadow-sm">
      {/* Top Queue Bar */}
      <div className="flex items-center justify-between border-b border-border/40 pb-3">
        <div className="flex items-center gap-2">
          <span className="neu-inset grid h-7 w-7 place-items-center rounded-lg text-xs font-bold text-primary font-mono">
            #{lead.id}
          </span>
          <span className="text-xs font-medium text-muted-foreground">
            Queue: <strong className="text-foreground">{currentIndex + 1}</strong> of{" "}
            <strong className="text-foreground">{totalLeads}</strong>
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={currentIndex === 0}
            onClick={onPrevLead}
            className="neu-press grid h-7 w-7 place-items-center rounded-lg border border-border/40 text-muted-foreground hover:text-foreground disabled:opacity-30 cursor-pointer transition-all"
            title="Previous lead"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={currentIndex >= totalLeads - 1}
            onClick={onNextLead}
            className="neu-press grid h-7 w-7 place-items-center rounded-lg border border-border/40 text-muted-foreground hover:text-foreground disabled:opacity-30 cursor-pointer transition-all"
            title="Next lead"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div className="mt-3 flex-1 overflow-y-auto space-y-3.5 pr-1 text-xs">
        {/* Clickable Profile Identity Card */}
        <div
          onClick={() => onOpenLeadDetail?.(lead.id)}
          className="neu-inset rounded-2xl p-3.5 space-y-2.5 transition-all cursor-pointer hover:border-primary/40 group"
          title="Click to view full 360-degree profile, call records & conversation history"
        >
          <div className="flex items-start justify-between">
            <div>
              <div className="flex items-center gap-1.5">
                <h2 className="text-sm font-bold text-foreground tracking-tight group-hover:text-primary transition-colors">
                  {fullName || "Unnamed Lead"}
                </h2>
                <ExternalLink className="h-3 w-3 text-muted-foreground group-hover:text-primary opacity-70" />
              </div>
              <p className="text-[11px] text-muted-foreground font-medium">
                {lead.designation || "Scientist / Representative"}
              </p>
            </div>

            {lead.category && (
              <span className="neu-raised rounded-full px-2 py-0.5 text-[9px] font-bold text-primary">
                {lead.category}
              </span>
            )}
          </div>

          <div className="space-y-1.5 border-t border-border/30 pt-2 text-[11px]">
            <div className="flex items-center gap-1.5 font-medium text-foreground">
              <Building2 className="h-3.5 w-3.5 text-primary shrink-0" />
              <span className="truncate">{lead.organization || "Independent Institution"}</span>
            </div>

            {lead.nabl_code && (
              <div className="flex items-center gap-1.5 text-foreground font-bold">
                <Award className="h-3.5 w-3.5 shrink-0" />
                <span>NABL Code: {lead.nabl_code}</span>
              </div>
            )}

            {(lead.city || lead.state) && (
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <MapPin className="h-3.5 w-3.5 text-primary shrink-0" />
                <span>{[lead.city, lead.state].filter(Boolean).join(", ")}</span>
              </div>
            )}
          </div>

          <div className="pt-1">
            <span className="text-[10px] font-bold text-primary group-hover:underline flex items-center gap-1">
              <span>View Full 360° Profile &amp; History &rarr;</span>
            </span>
          </div>
        </div>

        {/* Contact Numbers & Quick Copy */}
        <div className="neu-flat rounded-2xl p-3 border border-border/50 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Phone Number:
            </span>
            {lead.phone && (
              <button
                type="button"
                onClick={copyPhone}
                className="flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary/10 cursor-pointer transition-colors"
              >
                {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                <span>{copied ? "Copied" : "Copy"}</span>
              </button>
            )}
          </div>

          {(lead.shared_phone || []).length > 0 && (
            <div className="rounded-xl border border-border bg-secondary/40 p-2">
              <p className="text-[10px] font-bold text-foreground">Also on this number</p>
              <ul className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
                {lead.shared_phone?.map((person) => (
                  <li key={person.id}>{person.name} · {person.organization || person.email || "No organisation"}</li>
                ))}
              </ul>
              <p className="mt-1 text-[10px] text-muted-foreground">If they pick up, you can ask about these people too.</p>
            </div>
          )}
          {onDump && (
            <div className="flex flex-wrap gap-1">
              <button type="button" onClick={() => onDump([lead.id], "Number not working")} className="rounded-lg border border-border px-2 py-1 text-[10px] font-semibold">Number not working</button>
              <button type="button" onClick={() => onDump([lead.id], "Email not working")} className="rounded-lg border border-border px-2 py-1 text-[10px] font-semibold">Email not working</button>
              {(lead.shared_phone || []).length > 0 && (
                <button
                  type="button"
                  onClick={() => onDump([lead.id, ...(lead.shared_phone || []).map((person) => person.id)], "Number not working")}
                  className="rounded-lg border border-border px-2 py-1 text-[10px] font-semibold"
                >
                  Dump everyone on this number
                </button>
              )}
            </div>
          )}

          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-bold text-foreground">
              {lead.phone || "No phone registered"}
            </span>
            {lead.phone && (
              <a
                href={`tel:${lead.phone}`}
                className="text-[11px] font-semibold text-primary"
              >
                Dial
              </a>
            )}
          </div>

          {lead.email && (
            <div className="border-t border-border/30 pt-1.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Mail className="h-3 w-3 text-primary shrink-0" />
              <span className="truncate font-mono">{lead.email}</span>
            </div>
          )}
        </div>

        {/* Previous Calling Stats */}
        <div className="grid grid-cols-2 gap-2">
          <div className="neu-inset rounded-xl p-2.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
              Call Attempts
            </span>
            <span className="font-mono text-sm font-bold text-foreground mt-0.5 block">
              {lead.call_count || 0} times
            </span>
          </div>

          <div className="neu-inset rounded-xl p-2.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground block">
              Last Outcome
            </span>
            <span className="text-xs font-semibold text-foreground mt-0.5 block truncate">
              {lead.disposition || "Uncontacted"}
            </span>
          </div>
        </div>

        {/* Previous Remarks Section */}
        <div className="neu-flat rounded-2xl p-3 border border-border/50 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
              <MessageSquare className="h-3 w-3 text-primary" />
              <span>Caller Remarks:</span>
            </span>
            <span className="text-[10px] text-muted-foreground font-mono">
              {(lead.remarks || []).length}
            </span>
          </div>

          {(!lead.remarks || lead.remarks.length === 0) ? (
            <p className="text-[11px] text-muted-foreground italic">
              No remarks recorded yet. Add one in the disposition bar or profile modal.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-28 overflow-y-auto">
              {lead.remarks.map((r, i) => (
                <div key={i} className="neu-inset rounded-xl p-2 text-[11px]">
                  <div className="font-bold text-foreground text-[10px]">{r.author || "Telecaller"}:</div>
                  <p className="text-foreground/90">{r.content}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
