"use client";

import { useEffect, useState } from "react";
import { Header } from "@/components/landing/Header";
import { useAuth } from "@/components/AuthProvider";
import { getApiBaseUrl, getBasePath } from "@/lib/utils";
import { ArrowRight, Loader2, ShieldCheck } from "lucide-react";

const PERSONAS = [
  { email: "vishal@example.org", label: "Project owner", hint: "Admin on this local database" },
  { email: "pandeysir@example.org", label: "Operations & Program Head", hint: "Operations review, 3-track triage & conclave pipeline oversight" },
  { email: "intern3@example.org", label: "Admin / Project Lead", hint: "Full org admin & pipeline settings" },
  { email: "telecaller@example.org", label: "Telecalling Specialist", hint: "Telecaller cockpit, call script & inline survey" },
  { email: "operations@example.org", label: "Operations Lead", hint: "Ops segregation board & 3-track triage" },
  { email: "analyst@example.org", label: "Data Analyst", hint: "Equipment matchmaking & pass issuance" },
  { email: "events@example.org", label: "Events Coordinator", hint: "Typical project owner" },
  { email: "owner@example.org", label: "Owner", hint: "Creates projects in tests" },
  { email: "treemanager@example.org", label: "Manager", hint: "Approves help in subtree" },
  { email: "hr@example.org", label: "HR", hint: "Official lists + help approvals" },
  { email: "coo@example.org", label: "COO", hint: "Official list inbox" },
];

export default function DevLoginPage() {
  const { user, isDevAuthAllowed } = useAuth();
  const [checking, setChecking] = useState(true);
  const [isAllowed, setIsAllowed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let mounted = true;
    const checkStatus = async () => {
      try {
        const res = await fetch(`${getApiBaseUrl()}/auth/config`);
        if (res.ok) {
          const cfg = await res.json();
          if (mounted) {
            const allowed = cfg.allow_test_auth === true;
            setIsAllowed(allowed);
            setChecking(false);
            if (!allowed) {
              // Redirect immediately to production Microsoft sign-in
              window.location.href = `${getApiBaseUrl()}/auth/login`;
            }
            return;
          }
        }
      } catch (err) {
        console.warn("Failed to check auth config:", err);
      }
      if (mounted) {
        const fallback = process.env.NEXT_PUBLIC_DEV_AUTH === "true";
        setIsAllowed(fallback);
        setChecking(false);
        if (!fallback) {
          window.location.href = `${getApiBaseUrl()}/auth/login`;
        }
      }
    };
    checkStatus();
    return () => {
      mounted = false;
    };
  }, []);

  const actAs = async (email: string) => {
    setBusy(email);
    setError("");
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_BASE_URL || "/sync/api"}/auth/dev-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.detail || "Dev login is disabled on this server");
        return;
      }
      window.location.href = data.redirect || `${process.env.NEXT_PUBLIC_BASE_PATH || "/sync"}/dashboard`;
    } finally {
      setBusy(null);
    }
  };

  if (checking || isAllowed === false) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <Header />
        <main className="mx-auto flex flex-1 flex-col items-center justify-center max-w-lg px-6 text-center">
          <div className="mx-auto mb-6 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <ShieldCheck className="h-8 w-8" />
          </div>
          <h1 className="font-display text-2xl font-bold text-foreground">
            Connecting to Microsoft 365
          </h1>
          <p className="mt-3 text-sm text-muted-foreground">
            Test authentication is disabled on this server (<code className="rounded bg-secondary px-1.5 py-0.5 font-mono text-xs">ALLOW_TEST_AUTH=false</code>).
          </p>
          <div className="mt-6 flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin text-primary" />
            <span>Redirecting to Microsoft sign-in...</span>
          </div>
          <div className="mt-6">
            <a
              href={`${getApiBaseUrl()}/auth/login`}
              className="inline-flex items-center gap-2 rounded-xl bg-primary px-6 py-2.5 text-sm font-semibold text-primary-foreground shadow-lg shadow-primary/25 hover:scale-[1.02] transition-all cursor-pointer"
            >
              <span>Click here if not redirected</span>
              <ArrowRight className="h-4 w-4" />
            </a>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="mx-auto max-w-2xl px-6 pt-32 pb-20">
        <h1 className="font-display text-3xl font-bold">Act as a user</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Microsoft login is skipped here so agents can test the app. This page only works when test auth is enabled.
        </p>
        {user && (
          <p className="mt-3 text-sm">
            Currently signed in as <span className="font-semibold">{user.username || user.email}</span>
          </p>
        )}
        <div className="mt-8 grid gap-3">
          {PERSONAS.map((p) => (
            <button
              key={p.email}
              type="button"
              disabled={busy !== null}
              onClick={() => actAs(p.email)}
              className="neu-flat flex items-center justify-between rounded-2xl px-4 py-3 text-left hover:-translate-y-0.5 transition-transform disabled:opacity-60 cursor-pointer"
            >
              <span>
                <span className="block font-semibold">{p.label}</span>
                <span className="block text-xs text-muted-foreground">{p.email} — {p.hint}</span>
              </span>
              <span className="text-xs font-semibold text-primary">{busy === p.email ? "Signing in…" : "Use"}</span>
            </button>
          ))}
        </div>
        {error && <p className="mt-4 text-sm text-destructive">{error}</p>}
      </main>
    </div>
  );
}
