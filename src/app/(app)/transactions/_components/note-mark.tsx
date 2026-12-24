"use client";

import { StickyNote } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useI18n } from "@/lib/i18n/client";

/** The note icon beside a name; the note itself is in its tooltip. */
export function NoteMark({ notes }: { notes: string | null }) {
  const { t } = useI18n();
  if (!notes) return null;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <StickyNote
            className="ml-1.5 inline h-3.5 w-3.5 shrink-0 align-[-0.15em] text-muted-foreground"
            aria-label={t("tx.row.hasNote")}
          />
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs whitespace-pre-wrap break-words">
          {notes}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
