"use client";

import { memo } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { TableCell, TableRow } from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { CategorizePopover, rowPot } from "@/components/categorize-popover";
import { PotCategoryPopover } from "@/components/pot-category-popover";
import { CategoryIcon } from "@/components/category-icon";
import { ConfirmDeleteButton } from "@/components/confirm-delete-button";
import {
  Package,
  Plus,
  Minus,
  Loader2,
  Pencil,
  Receipt,
  Undo2,
  Target,
  StickyNote,
  Filter,
  Split,
  Tag,
} from "lucide-react";
import { SplitBadge } from "@/components/split-badge";
import { TagBadge } from "@/components/tag-picker";
import type { Transaction, Category, Pot, PotRangeTotal, TransactionTag } from "@/types/api";
import { useI18n } from "@/lib/i18n/client";
import { useIsCategorizing } from "@/hooks/use-transactions";
import { useIsPotChanging } from "@/hooks/use-pots";
import { useLongPress } from "@/hooks/use-long-press";
import { cn, toIsoDate } from "@/lib/utils";
import { potPhase } from "@/lib/pot-budget";
import { displayPot } from "@/lib/split-pot";
import { UserAvatar } from "@/components/user-avatar";
import type { MessageKey } from "@/lib/i18n/translate";
import { Amount } from "./transaction-amount";
import { SplitChildCards, SplitChildTableRows, type SplitChildActions } from "./split-child-rows";
import { PotBadge } from "./pot-badge";
import { SAVING_ROW } from "./row-states";

const TYPE_BADGES: Record<
  string,
  { labelKey: MessageKey; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  income: { labelKey: "tx.type.income", variant: "default" },
  expense: { labelKey: "tx.type.expense", variant: "destructive" },
  internal_transfer: { labelKey: "tx.type.internalTransfer", variant: "secondary" },
  reimbursement: { labelKey: "tx.type.reimbursement", variant: "outline" },
};

type Layout = "table" | "card";

/** Re-exported for the callers that have always imported it from here. */
export { SAVING_ROW };

/**
 * The row's tags, kept short. A row can carry any number of them, but the line
 * it shares with the description has a job already — past two the rest become
 * a count, and the detail dialog has the full list.
 */
function RowTags({ tags, className }: { tags: TransactionTag[]; className: string }) {
  if (!tags.length) return null;
  const shown = tags.slice(0, 2);
  const rest = tags.length - shown.length;
  return (
    <>
      {shown.map((tag) => (
        <TagBadge key={tag.id} name={tag.name} className={className} />
      ))}
      {rest > 0 && (
        <Badge
          variant="secondary"
          className={`${className} font-normal`}
          // The names are one click away, in the dialog this row opens.
          title={tags.map((tag) => tag.name).join(", ")}
        >
          +{rest}
        </Badge>
      )}
    </>
  );
}

interface TransactionRowProps {
  tx: Transaction;
  layout: Layout;
  categories: Category[];
  /** False on a shared account: rules are the owner's config, not a member's. */
  canCreateRule: boolean;
  selected: boolean;
  /** Phone list only: a selection is open, so a tap toggles instead of opening. */
  selecting?: boolean;
  /** Phone list only: false when a day heading above the row already says it. */
  showDate?: boolean;
  hasPots: boolean;
  /** Render the who-added-it column. Off unless a shared account is in view. */
  showCreator: boolean;
  /** Active category filters — applied client-side to a split parent's children. */
  categoryFilters: string[];
  /* Every callback takes the row it acts on: a split part under this row gets
     the same controls and is a transaction of its own, and the page can hand
     every row the same functions — a closure per row would defeat the memo. */
  onToggleSelect: (id: string) => void;
  onOpen: (tx: Transaction) => void;
  onAddToPot: (tx: Transaction) => void;
  onRemoveFromPot: (tx: Transaction) => void;
  onReimburse: (tx: Transaction) => void;
  onUnlinkReimbursement: (tx: Transaction) => void;
  onContextMenu?: (e: React.MouseEvent, tx: Transaction) => void;
  onDelete: (id: string) => void | Promise<void>;
}

