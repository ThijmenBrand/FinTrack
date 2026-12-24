import Link from "next/link";
import { Landmark, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { BankLogo } from "@/components/bank-logo";
import { AvatarStack } from "@/components/user-avatar";
import { PotSaldoGraph } from "@/components/pot-saldo-graph";
import {
  getAccountBalances,
  getAccountBalanceSeries,
} from "../_lib/dashboard-queries";
import { getI18n } from "@/lib/i18n/server";
import { isCashAccount, sumCashBalances } from "@/lib/account-kinds";
import type { MessageKey } from "@/lib/i18n/translate";
import { accountLineColor } from "@/lib/account-colors";

const TYPE_LABEL_KEYS: Record<string, MessageKey> = {
  checking: "accounts.type.checking",
  savings: "accounts.type.savings",
  joint: "accounts.type.joint",
  credit: "accounts.type.credit",
  investment: "accounts.type.investment",
  other: "accounts.type.other",
};

export async function AccountsCard({ userId }: { userId: string }) {
  const [allBalances, series, { t, plural, formatCurrency }] = await Promise.all([
    getAccountBalances(userId),
    getAccountBalanceSeries(userId),
    getI18n(),
  ]);
  // This card is the cash picture. Investment accounts are a valuation, not a
  // ledger balance, and they get their own card rather than a line in this
  // total — see @/lib/account-kinds.
  const accountBalances = allBalances.filter(isCashAccount);
  const totalBalance = sumCashBalances(allBalances);
  const colorFor = (id: string) =>
    accountLineColor(accountBalances.findIndex((a) => a.id === id));

  return (
    <Card>
      <CardHeader>
        <div className="flex items-baseline justify-between gap-2">
          <CardTitle>{t("dashboard.accounts.title")}</CardTitle>
          <span className="text-sm font-semibold tabular-nums max-md:text-lg">
            {formatCurrency(totalBalance)}
          </span>
        </div>
        <CardDescription>
          {plural(
            accountBalances.length,
            "dashboard.accounts.total.one",
            "dashboard.accounts.total.other",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="@container">
        {accountBalances.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <Landmark className="h-12 w-12 text-muted-foreground/30 mb-4" />
            <p className="text-sm text-muted-foreground mb-4">
              {t("dashboard.accounts.empty")}
            </p>
            <Button asChild>
              <Link href="/accounts?new=1">
                <Plus className="mr-2 h-4 w-4" />
                {t("accounts.add")}
              </Link>
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            {/* The list below doubles as the legend — matching dots, no extra chrome. */}
            <PotSaldoGraph
              lines={series.map((s) => ({
                points: s.points,
                label: s.name,
                color: colorFor(s.id),
              }))}
              showPoints={false}
              height={200}
              ariaLabel={t("dashboard.accounts.chartLabel")}
              emptyMessage={t("dashboard.accounts.noHistory")}
            />
            {/* In columns where they fit, so six accounts don't make this the
                tallest card on the page. Phones: a plain list with hairlines,
                not a box per account inside the card's own box. */}
            <div className="grid grid-cols-1 gap-2 max-md:gap-0 @xl:grid-cols-2 @4xl:grid-cols-3">
            {accountBalances.map((account) => (
              <Link
                key={account.id}
                href="/accounts"
                className="flex min-w-0 items-center justify-between rounded-lg border px-3 py-2 transition-colors hover:bg-muted/50 max-md:rounded-none max-md:border-x-0 max-md:border-t-0 max-md:border-border/60 max-md:px-0 max-md:py-3 max-md:last:border-b-0 max-md:active:bg-muted/40"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ background: colorFor(account.id) }}
                  />
                  <BankLogo bank={account.bank} size={32} />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="font-medium text-sm truncate">
                        {account.name}
                      </p>
                      {/* Same faces as the /accounts tile, so the two views agree. */}
                      {account.ownerName ? (
                        <AvatarStack
                          people={[{ name: account.ownerName, image: account.ownerImage }]}
                          title={t("sharing.sharedByTooltip", { name: account.ownerName })}
                        />
                      ) : (
                        <AvatarStack
                          people={account.sharedWithUsers.map((m) => ({
                            name: m.name || m.email,
                            image: m.image,
                          }))}
                          title={account.sharedWithUsers
                            .map((m) => m.name || m.email)
                            .filter(Boolean)
                            .join(", ")}
                        />
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground truncate">
                      {t(TYPE_LABEL_KEYS[account.type] ?? "accounts.type.other")}
                      {account.bankName ? ` \u00b7 ${account.bankName}` : ""}
                    </p>
                  </div>
                </div>
                <p
                  className={`text-sm font-semibold tabular-nums shrink-0 pl-2 ${
                    account.currentBalance >= 0
                      ? "text-foreground"
                      : "text-red-600 dark:text-red-400"
                  }`}
                >
                  {formatCurrency(account.currentBalance)}
                </p>
              </Link>
            ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function AccountsCardSkeleton() {
  return (
    <Card>
      <CardHeader>
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-4 w-32 mt-1" />
      </CardHeader>
      <CardContent>
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="flex items-center justify-between rounded-lg border p-3"
            >
              <div className="flex items-center gap-3">
                <Skeleton className="h-9 w-9 rounded-lg" />
                <div>
                  <Skeleton className="h-4 w-24 mb-1" />
                  <Skeleton className="h-3 w-16" />
                </div>
              </div>
              <Skeleton className="h-4 w-20" />
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
