"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PickerDialog } from "@/components/picker-dialog";
import { PickerRow } from "@/components/picker-row";
import { useAccounts } from "@/hooks/use-accounts";
import { useReimburseTransaction } from "@/hooks/use-transactions";
import { apiFetch } from "@/lib/api";
import { useI18n } from "@/lib/i18n/client";
import { toIsoDate } from "@/lib/utils";
import type { Transaction } from "@/types/api";

/**
 * Finds the money that paid an expense back: ReimbursementPicker from the
 * other side, for when the expense is what is on screen.
 */
export function RepaymentPicker({
  expense,
  linkedIds,
  onClose,
}: {
  expense: Transaction;
  /** Repayments it already has, which linking again would not change. */
  linkedIds: string[];
  onClose: () => void;
}) {
  const { t, formatCurrency, formatDate } = useI18n();
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const reimburse = useReimburseTransaction();

  useEffect(() => {
    const id = setTimeout(() => setDebounced(search), 300);
    return () => clearTimeout(id);
  }, [search]);

  // Any account of your own: people often pay you back on another one than you
  // paid from. Not those shared with you, whose rows only their owner can link.
  const { data: accounts } = useAccounts();
  const ownAccounts = accounts?.filter((a) => a.role === "owner").map((a) => a.id).join(",");

  const { data = [], isPending } = useQuery({
    // Under "transactions" so a link made here refreshes it too, and so in the
    // shape every row list there is cached in.
    queryKey: ["transactions", "repayment-candidates", expense.id, debounced, ownAccounts],
    enabled: !!ownAccounts,
    queryFn: () => {
      // A repayment can cover several expenses, so ones that are linked
      // elsewhere stay on offer.
      const params = new URLSearchParams({
        limit: "50",
        accountId: ownAccounts!,
        nearDate: expense.date,
        nearAmount: String(Math.abs(expense.effectiveAmount || expense.amount)),
      });
      params.append("type", "income");
      params.append("type", "reimbursement");
      if (debounced) {
        params.set("search", debounced);
        params.set("today", toIsoDate(new Date()));
      }
      return apiFetch<{ data: Transaction[] }>(`/api/transactions?${params}`);
    },
    select: (r) => r.data,
  });
  const rows = data.filter((r) => !linkedIds.includes(r.id));

  const link = async (id: string) => {
    try {
      await reimburse.mutateAsync({ transactionId: id, expenseIds: [expense.id] });
      onClose();
    } catch {
      // Announced by the mutation cache's onError (see QueryProvider).
    }
  };

  return (
    <PickerDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("repayment.title")}
      description={t("repayment.description", {
        description: expense.name || expense.description,
        amount: formatCurrency(Math.abs(expense.amount)),
      })}
      search={search}
      onSearchChange={setSearch}
      searchPlaceholder={t("repayment.searchPlaceholder")}
      loading={isPending}
      isEmpty={rows.length === 0}
      emptyMessage={t("repayment.empty")}
    >
      {rows.map((row) => (
        <PickerRow
          key={row.id}
          className="hover:bg-muted/50"
          onClick={() => link(row.id)}
          disabled={reimburse.isPending}
          loading={reimburse.isPending && reimburse.variables?.transactionId === row.id}
          trailing={
            <span className="ml-3 shrink-0 font-mono text-sm font-medium tabular-nums text-emerald-600 dark:text-emerald-400">
              +{formatCurrency(row.amount)}
            </span>
          }
        >
          <p className="truncate text-sm font-medium">{row.name || row.description}</p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {formatDate(row.date)}
            {row.reimbursesDescription
              ? ` · ${t("tx.rel.paysBack", { description: row.reimbursesDescription })}`
              : row.accountName
                ? ` · ${row.accountName}`
                : ""}
          </p>
        </PickerRow>
      ))}
    </PickerDialog>
  );
}
