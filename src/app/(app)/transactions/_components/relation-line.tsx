"use client";

import type { ReactNode } from "react";
import { ArrowLeftRight, ChevronDown, HandCoins, Package, Split, type LucideIcon } from "lucide-react";
import type { Transaction } from "@/types/api";
import { useI18n } from "@/lib/i18n/client";
import { displayPot } from "@/lib/split-pot";
import { cn } from "@/lib/utils";

/** One thing a row is tied to. A button when there is somewhere to go. */
function Relation({
  icon: Icon,
  onClick,
  expanded,
  accent,
  title,
  children,
}: {
  icon: LucideIcon;
  onClick?: () => void;
  /** Set on the ones that fold something out under the row. */
  expanded?: boolean;
  accent?: boolean;
  title?: string;
  children: ReactNode;
}) {
  const className = cn(
    "flex min-w-0 items-center gap-1 rounded-sm",
    accent ? "text-primary" : "text-muted-foreground",
  );
  const content = (
    <>
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="truncate">{children}</span>
      {expanded !== undefined && (
        <ChevronDown
          className={cn("h-3.5 w-3.5 shrink-0 transition-transform motion-reduce:transition-none", expanded && "rotate-180")}
          aria-hidden
        />
      )}
    </>
  );
  if (!onClick) {
    return (
      <span className={className} title={title}>
        {content}
      </span>
    );
  }
  return (
    <button
      type="button"
      title={title}
      aria-expanded={expanded}
      className={cn(
        className,
        "underline-offset-2 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:-my-1 max-md:py-1",
        accent && "hover:text-primary",
      )}
      // The row underneath opens on a click and selects on a hold.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {content}
    </button>
  );
}

/**
 * The line under a row's name that says what it is tied to: its split parts,
 * who paid it back, what it pays back, its pot, the other half of a transfer.
 * Renders `fallback` for the ordinary row that is tied to nothing.
 */
export function RelationLine({
  tx,
  open,
  onToggle,
  onShowExpense,
  onFilterPot,
  showPot = true,
  fallback = null,
}: {
  tx: Transaction;
  open?: boolean;
  /** Folds the parts or the repayments out; unset where they have no room. */
  onToggle?: () => void;
  onShowExpense?: (repayment: Transaction) => void;
  onFilterPot?: (potId: string) => void;
  showPot?: boolean;
  fallback?: ReactNode;
}) {
  const { t, plural, formatCurrency } = useI18n();
  const pot = showPot ? displayPot(tx) : null;
  const expanded = onToggle ? !!open : undefined;
  const items: ReactNode[] = [];

  if (tx.isSplitParent && tx.splits?.length) {
    items.push(
      <Relation key="split" icon={Split} onClick={onToggle} expanded={expanded}>
        {plural(tx.splits.length, "tx.rel.split.one", "tx.rel.split.other")}
      </Relation>,
    );
  }
  if (tx.reimbursementCount > 0) {
    items.push(
      <Relation key="paid-back" icon={HandCoins} onClick={onToggle} expanded={expanded}>
        {t("tx.rel.paidBack", { amount: formatCurrency(tx.reimbursedTotal) })}
      </Relation>,
    );
  }
  if (tx.type === "reimbursement" && tx.reimbursesDescription) {
    const label = t("tx.rel.paysBack", { description: tx.reimbursesDescription });
    items.push(
      <Relation
        key="pays-back"
        icon={HandCoins}
        title={label}
        onClick={onShowExpense && (() => onShowExpense(tx))}
      >
        {label}
      </Relation>,
    );
  }
  if (tx.type === "internal_transfer" && tx.linkedTransactionId) {
    const account = tx.linkedAccountName || t("tx.row.anotherAccount");
    items.push(
      <Relation key="transfer" icon={ArrowLeftRight}>
        {t(tx.amount < 0 ? "tx.rel.transferTo" : "tx.rel.transferFrom", { account })}
      </Relation>,
    );
  }
  if (tx.parentTransactionId && tx.parentAmount != null) {
    items.push(
      <Relation key="part" icon={Split}>
        {t("tx.rel.partOf", { amount: formatCurrency(Math.abs(tx.parentAmount)) })}
      </Relation>,
    );
  }
  if (pot) {
    items.push(
      <Relation
        key="pot"
        icon={Package}
        accent
        title={onFilterPot ? t("tx.rel.showPot", { name: pot.name }) : pot.name}
        onClick={onFilterPot && (() => onFilterPot(pot.id))}
      >
        {pot.name}
      </Relation>,
    );
  }

  if (!items.length) return fallback;
  return (
    <div className="mt-0.5 flex min-w-0 items-center gap-x-3 text-[13px] max-md:flex-wrap leading-5">{items}</div>
  );
}
