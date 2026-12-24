"use client";

import { MoreHorizontal, Package, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useI18n } from "@/lib/i18n/client";
import { potPhase } from "@/lib/pot-budget";
import { cn, toIsoDate } from "@/lib/utils";
import type { Pot, PotRangeTotal } from "@/types/api";

/** A pot in view with what it did over the filtered dates. */
export interface PotInRange {
  pot: Pot;
  range: PotRangeTotal;
}

export interface PotActions {
  onAddTransactions: (pot: Pot) => void;
  onEdit: (pot: Pot) => void;
  onDelete: (pot: Pot) => void;
}

/** "3 transactions, €329.40 of €900.00 spent", and how far along the bar is. */
function usePotFacts({ pot, range }: PotInRange) {
  const { t, plural, formatCurrency, formatDayMonth } = useI18n();
  const count = plural(range.memberCount, "common.transactions.one", "common.transactions.other");
  const partial = range.isPartial
    ? t("tx.row.partialLabel", {
        shown: range.memberCount,
        total: range.totalMemberCount,
        net: `${pot.netAmount > 0 ? "+" : ""}${formatCurrency(pot.netAmount)}`,
      })
    : undefined;
  // Money put aside while a bare total is being saved toward; money spent once
  // its day has come or it has a plan. Both are lifetime figures: a target is
  // not something a date filter cuts up.
  const phase = potPhase(pot, toIsoDate(new Date()));
  const target = pot.targetAmount ?? 0;
  const done = phase === "saving" ? pot.fundedAmount : pot.spentAmount;
  const progress = phase === "none" || target <= 0 ? null : Math.min(100, (done / target) * 100);
  const goal =
    progress === null
      ? pot.targetDate && formatDayMonth(pot.targetDate)
      : phase === "saving" && pot.targetDate
        ? t("tx.row.targetBy", {
            funded: formatCurrency(done),
            target: formatCurrency(target),
            date: formatDayMonth(pot.targetDate),
          })
        : t("tx.pots.spentOf", { spent: formatCurrency(done), total: formatCurrency(target) });
  return {
    count: partial ? `${count} ${t("tx.row.inRangeSuffix")}` : count,
    partial,
    goal: goal || null,
    progress,
    over: phase === "spending" && done > target,
  };
}

function PotNet({ net, title, className }: { net: number; title?: string; className?: string }) {
  const { formatCurrency } = useI18n();
  return (
    <span
      title={title}
      className={cn(
        "shrink-0 whitespace-nowrap font-mono text-sm font-semibold tabular-nums",
        net > 0 && "text-emerald-600 dark:text-emerald-400",
        className,
      )}
    >
      {net > 0 ? "+" : ""}
      {formatCurrency(net)}
    </span>
  );
}

function PotBar({ progress, over }: { progress: number; over: boolean }) {
  return (
    <div className="h-1 overflow-hidden rounded-full bg-muted-foreground/20" aria-hidden>
      <div
        className={cn("h-full rounded-full", over ? "bg-destructive" : "bg-primary")}
        style={{ width: `${progress}%` }}
      />
    </div>
  );
}

function PotMenu({ pot, onAddTransactions, onEdit, onDelete }: { pot: Pot } & PotActions) {
  const { t } = useI18n();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground max-md:h-10 max-md:w-10"
          aria-label={t("tx.pots.actions", { name: pot.name })}
        >
          <MoreHorizontal className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuItem onSelect={() => onAddTransactions(pot)}>
          <Plus />
          {t("tx.row.addTransactionsToPot")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onEdit(pot)}>
          <Pencil />
          {t("tx.row.editPot")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-destructive focus:text-destructive"
          onSelect={() => onDelete(pot)}
        >
          <Trash2 />
          {t("tx.row.deletePot")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The pot the list is narrowed to, and the way back out of it. */
export function PotHeader({
  item,
  onOpen,
  onShowAll,
  ...actions
}: { item: PotInRange; onOpen: (pot: Pot) => void; onShowAll: () => void } & PotActions) {
  const { t } = useI18n();
  const { pot, range } = item;
  const facts = usePotFacts(item);
  return (
    <section aria-label={pot.name} className="glass space-y-3 rounded-xl border p-4 text-card-foreground">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Package className="h-5 w-5 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold">{pot.name}</h2>
          <p className="text-[13px] text-muted-foreground">
            {facts.count}
            {facts.goal && <>, {facts.goal}</>}
          </p>
        </div>
        <PotNet net={range.net} title={facts.partial} className="text-base" />
        <div className="flex items-center gap-1">
          <Button variant="outline" size="sm" onClick={() => onOpen(pot)}>
            {t("tx.pots.open")}
          </Button>
          <Button variant="ghost" size="sm" onClick={onShowAll}>
            {t("tx.pots.showAll")}
          </Button>
          <PotMenu pot={pot} {...actions} />
        </div>
      </div>
      {facts.progress !== null && <PotBar progress={facts.progress} over={facts.over} />}
    </section>
  );
}
