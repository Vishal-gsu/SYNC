"use client";
import { useEffect, useState } from "react";
import { Menu, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { cn, getBasePath } from "@/lib/utils";
import { useAuth } from "@/components/AuthProvider";
import { NotificationBell, avatarSrc } from "@/components/notifications/NotificationBell";

const loggedOutLinks = [
  { label: "Features", href: "/#features" },
  { label: "Meetings", href: "/#workflow" },
  { label: "Tasks", href: "/#features" },
  { label: "Approvals", href: "/#workflow" },
];

const loggedInLinks = [
  { label: "Dashboard", href: "/dashboard" },
  { label: "Projects", href: "/projects" },
  { label: "Outreach", href: "/outreach" },
  { label: "Calendar", href: "/calendar" },
  { label: "Meetings", href: "/meetings" },
  { label: "Tasks", href: "/tasks" },
  { label: "Issues", href: "/issues" },
  { label: "Teams", href: "/team" },
  { label: "Notifications", href: "/notifications" },
  { label: "Profile", href: "/profile" },
];

export function Header() {
  const router = useRouter();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const { user, loginUrl, isDevAuthAllowed } = useAuth();
  const isLoggedIn = !!user;
  const devAuth = isDevAuthAllowed ?? (process.env.NEXT_PUBLIC_DEV_AUTH === "true");
  const photo = avatarSrc(user?.photo_url);
  const initials = (user?.name || user?.username || "?").slice(0, 2).toUpperCase();

  const handleLogin = () => {
    if (isLoggedIn) {
      router.push("/dashboard");
    } else {
      window.location.href = loginUrl || `${process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api"}/auth/login`;
    }
  };

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className={cn(
        "fixed inset-x-0 top-0 z-[60] w-full transition-all duration-300",
        scrolled ? "py-2" : "py-4",
      )}
    >
      <div className="mx-auto w-full max-w-7xl px-4 sm:px-6">
        <div
          className={cn(
            "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 rounded-2xl px-4 py-3 transition-all duration-300 md:flex md:justify-between",
            scrolled ? "neu-glass" : "bg-transparent",
          )}
        >
          <Link href="/" className="flex min-w-0 items-center gap-3">
            <img src={`${getBasePath() || "/sync"}/logo.png`} alt="Sync Logo" className="h-10 w-auto object-contain" />
          </Link>

          <nav className="hidden items-center gap-1 lg:flex">
            {(isLoggedIn 
              ? loggedInLinks.filter((l) => {
                  if (["Notifications", "Profile"].includes(l.label)) return false;
                  if (!user?.allowedPages || user.allowedPages.length === 0) return true;
                  return user.allowedPages.includes(l.href);
                }) 
              : loggedOutLinks).map(
              (link) => (
                <Link
                  key={link.label}
                  href={link.href}
                  className="rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  {link.label}
                </Link>
              ),
            )}
          </nav>

          <div className="hidden items-center gap-3 md:flex">
            {isLoggedIn ? (
              <>
                <NotificationBell />
                <Link
                  href="/profile"
                  className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-xl neu-raised text-sm font-bold text-primary"
                  title="Your profile"
                >
                  {photo ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={photo} alt="" className="h-full w-full object-cover" />
                  ) : (
                    initials
                  )}
                </Link>
                {devAuth && (
                  <Link
                    href="/dev-login"
                    className="rounded-xl neu-press px-3 py-2 text-xs font-semibold text-muted-foreground"
                  >
                    Switch user
                  </Link>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleLogin}
                  className="rounded-xl px-4 py-2 text-sm font-semibold text-foreground transition-all duration-200 hover:bg-secondary"
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={handleLogin}
                  className="rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground shadow-lg shadow-primary/25 transition-all duration-200 hover:scale-[1.03] hover:shadow-xl hover:shadow-primary/30"
                >
                  Sign Up
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 md:hidden">
            {isLoggedIn && <NotificationBell />}
            <button
              type="button"
              aria-label={open ? "Close menu" : "Open menu"}
              onClick={() => setOpen((v) => !v)}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl neu-raised text-foreground"
            >
              {open ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>

        {open && (
          <div className="relative z-[61] mt-2 animate-fade-in rounded-2xl bg-card p-4 shadow-lg md:hidden">
            <nav className="flex flex-col">
              {(isLoggedIn 
                ? loggedInLinks.filter((l) => {
                    if (!user?.allowedPages || user.allowedPages.length === 0) return true;
                    return user.allowedPages.includes(l.href) || ["/notifications", "/profile"].includes(l.href);
                  }) 
                : loggedOutLinks).map((link) => (
                <Link
                  key={link.label}
                  href={link.href}
                  onClick={() => setOpen(false)}
                  className="rounded-lg px-3 py-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                >
                  {link.label}
                </Link>
              ))}
            </nav>
            <div className="mt-3 grid grid-cols-1 gap-3">
              {isLoggedIn ? (
                <Link
                  href="/profile"
                  onClick={() => setOpen(false)}
                  className="rounded-xl neu-inset px-4 py-2.5 text-center text-sm font-semibold text-muted-foreground hover:text-foreground"
                >
                  Open profile & log out
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={handleLogin}
                  className="rounded-xl neu-inset px-4 py-2.5 text-sm font-semibold text-foreground"
                >
                  Sign In / Sign Up
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  );
}
