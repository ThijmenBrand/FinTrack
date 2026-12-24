"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import { useAddToPot } from "@/hooks/use-pots";
import { useI18n } from "@/lib/i18n/client";
import { PickerDialog } from "@/components/picker-dialog";
import { PickerRow } from "@/components/picker-row";
import { Split } from "lucide-react";

interface PickerTransaction {
  id: string;
  date: string;
  description: string;
  amount: number;
  accountName: string | null;
  categoryName: string | null;
  categoryColor: string | null;
  groupId: string | null;
  groupName: string | null;
  /** Set on a split child, which joins a pot on its own (its parent can't). */
  parentTransactionId: string | null;
}

interface PotTransactionPickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  potId: string;
  potName: string;
  onAdded?: () => void;
}

export function PotTransactionPicker({
  open,
  onOpenChange,
  potId,
  potName,
  onAdded,
}: PotTransactionPickerProps) {
  const { t, formatCurrency, formatDate } = useI18n();
  const [addingId, setAddingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const { data: txData, isLoading: loading } = useQuery({
    queryKey: ["pot-picker-transactions"],
    // `flattenSplits`: the parts of a split are what joins a pot, each on its
    // own — the parent is a wrapper the pot endpoint refuses outright.
    queryFn: () => apiFetch<{ data: PickerTransaction[] }>("/api/transactions?limit=100&sortBy=date&sortOrder=desc&flattenSplits=true").then(r => r.data),
    enabled: open,
  });
  const transactions = txData ?? [];

  const addToPot = useAddToPot();

  const filtered = search
    ? transactions.filter((t) =>
        t.description.toLowerCase().includes(search.toLowerCase())
      )
    : transactions;

  const handleAdd = async (transactionId: string) => {
    setAddingId(transactionId);
    try {
      await addToPot.mutateAsync({ potId, transactionIds: [transactionId] });
      onAdded?.();
    } catch {
      // Announced by the mutation cache's onError (see QueryProvider).
    } finally {
      setAddingId(null);
    }
  };

  return (
    <PickerDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("pots.picker.addToTitle", { name: potName })}
      description={t("pots.picker.addToDescription")}
      search={search}
      onSearchChange={setSearch}
      searchPlaceholder={t("pots.picker.searchTransactions")}
      loading={loading}
      isEmpty={filtered.length === 0}
      emptyMessage={
        search
          ? t("pots.picker.noMatchingTransactions")
          : t("pots.picker.noRecentTransactions")
      }
      listClassName="max-h-[400px]"
    >
      {filtered.map((tx) => {
        const inThisPot = tx.groupId === potId;
        const inOtherPot = tx.groupId && tx.groupId !== potId;
        return (
          <PickerRow
            key={tx.id}
            className={
              inThisPot
                ? "border-primary bg-primary/5 opacity-60"
                : inOtherPot
                  ? "opacity-40 cursor-not-allowed"
                  : "hover:bg-muted/50"
            }
            onClick={() => !inThisPot && !inOtherPot && handleAdd(tx.id)}
            disabled={addingId !== null || !!inThisPot || !!inOtherPot}
            loading={addingId === tx.id}
            leading={
              tx.parentTransactionId ? (
                <Split
                  className="h-4 w-4 mr-3 shrink-0 text-muted-foreground"
                  aria-label={t("tx.split.childNote")}
                />
              ) : (
                <div className="w-4 mr-3 shrink-0" />
              )
            }
            trailing={
              <span
                className={`text-sm font-mono font-medium shrink-0 ml-3 ${
                  tx.amount >= 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-red-600 dark:text-red-400"
                }`}
              >
                {tx.amount >= 0 ? "+" : ""}
                {formatCurrency(tx.amount)}
              </span>
            }
          >
            <div className="flex items-center gap-2">
              <p className="text-sm font-medium truncate">{tx.description}</p>
              {inThisPot && (
                <span className="text-xs text-primary font-medium shrink-0">
                  {t("pots.picker.inPot")}
                </span>
              )}
              {inOtherPot && (
                <span className="text-xs text-muted-foreground shrink-0">
                  {t("pots.picker.inOtherPot", { name: tx.groupName ?? "" })}
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              {formatDate(tx.date)}
              {tx.accountName ? ` · ${tx.accountName}` : ""}
            </p>
          </PickerRow>
        );
      })}
    </PickerDialog>
  );
}
