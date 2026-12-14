import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Briefcase, Calendar, MapPin, AlignLeft, Activity } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

type CreateProjectModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
};

export function CreateProjectModal({ open, onOpenChange, onSuccess }: CreateProjectModalProps) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [status, setStatus] = useState("Active");
  const [endDate, setEndDate] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      const payload: any = {
        title,
        description,
        location,
        status,
        start_time: new Date().toISOString()
      };
      
      if (endDate) {
        payload.end_time = new Date(endDate).toISOString();
      }

      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL}/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });

      if (!res.ok) throw new Error("Failed to create project");

      toast.success("Project created successfully!");
      onSuccess();
      onOpenChange(false);
      
      // Reset form
      setTitle("");
      setDescription("");
      setLocation("");
      setStatus("Active");
      setEndDate("");
    } catch (err: any) {
      toast.error(err.message || "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl overflow-hidden rounded-[2rem] border-0 neu-raised p-0 shadow-none">
        <div className="relative">
          <div
            aria-hidden
            className="pointer-events-none absolute left-0 top-0 h-64 w-full opacity-30"
            style={{
              background: "radial-gradient(ellipse at 50% -20%, var(--primary), transparent 70%)",
            }}
          />
          <div className="relative p-6 sm:p-8">
            <DialogHeader className="mb-6">
              <div className="mb-4 flex items-center justify-between">
                <span className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-primary-foreground shadow-sm shadow-primary/20">
                  <Briefcase size={14} /> New Project
                </span>
              </div>
              <DialogTitle className="font-display text-2xl font-extrabold leading-tight tracking-tight text-foreground">
                Initialize Workspace
              </DialogTitle>
              <p className="text-sm text-muted-foreground mt-1">
                Set up a new project to start organizing tasks, issues, and meetings.
              </p>
            </DialogHeader>
            
            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="space-y-4">
                {/* Title */}
                <div className="space-y-2">
                  <label className="text-xs font-bold uppercase tracking-widest text-muted-foreground ml-1">Project Name</label>
                  <div className="relative">
                    <Briefcase className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground size-4" />
                    <input
                      required
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="neu-inset w-full rounded-2xl bg-transparent py-3.5 pl-11 pr-4 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-primary/20"
                      placeholder="e.g., Q4 Marketing Campaign"
                    />
                  </div>
                </div>

                {/* Description */}
                <div className="space-y-2">
                  <label className="text-xs font-bold uppercase tracking-widest text-muted-foreground ml-1">Description & Goals</label>
                  <div className="relative">
                    <AlignLeft className="absolute left-4 top-4 text-muted-foreground size-4" />
                    <textarea
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="neu-inset w-full rounded-2xl bg-transparent py-3.5 pl-11 pr-4 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 min-h-[100px] resize-none"
                      placeholder="Outline the primary objectives..."
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Location / Env */}
                  <div className="space-y-2">
                    <label className="text-xs font-bold uppercase tracking-widest text-muted-foreground ml-1">Workspace / Location</label>
                    <div className="relative">
                      <MapPin className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground size-4" />
                      <input
                        required
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                        className="neu-inset w-full rounded-2xl bg-transparent py-3.5 pl-11 pr-4 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                        placeholder="e.g., Remote / Terra Room"
                      />
                    </div>
                  </div>

                  {/* End Date */}
                  <div className="space-y-2">
                    <label className="text-xs font-bold uppercase tracking-widest text-muted-foreground ml-1">Target Deadline</label>
                    <div className="relative">
                      <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground size-4" />
                      <input
                        type="date"
                        value={endDate}
                        onChange={(e) => setEndDate(e.target.value)}
                        className="neu-inset w-full rounded-2xl bg-transparent py-3.5 pl-11 pr-4 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                      />
                    </div>
                  </div>
                </div>
                
                {/* Status Selection */}
                <div className="space-y-2">
                  <label className="text-xs font-bold uppercase tracking-widest text-muted-foreground ml-1">Initial Status</label>
                  <div className="grid grid-cols-3 gap-3">
                    {["Planning", "Active", "On Hold"].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setStatus(s)}
                        className={cn(
                          "flex items-center justify-center gap-2 rounded-xl py-3 text-sm font-semibold transition-all",
                          status === s 
                            ? "bg-card shadow-md border border-primary/20 text-primary" 
                            : "neu-inset text-muted-foreground hover:text-foreground"
                        )}
                      >
                        <Activity className={cn("size-4", status === s && "animate-pulse")} />
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="pt-6 mt-6 border-t border-border/40 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  className="rounded-xl px-5 py-3 text-sm font-bold text-muted-foreground hover:text-foreground transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading || !title || !location}
                  className="rounded-xl px-8 py-3 text-sm font-bold text-primary-foreground shadow-lg transition-transform hover:scale-105 disabled:opacity-50 disabled:hover:scale-100"
                  style={{ background: "var(--gradient-rust)" }}
                >
                  {loading ? "Creating..." : "Launch Project"}
                </button>
              </div>
            </form>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
