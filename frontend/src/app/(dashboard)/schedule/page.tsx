"use client";

import { Suspense } from "react";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { MeetingCreateWizard } from "@/components/meetings/MeetingCreateWizard";

export default function SchedulePage() {
  return (
    <Suspense fallback={<LoadingScreen label="Loading schedule..." />}>
      <MeetingCreateWizard />
    </Suspense>
  );
}
