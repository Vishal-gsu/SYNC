import { cn } from "@/lib/utils";

type LoadingInlineProps = {
  label?: string;
  className?: string;
  tone?: "brand" | "current";
  size?: "sm" | "md" | "lg";
};

const SIZE = {
  sm: "h-3.5 w-3.5 border",
  md: "h-5 w-5 border-2",
  lg: "h-7 w-7 border-2",
};

export function LoadingInline({
  label = "Loading",
  className,
  tone = "brand",
  size = "md",
}: LoadingInlineProps) {
  return (
    <span role="status" aria-busy="true" className={cn("inline-flex shrink-0", className)}>
      <span
        className={cn(
          "animate-spin rounded-full",
          SIZE[size],
          tone === "current" ? "border-current border-b-transparent" : "border-muted border-b-primary",
        )}
      />
      <span className="sr-only">{label}</span>
    </span>
  );
}