/** Memoised: ticking one checkbox must not re-render a page of 100 rows. */
export const TransactionRow = memo(function TransactionRow({
  tx,
  layout,
  categories,
  canCreateRule,
  selected,
  selecting = false,
  showDate = true,
  hasPots,
  showCreator,
  categoryFilters,
  onToggleSelect,
  onOpen,
  onAddToPot,
  onRemoveFromPot,
  onReimburse,
  onUnlinkReimbursement,
  onDelete,
  onContextMenu,
}: TransactionRowProps) {
  const { t, formatDate } = useI18n();
  const categorizing = useIsCategorizing(tx.id);
  // Pot membership has no optimistic update behind it, so without this the
  // row sits unchanged between the click and the refreshed list. A split
  // parent watches its PARTS: they are what a pot holds, and what its own
  // in-pot look is read from.
  const potSaving = useIsPotChanging(
    tx.isSplitParent ? (tx.splits ?? []).map((s) => s.id) : tx.id,
  );
  const saving = categorizing || potSaving;
  // Phones have no checkbox column: press and hold a row to start selecting.
  const longPress = useLongPress(() => onToggleSelect(tx.id));
  const isTransfer = tx.type === "internal_transfer";
  const isReimbursement = tx.type === "reimbursement";
  // A split parent carries no pot of its own — the pot endpoint refuses a
  // wrapper — but once every part is in one pot the whole transaction is, and
  // it has to read like any other row in a pot.
  const shownPot = displayPot(tx);
  const isInPot = !!shownPot;
  const hasReimbursements = tx.reimbursementCount > 0;
  // Your own rows say nothing here — the detail dialog still credits you.
  const creatorName = tx.createdBySelf ? null : tx.createdByName;
  const typeInfo = isTransfer
    ? TYPE_BADGES.internal_transfer
    : (TYPE_BADGES[tx.type] || TYPE_BADGES.expense);

  // Splits never appear as their own top-level row — the parent carries them
  // in `splits`, filtered down to whatever category filter is active so the
  // indented list matches what the filter promises.
  //
  // The server also matches a parent whose child's POT carries the filtered
  // category (see parentHasChildInCategories), and a child row doesn't carry
  // its pot's category, so that match is invisible here. Rather than render a
  // parent with nothing under it, fall back to showing every part: the row is
  // in the list for a reason the filter can't see from here.
  const matching = tx.isSplitParent && tx.splits ? tx.splits : [];
  const filtered = categoryFilters.length
    ? matching.filter((c) => c.categoryId && categoryFilters.includes(c.categoryId))
    : matching;
  const splits = filtered.length ? filtered : matching;
  const splitActions: SplitChildActions = {
    hasPots,
    onAddToPot,
    onRemoveFromPot,
    onReimburse,
    onUnlinkReimbursement,
    onContextMenu,
  };

  if (layout === "card") {
    // With the day in a heading above, the second line has room for what the
    // phone list otherwise never shows: the category. A missing one is the
    // thing to review, so it says so in amber.
    const needsCategory =
      !tx.categoryName && !tx.isSplitParent && (tx.type === "expense" || tx.type === "income");
    const detail = showDate ? formatDate(tx.date) : tx.categoryName;
    return (
      <>
        <div
          aria-busy={saving}
          className={cn(
            "flex min-h-[4.25rem] cursor-pointer select-none items-center gap-3 px-4 py-2.5 transition-colors [-webkit-touch-callout:none] active:bg-muted/60",
            selected && "bg-primary/5",
            (isReimbursement || isInPot) && "opacity-60",
            saving && SAVING_ROW,
          )}
          {...longPress.handlers}
          onClick={() => {
            if (longPress.consumeLongPress()) return;
            if (selecting) onToggleSelect(tx.id);
            else onOpen(tx);
          }}
          onContextMenu={(e) => {
            // A held finger already selected the row; only a mouse gets the menu.
            if (longPress.lastPointerWasTouch()) {
              e.preventDefault();
              return;
            }
            onContextMenu?.(e, tx);
          }}
        >
          {selecting && (
            <span onClick={(e) => e.stopPropagation()} className="flex shrink-0 animate-in fade-in zoom-in-75 duration-150">
              <Checkbox
                checked={selected}
                onCheckedChange={() => onToggleSelect(tx.id)}
                aria-label={t("tx.row.selectTransaction")}
                className="h-6 w-6 rounded-full [&_svg]:h-4 [&_svg]:w-4"
              />
            </span>
          )}
          {tx.isSplitParent ? (
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted">
              <Split className="h-[18px] w-[18px] text-muted-foreground" />
            </div>
          ) : selecting ? (
            <CategoryIcon
              icon={tx.categoryIcon}
              color={tx.categoryColor}
              size="md"
              className="h-10 w-10"
            />
          ) : (
            // The icon is the category, so tapping it changes the category —
            // two taps from the list instead of a trip through the detail
            // sheet. The span keeps those taps (and the sheet's, which bubble
            // through the portal) away from the row's open and long-press.
            <span
              className="shrink-0"
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.stopPropagation()}
            >
              <CategorizePopover
                transactionId={tx.id}
                transactionDescription={tx.name || tx.description}
                transactionText={{ name: tx.name, description: tx.description }}
                currentCategoryId={tx.categoryId}
                currentCategoryName={tx.categoryName}
                currentCategoryColor={tx.categoryColor}
                currentCategoryIcon={tx.categoryIcon}
                currentSubLineId={tx.subLineId}
                currentSubLineName={tx.subLineName}
                currentRecurringId={tx.recurringTransactionId}
                pot={rowPot(tx, canCreateRule)}
                currentPotCategoryId={tx.potCategoryId}
                currentPotCategoryName={tx.potCategoryName}
                categories={categories}
                accountId={tx.accountId}
                canCreateRule={canCreateRule}
                trigger={
                  <button
                    type="button"
                    aria-label={tx.categoryName
                      ? t("tx.row.changeCategory", { category: tx.categoryName })
                      : t("categorize.trigger")}
                    className="flex rounded-full transition-transform active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {needsCategory ? (
                      // Amber, dashed: the slot is empty and waiting — the
                      // same attention state the "Uncategorized" label uses.
                      <span className="flex h-10 w-10 items-center justify-center rounded-full border-[1.5px] border-dashed border-amber-500/70 bg-amber-500/10 text-amber-600 dark:text-amber-400">
                        <Tag className="h-[18px] w-[18px]" />
                      </span>
                    ) : (
                      <CategoryIcon
                        icon={tx.categoryIcon}
                        color={tx.categoryColor}
                        size="md"
                        className="h-10 w-10"
                      />
                    )}
                  </button>
                }
              />
            </span>
          )}

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5">
              <p className={cn("truncate text-[15px] font-medium leading-snug", isInPot && "line-through")}>
                {tx.name || tx.description}
              </p>
              {tx.isSplitParent && <SplitBadge className="text-[10px] px-1 py-0 shrink-0" />}
              {shownPot && (
                <PotBadge
                  groupId={shownPot.id}
                  groupName={shownPot.name}
                  className="text-[10px] px-1 py-0 shrink-0 gap-0.5"
                />
              )}
              <RowTags tags={tx.tags ?? []} className="h-auto text-[10px] px-1.5 py-0 shrink-0 gap-0.5" />
            </div>
            <p className="truncate text-[13px] text-muted-foreground">
              {!showDate && needsCategory ? (
                <span className="text-amber-600 dark:text-amber-400">
                  {t("common.uncategorized")}
                </span>
              ) : (
                detail
              )}
              {tx.accountName && (detail || needsCategory) && " · "}
              {tx.accountName}
            </p>
            {isReimbursement && tx.reimbursesDescription && (
              <p className="text-xs text-muted-foreground truncate mt-0.5">
                {t("tx.row.reimburses", { description: tx.reimbursesDescription })}
              </p>
            )}
            {creatorName && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground truncate mt-0.5">
                <UserAvatar
                  name={creatorName}
                  image={tx.createdByImage}
                  className="h-4 w-4 text-[8px]"
                />
                {t("tx.row.addedBy", { name: creatorName })}
              </p>
            )}
          </div>

          <div className="text-right shrink-0">
            <Amount tx={tx} large inPot={isInPot} />
          </div>
        </div>
        {splits.length > 0 && (
          <SplitChildCards splits={splits} onOpen={onOpen} onContextMenu={onContextMenu} />
        )}
      </>
    );
  }

  return (
    <>
      <TableRow
        aria-busy={saving}
        className={`cursor-pointer ${isReimbursement || isInPot ? "opacity-60" : ""} ${
          saving ? SAVING_ROW : ""
        }`}
        onClick={() => onOpen(tx)}
        onContextMenu={(e) => onContextMenu?.(e, tx)}
      >
        <TableCell onClick={(e) => e.stopPropagation()}>
          <Checkbox
            checked={selected}
            onCheckedChange={() => onToggleSelect(tx.id)}
            aria-label={t("tx.row.selectTransaction")}
          />
        </TableCell>
        {showCreator && (
          <TableCell>
            {creatorName && (
              <UserAvatar
                name={creatorName}
                image={tx.createdByImage}
                // The only content in this cell, so it carries its own name.
                alt={t("tx.row.addedBy", { name: creatorName })}
                className="h-6 w-6 text-[10px]"
                title={t("tx.row.addedBy", { name: creatorName })}
              />
            )}
          </TableCell>
        )}
        <TableCell className="whitespace-nowrap text-sm">
          <span className={isInPot ? "line-through" : ""}>{formatDate(tx.date)}</span>
        </TableCell>
        <TableCell className="max-w-[150px] sm:max-w-[300px] text-sm font-medium">
          <div className="flex items-center gap-1.5">
            <span className={`truncate ${isInPot ? "line-through" : ""}`}>{tx.name || tx.description}</span>
            {tx.notes && (
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <StickyNote className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-label={t("tx.row.hasNote")} />
                  </TooltipTrigger>
                  <TooltipContent side="top" className="max-w-xs whitespace-pre-wrap break-words">
                    {tx.notes}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}
            {shownPot && (
              <PotBadge
                groupId={shownPot.id}
                groupName={shownPot.name}
                className="text-[10px] px-1.5 py-0 shrink-0 gap-0.5"
              />
            )}
            <RowTags tags={tx.tags ?? []} className="h-auto text-[10px] px-1.5 py-0 shrink-0 gap-0.5" />
          </div>
          {tx.name && tx.description && tx.description !== tx.name && (
            <div className={`text-xs text-muted-foreground truncate mt-0.5 ${isInPot ? "line-through" : ""}`}>
              {tx.description}
            </div>
          )}
          {isReimbursement && tx.reimbursesDescription && (
            <div className="text-xs text-muted-foreground truncate mt-0.5">
              {t("tx.row.reimburses", { description: tx.reimbursesDescription })}
            </div>
          )}
          {/* Only set on shared-account rows — a solo account never needs to say who. */}
          {creatorName && (
            <div className="text-xs text-muted-foreground truncate mt-0.5">
              {t("tx.row.addedBy", { name: creatorName })}
            </div>
          )}
        </TableCell>
        <TableCell className="text-sm text-muted-foreground whitespace-nowrap hidden 2xl:table-cell">
          <span className={isInPot ? "line-through" : ""}>{tx.accountName || "—"}</span>
        </TableCell>
        <TableCell onClick={(e) => e.stopPropagation()}>
          {tx.isSplitParent ? (
            <SplitBadge className="text-xs" />
          ) : (
            <CategorizePopover
              transactionId={tx.id}
              transactionDescription={tx.name || tx.description}
              transactionText={{ name: tx.name, description: tx.description }}
              currentCategoryId={tx.categoryId}
              currentCategoryName={tx.categoryName}
              currentCategoryColor={tx.categoryColor}
              currentCategoryIcon={tx.categoryIcon}
              currentSubLineId={tx.subLineId}
              currentSubLineName={tx.subLineName}
              currentRecurringId={tx.recurringTransactionId}
              pot={rowPot(tx, canCreateRule)}
              currentPotCategoryId={tx.potCategoryId}
              currentPotCategoryName={tx.potCategoryName}
              categories={categories}
              accountId={tx.accountId}
              canCreateRule={canCreateRule}
            />
          )}
        </TableCell>
        <TableCell className="hidden 2xl:table-cell">
          <div className="flex items-center gap-1">
            <Badge variant={typeInfo.variant} className="text-xs">
              {isTransfer && tx.linkedTransactionId
                ? t("tx.row.transferTo", {
                    account: tx.linkedAccountName || t("tx.row.anotherAccount"),
                  })
                : t(typeInfo.labelKey)}
            </Badge>
            {hasReimbursements && (
              <Badge variant="outline" className="text-xs gap-0.5">
                <Receipt className="h-3 w-3" />
                {tx.reimbursementCount}
              </Badge>
            )}
          </div>
        </TableCell>
        <TableCell className="text-right whitespace-nowrap">
          <Amount tx={tx} inPot={isInPot} />
        </TableCell>
        <TableCell onClick={(e) => e.stopPropagation()}>
          <div className="flex gap-1">
            {hasPots && !tx.groupId && !tx.isSplitParent && (
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground hover:text-foreground transition-colors"
                title={t("tx.row.addToPot")}
                disabled={potSaving}
                onClick={() => onAddToPot(tx)}
              >
                {potSaving ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Package className="h-3 w-3" />
                )}
              </Button>
            )}
            {/* `shownPot` and not `tx.groupId`, so a split whose every part is
                in one pot can be taken back out from the row that says it is
                in one — the page clears the parts behind it. */}
            {shownPot && (
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground hover:text-foreground transition-colors"
                title={t("tx.row.removeFromPot")}
                disabled={potSaving}
                onClick={() => onRemoveFromPot(tx)}
              >
                {potSaving ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Minus className="h-3 w-3" />
                )}
              </Button>
            )}
            {(tx.type === "income" || isReimbursement) && !tx.isSplitParent && (
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground hover:text-foreground transition-colors"
                title={isReimbursement ? t("tx.row.linkToExpenses") : t("tx.row.markReimbursement")}
                onClick={() => onReimburse(tx)}
              >
                <Receipt className="h-3 w-3" />
              </Button>
            )}
            {isReimbursement && (
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 text-muted-foreground hover:text-foreground transition-colors"
                title={t("tx.row.unlinkReimbursement")}
                onClick={() => onUnlinkReimbursement(tx)}
              >
                <Undo2 className="h-3 w-3" />
              </Button>
            )}
            {/* A split part is only ever removed by editing or undoing the
                split — deleting one on its own would break the sum its parent
                promises, and the server refuses it. It reaches this layout
                when the list is narrowed to a pot it belongs to. */}
            {!tx.parentTransactionId && (
              <ConfirmDeleteButton onConfirm={() => onDelete(tx.id)} label={t("tx.row.deleteTransaction")} />
            )}
          </div>
        </TableCell>
      </TableRow>
      {splits.length > 0 && (
        <SplitChildTableRows
          splits={splits}
          showCreator={showCreator}
          onOpen={onOpen}
          actions={splitActions}
        />
      )}
    </>
  );
});

