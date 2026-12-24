import { ArrowRight } from "lucide-react";
import Link from "next/link";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { TransactionsFilterLink } from "@/components/transactions-filter-link";
import { getTopCategories } from "../_lib/dashboard-queries";
import { getI18n } from "@/lib/i18n/server";
import {
  formatFinancialMonthLabel,
  getFinancialMonthRange,
} from "@/lib/financial-month";

export async function TopSpendingCard({
  userId,
  startDay = 1,
  accountIds,
}: {
  userId: string;
  startDay?: number;
  /** The budget scope's accounts; undefined under "All budgets". */
  accountIds?: string[];
}) {
  const [{ planCount, hasPrevious, categories: topCategories }, { t, formatCurrency, intlLocale }] =
    await Promise.all([getTopCategories(userId, startDay, accountIds), getI18n()]);

  const monthLabel = formatFinancialMonthLabel(new Date(), startDay, intlLocale);
  const fmRange = startDay === 1 ? null : getFinancialMonthRange(new Date(), startDay);
  // With one budget the split line repeats the same label five times — noise.
  const showSplit = planCount > 1;

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <CardTitle>{t("dashboard.topSpending.title")}</CardTitle>
          <Link
            href="/insights"
            className="text-xs text-primary hover:underline flex items-center gap-0.5"
          >
            {t("dashboard.topSpending.insights")} <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
        <CardDescription>
          {monthLabel} &middot;{" "}
          {accountIds
            ? t("dashboard.topSpending.budgetAccounts")
            : t("dashboard.topSpending.allAccounts")}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {topCategories.length === 0 ? (
          <p className="text-sm text-muted-foreground py-8 text-center">
            {startDay === 1
              ? t("dashboard.topSpending.emptyMonth")
              : t("dashboard.topSpending.emptyPeriod")}
          </p>
        ) : (
          <div className="space-y-1">
            {(() => {
              const max = topCategories[0]?.total || 1;
              return topCategories.map((cat) => {
                const diff = cat.total - cat.previousTotal;
                const change = !hasPrevious
                  ? null
                  : Math.abs(diff) < 0.005
                    ? t("dashboard.topSpending.same")
                    : t(diff > 0 ? "dashboard.topSpending.more" : "dashboard.topSpending.less", {
                        amount: formatCurrency(Math.abs(diff)),
                      });
                const rowContent = (
                  <>
                    <span
                      className="mt-1 h-3 w-3 rounded-full shrink-0"
                      style={{ backgroundColor: cat.color }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-3">
                        <span className="text-sm min-w-0 flex-1 truncate">
                          {cat.name}
                        </span>
                        <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${(cat.total / max) * 100}%`,
                              backgroundColor: cat.color,
                            }}
                          />
                        </div>
                        <span className="text-sm font-semibold shrink-0 text-right tabular-nums">
                          {formatCurrency(cat.total)}
                        </span>
                      </div>
                      {change && (
                        <p
                          className="truncate text-xs text-muted-foreground tabular-nums"
                          title={t("dashboard.topSpending.compareHint")}
                        >
                          {change}
                        </p>
                      )}
                      {showSplit && (
                        <p className="truncate text-xs text-muted-foreground tabular-nums">
                          {cat.byBudget
                            .map((b) => `${b.budgetName} ${formatCurrency(b.total)}`)
                            .join(" · ")}
                        </p>
                      )}
                    </div>
                  </>
                );
                const rowClass =
                  "flex items-start gap-3 -mx-2 px-2 py-1.5 rounded-md";
                return cat.categoryId ? (
                  <TransactionsFilterLink
                    key={cat.categoryId}
                    category={cat.categoryId}
                    period={fmRange ? undefined : "this-month"}
                    dateFrom={fmRange?.from}
                    dateTo={fmRange?.to}
                    className={`${rowClass} transition-colors hover:bg-muted/50`}
                  >
                    {rowContent}
                  </TransactionsFilterLink>
                ) : (
                  <div key={cat.name} className={rowClass}>
                    {rowContent}
                  </div>
                );
              });
            })()}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function TopSpendingCardSkeleton() {
  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-3 w-16" />
        </div>
        <Skeleton className="h-4 w-32 mt-1" />
      </CardHeader>
      <CardContent>
        <div className="space-y-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex items-center gap-3">
              <Skeleton className="h-3 w-3 rounded-full shrink-0" />
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-2 flex-1 rounded-full" />
              <Skeleton className="h-3 w-16" />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
