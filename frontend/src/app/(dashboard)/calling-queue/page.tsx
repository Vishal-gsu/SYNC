import { TelecallerCockpit } from "@/components/pipeline/TelecallerCockpit";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Calling Queue | Sync REACH 2026",
  description: "High-velocity zero-typing telecalling cockpit and screening workspace.",
};

export default function CallingQueuePage() {
  return (
    <div className="w-full min-h-[85vh] pt-4">
      <TelecallerCockpit />
    </div>
  );
}
