"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronDown, MoreHorizontal, Package, Pencil, Plus, SquareArrowOutUpRight, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody } from "@/components/ui/table";
import { QueryError } from "@/components/query-error";
import { useMediaQuery } from "@/hooks/use-browser";
import { useTransactions } from "@/hooks/use-transactions";
import { useI18n } from "@/lib/i18n/client";
import { potPhase } from "@/lib/pot-budget";
import { cn, toIsoDate } from "@/lib/utils";
import type { Pot, PotRangeTotal, Transaction } from "@/types/api";
import { LIST_TABLE } from "./columns";
import type { RowDate, RowLayout } from "./transaction-row";
import { TransactionDays } from "./transaction-days";

export type PotView = "date" | "pot";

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
        <DropdownMenuItem asChild>
          <Link href={`/pots?pot=${pot.id}`}>
            <SquareArrowOutUpRight />
            {t("tx.pots.open")}
          </Link>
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

const PANEL = "glass rounded-xl border text-card-foreground";

/** One pot above the list; a click narrows the list to it. */
function PotCard({
  item,
  onSelect,
  ...actions
}: { item: PotInRange; onSelect: (id: string) => void } & PotActions) {
  const { pot, range } = item;
  const facts = usePotFacts(item);
  return (
    <li
      className={cn(
        PANEL,
        "relative flex w-[270px] shrink-0 snap-start flex-col gap-2 p-3 pl-4 transition-colors hover:bg-muted/40 md:w-auto md:min-w-[260px] md:max-w-[400px] md:flex-1",
      )}
    >
      <div className="flex items-center gap-2">
        <Package className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        {/* Stretched over the card, so all of it is the button; the menu and
            the figure's tooltip sit above it. */}
        <button
          type="button"
          onClick={() => onSelect(pot.id)}
          className="min-w-0 flex-1 truncate text-left text-sm font-medium after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
        >
          {pot.name}
        </button>
        <PotNet net={range.net} title={facts.partial} className="relative" />
        <div className="relative -my-1">
          <PotMenu pot={pot} {...actions} />
        </div>
      </div>
      {facts.progress !== null && <PotBar progress={facts.progress} over={facts.over} />}
      <p className="text-[13px] leading-5 text-muted-foreground">
        {facts.count}
        {facts.goal && <>, {facts.goal}</>}
      </p>
    </li>
  );
}

/** The pot the list is narrowed to, and the way back out of it. */
export function PotHeader({
  item,
  onShowAll,
  ...actions
}: { item: PotInRange; onShowAll: () => void } & PotActions) {
  const { t } = useI18n();
  const { pot, range } = item;
  const facts = usePotFacts(item);
  return (
    <section aria-label={pot.name} className={cn(PANEL, "space-y-3 p-4")}>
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
          <Button variant="outline" size="sm" onClick={onShowAll}>
            {t("tx.pots.showAll")}
          </Button>
          <PotMenu pot={pot} {...actions} />
        </div>
      </div>
      {facts.progress !== null && <PotBar progress={facts.progress} over={facts.over} />}
    </section>
  );
}

/** The list's own filters that also decide what a pot holds in view. */
export interface PotScope {
  accountId?: string;
  dateFrom?: string;
  dateTo?: string;
  /** The search, when a period was typed in it. */
  periodOf?: string;
  excludeTypes?: string[];
}

/** The most rows the API hands out at once; past it the pot opens by itself. */
const PANEL_ROWS = 100;

type RenderRow = (tx: Transaction, layout: RowLayout, date: RowDate) => ReactNode;

