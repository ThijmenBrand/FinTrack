import { ChevronRight, Package } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A category and what it is narrowed to, on one line: "Groceries › Weekly
 * shop". The parent is context and gives way first; the leaf is the answer,
 * so it is the part that stays readable when the column is tight.
 */
export function CategoryPath({
  name,
  sub,
  potHint,
  className,
}: {
  name: string;
  sub?: string | null;
  /** Set when `sub` belongs to the row's pot rather than to the budget. */
  potHint?: string;
  className?: string;
}) {
  if (!sub) return <span className={cn("block min-w-0 truncate", className)}>{name}</span>;
  return (
    <span className={cn("flex min-w-0 items-center gap-1", className)} title={`${name} › ${sub}`}>
      <span className="min-w-6 truncate text-muted-foreground">{name}</span>
      <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/70" aria-hidden />
      {potHint && (
        <span className="shrink-0 text-muted-foreground" title={potHint}>
          <Package className="h-3 w-3" aria-hidden />
        </span>
      )}
      <span className="max-w-[75%] shrink-0 truncate">{sub}</span>
    </span>
  );
}