interface PotRowProps {
  pot: Pot;
  /** Pot net over the filtered range; falls back to the lifetime net. */
  rangeTotal?: PotRangeTotal;
  layout: Layout;
  /** Mirrors TransactionRow — keeps the summary row's cells aligned. */
  showCreator: boolean;
  categories: Category[];
  onAddTransactions: () => void;
  onEdit: () => void;
  onDelete: () => void | Promise<void>;
}

export function PotRow({
  pot,
  rangeTotal,
  layout,
  showCreator,
  categories,
  onAddTransactions,
  onEdit,
  onDelete,
}: PotRowProps) {
  const { t, plural, formatCurrency, formatDate, formatDayMonth } = useI18n();
  const progressWidth =
    pot.targetAmount != null && pot.targetAmount > 0
      ? `${Math.min(100, Math.round((pot.fundedAmount / pot.targetAmount) * 100))}%`
      : "0%";

  // Show the range figures so the row reconciles with the totals card above;
  // `isPartial` flags that the filters hide part of the pot.
  const amount = rangeTotal ? rangeTotal.net : pot.netAmount;
  const count = rangeTotal ? rangeTotal.memberCount : pot.transactionCount;
  const partialLabel = rangeTotal?.isPartial
    ? t("tx.row.partialLabel", {
        shown: rangeTotal.memberCount,
        total: rangeTotal.totalMemberCount,
        net: `${pot.netAmount >= 0 ? "+" : ""}${formatCurrency(pot.netAmount)}`,
      })
    : null;

  // Funding progress only while a bare total is being saved toward; an
  // itemized plan (or one whose day has come) is being spent, and its
  // fundedAmount says nothing about that. Otherwise the date stands alone.
  const saving = potPhase(pot, toIsoDate(new Date())) === "saving";
  const dateOnly = !saving && pot.targetDate ? formatDayMonth(pot.targetDate) : null;

  if (layout === "card") {
    return (
      <div className="flex items-center gap-3 px-4 py-3 bg-muted/40 border-t-2">
        <div className="w-9 h-9 rounded-full bg-muted flex items-center justify-center shrink-0">
          <Package className="h-4 w-4 text-muted-foreground" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold truncate">{pot.name}</p>
          <p className="text-xs text-muted-foreground">
            {plural(count, "common.transactions.one", "common.transactions.other")}
            {partialLabel && ` · ${t("tx.row.inRangeSuffix")}`}
          </p>
          {dateOnly && <p className="text-[10px] text-muted-foreground">{dateOnly}</p>}
          {saving && pot.targetAmount != null && pot.targetDate && (
            <div className="mt-1 space-y-1">
              <p className="text-[10px] text-muted-foreground flex items-center gap-1">
                <Target className="h-2.5 w-2.5" />
                {t("tx.row.targetBy", {
                  funded: formatCurrency(pot.fundedAmount),
                  target: formatCurrency(pot.targetAmount),
                  date: formatDate(pot.targetDate),
                })}
              </p>
              {pot.targetAmount > 0 && (
                <div className="h-1 w-full bg-muted rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full bg-primary transition-all duration-500"
                    style={{ width: progressWidth }}
                  />
                </div>
              )}
            </div>
          )}
        </div>
        <span
          className={`text-sm font-mono font-semibold shrink-0 ${
            amount >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"
          }`}
          title={partialLabel ?? undefined}
        >
          {amount >= 0 ? "+" : ""}{formatCurrency(amount)}
        </span>
        <div className="flex gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 text-muted-foreground"
            onClick={onAddTransactions}
          >
            <Plus className="h-3 w-3" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 text-muted-foreground"
            aria-label={t("tx.row.editPot")}
            onClick={onEdit}
          >
            <Pencil className="h-3 w-3" />
          </Button>
          <ConfirmDeleteButton onConfirm={onDelete} label={t("tx.row.deletePot")} />
        </div>
      </div>
    );
  }

  return (
    /* The band that heads a pot's run of transactions — roomier than the rows
       it owns, and not clickable, so it doesn't light up under the cursor. */
    <TableRow className="bg-muted/40 hover:bg-muted/40 border-t-2 [&>td]:py-3">
      <TableCell />
      {/* No colSpan anywhere in this table — every column needs its cell. */}
      {showCreator && <TableCell />}
      {/* The date column is the left rail: a marker here says a group starts,
          where every other row says when it happened. */}
      <TableCell className="whitespace-nowrap">
        <Package
          className="h-4 w-4 text-muted-foreground"
          aria-label={t("tx.row.potBadge")}
        />
      </TableCell>
      <TableCell className="max-w-[150px] sm:max-w-[300px] text-sm">
        <div className="space-y-1.5">
          <div className="flex items-baseline gap-2">
            <span className="font-semibold truncate" title={pot.name}>
              {pot.name}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {t("tx.row.txCount", { count })}
              {partialLabel && (
                <>
                  {" · "}
                  <TooltipProvider>
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="cursor-help underline decoration-dotted underline-offset-2">
                          <Filter className="mr-0.5 inline h-2.5 w-2.5 align-[-0.1em]" />
                          {t("tx.row.inRangeSuffix")}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent side="top">{partialLabel}</TooltipContent>
                    </Tooltip>
                  </TooltipProvider>
                </>
              )}
            </span>
          </div>
          {/* Funding progress is a savings-target thing; a budget total with no
              date isn't being saved toward. The bar carries its own figures so
              it reads as a measure, not a stray rule under the name. */}
          {dateOnly && <div className="text-xs text-muted-foreground">{dateOnly}</div>}
          {saving && pot.targetAmount != null && pot.targetDate && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              {pot.targetAmount > 0 && (
                <span className="h-1 w-20 shrink-0 overflow-hidden rounded-full bg-muted-foreground/20">
                  <span
                    className="block h-full rounded-full bg-primary transition-all duration-500"
                    style={{ width: progressWidth }}
                  />
                </span>
              )}
              <span className="truncate">
                {t("tx.row.targetBy", {
                  funded: formatCurrency(pot.fundedAmount),
                  target: formatCurrency(pot.targetAmount),
                  date: formatDayMonth(pot.targetDate),
                })}
              </span>
            </div>
          )}
        </div>
      </TableCell>
      <TableCell className="hidden 2xl:table-cell">
      </TableCell>
      <TableCell onClick={(e) => e.stopPropagation()}>
        <PotCategoryPopover
          potId={pot.id}
          potName={pot.name}
          currentCategoryId={pot.categoryId}
          currentCategoryName={pot.categoryName}
          currentCategoryColor={pot.categoryColor}
          categories={categories}
        />
      </TableCell>
      <TableCell className="hidden 2xl:table-cell">
        <Badge variant="outline" className="text-xs">
          {t("tx.row.potBadge")}
        </Badge>
      </TableCell>
      <TableCell className="text-right whitespace-nowrap">
        <span
          className={`font-mono text-sm font-semibold ${
            amount >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"
          }`}
          title={partialLabel ?? undefined}
        >
          {amount >= 0 ? "+" : ""}{formatCurrency(amount)}
        </span>
      </TableCell>
      <TableCell>
        <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            title={t("tx.row.addTransactionsToPot")}
            onClick={onAddTransactions}
          >
            <Plus className="h-3 w-3" />
          </Button>
          <Button
            size="icon"
            variant="ghost"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            title={t("tx.row.editPot")}
            onClick={onEdit}
          >
            <Pencil className="h-3 w-3" />
          </Button>
          <ConfirmDeleteButton onConfirm={onDelete} label={t("tx.row.deletePot")} />
        </div>
      </TableCell>
    </TableRow>
  );
}
