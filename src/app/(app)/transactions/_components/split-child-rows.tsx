"use client";

import { Button } from "@/components/ui/button";
import { TableCell, TableRow } from "@/components/ui/table";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { CategoryIcon } from "@/components/category-icon";
import { Loader2, Minus, Package, Receipt, Split, StickyNote, Undo2 } from "lucide-react";
import type { Transaction } from "@/types/api";
import { useI18n } from "@/lib/i18n/client";
import { useIsPotChanging } from "@/hooks/use-pots";
import { cn } from "@/lib/utils";
import { Amount } from "./transaction-amount";
import { PotBadge } from "./pot-badge";
import { SAVING_ROW } from "./row-states";

/** Non-interactive category display for split children — categorizing them happens in the detail dialog. */
function CategoryLabel({ tx }: { tx: Transaction }) {
  const { t } = useI18n();
  if (!tx.categoryName) {
    return <span className="text-xs text-muted-foreground">{t("tx.bulk.noCategory")}</span>;
  }
  return (
    <span className="flex items-center gap-1.5 text-sm truncate">
      <CategoryIcon icon={tx.categoryIcon} color={tx.categoryColor} size="sm" />
      <span className="truncate">{tx.categoryName}</span>
    </span>
  );
}

/**
 * What a split part can be done to from the list. A part is a transaction of
 * its own — it carries its own pot and its own reimbursements — so it gets the
 * same controls its parent's row gets, minus the two the server refuses on a
 * part: deleting it (that goes through editing or undoing the split) and
 * splitting it again.
 */
export interface SplitChildActions {
  /** False with no pots to add to, same as on a parent row. */
  hasPots: boolean;
  onAddToPot: (tx: Transaction) => void;
  onRemoveFromPot: (tx: Transaction) => void;
  onReimburse: (tx: Transaction) => void;
  /** Linking a part to an expense turns it INTO a reimbursement, so the way
   *  back has to be here too — a part has no other unlink anywhere. */
  onUnlinkReimbursement: (tx: Transaction) => void;
  onContextMenu?: (e: React.MouseEvent, tx: Transaction) => void;
}

/** The trailing action buttons of one part — the parent row's set, narrowed. */
function SplitChildActionButtons({
  child,
  potSaving,
  hasPots,
  onAddToPot,
  onRemoveFromPot,
  onReimburse,
  onUnlinkReimbursement,
}: { child: Transaction; potSaving: boolean } & Omit<SplitChildActions, "onContextMenu">) {
  const { t } = useI18n();
  // A part inherits its parent's type, and only income and expense can be
  // split — so a part reads "reimbursement" only once it has been linked to
  // an expense from this very row.
  const isReimbursement = child.type === "reimbursement";
  return (
    <div className="flex gap-1">
      {hasPots && !child.groupId && (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground hover:text-foreground transition-colors"
          title={t("tx.row.addToPot")}
          disabled={potSaving}
          onClick={() => onAddToPot(child)}
        >
          {potSaving ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <Package className="h-3 w-3" />
          )}
        </Button>
      )}
      {child.groupId && (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground hover:text-foreground transition-colors"
          title={t("tx.row.removeFromPot")}
          disabled={potSaving}
          onClick={() => onRemoveFromPot(child)}
        >
          {potSaving ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <Minus className="h-3 w-3" />
          )}
        </Button>
      )}
      {(child.type === "income" || isReimbursement) && (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground hover:text-foreground transition-colors"
          title={isReimbursement ? t("tx.row.linkToExpenses") : t("tx.row.markReimbursement")}
          onClick={() => onReimburse(child)}
        >
          <Receipt className="h-3 w-3" />
        </Button>
      )}
      {/* Without this a linked part is stuck: it can't be unlinked, and being
          linked is exactly what locks the split against editing and undoing. */}
      {isReimbursement && (
        <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-muted-foreground hover:text-foreground transition-colors"
          title={t("tx.row.unlinkReimbursement")}
          onClick={() => onUnlinkReimbursement(child)}
        >
          <Undo2 className="h-3 w-3" />
        </Button>
      )}
    </div>
  );
}

