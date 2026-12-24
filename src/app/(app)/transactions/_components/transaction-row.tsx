"use client";

import { memo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { TableCell, TableRow } from "@/components/ui/table";
import { CategorizePopover, rowPot } from "@/components/categorize-popover";
import { CategoryIcon } from "@/components/category-icon";
import { CategoryPath } from "@/components/category-path";
import { HandCoins, Split, Tag } from "lucide-react";
import { TagBadge } from "@/components/tag-picker";
import type { Transaction, Category, TransactionTag } from "@/types/api";
import { useI18n } from "@/lib/i18n/client";
import { useIsCategorizing } from "@/hooks/use-transactions";
import { useIsPotChanging } from "@/hooks/use-pots";
import { useLongPress } from "@/hooks/use-long-press";
import { cn } from "@/lib/utils";
import { UserAvatar } from "@/components/user-avatar";
import { Amount } from "./transaction-amount";
import { COL } from "./columns";
import { formatRailDay } from "./day-heading";
import { NoteMark } from "./note-mark";
import { RelationLine } from "./relation-line";
import { RowFold, RowMenuButton } from "./row-fold";
import { SAVING_ROW } from "./row-states";

export type RowLayout = "table" | "card";

/**
 * How a row says when it happened. Sorted by date, a day is named once: by the
 * first row of it (`day`) or by a heading above the list, and the rest stay
 * quiet (`same-day`). In any other order every row carries its own (`full`).
 */
export type RowDate = "day" | "same-day" | "full";

/**
 * The row's tags, kept short. A row can carry any number of them, but the line
 * it shares with the description has a job already — past two the rest become
 * a count, and the detail dialog has the full list.
 */
function RowTags({ tags }: { tags: TransactionTag[] }) {
  if (!tags.length) return null;
  const className = "h-auto text-[10px] px-1.5 py-0 shrink-0 gap-0.5";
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

/** The round icon that opens a row: its category, or what it is instead. */
function RowIcon({ tx, needsCategory }: { tx: Transaction; needsCategory: boolean }) {
  const box = "flex h-9 w-9 shrink-0 items-center justify-center rounded-full max-md:h-10 max-md:w-10";
  if (needsCategory) {
    // Amber, dashed: the slot is empty and waiting.
    return (
      <span className={cn(box, "border-[1.5px] border-dashed border-amber-500/70 bg-amber-500/10 text-amber-600 dark:text-amber-400")}>
        <Tag className="h-4 w-4" />
      </span>
    );
  }
  const Stand = tx.isSplitParent ? Split : tx.type === "reimbursement" && !tx.categoryName ? HandCoins : null;
  if (Stand) {
    return (
      <span className={cn(box, "bg-muted text-muted-foreground")}>
        <Stand className="h-4 w-4" />
      </span>
    );
  }
  return (
    <CategoryIcon
      icon={tx.categoryIcon}
      color={tx.categoryColor}
      size="md"
      className={cn("max-md:h-10 max-md:w-10", !tx.categoryColor && "bg-muted")}
    />
  );
}

/** What a split's parts are filed under, since the split itself is not. */
function SplitCategories({ tx }: { tx: Transaction }) {
  const { plural } = useI18n();
  const parts = tx.splits ?? [];
  const missing = parts.filter((p) => !p.categoryName).length;
  const names = [...new Set(parts.map((p) => p.categoryName).filter((n) => n != null))];
  if (missing > 0) {
    return (
      <span className="truncate text-amber-600 dark:text-amber-400">
        {plural(missing, "tx.cat.missing.one", "tx.cat.missing.other")}
      </span>
    );
  }
  return (
    <span className="truncate text-muted-foreground">
      {names.length === 1 ? names[0] : plural(names.length, "tx.cat.count.one", "tx.cat.count.other")}
    </span>
  );
}

export interface TransactionRowProps {
  tx: Transaction;
  layout: RowLayout;
  date: RowDate;
  categories: Category[];
  /** False on a shared account: rules are the owner's config, not a member's. */
  canCreateRule: boolean;
  selected?: boolean;
  /** Phone list only: a selection is open, so a tap toggles instead of opening. */
  selecting?: boolean;
  /** Set for a moment on the expense a repayment just pointed at. */
  highlighted?: boolean;
  /** Render the who-added-it column. Off unless a shared account is in view. */
  showCreator?: boolean;
  /** Simple mode: no checkbox, no menu, no account column and no pots. */
  simple?: boolean;
  /** Off where the pot is already named above the rows. */
  showPot?: boolean;
  /** Active category filters, which a split's parts are matched against. */
  categoryFilters: string[];
  /** A filter may have matched a part: start with the parts in view. */
  revealParts?: boolean;
  /* Every callback takes the row it acts on: a split part under this row gets
     the same controls and is a transaction of its own, and the page can hand
     every row the same functions — a closure per row would defeat the memo. */
  /** Unset where rows cannot be selected, such as inside a pot's panel. */
  onToggleSelect?: (id: string) => void;
  onOpen: (tx: Transaction) => void;
  onContextMenu?: (e: React.MouseEvent, tx: Transaction) => void;
  onShowExpense?: (repayment: Transaction) => void;
  onFilterPot?: (potId: string) => void;
}

/** Memoised: ticking one checkbox must not re-render a page of 100 rows. */
export const TransactionRow = memo(function TransactionRow({
  tx,
  layout,
  date,
  categories,
  canCreateRule,
  selected = false,
  selecting = false,
  highlighted = false,
  showCreator = false,
  simple = false,
  showPot = !simple,
  categoryFilters,
  revealParts = false,
  onToggleSelect,
  onOpen,
  onContextMenu,
  onShowExpense,
  onFilterPot,
}: TransactionRowProps) {
  const { t, formatDate, formatDayMonth, intlLocale } = useI18n();
  const categorizing = useIsCategorizing(tx.id);
  // Pot membership has no optimistic update behind it, so without this the
  // row sits unchanged between the click and the refreshed list. A split
  // parent watches its PARTS: they are what a pot holds.
  const potSaving = useIsPotChanging(
    tx.isSplitParent ? (tx.splits ?? []).map((s) => s.id) : tx.id,
  );
  const saving = categorizing || potSaving;
  // Phones have no checkbox column: press and hold a row to start selecting.
  const longPress = useLongPress(() => onToggleSelect?.(tx.id));

  const canFold = (tx.isSplitParent && !!tx.splits?.length) || tx.reimbursementCount > 0;
  // Null until the user decides: a filter can turn on after the row is on
  // screen, and should still bring the part it matched into view.
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = canFold && (toggled ?? (revealParts && tx.isSplitParent));

  // Your own rows say nothing here — the detail dialog still credits you.
  const creatorName = tx.createdBySelf ? null : tx.createdByName;
  const name = tx.name || tx.description;
  // A missing category is the thing to review, so it says so in amber. A
  // transfer or a repayment has none to miss.
  const needsCategory =
    !tx.categoryName && !tx.isSplitParent && (tx.type === "expense" || tx.type === "income");

  const relation = (fallback: React.ReactNode) => (
    <RelationLine
      tx={tx}
      open={open}
      onToggle={canFold ? () => setToggled(!open) : undefined}
      onShowExpense={onShowExpense}
      onFilterPot={onFilterPot}
      showPot={showPot}
      fallback={fallback}
    />
  );
  const fold = open && (
    <RowFold
      tx={tx}
      layout={layout}
      onOpen={onOpen}
      onContextMenu={onContextMenu}
      onFilterPot={onFilterPot}
      categoryFilters={categoryFilters}
      showCreator={showCreator}
      simple={simple}
      showPot={showPot}
    />
  );
  const categorize = {
    transactionId: tx.id,
    transactionDescription: name,
    transactionText: { name: tx.name, description: tx.description },
    currentCategoryId: tx.categoryId,
    currentCategoryName: tx.categoryName,
    currentCategoryColor: tx.categoryColor,
    currentCategoryIcon: tx.categoryIcon,
    currentSubLineId: tx.subLineId,
    currentSubLineName: tx.subLineName,
    currentRecurringId: tx.recurringTransactionId,
    pot: rowPot(tx, canCreateRule),
    currentPotCategoryId: tx.potCategoryId,
    currentPotCategoryName: tx.potCategoryName,
    categories,
    accountId: tx.accountId,
    canCreateRule,
  };

  if (layout === "card") {
    // This year's dates go without the year: the line has three things to say.
    const thisYear = tx.date.slice(0, 4) === String(new Date().getFullYear());
    const meta: React.ReactNode[] = [];
    if (date === "full") meta.push(thisYear ? formatDayMonth(tx.date) : formatDate(tx.date));
    if (tx.isSplitParent) meta.push(<SplitCategories tx={tx} />);
    else if (needsCategory) {
      meta.push(
        <span className="text-amber-600 dark:text-amber-400">{t("tx.cat.choose")}</span>,
      );
    } else if (tx.categoryName) {
      meta.push(
        <CategoryPath name={tx.categoryName} sub={tx.potCategoryName ?? tx.subLineName} />,
      );
    }
    // A split already uses the line up on what its parts are missing.
    const account = simple || tx.isSplitParent ? null : tx.accountName;
    if (account) meta.push(account);
    return (
      <div data-tx-id={tx.id}>
        <div
          aria-busy={saving}
          className={cn(
            "flex min-h-[4.25rem] cursor-pointer select-none items-center gap-3 px-4 py-2.5 transition-colors [-webkit-touch-callout:none] active:bg-muted/60",
            (selected || highlighted) && "bg-primary/10",
            saving && SAVING_ROW,
          )}
          {...(onToggleSelect && longPress.handlers)}
          onClick={() => {
            if (longPress.consumeLongPress()) return;
            if (selecting && onToggleSelect) onToggleSelect(tx.id);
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
          {selecting && onToggleSelect && (
            <span
              onClick={(e) => e.stopPropagation()}
              className="flex shrink-0 animate-in fade-in zoom-in-75 duration-150"
            >
              <Checkbox
                checked={selected}
                onCheckedChange={() => onToggleSelect(tx.id)}
                aria-label={t("tx.row.selectTransaction")}
                className="h-6 w-6 rounded-full [&_svg]:h-4 [&_svg]:w-4"
              />
            </span>
          )}
          {tx.isSplitParent || selecting ? (
            <RowIcon tx={tx} needsCategory={needsCategory} />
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
                {...categorize}
                trigger={
                  <button
                    type="button"
                    aria-label={
                      tx.categoryName
                        ? t("tx.row.changeCategory", { category: tx.categoryName })
                        : t("categorize.trigger")
                    }
                    className="flex rounded-full transition-transform active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <RowIcon tx={tx} needsCategory={needsCategory} />
                  </button>
                }
              />
            </span>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              {/* No handler of its own: the click bubbles to the row. */}
              <button
                type="button"
                className="min-w-0 truncate rounded-sm text-left text-[15px] font-medium leading-snug focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {name}
              </button>
              <RowTags tags={tx.tags ?? []} />
            </div>
            {meta.length > 0 && (
              <div className="flex min-w-0 items-center text-[13px] leading-5 text-muted-foreground">
                {meta.map((part, i) => (
                  <span
                    key={i}
                    className={cn(
                      "flex min-w-0",
                      // Short of room, the account gives way before the category.
                      part === account && "shrink-[9999]",
                      i > 0 && "ml-1.5 before:mr-1.5 before:content-['·']",
                    )}
                  >
                    <span className="min-w-0 truncate">{part}</span>
                  </span>
                ))}
              </div>
            )}
            {relation(null)}
            {creatorName && (
              <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                <UserAvatar
                  name={creatorName}
                  image={tx.createdByImage}
                  className="h-4 w-4 text-[8px]"
                />
                {t("tx.row.addedBy", { name: creatorName })}
              </p>
            )}
          </div>

          <div className="shrink-0 text-right">
            <Amount tx={tx} large />
          </div>
        </div>
        {fold}
      </div>
    );
  }

  const rail = date === "day" ? formatRailDay(tx.date, new Date(), intlLocale) : null;
  return (
    <>
      <TableRow
        data-tx-id={tx.id}
        aria-busy={saving}
        className={cn(
          // A rule per day, not per row: the days are what the eye steps by.
          "cursor-pointer border-b-0 first:border-t-0",
          date !== "same-day" && "border-t",
          (selected || highlighted) && "bg-primary/10 hover:bg-primary/10",
          saving && SAVING_ROW,
        )}
        onClick={() => onOpen(tx)}
        onContextMenu={(e) => onContextMenu?.(e, tx)}
      >
        {!simple && (
          <TableCell className={COL.check} onClick={(e) => e.stopPropagation()}>
            {onToggleSelect && (
              <Checkbox
                checked={selected}
                onCheckedChange={() => onToggleSelect(tx.id)}
                aria-label={t("tx.row.selectTransaction")}
              />
            )}
          </TableCell>
        )}
        {showCreator && (
          <TableCell className={COL.creator}>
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
        <TableCell className={cn(COL.date, "whitespace-nowrap text-[13px] leading-5")}>
          {rail ? (
            <time dateTime={tx.date.slice(0, 10)}>
              <span className="block font-medium">{rail.day}</span>
              <span className="block text-xs text-muted-foreground">{rail.month}</span>
            </time>
          ) : date === "full" ? (
            <span className="text-muted-foreground">{formatDate(tx.date)}</span>
          ) : (
            // Seen once above; a screen reader lands on rows out of order.
            <span className="sr-only">{formatDate(tx.date)}</span>
          )}
        </TableCell>
        <TableCell className={COL.name}>
          <div className="flex min-w-0 items-center gap-3">
            <RowIcon tx={tx} needsCategory={needsCategory} />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <button
                  type="button"
                  className="min-w-0 truncate rounded-sm text-left text-sm font-medium leading-5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  title={tx.name && tx.description !== tx.name ? tx.description : undefined}
                >
                  {name}
                </button>
                <NoteMark notes={tx.notes} />
                <RowTags tags={tx.tags ?? []} />
              </div>
              {relation(
                tx.name && tx.description && tx.description !== tx.name ? (
                  <div className="mt-0.5 truncate text-[13px] leading-5 text-muted-foreground">
                    {tx.description}
                  </div>
                ) : null,
              )}
            </div>
          </div>
        </TableCell>
        {!simple && (
          <TableCell className={cn(COL.account, "truncate text-sm text-muted-foreground")}>
            {tx.accountName || "—"}
          </TableCell>
        )}
        <TableCell
          className={cn(COL.category, "text-sm")}
          onClick={tx.isSplitParent ? undefined : (e) => e.stopPropagation()}
        >
          {tx.isSplitParent ? (
            <span className="flex">
              <SplitCategories tx={tx} />
            </span>
          ) : (
            // Pulled left so the text, not the button's padding, lines up
            // with the column and with the lines that fold out below it.
            <div className="-ml-2 flex">
              <CategorizePopover
                {...categorize}
                hideIcon
                needsCategory={needsCategory}
                emptyLabel={
                  needsCategory
                    ? t("tx.cat.choose")
                    : tx.type === "reimbursement"
                      ? t("tx.cat.paidBack")
                      : t("tx.bulk.noCategory")
                }
              />
            </div>
          )}
        </TableCell>
        <TableCell className={cn(COL.amount, simple && "pr-4")}>
          <Amount tx={tx} />
        </TableCell>
        {!simple && (
          <TableCell className={COL.menu} onClick={(e) => e.stopPropagation()}>
            {onContextMenu && <RowMenuButton tx={tx} onContextMenu={onContextMenu} />}
          </TableCell>
        )}
      </TableRow>
      {fold}
    </>
  );
});
