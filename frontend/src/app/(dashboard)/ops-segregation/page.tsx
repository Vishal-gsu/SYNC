import { OpsSegregationBoard } from "@/components/pipeline/OpsSegregationBoard";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Ops Segregation (Step 5) | Sync REACH 2026",
  description: "Operations Workspace: Categorizing conclave leads into Demand-Side, Supply-Side, and Both.",
};

export default function OpsSegregationPage() {
  return (
    <div className="w-full min-h-[85vh] pt-4">
      <OpsSegregationBoard />
    </div>
  );
}
