import { useState, useEffect } from "react";
import { toast } from "sonner";
import { Send } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";

const API = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";

type TaskComment = {
  id: number;
  email: string;
  content: string;
  createdAt: string;
};

export function TaskChatPanel({ taskId }: { taskId: string }) {
  const { user } = useAuth();
  const [comments, setComments] = useState<TaskComment[]>([]);
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch(`${API}/tasks/${taskId}/comments`, { credentials: "include" });
        if (res.ok) {
          setComments(await res.json());
        }
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [taskId]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    try {
      const res = await fetch(`${API}/tasks/${taskId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ content: content.trim() }),
      });
      if (!res.ok) {
        toast.error("Failed to send message");
        return;
      }
      const newComment = await res.json();
      setComments((prev) => [...prev, newComment]);
      setContent("");
    } catch (err) {
      toast.error("Network error");
    }
  };

  if (loading) {
    return <div className="animate-pulse text-xs text-muted-foreground p-4">Loading comments...</div>;
  }

  return (
    <div className="flex flex-col gap-3">
      <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
        Discussion
      </h4>
      <div className="neu-inset flex flex-col gap-2 rounded-2xl p-4 max-h-48 overflow-y-auto">
        {comments.length === 0 ? (
          <p className="text-xs text-muted-foreground italic text-center py-4">No messages yet.</p>
        ) : (
          comments.map((c) => (
            <div
              key={c.id}
              className={`flex flex-col max-w-[85%] ${
                c.email === user?.username ? "self-end items-end" : "self-start items-start"
              }`}
            >
              <span className="text-[10px] text-muted-foreground mb-0.5 px-1">{c.email.split("@")[0]}</span>
              <div
                className={`px-3 py-2 text-sm rounded-2xl ${
                  c.email === user?.username
                    ? "bg-primary text-primary-foreground rounded-tr-sm"
                    : "neu-raised rounded-tl-sm"
                }`}
              >
                {c.content}
              </div>
            </div>
          ))
        )}
      </div>
      <form onSubmit={handleSend} className="flex gap-2">
        <input
          type="text"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Type a message..."
          className="neu-inset flex-1 rounded-xl px-4 py-2 text-sm outline-none"
          maxLength={500}
        />
        <button
          type="submit"
          disabled={!content.trim()}
          className="neu-press grid place-items-center rounded-xl bg-primary px-4 text-primary-foreground disabled:opacity-50"
        >
          <Send size={16} />
        </button>
      </form>
    </div>
  );
}
