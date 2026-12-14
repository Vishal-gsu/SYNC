"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, LogOut, Shield, User, Trash2 } from "lucide-react";
import { useAuth } from "@/components/AuthProvider";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { avatarSrc } from "@/components/notifications/NotificationBell";
import { toast } from "sonner";
import ReactCrop, { type Crop, type PixelCrop, centerCrop, makeAspectCrop } from 'react-image-crop';
import 'react-image-crop/dist/ReactCrop.css';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

const API = process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api";

async function getCroppedImg(
  image: HTMLImageElement,
  crop: PixelCrop,
  fileName: string
): Promise<File | null> {
  const canvas = document.createElement('canvas');
  const scaleX = image.naturalWidth / image.width;
  const scaleY = image.naturalHeight / image.height;
  canvas.width = crop.width;
  canvas.height = crop.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.drawImage(
    image,
    crop.x * scaleX,
    crop.y * scaleY,
    crop.width * scaleX,
    crop.height * scaleY,
    0,
    0,
    crop.width,
    crop.height
  );

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Canvas is empty'));
        return;
      }
      const file = new File([blob], fileName, { type: 'image/jpeg' });
      resolve(file);
    }, 'image/jpeg');
  });
}

type Profile = {
  email: string;
  name: string;
  display_name?: string;
  real_name?: string;
  photo_url?: string | null;
  bio?: string | null;
  job_title?: string | null;
  orgRole?: string;
  is_admin?: boolean;
  last_login?: string | null;
};