/** Every member of one pot in range, split parts on their own: transfers aside, what its net adds up. */
function PotMembers({
  item,
  scope,
  renderRow,
  onSelect,
}: {
  item: PotInRange;
  scope: PotScope;
  renderRow: RenderRow;
  onSelect: (id: string) => void;
}) {
  const { t } = useI18n();
  const isDesktop = useMediaQuery("(min-width: 48rem)");
  const { data, isLoading, isFetching, error, refetch } = useTransactions({
    ...scope,
    groupId: item.pot.id,
    limit: PANEL_ROWS,
    sortBy: "date",
    sortOrder: "desc",
  });
  if (isLoading) {
    return (
      <div className="space-y-3 border-t p-4" aria-busy>
        {Array.from({ length: Math.min(item.range.memberCount, 4) }, (_, i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
    );
  }
  if (error) {
    return <QueryError error={error} onRetry={() => refetch()} retrying={isFetching} variant="inline" />;
  }
  const rows = data?.data ?? [];
  const total = data?.pagination.total ?? 0;
  if (!rows.length) {
    return <p className="border-t p-4 text-sm text-muted-foreground">{t("tx.pots.empty")}</p>;
  }
  const layout = isDesktop ? "table" : "card";
  const list = (
    <TransactionDays
      transactions={rows}
      layout={layout}
      byDay
      headings={false}
      renderRow={(tx, date) => renderRow(tx, layout, date)}
    />
  );
  return (
    <div className="border-t">
      {isDesktop ? (
        <Table className={LIST_TABLE}>
          <TableBody>{list}</TableBody>
        </Table>
      ) : (
        list
      )}
      {total > rows.length && (
        <div className="border-t p-2 text-center">
          <Button variant="ghost" size="sm" onClick={() => onSelect(item.pot.id)}>
            {t("tx.pots.showRest", { count: total })}
          </Button>
        </div>
      )}
    </div>
  );
}

function PotPanel({
  item,
  startOpen,
  scope,
  renderRow,
  onSelect,
  ...actions
}: {
  item: PotInRange;
  startOpen: boolean;
  scope: PotScope;
  renderRow: RenderRow;
  onSelect: (id: string) => void;
} & PotActions) {
  const { pot, range } = item;
  const [open, setOpen] = useState(startOpen);
  const facts = usePotFacts(item);
  return (
    <li className={cn(PANEL, "overflow-clip")}>
      <div className="relative flex items-center gap-3 py-3 pl-4 pr-3">
        <Package className="h-4 w-4 shrink-0 text-primary" aria-hidden />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold">
            <button
              type="button"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
              className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
            >
              {pot.name}
            </button>
          </h3>
          <p className="truncate text-[13px] text-muted-foreground">
            {facts.count}
            {/* A phone has no width for it here; the pot's card has it. */}
            {facts.goal && <span className="max-md:hidden">, {facts.goal}</span>}
          </p>
        </div>
        <PotNet net={range.net} title={facts.partial} className="relative" />
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
            open && "rotate-180",
          )}
          aria-hidden
        />
        <div className="relative">
          <PotMenu pot={pot} {...actions} />
        </div>
      </div>
      {open && (
        <PotMembers item={item} scope={scope} renderRow={renderRow} onSelect={onSelect} />
      )}
    </li>
  );
}

/** Panels that load right away; the rest wait to be opened. */
const OPEN_PANELS = 3;

/**
 * The pots the list touches, above it. By date they are a strip of cards that
 * each filter the list; by pot each one opens into its own rows, and the list
 * below holds what is in none of them.
 */
export function PotSection({
  items,
  view,
  onViewChange,
  scope,
  renderRow,
  onSelect,
  ...actions
}: {
  items: PotInRange[];
  view: PotView;
  onViewChange: (view: PotView) => void;
  scope: PotScope;
  renderRow: RenderRow;
  onSelect: (id: string) => void;
} & PotActions) {
  const { t } = useI18n();
  return (
    <section aria-label={t("tx.pots.heading")} className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-medium">{t("tx.pots.heading")}</h2>
        <Segmented
          name="tx-pot-view"
          legend={t("tx.pots.viewLabel")}
          value={view}
          onChange={onViewChange}
          options={[
            { value: "date", label: t("tx.pots.byDate") },
            { value: "pot", label: t("tx.pots.byPot") },
          ]}
        />
      </div>
      {view === "date" ? (
        <ul className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-1">
          {items.map((item) => (
            <PotCard key={item.pot.id} item={item} onSelect={onSelect} {...actions} />
          ))}
        </ul>
      ) : (
        <ul className="space-y-3">
          {items.map((item, i) => (
            <PotPanel
              key={item.pot.id}
              item={item}
              startOpen={i < OPEN_PANELS}
              scope={scope}
              renderRow={renderRow}
              onSelect={onSelect}
              {...actions}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
