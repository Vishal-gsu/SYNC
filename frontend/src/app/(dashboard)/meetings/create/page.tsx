"use client";

import { Suspense } from "react";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { MeetingCreateWizard } from "@/components/meetings/MeetingCreateWizard";

export default function CreateMeetingPage() {
  return (
    <Suspense fallback={<LoadingScreen label="Loading meeting scheduler..." />}>
      <MeetingCreateWizard />
    </Suspense>
  );
}
