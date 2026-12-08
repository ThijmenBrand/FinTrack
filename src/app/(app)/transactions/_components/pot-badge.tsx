"use client";

import Link from "next/link";
import { Package } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/lib/i18n/client";

/**
 * Pot badge — links to the pot's detail on the pots page. Its own file
 * because both a transaction row and the split children under it carry one,
 * and a child can be in a pot its parent is not.
 */
export function PotBadge({ groupId, groupName, className }: { groupId: string; groupName: string; className: string }) {
  const { t } = useI18n();
  return (
    <Link
      href={`/pots?pot=${groupId}`}
      onClick={(e) => e.stopPropagation()}
      title={t("tx.row.viewPot", { name: groupName })}
    >
      <Badge variant="outline" className={`${className} hover:bg-muted transition-colors`}>
        <Package className="h-2.5 w-2.5" />
        {groupName}
      </Badge>
    </Link>
  );
}