/** One split part as an indented, muted table row beneath its parent. */
function SplitChildTableRow({
  child,
  showCreator,
  onOpen,
  actions,
}: {
  child: Transaction;
  showCreator: boolean;
  onOpen: (tx: Transaction) => void;
  actions: SplitChildActions;
}) {
  const { t, formatDate } = useI18n();
  // Nothing about a pot moves optimistically, so without this the row sits
  // unchanged from the click until the list comes back.
  const potSaving = useIsPotChanging(child.id);
  const { onContextMenu, ...buttonActions } = actions;
  return (
    // Click-only, deliberately: a <tr> can't honestly take role="button",
    // and every other row in this table (see TransactionRow) opens the same
    // way. The card layout's children ARE keyboard-operable — making only
    // these rows focusable would put them in the tab order ahead of the
    // parent rows they hang under.
    <TableRow
      aria-busy={potSaving}
      className={cn("cursor-pointer bg-muted/30 hover:bg-muted/50", potSaving && SAVING_ROW)}
      onClick={() => onOpen(child)}
      onContextMenu={(e) => onContextMenu?.(e, child)}
    >
      <TableCell />
      {showCreator && <TableCell />}
      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
        {formatDate(child.date)}
      </TableCell>
      <TableCell className="max-w-[150px] sm:max-w-[300px] text-sm">
        <div className="flex items-center gap-1.5 border-l-2 border-muted-foreground/30 pl-4">
          <Split className="h-3 w-3 shrink-0 text-muted-foreground" />
          <span className="truncate text-muted-foreground">{child.description}</span>
          {child.groupId && child.groupName && (
            <PotBadge
              groupId={child.groupId}
              groupName={child.groupName}
              className="text-[10px] px-1.5 py-0 gap-1 shrink-0"
            />
          )}
          {child.notes && (
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <StickyNote className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-label={t("tx.row.hasNote")} />
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-xs whitespace-pre-wrap break-words">
                  {child.notes}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          )}
        </div>
      </TableCell>
      <TableCell className="hidden 2xl:table-cell" />
      <TableCell>
        <CategoryLabel tx={child} />
      </TableCell>
      <TableCell className="hidden 2xl:table-cell" />
      <TableCell className="text-right whitespace-nowrap">
        <Amount tx={child} />
      </TableCell>
      <TableCell onClick={(e) => e.stopPropagation()}>
        <SplitChildActionButtons child={child} potSaving={potSaving} {...buttonActions} />
      </TableCell>
    </TableRow>
  );
}

/**
 * Split children as indented, muted table rows beneath their parent. The empty
 * cells keep the child aligned with the parent's columns — count them against
 * `TransactionRow`'s table layout if a column is ever added there.
 */
export function SplitChildTableRows({
  splits,
  showCreator,
  onOpen,
  actions,
}: {
  splits: Transaction[];
  showCreator: boolean;
  onOpen: (tx: Transaction) => void;
  actions: SplitChildActions;
}) {
  return (
    <>
      {splits.map((child) => (
        <SplitChildTableRow
          key={child.id}
          child={child}
          showCreator={showCreator}
          onOpen={onOpen}
          actions={actions}
        />
      ))}
    </>
  );
}

/** One split part as an indented, muted card beneath its parent (mobile). */
function SplitChildCard({
  child,
  onOpen,
  onContextMenu,
}: {
  child: Transaction;
  onOpen: (tx: Transaction) => void;
  onContextMenu?: (e: React.MouseEvent, tx: Transaction) => void;
}) {
  const { formatDate } = useI18n();
  const potSaving = useIsPotChanging(child.id);
  return (
    <div
      role="button"
      tabIndex={0}
      aria-busy={potSaving}
      onClick={() => onOpen(child)}
      onContextMenu={(e) => onContextMenu?.(e, child)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(child);
        }
      }}
      className={cn(
        "ml-4 flex items-center gap-2 border-l-2 border-muted-foreground/20 bg-muted/20 py-2.5 pl-4 pr-4 active:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-none cursor-pointer transition-colors",
        potSaving && SAVING_ROW,
      )}
    >
      <Split className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <div className="flex-1 min-w-0">
        <p className="truncate text-sm text-muted-foreground">{child.description}</p>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <CategoryLabel tx={child} />
          <span>{formatDate(child.date)}</span>
          {child.groupId && child.groupName && (
            <PotBadge
              groupId={child.groupId}
              groupName={child.groupName}
              className="text-[10px] px-1.5 py-0 gap-1 shrink-0"
            />
          )}
        </div>
      </div>
      <div className="shrink-0 text-right">
        <Amount tx={child} />
      </div>
    </div>
  );
}

/** Split children as indented, muted cards beneath their parent (mobile). */
export function SplitChildCards({
  splits,
  onOpen,
  onContextMenu,
}: {
  splits: Transaction[];
  onOpen: (tx: Transaction) => void;
  /** The phone list has no action buttons — a part is acted on in its sheet. */
  onContextMenu?: (e: React.MouseEvent, tx: Transaction) => void;
}) {
  return (
    <>
      {splits.map((child) => (
        <SplitChildCard
          key={child.id}
          child={child}
          onOpen={onOpen}
          onContextMenu={onContextMenu}
        />
      ))}
    </>
  );
}
