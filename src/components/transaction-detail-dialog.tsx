"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Wallet,
  Tag,
  Tags,
  StickyNote,
  Clock,
  Hash,
  ArrowLeftRight,
  HandCoins,
  Unlink,
  Package,
  Repeat,
  Split,
  Paperclip,
  Filter,
  Loader2,
} from "lucide-react";
import { CategorizePopover, rowPot } from "@/components/categorize-popover";
import { RecurringLinkPopover } from "@/components/recurring-link-popover";
import { SplitSection } from "@/components/split-transaction-editor/split-section";
import { SplitBadge } from "@/components/split-badge";
import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useCategories } from "@/hooks/use-categories";
import { useAccounts } from "@/hooks/use-accounts";
import { useSubCategories } from "@/hooks/use-budgets";
import {
  linkedExpensesQuery,
  useDeleteReimbursement,
  useLiveTransaction,
  useRepayments,
  useUndoTransfer,
  type UndoneCounterpart,
} from "@/hooks/use-transactions";
import { usePots, useAddToPot, useIsPotChanging, useRemoveFromPot } from "@/hooks/use-pots";
import { PotPicker } from "@/components/pot-picker";
import { NotesEditor } from "@/components/notes-editor";
import { TagPicker } from "@/components/tag-picker";
import { TransactionAttachments } from "@/components/attachment-strip";

import type { Transaction } from "@/types/api";
import { useI18n } from "@/lib/i18n/client";
import { displayPot } from "@/lib/split-pot";
import { UserAvatar } from "@/components/user-avatar";
import { RepaymentPicker } from "@/components/repayment-picker";
import { cn } from "@/lib/utils";

interface TransactionDetailDialogProps {
  transaction: Transaction | null;
  onOpenChange: (open: boolean) => void;
  onCategorized?: () => void;
  /** Open straight into the split editor — set from the row context menu's "Split…"/"Edit split…". */
  openSplitEditor?: boolean;
  /** Narrows the list behind the dialog to this row's account. Left unset
   *  where there is no list to narrow, or it already is. */
  onFilterByAccount?: (accountId: string) => void;
}

