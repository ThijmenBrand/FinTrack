"use client";

import type { ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { CategoryPath } from "@/components/category-path";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TableCell, TableRow } from "@/components/ui/table";
import type { Transaction } from "@/types/api";
import { useI18n } from "@/lib/i18n/client";
import { useIsPotChanging } from "@/hooks/use-pots";
import { useRepayments } from "@/hooks/use-transactions";
import { wholeSplitPot } from "@/lib/split-pot";
import { cn } from "@/lib/utils";
import { Amount } from "./transaction-amount";
import { COL } from "./columns";
import { NoteMark } from "./note-mark";
import { RelationLine } from "./relation-line";
import { SAVING_ROW } from "./row-states";

type OpenMenu = (e: React.MouseEvent, tx: Transaction) => void;

interface FoldProps {
  tx: Transaction;
  layout: "table" | "card";
  onOpen: (tx: Transaction) => void;
  onContextMenu?: OpenMenu;
  onFilterPot?: (potId: string) => void;
  /** Active category filters: the parts they are not about step back. */
  categoryFilters: string[];
  /** Mirror the row's own columns; see TransactionRow. */
  showCreator: boolean;
  simple: boolean;
  showPot: boolean;
}

/** The "⋯" button of a row or a part; opens the same menu as a right-click. */
export function RowMenuButton({ tx, onContextMenu }: { tx: Transaction; onContextMenu: OpenMenu }) {
  const { t } = useI18n();
  return (
    <Button
      variant="ghost"
      size="icon"
      className="h-8 w-8 text-muted-foreground hover:text-foreground"
      aria-haspopup="menu"
      aria-label={t("tx.row.actions", { name: tx.name || tx.description })}
      onClick={(e) => {
        e.stopPropagation();
        onContextMenu(e, tx);
      }}
    >
      <MoreHorizontal className="h-4 w-4" />
    </Button>
  );
}

/** One line of a fold, in the columns of the row it hangs under. */
function Line({
  layout,
  showCreator,
  simple,
  first,
  last,
  name,
  middle,
  amount,
  menu,
  busy,
  onClick,
  onContextMenu,
}: {
  layout: "table" | "card";
  showCreator: boolean;
  simple: boolean;
  first?: boolean;
  last?: boolean;
  name: ReactNode;
  middle?: ReactNode;
  amount: ReactNode;
  menu?: ReactNode;
  busy?: boolean;
  onClick?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}) {
  // A real button when the line opens something; its click bubbles to the line.
  const title = onClick ? (
    <button
      type="button"
      className="block max-w-full truncate rounded-sm text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {name}
    </button>
  ) : (
    <span className="block truncate">{name}</span>
  );

  if (layout === "card") {
    return (
      <div
        aria-busy={busy}
        onClick={onClick}
        onContextMenu={onContextMenu}
        className={cn(
          "flex items-center gap-3 bg-muted/60 px-3 py-2 text-sm",
          first && "rounded-t-lg pt-2.5",
          last && "rounded-b-lg pb-2.5",
          onClick && "cursor-pointer active:bg-muted",
          busy && SAVING_ROW,
        )}
      >
        <div className="min-w-0 flex-1">
          {title}
          {middle && <div className="truncate text-[13px] text-muted-foreground">{middle}</div>}
        </div>
        <div className="shrink-0 text-right">{amount}</div>
      </div>
    );
  }

  // The well starts at the name, not at the edge of the table: the cells left
  // of it stay clear, so the fold reads as belonging to the row above.
  const well = cn(
    "bg-muted/60 transition-colors",
    onClick && "group-hover/line:bg-muted",
    first && "pt-2.5",
    last && "pb-2.5",
  );
  return (
    <TableRow
      aria-busy={busy}
      onClick={onClick}
      onContextMenu={onContextMenu}
      className={cn(
        "group/line border-0 hover:bg-transparent",
        onClick && "cursor-pointer",
        busy && SAVING_ROW,
      )}
    >
      {!simple && <TableCell className={cn(COL.check, "py-0")} />}
      {showCreator && <TableCell className={cn(COL.creator, "py-0")} />}
      <TableCell className={cn(COL.date, "py-0")} />
      <TableCell
        className={cn(
          COL.name,
          "relative py-1.5 pl-[56px] text-sm",
          "before:absolute before:inset-y-0 before:left-11 before:right-0 before:bg-muted/60 before:transition-colors",
          onClick && "group-hover/line:before:bg-muted",
          first && "pt-2.5 before:rounded-tl-lg",
          last && "pb-2.5 before:rounded-bl-lg",
        )}
      >
        <div className="relative">{title}</div>
      </TableCell>
      {!simple && <TableCell className={cn(COL.account, "py-1.5", well)} />}
      <TableCell className={cn(COL.category, "py-1.5 text-sm text-muted-foreground", well)}>
        {middle}
      </TableCell>
      <TableCell className={cn(COL.amount, simple && "pr-4", "py-1.5", well)}>{amount}</TableCell>
      {!simple && (
        <TableCell className={cn(COL.menu, well, "py-0", first && "pt-1", last && "pb-1")} onClick={(e) => e.stopPropagation()}>
          {menu}
        </TableCell>
      )}
    </TableRow>
  );
}

