import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { I18n } from "@/lib/i18n/translate";

/** Pots a dashboard card lists before handing off to /pots. */
export const VISIBLE_POTS = 3;

export function MorePotsLink({ hidden, plural }: { hidden: number; plural: I18n["plural"] }) {
  if (hidden <= 0) return null;
  return (
    <Link
      href="/pots"
      className="mt-3 inline-flex items-center gap-0.5 rounded text-xs text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {plural(hidden, "dashboard.morePots.one", "dashboard.morePots.other")}{" "}
      <ArrowRight className="h-3 w-3" aria-hidden="true" />
    </Link>
  );
}
