"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Download, UploadCloud, CheckCircle2, AlertCircle } from "lucide-react";
import { getApiUrl } from "@/lib/utils";

interface ParsedRow {
  row_num: number;
  title: string;
  description: string;
  assignee_email: string;
  parent_title: string;
  status: string;
  estimated_hours: number;
  is_valid: boolean;
  error_msg: string | null;
}

interface ImportResult {
  status: string;
  created: number;
  errors: { row: number; message: string }[];
  parsed_rows?: ParsedRow[];
}

export function TaskExcelImport({ projectId }: { projectId?: string | number }) {
  const [busy, setBusy] = useState(false);
  const [fileToImport, setFileToImport] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [imported, setImported] = useState<ImportResult | null>(null);

  const downloadTemplate = async () => {
    // If no project selected, hit a global template or just dummy project 0
    const target = projectId || "0";
    const res = await fetch(getApiUrl(`/api/projects/${target}/tasks/import-template.xlsx`), { credentials: "include" });
    if (!res.ok) {
      toast.error("Could not download template");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "task-import-template.xlsx";
    a.click();
    URL.revokeObjectURL(url);
  };

  const onFileSelect = async (file: File | undefined) => {
    if (!file) return;
    if (!projectId) {
      toast.error("Please select a project first.");
      return;
    }
    setFileToImport(file);
    setBusy(true);
    setPreview(null);
    setImported(null);
    
    try {
      const body = new FormData();
      body.append("file", file);
      // Dry run first
      const res = await fetch(getApiUrl(`/api/projects/${projectId}/tasks/import-xlsx?dry_run=true`), {
        method: "POST",
        credentials: "include",
        body,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.detail || "Preview failed");
        setFileToImport(null);
        return;
      }
      setPreview(data);
    } finally {
      setBusy(false);
    }
  };

  const confirmImport = async () => {
    if (!fileToImport || !projectId) return;
    setBusy(true);
    
    try {
      const body = new FormData();
      body.append("file", fileToImport);
      const res = await fetch(getApiUrl(`/api/projects/${projectId}/tasks/import-xlsx`), {
        method: "POST",
        credentials: "include",
        body,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.detail || "Import failed");
        return;
      }
      setImported(data);
      setPreview(null);
      setFileToImport(null);
      toast.success(`Imported ${data.created || 0} tasks`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display text-xl font-bold">Import tasks via Excel</h2>
        <p className="text-sm text-muted-foreground mt-1">
          Upload an Excel sheet to bulk create tasks. First, download the template, fill it out, and upload it for a dry-run preview before committing.
        </p>
      </div>
      
      <div className="flex flex-wrap items-center gap-3">
        <button 
          type="button" 
          onClick={downloadTemplate} 
          className="neu-press inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold"
        >
          <Download className="h-4 w-4" />
          Download Template
        </button>
        
        <label className="neu-raised inline-flex cursor-pointer items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-primary-foreground transition-all hover:opacity-90" style={{ background: "var(--gradient-rust)" }}>
          <UploadCloud className="h-4 w-4" />
          {busy && !preview ? "Analyzing..." : "Upload .xlsx for Preview"}
          <input
            type="file"
            accept=".xlsx"
            className="hidden"
            disabled={busy || !projectId}
            onChange={(e) => {
              onFileSelect(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
      </div>

      {/* Preview Table */}
      {preview && preview.parsed_rows && (
        <div className="neu-raised rounded-3xl p-5 border border-border/40 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold flex items-center gap-2">
                Import Preview
              </h3>
              <p className="text-xs text-muted-foreground">
                Found {preview.parsed_rows.length} rows. {preview.errors.length > 0 ? <span className="text-destructive font-semibold">{preview.errors.length} errors found.</span> : <span className="text-success font-semibold">All rows valid!</span>}
              </p>
            </div>
            
            <button
              onClick={confirmImport}
              disabled={busy}
              className="neu-raised bg-success text-success-foreground px-5 py-2 rounded-xl text-sm font-bold flex items-center gap-2 hover:opacity-90"
            >
              <CheckCircle2 className="h-4 w-4" />
              {busy ? "Importing..." : "Confirm & Import Valid Rows"}
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-secondary/50 text-muted-foreground">
                <tr>
                  <th className="p-3 font-semibold rounded-l-xl">Row</th>
                  <th className="p-3 font-semibold">Title</th>
                  <th className="p-3 font-semibold">Assignee</th>
                  <th className="p-3 font-semibold">Parent</th>
                  <th className="p-3 font-semibold rounded-r-xl">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40">
                {preview.parsed_rows.map((r, i) => (
                  <tr key={i} className={!r.is_valid ? "bg-destructive/5" : ""}>
                    <td className="p-3 text-muted-foreground">{r.row_num}</td>
                    <td className="p-3 font-medium">{r.title || "-"}</td>
                    <td className="p-3 text-muted-foreground">{r.assignee_email || "-"}</td>
                    <td className="p-3 text-muted-foreground">{r.parent_title || "-"}</td>
                    <td className="p-3">
                      {r.is_valid ? (
                        <span className="inline-flex items-center gap-1 text-success text-xs font-semibold">
                          <CheckCircle2 className="h-3 w-3" /> Valid
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-destructive text-xs font-semibold" title={r.error_msg || ""}>
                          <AlertCircle className="h-3 w-3" /> Error
                        </span>
                      )}
                      {!r.is_valid && (
                        <div className="text-[10px] text-destructive mt-0.5 max-w-[200px] truncate">
                          {r.error_msg}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Success View */}
      {imported && (
        <div className="neu-inset rounded-2xl p-5 border border-success/30 bg-success/5">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-full bg-success/20 flex items-center justify-center text-success">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <div>
              <p className="font-bold text-success">Import Complete!</p>
              <p className="text-sm text-muted-foreground">{imported.created} tasks successfully created in the project.</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