function SplitPart({
  part,
  parent,
  first,
  last,
  ...fold
}: Omit<FoldProps, "tx"> & { part: Transaction; parent: Transaction; first: boolean; last: boolean }) {
  const { t } = useI18n();
  // Nothing about a pot moves optimistically, so without this the line sits
  // unchanged from the click until the list comes back.
  const potSaving = useIsPotChanging(part.id);
  const { layout, onOpen, onContextMenu, onFilterPot, categoryFilters, showCreator, simple, showPot } =
    fold;
  // Every part stays on screen so they add up to the payment; the ones the
  // category filter is not about just step back.
  const aside =
    categoryFilters.length > 0 &&
    (parent.splits ?? []).some((s) => s.categoryId && categoryFilters.includes(s.categoryId)) &&
    !(part.categoryId && categoryFilters.includes(part.categoryId));
  const sub = part.potCategoryName ?? part.subLineName;
  // An untouched part repeats the payment's own text, which says nothing
  // here; its category is what tells it from the others.
  const own = part.description && part.description !== parent.description ? part.description : null;
  return (
    <Line
      layout={layout}
      showCreator={showCreator}
      simple={simple}
      first={first}
      last={last}
      busy={potSaving}
      onClick={() => onOpen(part)}
      onContextMenu={onContextMenu && ((e) => onContextMenu(e, part))}
      name={
        <span className={cn(aside && "text-muted-foreground")}>
          {own ?? sub ?? part.categoryName ?? part.description}
          <NoteMark notes={part.notes} />
        </span>
      }
      middle={
        <>
          {part.categoryName ? (
            <CategoryPath
              name={part.categoryName}
              sub={sub}
              className={cn(!aside && layout === "table" && "text-foreground")}
            />
          ) : (
            <span className="text-amber-600 dark:text-amber-400">{t("tx.cat.choose")}</span>
          )}
          <RelationLine
            // The line above already says whose part this is.
            tx={{ ...part, parentTransactionId: null }}
            onFilterPot={onFilterPot}
            // Said once on the payment itself when all of it is in one pot.
            showPot={showPot && !wholeSplitPot(parent)}
          />
        </>
      }
      amount={<Amount tx={part} />}
      menu={onContextMenu && <RowMenuButton tx={part} onContextMenu={onContextMenu} />}
    />
  );
}

/** Who paid an expense back, ending on what it really cost. */
function RepaymentLedger({ tx, ...fold }: FoldProps) {
  const { t, formatCurrency, formatDayMonth } = useI18n();
  const { data: repayments } = useRepayments(tx);
  const { layout, onOpen, onContextMenu, showCreator, simple } = fold;
  const line = { layout, showCreator, simple };
  const money = "font-mono text-sm tabular-nums whitespace-nowrap";
  return (
    <>
      <Line
        {...line}
        first
        name={t("tx.ledger.youPaid")}
        amount={<span className={money}>{formatCurrency(tx.amount)}</span>}
      />
      {repayments
        ? repayments.map((r) => (
            <Line
              key={r.id}
              {...line}
              onClick={() => onOpen(r)}
              onContextMenu={onContextMenu && ((e) => onContextMenu(e, r))}
              name={r.name || r.description}
              middle={t("tx.ledger.paidBackOn", { date: formatDayMonth(r.date) })}
              amount={
                <>
                  <span className={money}>+{formatCurrency(r.share)}</span>
                  {/* One payment can cover several expenses; only its share
                      counts here, or the lines would not add up. */}
                  {r.share !== r.amount && (
                    <span className="block text-xs text-muted-foreground">
                      {t("tx.amount.of", { amount: formatCurrency(r.amount) })}
                    </span>
                  )}
                </>
              }
              menu={onContextMenu && <RowMenuButton tx={r} onContextMenu={onContextMenu} />}
            />
          ))
        : Array.from({ length: tx.reimbursementCount }, (_, i) => (
            <Line
              key={i}
              {...line}
              name={<Skeleton className="h-4 w-32" />}
              amount={<Skeleton className="ml-auto h-4 w-16" />}
            />
          ))}
      <Line
        {...line}
        last
        name={<span className="font-semibold">{t("tx.ledger.yourCost")}</span>}
        amount={<span className={cn(money, "font-semibold")}>{formatCurrency(tx.effectiveAmount)}</span>}
      />
    </>
  );
}

/** What a row folds out: the parts of a split, or the ledger of a repaid expense. */
export function RowFold(props: FoldProps) {
  const { tx, layout } = props;
  const parts = tx.isSplitParent ? (tx.splits ?? []) : [];
  const { tx: _tx, ...fold } = props;
  void _tx;
  const lines = parts.length
    ? parts.map((part, i) => (
        <SplitPart
          key={part.id}
          {...fold}
          part={part}
          parent={tx}
          first={i === 0}
          last={i === parts.length - 1}
        />
      ))
    : tx.reimbursementCount > 0 && <RepaymentLedger {...props} />;
  if (!lines) return null;
  if (layout === "card") return <div className="ml-[52px] mr-4 pb-2.5">{lines}</div>;
  return (
    <>
      {lines}
      {/* Air under the well, so the next row does not sit on it. */}
      <tr aria-hidden className="h-2 border-0" />
    </>
  );
}
