"use client";

import { Suspense, useEffect } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";

function LegacyIntentRedirect() {
  const params = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();

  useEffect(() => {
    const query = new URLSearchParams();
    query.set("project_id", params.id);
    const leadId = search.get("lead_id");
    const token = search.get("token");
    if (leadId) query.set("lead_id", leadId);
    if (token) query.set("token", token);
    router.replace(`/survey-intent?${query.toString()}`);
  }, [params.id, router, search]);

  return <main className="px-4 py-16 text-sm text-muted-foreground">Opening the intent form…</main>;
}

export default function LegacyIntentPage() {
  return (
    <Suspense fallback={<main className="px-4 py-16 text-sm text-muted-foreground">Opening the intent form…</main>}>
      <LegacyIntentRedirect />
    </Suspense>
  );
}
