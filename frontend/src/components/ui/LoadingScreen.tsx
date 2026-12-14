import { cn } from "@/lib/utils";

type LoadingScreenProps = {
  label?: string;
  fullPage?: boolean;
  className?: string;
};

export function LoadingScreen({
  label = "Loading",
  fullPage = false,
  className,
}: LoadingScreenProps) {
  return (
    <div
      role="status"
      aria-busy="true"
      className={cn(
        "flex w-full items-center justify-center",
        fullPage ? "h-screen" : "min-h-[50vh]",
        className,
      )}
    >
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-muted border-b-primary" />
      <span className="sr-only">{label}</span>
    </div>
  );
}
