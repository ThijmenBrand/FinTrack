"use client";

import type { Transaction } from "@/types/api";
import { useI18n } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

/**
 * Amount cell, shared by every list and by split parts. The big figure is
 * always what the row counts for; when that differs from what the bank moved,
 * a second line says so in words. Spending is plain ink, since most rows are
 * spending: only money in gets a colour.
 */
export function Amount({ tx, large = false }: { tx: Transaction; large?: boolean }) {
  const { t, formatCurrency } = useI18n();
  const isTransfer = tx.type === "internal_transfer";
  const isRepayment = tx.type === "reimbursement";
  const paidBack = tx.reimbursementCount > 0;
  const shown = paidBack ? tx.effectiveAmount : tx.amount;
  const note = paidBack
    ? t("tx.amount.of", { amount: formatCurrency(Math.abs(tx.amount)) })
    : isRepayment
      ? t("tx.amount.notIncome")
      : null;
  return (
    <>
      <span
        className={cn(
          "block whitespace-nowrap font-mono font-medium tabular-nums",
          // The phone list reads the amount at a glance, so it gets body size.
          large ? "text-[15px]" : "text-sm",
          isTransfer || isRepayment
            ? "text-muted-foreground"
            : shown > 0
              ? "text-emerald-600 dark:text-emerald-400"
              : "text-foreground",
        )}
      >
        {shown > 0 ? "+" : ""}
        {formatCurrency(shown)}
      </span>
      {note && (
        <span className="block whitespace-nowrap text-xs tabular-nums text-muted-foreground">
          {note}
        </span>
      )}
    </>
  );
}