export default function ProfilePage() {
  const { user, refreshUser } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [callbacks, setCallbacks] = useState<{ lead_id: number; name: string; organization?: string; phone?: string; at: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [imgSrc, setImgSrc] = useState("");
  const [crop, setCrop] = useState<Crop>();
  const [completedCrop, setCompletedCrop] = useState<PixelCrop>();
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch(`${API}/profile`, { credentials: "include" });
        if (!res.ok) throw new Error("Failed to load profile");
        const data = await res.json();
        setProfile(data);
        setName(data.display_name || data.name || "");
        setBio(data.bio || "");
        setJobTitle(data.job_title || "");
        const calls = await fetch(`${API}/me/callbacks`, { credentials: "include" });
        if (calls.ok) {
          const body = await calls.json();
          setCallbacks(body.callbacks || []);
        }
      } catch {
        toast.error("Could not load your profile");
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, []);

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch(`${API}/profile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ display_name: name, name, bio, job_title: jobTitle }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(typeof data.detail === "string" ? data.detail : "Could not save");
        return;
      }
      setProfile(data);
      setName(data.display_name || data.name || name);
      await refreshUser?.();
      toast.success("Profile updated");
    } finally {
      setSaving(false);
    }
  };

  const onSelectFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setCrop(undefined); // Makes crop preview update between images.
      const reader = new FileReader();
      reader.addEventListener("load", () => {
        setImgSrc(reader.result?.toString() || "");
        setCropModalOpen(true);
      });
      reader.readAsDataURL(e.target.files[0]);
      // clear the input value so the same file can be selected again
      e.target.value = "";
    }
  };

  const onImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const { width, height } = e.currentTarget;
    const crop = centerCrop(
      makeAspectCrop({ unit: '%', width: 90 }, 1, width, height),
      width,
      height
    );
    setCrop(crop);
  };

  const uploadCroppedImage = async () => {
    if (!imgRef.current || !completedCrop) return;
    
    setUploading(true);
    try {
      const file = await getCroppedImg(imgRef.current, completedCrop, "profile.jpg");
      if (!file) throw new Error("Could not crop image");

      const body = new FormData();
      body.append("file", file);
      const res = await fetch(`${API}/profile/photo`, {
        method: "POST",
        credentials: "include",
        body,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(typeof data.detail === "string" ? data.detail : "Upload failed");
        return;
      }
      setProfile((p) => (p ? { ...p, photo_url: data.photo_url } : p));
      await refreshUser?.();
      toast.success("Photo updated");
      setCropModalOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
    }
  };

  const deletePhoto = async () => {
    if (!confirm("Are you sure you want to remove your profile photo?")) return;
    setUploading(true);
    try {
      const res = await fetch(`${API}/profile/photo`, {
        method: "DELETE",
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(typeof data.detail === "string" ? data.detail : "Could not delete photo");
        return;
      }
      setProfile((p) => (p ? { ...p, photo_url: null } : p));
      await refreshUser?.();
      toast.success("Photo removed");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete photo");
    } finally {
      setUploading(false);
    }
  };

  if (loading) return <LoadingScreen />;

  const photo = avatarSrc(profile?.photo_url || user?.photo_url);
  const initials = (name || profile?.email || "?").slice(0, 2).toUpperCase();

  return (
    <div className="mx-auto w-full max-w-2xl px-4 pb-20 pt-4 sm:px-6">
      <div className="mb-8">
        <p className="text-sm font-medium text-primary">Account</p>
        <h1 className="mt-1 text-3xl font-bold tracking-tight">Your profile</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Update how you appear to teammates. Org role is set by admins; your display title and photo are yours.
        </p>
      </div>

      <section className="mb-6 rounded-3xl border border-border bg-card p-5">
        <h2 className="text-sm font-bold">Callbacks assigned to you</h2>
        {callbacks.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">No callback is scheduled.</p>
        ) : (
          <ul className="mt-3 space-y-2 text-sm">
            {callbacks.map((item) => (
              <li key={item.lead_id} className="flex items-center justify-between gap-3 border-t border-border pt-2">
                <span className="text-foreground">{item.name}{item.organization ? ` · ${item.organization}` : ""}</span>
                <span className="text-muted-foreground">{item.at}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="neu-raised rounded-3xl p-6 sm:p-8 space-y-8">
        <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
          <div className="relative">
            <div className="h-28 w-28 overflow-hidden rounded-[2rem] neu-inset grid place-items-center bg-secondary">
              {photo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photo} alt="" className="h-full w-full object-cover" />
              ) : (
                <span className="text-3xl font-black text-primary">{initials}</span>
              )}
            </div>
            <div className="absolute -bottom-1 -right-1 flex items-center gap-1">
              {photo && (
                <button
                  type="button"
                  disabled={uploading}
                  onClick={deletePhoto}
                  className="grid h-8 w-8 place-items-center rounded-full bg-destructive text-destructive-foreground shadow-lg disabled:opacity-60 transition-transform hover:scale-105"
                  aria-label="Remove photo"
                >
                  <Trash2 className="size-3.5" />
                </button>
              )}
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                className="grid h-10 w-10 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg disabled:opacity-60 transition-transform hover:scale-105"
                aria-label="Upload photo"
              >
                <Camera className="size-4" />
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={onSelectFile}
            />
          </div>
          <div className="min-w-0 flex-1 text-center sm:text-left">
            <h2 className="text-xl font-bold truncate">{name || "Your name"}</h2>
            {profile?.real_name && profile.real_name !== name && (
              <p className="text-xs font-semibold text-muted-foreground mt-0.5">
                Official: {profile.real_name}
              </p>
            )}
            <p className="mt-1 text-sm text-muted-foreground truncate flex items-center justify-center sm:justify-start gap-1.5">
              <User className="size-3.5" /> {profile?.email}
            </p>
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-bold text-primary">
              <Shield className="size-3.5" />
              {profile?.orgRole || "Standard"}
              {profile?.is_admin ? " · Admin" : ""}
            </p>
            {uploading && <p className="mt-2 text-xs text-muted-foreground">Uploading…</p>}
          </div>
        </div>

        <div className="space-y-4">
          <label className="block space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Display name</span>
              <span className="text-[11px] font-medium text-primary">Custom name shown to everyone</span>
            </div>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Preferred display name"
              className="neu-inset w-full rounded-2xl px-4 py-3 text-sm outline-none"
              maxLength={120}
            />
          </label>

          <label className="block space-y-1.5 opacity-90">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Real Name (Microsoft SSO)</span>
              <span className="text-[11px] font-semibold text-slate-400">Read-only from Identity Provider</span>
            </div>
            <input
              value={profile?.real_name || "Synced from Microsoft Account"}
              readOnly
              disabled
              className="neu-inset w-full rounded-2xl px-4 py-3 text-sm outline-none bg-slate-50/70 text-slate-500 cursor-not-allowed select-none"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Display title <span className="normal-case font-medium">(optional — not your org role)</span>
            </span>
            <input
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
              placeholder="e.g. Accessibility lead"
              className="neu-inset w-full rounded-2xl px-4 py-3 text-sm outline-none"
              maxLength={120}
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Bio</span>
            <textarea
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              rows={4}
              placeholder="A short note teammates can see later"
              className="neu-inset w-full resize-none rounded-2xl px-4 py-3 text-sm outline-none"
              maxLength={500}
            />
          </label>
        </div>

        <div className="flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            disabled={saving}
            onClick={save}
            className="neu-press flex-1 rounded-2xl bg-primary px-4 py-3 text-sm font-bold text-primary-foreground disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save changes"}
          </button>
          <a
            href={`${API}/auth/logout`}
            className="neu-press inline-flex flex-1 items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm font-bold text-destructive bg-destructive/10"
          >
            <LogOut className="size-4" /> Log out
          </a>
        </div>
      </section>

      <Dialog open={cropModalOpen} onOpenChange={setCropModalOpen}>
        <DialogContent className="neu-glass sm:max-w-md rounded-3xl border-0">
          <DialogHeader>
            <DialogTitle>Crop Profile Photo</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col items-center gap-4">
            {Boolean(imgSrc) && (
              <ReactCrop
                crop={crop}
                onChange={(_, percentCrop) => setCrop(percentCrop)}
                onComplete={(c) => setCompletedCrop(c)}
                aspect={1}
                circularCrop
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  ref={imgRef}
                  alt="Crop me"
                  src={imgSrc}
                  onLoad={onImageLoad}
                  style={{ maxHeight: "60vh" }}
                />
              </ReactCrop>
            )}
            <div className="flex w-full justify-end gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => setCropModalOpen(false)}
                className="neu-press rounded-xl px-4 py-2 text-sm font-semibold text-muted-foreground disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={uploading || !completedCrop}
                onClick={uploadCroppedImage}
                className="neu-press rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
              >
                {uploading ? "Uploading..." : "Save Photo"}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
