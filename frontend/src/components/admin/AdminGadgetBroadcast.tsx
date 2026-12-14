"use client";

import { useState, useEffect, useRef } from "react";
import { toast } from "sonner";
import { 
  Monitor, Image as ImageIcon, Upload, Type, Trash2, Radio, Activity, 
  Sparkles, Check, X, Edit3, Eye, Clock, CheckCircle2, XCircle, 
  PauseCircle, PlayCircle, ShieldCheck, AlertCircle, RefreshCw, Zap 
} from "lucide-react";
import ReactCrop, { Crop, PixelCrop, centerCrop, makeAspectCrop } from 'react-image-crop';
import 'react-image-crop/dist/ReactCrop.css';

const API = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";

const TEMPLATES = [
  { id: "gradient-rust", name: "Titanium Amber", classes: "from-orange-500 via-amber-500 to-red-600", color: "#F05A24" },
  { id: "gradient-ocean", name: "Quantum Cobalt", classes: "from-blue-600 via-cyan-500 to-teal-400", color: "#00B4D8" },
  { id: "gradient-emerald", name: "Matrix Emerald", classes: "from-emerald-500 via-teal-500 to-green-600", color: "#10B981" },
  { id: "gradient-alert", name: "Critical Alert", classes: "from-red-600 via-rose-600 to-red-900", color: "#EF4444" },
  { id: "solar-flare", name: "Solar Plasma", classes: "from-amber-400 via-orange-500 to-yellow-500", color: "#F59E0B" },
  { id: "cyber-violet", name: "Cyber Violet", classes: "from-purple-600 via-fuchsia-500 to-indigo-600", color: "#D946EF" },
  { id: "gradient-minimal", name: "Platinum Chrome", classes: "from-slate-200 via-slate-400 to-slate-700", color: "#E2E8F0" },
  { id: "stealth-matte", name: "Stealth Graphite", classes: "from-zinc-700 via-zinc-800 to-black", color: "#71717A" },
];

const EFFECTS = [
  { id: "carrier-pulse", name: "Carrier Wave", desc: "Oscilloscope ECG pulse", icon: Activity },
  { id: "radar-sweep", name: "Radar Scanner", desc: "Telemetry sonar sweep", icon: Radio },
  { id: "digital-matrix", name: "Telemetry Bars", desc: "Data stream analyzer", icon: Zap },
  { id: "glitch-scan", name: "Quantum Glitch", desc: "Holo pulse scanlines", icon: Sparkles },
];