export function TransactionDetailDialog({
  transaction: opened,
  onOpenChange,
  onCategorized,
  openSplitEditor,
  onFilterByAccount,
}: TransactionDetailDialogProps) {
  const { t, formatCurrency, formatDate, formatDateTime } = useI18n();
  // Callers hand over the row as it was when it was clicked.
  const transaction = useLiveTransaction(opened);
  // Scoped to this transaction's account: on a shared account the row lives in
  // the OWNER's space, and only their category ids are accepted on it.
  const { data: resolvedCategories = [] } = useCategories(transaction?.accountId);
  // The sub-lines of the budget plan this account spends against — what the
  // category can be narrowed to here.
  const { data: subCategories = [] } = useSubCategories(transaction?.accountId);
  const { data: accounts = [] } = useAccounts();
  const { data: pots = [] } = usePots();
  const addToPot = useAddToPot();
  const removeFromPot = useRemoveFromPot();
  // Per transaction, not per mutation: this dialog is never unmounted between
  // rows, so `addToPot.isPending` would still be true on the NEXT row opened
  // while the previous row's write was settling — disabling its picker and,
  // through the guard in handlePotSelect, dropping a pot it was given.
  const potSaving = useIsPotChanging(transaction?.id);
  const undoTransfer = useUndoTransfer();
  // The far legs the last undo rewrote. They live on another account and lost
  // their category with the pairing, so they are shown here to be recategorized
  // — otherwise only the half the user was looking at ever gets fixed.
  // Keyed by the row it came from: this dialog is never unmounted between
  // transactions, so an unkeyed result would leak onto the next one opened.
  const [undoResult, setUndoResult] = useState<{
    txId: string;
    legs: UndoneCounterpart[];
  } | null>(null);
  const undone = undoResult && undoResult.txId === transaction?.id ? undoResult.legs : [];
  const account = accounts.find((a) => a.id === transaction?.accountId);
  // Rules are the owner's config; the server drops them from anyone else.
  const canCreateRule = !account || account.role === "owner";
  // A viewer reads a shared account and writes nothing to it.
  const readOnly = account?.role === "viewer";

  const { data: repayments = [] } = useRepayments(transaction);
  const { data: linkedExpenses = [] } = useQuery({
    ...linkedExpensesQuery(transaction?.id),
    enabled: !!transaction && transaction.type === "reimbursement",
  });
  const unlinkRepayment = useDeleteReimbursement();
  // Keyed by row for the same reason as `undoResult` above.
  const [linkingFor, setLinkingFor] = useState<string | null>(null);

  const handleCategorized = () => {
    onCategorized?.();
  };

  if (!transaction) {
    return (
      <Dialog open={false} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle />
            <DialogDescription />
          </DialogHeader>
        </DialogContent>
      </Dialog>
    );
  }

  const tx = transaction;
  // `undone` also covers callers that pass a stale transaction: once the undo
  // has run, this row is no longer a transfer whatever the prop still says.
  const isTransfer = tx.type === "internal_transfer" && undone.length === 0;
  const isReimbursement = tx.type === "reimbursement";
  // Adding to a pot is a plain overwrite of the row's pot, so moving between
  // pots needs no removal first; clearing is the only call that does. Nothing
  // about a pot updates optimistically, so a pick while one is in flight is
  // held off rather than raced — see potSaving above.
  const handlePotSelect = (potId: string | null) => {
    if (potSaving || potId === tx.groupId) return;
    if (potId) addToPot.mutate({ potId, transactionIds: [tx.id] });
    else if (tx.groupId) removeFromPot.mutate({ potId: tx.groupId, transactionId: tx.id });
  };
  // A split parent has no pot column of its own; it is in a pot when all of
  // its parts are, and then it has to say so here like any other row.
  const shownPot = displayPot(tx);
  const hasReimbursements = tx.reimbursementCount > 0;
  // Linking is the owner's to do, on a row that carries its own amount.
  const canLinkRepayment = tx.type === "expense" && canCreateRule && !tx.isSplitParent;
  const shown = hasReimbursements ? tx.effectiveAmount : tx.amount;
  const neutral = isTransfer || isReimbursement;
  const transferLabel = t(tx.amount < 0 ? "tx.rel.transferTo" : "tx.rel.transferFrom", {
    account: tx.linkedAccountName || t("tx.row.anotherAccount"),
  });
  const amountNote = hasReimbursements
    ? t("txDetail.costAfter", { amount: formatCurrency(tx.reimbursedTotal) })
    : isReimbursement
      ? t("txDetail.countsAsRepayment")
      : isTransfer
        ? tx.linkedTransactionId
          ? transferLabel
          : t("tx.type.internalTransfer")
        : tx.parentTransactionId && tx.parentAmount != null
          ? t("tx.rel.partOf", { amount: formatCurrency(Math.abs(tx.parentAmount)) })
          : null;

  return (
    <Dialog open={true} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader className="min-w-0 text-left">
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <DialogTitle className="text-base font-semibold leading-snug pr-6 truncate cursor-default">
                  {tx.name || tx.description}
                </DialogTitle>
              </TooltipTrigger>
              <TooltipContent side="bottom" className="max-w-sm break-words">
                {tx.name || tx.description}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
          {tx.name && tx.description && tx.description !== tx.name && (
            <p className="text-xs text-muted-foreground pr-6 break-words pt-0.5 line-clamp-2">
              {tx.description}
            </p>
          )}
          <DialogDescription asChild>
            <p className="text-[13px] text-muted-foreground">
              {formatDate(tx.date)}
              {tx.accountName && <span className="before:content-['_·_']">{tx.accountName}</span>}
            </p>
          </DialogDescription>
        </DialogHeader>

        <div className="py-2">
          <p
            className={cn(
              "font-mono text-3xl font-semibold tracking-tight tabular-nums",
              neutral
                ? "text-muted-foreground"
                : shown > 0 && "text-emerald-600 dark:text-emerald-400",
            )}
          >
            {shown > 0 ? "+" : ""}
            {formatCurrency(shown)}
          </p>
          {amountNote && <p className="mt-1 text-sm text-muted-foreground">{amountNote}</p>}
        </div>

        {/* The sum behind the big figure: what was paid, who paid it back, and
            what is left. On a repayment, the expenses it went towards. */}
        {hasReimbursements && (
          <div className="rounded-lg bg-muted/60 px-3 py-1.5 text-sm">
            <LedgerLine name={t("tx.ledger.youPaid")} amount={formatCurrency(tx.amount)} />
            {repayments.map((r) => (
              <LedgerLine
                key={r.id}
                name={r.name || r.description}
                detail={t("tx.ledger.paidBackOn", { date: formatDate(r.date) })}
                amount={`+${formatCurrency(r.share)}`}
                amountNote={
                  r.share !== r.amount
                    ? t("tx.amount.of", { amount: formatCurrency(r.amount) })
                    : undefined
                }
                action={
                  canCreateRule && (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-muted-foreground hover:text-foreground"
                      disabled={unlinkRepayment.isPending}
                      title={t("tx.row.unlinkReimbursement")}
                      aria-label={t("txDetail.unlinkRepayment", { name: r.name || r.description })}
                      onClick={() => unlinkRepayment.mutate({ id: r.id, expenseId: tx.id })}
                    >
                      <Unlink className="h-3.5 w-3.5" />
                    </Button>
                  )
                }
              />
            ))}
            <LedgerLine total name={t("tx.ledger.yourCost")} amount={formatCurrency(shown)} />
          </div>
        )}
        {isReimbursement && linkedExpenses.length > 0 && (
          <div className="rounded-lg bg-muted/60 px-3 py-1.5 text-sm">
            <p className="py-1.5 text-[13px] text-muted-foreground">{t("txDetail.paysBack")}</p>
            {linkedExpenses.map((e) => (
              <LedgerLine
                key={e.id}
                name={e.description}
                detail={formatDate(e.date)}
                amount={formatCurrency(e.amount)}
              />
            ))}
          </div>
        )}
        {hasReimbursements && canLinkRepayment && (
          <Button
            variant="outline"
            size="sm"
            className="justify-self-start"
            onClick={() => setLinkingFor(tx.id)}
          >
            <HandCoins className="h-3.5 w-3.5" />
            {t("txDetail.linkAnotherRepayment")}
          </Button>
        )}

        <Separator />

        <div className="grid gap-3 text-sm">
          <div className="flex items-center gap-3">
            <Wallet className="h-4 w-4 text-muted-foreground shrink-0" />
            <span className="text-muted-foreground w-20 shrink-0">{t("common.account")}</span>
            <span className="font-medium truncate">{tx.accountName || "—"}</span>
            {onFilterByAccount && (
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto h-7 shrink-0 gap-1.5 text-xs text-muted-foreground [&_svg]:size-3.5"
                // A title, not an aria-label: the accessible name must keep the
                // visible "Filter" so voice control can reach the button by it.
                title={t("txDetail.filterByAccountHint", {
                  account: tx.accountName || t("common.account"),
                })}
                onClick={() => onFilterByAccount(tx.accountId)}
              >
                <Filter />
                {t("txDetail.filterByAccount")}
              </Button>
            )}
          </div>

          <div className="flex items-center gap-3">
            <Tag className="h-4 w-4 text-muted-foreground shrink-0" />
            <span className="text-muted-foreground w-20 shrink-0">{t("common.category")}</span>
            {/* A split parent carries no category of its own — only its parts
                do, and the server rejects categorizing the wrapper. Same badge
                the list rows show, so no surface offers a control that fails. */}
            {tx.isSplitParent ? (
              <SplitBadge className="text-xs" />
            ) : (
              <CategorizePopover
                inDialog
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
                categories={resolvedCategories}
                subCategories={subCategories}
                accountId={tx.accountId}
                canCreateRule={canCreateRule}
                onCategorized={handleCategorized}
              />
            )}
          </div>

          {/* Under the category, because that is what a tag sits beside: the
              category is the one budget line this row counts towards, a tag is
              any other label the user wants to find it by later. */}
          <div className="flex items-start gap-3">
            <Tags className="h-4 w-4 text-muted-foreground shrink-0 mt-1.5" />
            <span className="text-muted-foreground w-20 shrink-0 mt-1">{t("tags.label")}</span>
            <TagPicker
              key={tx.id}
              transactionId={tx.id}
              accountId={tx.accountId}
              // ?? []: every list that opens this dialog reads the row from
              // /api/transactions, which always sends the array — but the
              // dialog also takes snapshots held in component state, and an
              // older one predating this field must not blank the section.
              tags={tx.tags ?? []}
              readOnly={readOnly}
            />
          </div>

          {tx.balance !== null && (
            <div className="flex items-center gap-3">
              <Hash className="h-4 w-4 text-muted-foreground shrink-0" />
              <span className="text-muted-foreground w-20 shrink-0">{t("txDetail.balance")}</span>
              <span className="font-medium font-mono">{formatCurrency(tx.balance)}</span>
            </div>
          )}

          <div className="flex items-start gap-3">
            <StickyNote className="h-4 w-4 text-muted-foreground shrink-0 mt-1.5" />
            <span className="text-muted-foreground w-20 shrink-0 mt-1">{t("common.notes")}</span>
            <NotesEditor key={tx.id} transactionId={tx.id} initialNotes={tx.notes} />
          </div>

          {/* Next to the note, because a receipt is the same kind of thing: the
              evidence behind the row, not part of the bank's own data. */}
          <div className="flex items-start gap-3">
            <Paperclip className="h-4 w-4 text-muted-foreground shrink-0 mt-1.5" />
            <span className="text-muted-foreground w-20 shrink-0 mt-1">
              {t("attachments.label")}
            </span>
            <TransactionAttachments key={tx.id} transactionId={tx.id} readOnly={readOnly} />
          </div>

          {tx.parentTransactionId ? (
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <Split className="h-4 w-4 shrink-0" />
              {t("tx.split.childNote")}
            </div>
          ) : (
            (tx.type === "income" || tx.type === "expense") && (
              <SplitSection
                key={tx.id}
                transaction={tx}
                categories={resolvedCategories}
                accountId={tx.accountId}
                canCreateRule={canCreateRule}
                autoOpen={openSplitEditor}
              />
            )
          )}

          {isTransfer && (
            <div className="flex items-center gap-3">
              <ArrowLeftRight className="h-4 w-4 text-muted-foreground shrink-0" />
              <span className="text-muted-foreground w-20 shrink-0">{t("txDetail.linkedTo")}</span>
              <span className="font-medium truncate">{tx.linkedAccountName || "—"}</span>
              {/* Detection pairs on amount and date alone, so money someone paid
                  you back can land here by accident. */}
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto h-7 shrink-0 text-xs text-muted-foreground"
                disabled={undoTransfer.isPending}
                onClick={() =>
                  undoTransfer.mutate(tx.id, {
                    // Stays open on purpose — the counterparts below are the
                    // whole point, and closing would hide them.
                    onSuccess: (r) => setUndoResult({ txId: tx.id, legs: r.counterparts }),
                  })
                }
              >
                {t("txDetail.notATransfer")}
              </Button>
            </div>
          )}

          {undone.map((leg) => (
            <UndoneCounterpartRow key={leg.id} leg={leg} />
          ))}

          {/* The only place a split part can be put in a pot: its row in the
              list carries no menu, and the pot's own picker is a different
              screen. A split parent gets the plain badge instead — the pot
              endpoint refuses a wrapper, so there is nothing to pick here,
              but a row that somehow holds a pot must still say so. */}
          {(shownPot || (!readOnly && !tx.isSplitParent)) && (
            <div className="flex items-center gap-3">
              <Package className="h-4 w-4 text-muted-foreground shrink-0" />
              <span className="text-muted-foreground w-20 shrink-0">{t("txDetail.pot")}</span>
              {readOnly || tx.isSplitParent ? (
                <Badge variant="outline" className="text-xs gap-1">
                  <Package className="h-3 w-3" />
                  {shownPot?.name}
                </Badge>
              ) : (
                <PotPicker
                  pots={pots}
                  currentId={tx.groupId}
                  onSelect={handlePotSelect}
                  trigger={
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1.5 text-xs font-normal"
                      aria-haspopup="listbox"
                      disabled={potSaving}
                    >
                      {/* The name only changes once the list has refetched, so
                          until then the spinner is the whole answer. */}
                      {potSaving ? (
                        <Loader2
                          className="h-3 w-3 animate-spin"
                          aria-label={t("common.saving")}
                        />
                      ) : (
                        <Package className="h-3 w-3" />
                      )}
                      {tx.groupName ?? t("tx.row.addToPot")}
                    </Button>
                  }
                />
              )}
            </div>
          )}

          {!hasReimbursements && canLinkRepayment && (
            <div className="flex items-center gap-3">
              <HandCoins className="h-4 w-4 text-muted-foreground shrink-0" />
              <span className="text-muted-foreground w-20 shrink-0">{t("txDetail.paidBack")}</span>
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-xs font-normal"
                onClick={() => setLinkingFor(tx.id)}
              >
                {t("txDetail.linkRepayment")}
              </Button>
            </div>
          )}

          {(tx.type === "expense" || tx.type === "income") && (
            <div className="flex items-center gap-3">
              <Repeat className="h-4 w-4 text-muted-foreground shrink-0" />
              <span className="text-muted-foreground w-20 shrink-0">{t("txDetail.recurring")}</span>
              <RecurringLinkPopover
                transactionId={tx.id}
                transactionAmount={tx.amount}
                transactionAccountId={tx.accountId}
                currentRecurringId={tx.recurringTransactionId}
                currentRecurringDescription={tx.recurringDescription}
              />
            </div>
          )}

          <Separator />

          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <Clock className="h-3.5 w-3.5 shrink-0" />
            {tx.createdByName && (
              <UserAvatar
                name={tx.createdByName}
                image={tx.createdByImage}
                className="h-4 w-4 text-[8px]"
              />
            )}
            <span>
              {/* Only set on shared-account rows — a solo account never needs to say who. */}
              {tx.createdByName
                ? t("txDetail.addedBy", {
                    date: formatDateTime(tx.createdAt),
                    name: tx.createdByName,
                  })
                : t("txDetail.added", { date: formatDateTime(tx.createdAt) })}
            </span>
            {tx.isManual && (
              <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                {t("txDetail.manual")}
              </Badge>
            )}
            {tx.importBatchId && (
              <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                {t("txDetail.imported")}
              </Badge>
            )}
          </div>
        </div>

        {linkingFor === tx.id && (
          <RepaymentPicker
            expense={tx}
            linkedIds={repayments.map((r) => r.id)}
            onClose={() => setLinkingFor(null)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** One line of the sum under the amount. */
function LedgerLine({
  name,
  detail,
  amount,
  amountNote,
  action,
  total = false,
}: {
  name: string;
  detail?: string;
  amount: string;
  amountNote?: string;
  action?: ReactNode;
  total?: boolean;
}) {
  return (
    <div className={cn("flex items-center gap-3 py-1.5", total && "border-t font-semibold")}>
      <div className="min-w-0 flex-1">
        <p className="truncate">{name}</p>
        {detail && <p className="truncate text-xs text-muted-foreground">{detail}</p>}
      </div>
      {action}
      <div className="shrink-0 text-right">
        <p className="font-mono tabular-nums">{amount}</p>
        {amountNote && <p className="text-xs text-muted-foreground">{amountNote}</p>}
      </div>
    </div>
  );
}

/**
 * The far leg of a pairing the user just undid. It is a real row on another
 * account that lost its category along with the transfer, and it is almost
 * never in the list behind this dialog — so it gets categorized from here or
 * not at all.
 */
function UndoneCounterpartRow({ leg }: { leg: UndoneCounterpart }) {
  const { t, formatCurrency } = useI18n();
  // The far account has its own owner on a shared setup, and only that owner's
  // category ids are accepted on its rows.
  const { data: categories = [] } = useCategories(leg.accountId);
  const { data: accounts = [] } = useAccounts();
  const role = accounts.find((a) => a.id === leg.accountId)?.role;

  return (
    <div className="flex items-start gap-3 rounded-md border border-dashed p-3">
      <ArrowLeftRight className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
      <div className="min-w-0 space-y-2">
        <p className="text-xs text-muted-foreground">
          {t("txDetail.otherLegNeedsCategory", {
            amount: formatCurrency(leg.amount),
            account: leg.accountName || t("tx.row.anotherAccount"),
          })}
        </p>
        <CategorizePopover
          inDialog
          transactionId={leg.id}
          transactionDescription={leg.description}
          currentCategoryId={null}
          currentCategoryName={null}
          currentCategoryColor={null}
          categories={categories}
          accountId={leg.accountId}
          canCreateRule={!role || role === "owner"}
        />
      </div>
    </div>
  );
}