export function AdminGadgetBroadcast({ onRefresh }: { onRefresh: () => void }) {
  const [activeTab, setActiveTab] = useState<"compose" | "manage">("compose");
  
  // Compose Mode State
  const [mode, setMode] = useState<"text" | "image">("text");
  const [content, setContent] = useState("");
  const [selectedTemplate, setSelectedTemplate] = useState("gradient-rust");
  const [selectedEffect, setSelectedEffect] = useState("carrier-pulse");
  const [immediateApproval, setImmediateApproval] = useState(true);

  // Image Mode State
  const [imgSrc, setImgSrc] = useState("");
  const imgRef = useRef<HTMLImageElement>(null);
  const [crop, setCrop] = useState<Crop>();
  const [completedCrop, setCompletedCrop] = useState<PixelCrop>();

  // Management State
  const [allAnnouncements, setAllAnnouncements] = useState<any[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "approved" | "inactive">("all");
  
  // Edit Modal State
  const [editingItem, setEditingItem] = useState<any | null>(null);
  const [editContent, setEditContent] = useState("");
  const [editStyle, setEditStyle] = useState("gradient-rust");
  const [editEffect, setEditEffect] = useState("carrier-pulse");
  const [editStatus, setEditStatus] = useState("approved");
  const [editIsActive, setEditIsActive] = useState(true);

  // Fetch all announcements for admin management
  const fetchAllAnnouncements = async () => {
    setLoadingHistory(true);
    try {
      const res = await fetch(`${API}/admin/announcements`, { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        setAllAnnouncements(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    fetchAllAnnouncements();
  }, []);

  const handleSelectFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const reader = new FileReader();
      reader.addEventListener("load", () => setImgSrc(reader.result?.toString() || ""));
      reader.readAsDataURL(e.target.files[0]);
    }
  };

  const onImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const { width, height } = e.currentTarget;
    const crop = centerCrop(
      makeAspectCrop({ unit: '%', width: 90 }, 21 / 9, width, height),
      width,
      height
    );
    setCrop(crop);
  };

  const getCroppedImg = async (image: HTMLImageElement, crop: PixelCrop): Promise<string> => {
    const canvas = document.createElement("canvas");
    const scaleX = image.naturalWidth / image.width;
    const scaleY = image.naturalHeight / image.height;
    
    const pixelWidth = Math.max(1, Math.floor(crop.width * scaleX));
    const pixelHeight = Math.max(1, Math.floor(crop.height * scaleY));
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No 2d context");

    ctx.drawImage(
      image,
      crop.x * scaleX,
      crop.y * scaleY,
      crop.width * scaleX,
      crop.height * scaleY,
      0,
      0,
      pixelWidth,
      pixelHeight
    );

    return canvas.toDataURL("image/jpeg", 0.9);
  };

  const handleTransmitText = async () => {
    if (!content.trim()) {
      toast.error("Please enter a broadcast message");
      return;
    }
    const combinedStyle = `${selectedTemplate}:${selectedEffect}`;
    await postBroadcast({ 
      content, 
      style: combinedStyle, 
      image_data: null,
      status: immediateApproval ? "approved" : "pending"
    });
  };

  const handleTransmitImage = async () => {
    if (!imgSrc || !completedCrop || !imgRef.current) {
      toast.error("Please crop the image first");
      return;
    }
    
    try {
      const base64Image = await getCroppedImg(imgRef.current, completedCrop);
      await postBroadcast({ 
        content: "IMAGE_BROADCAST", 
        style: "image", 
        image_data: base64Image,
        status: immediateApproval ? "approved" : "pending"
      });
    } catch (e) {
      console.error(e);
      toast.error("Failed to process image");
    }
  };

  const postBroadcast = async (payload: any) => {
    try {
      const res = await fetch(`${API}/announcements`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.requires_approval) {
          toast.success("Broadcast submitted and queued for Admin Approval!");
        } else {
          toast.success("Broadcast successfully transmitted to Dashboard Console!");
        }
        setContent("");
        setImgSrc("");
        fetchAllAnnouncements();
        onRefresh();
      } else {
        toast.error("Failed to transmit broadcast");
      }
    } catch (err) {
      toast.error("Network error");
    }
  };

  // Quick Action: Approve / Reject
  const handleUpdateStatus = async (id: number, newStatus: "approved" | "rejected") => {
    try {
      const res = await fetch(`${API}/admin/announcements/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status: newStatus }),
      });
      if (res.ok) {
        toast.success(newStatus === "approved" ? "Broadcast approved and published live!" : "Broadcast rejected");
        fetchAllAnnouncements();
        onRefresh();
      } else {
        toast.error("Failed to update broadcast status");
      }
    } catch (err) {
      toast.error("Network error");
    }
  };

  // Quick Action: Toggle Active / Inactive
  const handleToggleActive = async (id: number, currentActive: boolean) => {
    try {
      const res = await fetch(`${API}/admin/announcements/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ is_active: !currentActive }),
      });
      if (res.ok) {
        toast.success(!currentActive ? "Broadcast activated on dashboard" : "Broadcast paused");
        fetchAllAnnouncements();
        onRefresh();
      } else {
        toast.error("Failed to toggle status");
      }
    } catch (err) {
      toast.error("Network error");
    }
  };

  // Quick Action: Delete
  const handleDelete = async (id: number) => {
    if (!window.confirm("Are you sure you want to permanently delete this broadcast?")) return;
    try {
      const res = await fetch(`${API}/admin/announcements/${id}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (res.ok) {
        toast.success("Broadcast permanently deleted");
        fetchAllAnnouncements();
        onRefresh();
      } else {
        toast.error("Failed to delete broadcast");
      }
    } catch (err) {
      toast.error("Network error");
    }
  };

  // Edit Modal Opening
  const openEditModal = (item: any) => {
    setEditingItem(item);
    setEditContent(item.content);
    const [t, e] = (item.style || "gradient-rust:carrier-pulse").split(":");
    setEditStyle(t || "gradient-rust");
    setEditEffect(e || "carrier-pulse");
    setEditStatus(item.status || "approved");
    setEditIsActive(item.is_active ?? true);
  };

  // Save Edit
  const handleSaveEdit = async () => {
    if (!editingItem) return;
    try {
      const combinedStyle = `${editStyle}:${editEffect}`;
      const res = await fetch(`${API}/admin/announcements/${editingItem.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          content: editContent,
          style: combinedStyle,
          status: editStatus,
          is_active: editIsActive,
        }),
      });
      if (res.ok) {
        toast.success("Broadcast updated successfully!");
        setEditingItem(null);
        fetchAllAnnouncements();
        onRefresh();
      } else {
        toast.error("Failed to update broadcast");
      }
    } catch (err) {
      toast.error("Network error");
    }
  };

  // Filtering
  const pendingCount = allAnnouncements.filter(a => a.status === "pending").length;
  const filteredAnnouncements = allAnnouncements.filter(a => {
    if (statusFilter === "pending") return a.status === "pending";
    if (statusFilter === "approved") return a.status === "approved" && a.is_active;
    if (statusFilter === "inactive") return !a.is_active || a.status === "rejected";
    return true;
  });

  return (
    <div className="bg-card rounded-2xl border shadow-sm p-6 sm:p-8 max-w-5xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6 pb-6 border-b border-border">
        <div className="flex items-center gap-3.5">
          <div className="w-10 h-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center text-primary">
            <Monitor className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-xl font-bold tracking-tight">Broadcast Console Control Hub</h2>
            <p className="text-muted-foreground text-xs sm:text-sm">Manage transmissions, approvals, and visual themes for the 3D dashboard gadget.</p>
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="flex gap-2 bg-secondary/60 p-1.5 rounded-xl border border-border/50 self-start sm:self-auto">
          <button
            onClick={() => setActiveTab("compose")}
            className={`px-4 py-2 flex items-center gap-2 rounded-lg font-semibold text-xs sm:text-sm transition-all ${activeTab === "compose" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"}`}
          >
            <Type className="w-4 h-4" /> Send Broadcast
          </button>
          <button
            onClick={() => {
              setActiveTab("manage");
              fetchAllAnnouncements();
            }}
            className={`px-4 py-2 flex items-center gap-2 rounded-lg font-semibold text-xs sm:text-sm transition-all ${activeTab === "manage" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"}`}
          >
            <ShieldCheck className="w-4 h-4" /> Manage Broadcasts
            {pendingCount > 0 && (
              <span className="w-5 h-5 rounded-full bg-amber-500 text-white text-[10px] font-black flex items-center justify-center shadow-sm">
                {pendingCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* TAB 1: COMPOSE & TRANSMIT                                                 */}
      {/* ========================================================================= */}
      {activeTab === "compose" && (
        <div className="space-y-6">
          {/* Mode Switcher */}
          <div className="flex gap-2 bg-secondary/50 p-1 rounded-xl w-fit border border-border/50">
            <button
              onClick={() => setMode("text")}
              className={`px-3.5 py-1.5 flex items-center gap-2 rounded-lg font-semibold text-xs sm:text-sm transition-all ${mode === "text" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              <Type className="w-4 h-4" /> 3D Text Message
            </button>
            <button
              onClick={() => setMode("image")}
              className={`px-3.5 py-1.5 flex items-center gap-2 rounded-lg font-semibold text-xs sm:text-sm transition-all ${mode === "image" ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              <ImageIcon className="w-4 h-4" /> Recessed Image
            </button>
          </div>

          {mode === "text" && (
            <div className="space-y-6 animate-fade-in">
              <div>
                <label className="block text-sm font-semibold mb-2">Broadcast Message Content</label>
                <textarea
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Type broadcast message (e.g. Lab Safety Inspection Completed — Systems Operational)..."
                  maxLength={150}
                  className="w-full h-28 bg-secondary/40 border border-border rounded-xl p-4 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-primary/50 resize-none transition-all"
                />
                <div className="flex justify-between items-center mt-1.5 text-xs text-muted-foreground">
                  <span>Concise message displayed in 3D typography on all user dashboard consoles.</span>
                  <span>{content.length}/150</span>
                </div>
              </div>

              {/* 8 Visual Templates Palette */}
              <div>
                <label className="block text-sm font-semibold mb-3">Color & Material Theme</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {TEMPLATES.map(t => (
                    <button
                      key={t.id}
                      onClick={() => setSelectedTemplate(t.id)}
                      className={`flex flex-col items-start p-3 rounded-xl border-2 text-left transition-all ${selectedTemplate === t.id ? "border-primary bg-primary/5 shadow-sm scale-[1.02]" : "border-border/60 hover:bg-secondary/50"}`}
                    >
                      <div className={`w-full h-7 rounded-lg bg-gradient-to-r ${t.classes} shadow-inner mb-2`} />
                      <span className="text-xs font-bold">{t.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* 4 Dynamic Effects */}
              <div>
                <label className="block text-sm font-semibold mb-3">Dynamic Screen Effect</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                  {EFFECTS.map(e => {
                    const Icon = e.icon;
                    return (
                      <button
                        key={e.id}
                        onClick={() => setSelectedEffect(e.id)}
                        className={`flex items-start gap-3 p-3 rounded-xl border-2 text-left transition-all ${selectedEffect === e.id ? "border-primary bg-primary/5 shadow-sm" : "border-border/60 hover:bg-secondary/50"}`}
                      >
                        <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${selectedEffect === e.id ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"}`}>
                          <Icon className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="text-xs font-bold leading-tight">{e.name}</div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">{e.desc}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Live Preview */}
              <div>
                <label className="block text-xs font-bold text-muted-foreground uppercase tracking-wider mb-2">Live 3D Console Preview</label>
                <div className="relative w-full h-32 rounded-2xl bg-[#14161A] border-2 border-[#2A2D33] p-4 flex flex-col items-center justify-center text-center overflow-hidden shadow-inner">
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#F05A24] animate-pulse" />
                    <span className="text-[10px] font-bold tracking-[0.25em] text-[#F05A24] uppercase">LIVE PREVIEW</span>
                  </div>
                  <p className="text-lg font-black tracking-tight text-[#F2F3F5] max-w-md line-clamp-1" style={{ textShadow: "0 1px 0 #fff, 0 2px 4px rgba(0,0,0,0.8)" }}>
                    {content || "Preview Broadcast Message"}
                  </p>
                  <div className="text-[10px] font-bold text-[#8C919E] tracking-[0.2em] uppercase mt-1.5">
                    Your Display Name
                  </div>
                </div>
              </div>

              {/* Options & Transmit */}
              <div className="pt-4 border-t border-border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <label className="flex items-center gap-2.5 cursor-pointer text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={immediateApproval}
                    onChange={(e) => setImmediateApproval(e.target.checked)}
                    className="w-4 h-4 rounded text-primary focus:ring-primary/50"
                  />
                  <span>Approve & Publish Immediately (Live on Dashboard)</span>
                </label>

                <button
                  onClick={handleTransmitText}
                  className="bg-primary text-primary-foreground px-6 py-2.5 rounded-xl font-bold flex items-center gap-2 hover:opacity-90 transition-all shadow-md active:scale-95"
                >
                  <Monitor className="w-4 h-4" /> {immediateApproval ? "Transmit Live Broadcast" : "Submit for Approval"}
                </button>
              </div>
            </div>
          )}

          {mode === "image" && (
            <div className="space-y-6 animate-fade-in">
              {!imgSrc ? (
                <div className="border-2 border-dashed border-border rounded-2xl p-10 flex flex-col items-center justify-center text-center bg-secondary/20">
                  <Upload className="w-10 h-10 text-muted-foreground mb-3" />
                  <h3 className="font-semibold text-base">Upload Display Visual</h3>
                  <p className="text-muted-foreground text-xs sm:text-sm mt-1 mb-5 max-w-sm">Image will be optically set back into the dark charcoal 3D glass screen.</p>
                  
                  <label className="bg-primary text-primary-foreground px-5 py-2.5 rounded-xl font-bold cursor-pointer hover:opacity-90 transition-opacity shadow-md text-sm">
                    Select Image File
                    <input type="file" accept="image/*" className="hidden" onChange={handleSelectFile} />
                  </label>
                </div>
              ) : (
                <div className="space-y-6">
                  <div className="flex justify-between items-center">
                    <p className="text-xs sm:text-sm font-medium">Crop visual to 21:9 screen proportions:</p>
                    <button onClick={() => setImgSrc("")} className="text-xs text-destructive font-semibold hover:underline flex items-center gap-1">
                      <Trash2 className="w-3.5 h-3.5" /> Reset Image
                    </button>
                  </div>
                  
                  <div className="bg-black/5 p-4 rounded-xl border overflow-hidden flex justify-center">
                    <ReactCrop
                      crop={crop}
                      onChange={(_, percentCrop) => setCrop(percentCrop)}
                      onComplete={(c) => setCompletedCrop(c)}
                      aspect={21 / 9}
                      className="max-h-[400px]"
                    >
                      <img
                        ref={imgRef}
                        alt="Upload"
                        src={imgSrc}
                        onLoad={onImageLoad}
                        className="max-w-full max-h-[400px]"
                      />
                    </ReactCrop>
                  </div>

                  <div className="pt-4 border-t border-border flex justify-between items-center">
                    <label className="flex items-center gap-2 cursor-pointer text-sm font-medium">
                      <input
                        type="checkbox"
                        checked={immediateApproval}
                        onChange={(e) => setImmediateApproval(e.target.checked)}
                        className="w-4 h-4 rounded text-primary focus:ring-primary/50"
                      />
                      <span>Publish Live Immediately</span>
                    </label>

                    <button
                      onClick={handleTransmitImage}
                      className="bg-primary text-primary-foreground px-6 py-2.5 rounded-xl font-bold flex items-center gap-2 hover:opacity-90 transition-all shadow-md active:scale-95 text-sm"
                    >
                      <Monitor className="w-4 h-4" /> Transmit Cropped Visual
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: MANAGE & APPROVE BROADCASTS                                        */}
      {/* ========================================================================= */}
      {activeTab === "manage" && (
        <div className="space-y-6 animate-fade-in">
          {/* Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border">
            <div className="flex gap-2">
              <button
                onClick={() => setStatusFilter("all")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${statusFilter === "all" ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground hover:text-foreground"}`}
              >
                All ({allAnnouncements.length})
              </button>
              <button
                onClick={() => setStatusFilter("pending")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all ${statusFilter === "pending" ? "bg-amber-500 text-white" : "bg-secondary text-muted-foreground hover:text-foreground"}`}
              >
                Pending Approval ({pendingCount})
              </button>
              <button
                onClick={() => setStatusFilter("approved")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${statusFilter === "approved" ? "bg-emerald-600 text-white" : "bg-secondary text-muted-foreground hover:text-foreground"}`}
              >
                Live on Dashboard
              </button>
              <button
                onClick={() => setStatusFilter("inactive")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${statusFilter === "inactive" ? "bg-zinc-700 text-white" : "bg-secondary text-muted-foreground hover:text-foreground"}`}
              >
                Archived / Inactive
              </button>
            </div>

            <button
              onClick={fetchAllAnnouncements}
              className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 font-semibold"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? "animate-spin" : ""}`} /> Refresh List
            </button>
          </div>

          {/* Broadcasts List */}
          {filteredAnnouncements.length === 0 ? (
            <div className="py-12 text-center text-muted-foreground text-sm">
              <AlertCircle className="w-8 h-8 mx-auto mb-2 opacity-40" />
              No broadcasts found matching the selected filter.
            </div>
          ) : (
            <div className="space-y-3.5">
              {filteredAnnouncements.map((item) => {
                const isPending = item.status === "pending";
                const isLive = item.status === "approved" && item.is_active;
                
                return (
                  <div
                    key={item.id}
                    className="p-4 sm:p-5 rounded-xl border bg-secondary/20 hover:bg-secondary/30 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    {/* Left Details */}
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        {/* Status Badges */}
                        {isPending && (
                          <span className="px-2.5 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-600 dark:text-amber-400 text-[10px] font-bold uppercase tracking-wider flex items-center gap-1">
                            <Clock className="w-3 h-3" /> Pending Approval
                          </span>
                        )}
                        {isLive && (
                          <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold uppercase tracking-wider flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" /> Live on Dashboard
                          </span>
                        )}
                        {!item.is_active && !isPending && (
                          <span className="px-2.5 py-0.5 rounded-full bg-zinc-500/10 border border-zinc-500/30 text-zinc-500 text-[10px] font-bold uppercase tracking-wider">
                            Paused / Archived
                          </span>
                        )}

                        <span className="text-[11px] font-bold text-muted-foreground">
                          By: {item.author_name || item.author_email}
                        </span>

                        <span className="text-[10px] text-muted-foreground/60">
                          {new Date(item.created_at).toLocaleDateString()} {new Date(item.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>

                      {/* Content */}
                      <p className="text-sm font-semibold text-foreground truncate max-w-xl">
                        {item.content}
                      </p>

                      {/* Additional Details */}
                      {item.approved_by && (
                        <p className="text-[10px] text-muted-foreground mt-1">
                          Approved by: {item.approved_by}
                        </p>
                      )}
                    </div>

                    {/* Right Action Buttons */}
                    <div className="flex items-center gap-2 shrink-0">
                      {/* Approve / Reject buttons if pending */}
                      {isPending && (
                        <>
                          <button
                            onClick={() => handleUpdateStatus(item.id, "approved")}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all"
                            title="Approve and make live on dashboard"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                          </button>
                          <button
                            onClick={() => handleUpdateStatus(item.id, "rejected")}
                            className="bg-rose-600 hover:bg-rose-700 text-white px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all"
                            title="Reject broadcast"
                          >
                            <XCircle className="w-3.5 h-3.5" /> Reject
                          </button>
                        </>
                      )}

                      {/* Toggle Active / Pause */}
                      {!isPending && (
                        <button
                          onClick={() => handleToggleActive(item.id, item.is_active)}
                          className={`p-2 rounded-lg border text-xs font-semibold flex items-center gap-1 transition-all ${item.is_active ? "border-amber-500/30 text-amber-600 hover:bg-amber-500/10" : "border-emerald-500/30 text-emerald-600 hover:bg-emerald-500/10"}`}
                          title={item.is_active ? "Pause Broadcast" : "Make Active on Dashboard"}
                        >
                          {item.is_active ? <PauseCircle className="w-4 h-4" /> : <PlayCircle className="w-4 h-4" />}
                        </button>
                      )}

                      {/* Edit Button */}
                      <button
                        onClick={() => openEditModal(item)}
                        className="p-2 rounded-lg border border-border text-foreground hover:bg-secondary transition-all"
                        title="Edit Message / Theme"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>

                      {/* Delete Button */}
                      <button
                        onClick={() => handleDelete(item.id)}
                        className="p-2 rounded-lg border border-destructive/20 text-destructive hover:bg-destructive/10 transition-all"
                        title="Delete Permanently"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* EDIT MODAL DIALOG                                                         */}
      {/* ========================================================================= */}
      {editingItem && (
        <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 pt-20 sm:pt-24 animate-fade-in">
          <div className="bg-card rounded-2xl border shadow-2xl p-6 sm:p-7 max-w-lg w-full space-y-5">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="font-bold text-base flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-primary" /> Edit Broadcast #{editingItem.id}
              </h3>
              <button onClick={() => setEditingItem(null)} className="p-1 rounded-md hover:bg-secondary">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-muted-foreground uppercase mb-1.5">Broadcast Message</label>
              <textarea
                value={editContent}
                onChange={(e) => setEditContent(e.target.value)}
                maxLength={150}
                className="w-full h-24 bg-secondary/40 border border-border rounded-xl p-3 font-mono text-sm focus:outline-none focus:ring-2 focus:ring-primary/50 resize-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-muted-foreground uppercase mb-1.5">Theme Template</label>
                <select
                  value={editStyle}
                  onChange={(e) => setEditStyle(e.target.value)}
                  className="w-full bg-secondary/40 border border-border rounded-xl p-2.5 text-xs font-semibold focus:outline-none"
                >
                  {TEMPLATES.map(t => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-muted-foreground uppercase mb-1.5">Dynamic Effect</label>
                <select
                  value={editEffect}
                  onChange={(e) => setEditEffect(e.target.value)}
                  className="w-full bg-secondary/40 border border-border rounded-xl p-2.5 text-xs font-semibold focus:outline-none"
                >
                  {EFFECTS.map(e => (
                    <option key={e.id} value={e.id}>{e.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-muted-foreground uppercase mb-1.5">Approval Status</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value)}
                  className="w-full bg-secondary/40 border border-border rounded-xl p-2.5 text-xs font-semibold focus:outline-none"
                >
                  <option value="approved">Approved</option>
                  <option value="pending">Pending</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>

              <div className="flex items-center pt-5">
                <label className="flex items-center gap-2 cursor-pointer text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={editIsActive}
                    onChange={(e) => setEditIsActive(e.target.checked)}
                    className="w-4 h-4 rounded text-primary focus:ring-primary/50"
                  />
                  <span>Active on Dashboard</span>
                </label>
              </div>
            </div>

            <div className="pt-3 border-t border-border flex justify-end gap-2.5">
              <button
                onClick={() => setEditingItem(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold border hover:bg-secondary transition-all"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveEdit}
                className="bg-primary text-primary-foreground px-5 py-2 rounded-xl text-xs font-bold hover:opacity-90 shadow-sm transition-all"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
