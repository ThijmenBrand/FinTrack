import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PotSaldoGraph } from "@/components/pot-saldo-graph";
import { getSpendingPace } from "../_lib/dashboard-queries";
import { getI18n } from "@/lib/i18n/server";

const THIS_PERIOD = "var(--color-primary)";
const LAST_PERIOD = "var(--color-muted-foreground)";

/**
 * Is this period costing more than the last one did by now? The Spent tile
 * says how much is gone; this says whether that is normal for the day.
 */
export async function SpendingPaceCard({
  userId,
  startDay = 1,
  accountIds,
}: {
  userId: string;
  startDay?: number;
  /** The same accounts the Spent tile counts, so the two agree. */
  accountIds?: string[];
}) {
  const [pace, { t, formatCurrency }] = await Promise.all([
    getSpendingPace(userId, startDay, accountIds),
    getI18n(),
  ]);
  const hasPrevious = pace.previousTotal > 0;
  const diff = pace.spentByNow - pace.previousByNow;
  const verdict = !hasPrevious
    ? t("dashboard.pace.noPrevious")
    : Math.abs(diff) < 0.005
      ? t("dashboard.pace.same")
      : t(diff > 0 ? "dashboard.pace.more" : "dashboard.pace.less", {
          amount: formatCurrency(Math.abs(diff)),
        });

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle>{t("dashboard.pace.title")}</CardTitle>
        <CardDescription>{verdict}</CardDescription>
      </CardHeader>
      <CardContent>
        <PotSaldoGraph
          // Last period first: it spans every day, so all of them can be hovered.
          lines={[
            ...(hasPrevious
              ? [
                  {
                    points: pace.previous,
                    label: t("dashboard.pace.lastPeriod"),
                    color: LAST_PERIOD,
                    dashed: true,
                  },
                ]
              : []),
            {
              points: pace.current,
              label: t("dashboard.pace.thisPeriod"),
              color: THIS_PERIOD,
            },
          ]}
          today={hasPrevious ? pace.today : null}
          showPoints={false}
          height={230}
          ariaLabel={t("dashboard.pace.chartLabel")}
        />
        <ul className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
          <li className="flex items-center gap-2">
            <span className="w-4 border-t-2 border-primary" aria-hidden="true" />
            {t("dashboard.pace.thisPeriod")}
            <span className="font-semibold tabular-nums text-foreground">
              {formatCurrency(pace.current[pace.current.length - 1].value)}
            </span>
          </li>
          {hasPrevious && (
            <li className="flex items-center gap-2">
              <span
                className="w-4 border-t-2 border-dashed border-muted-foreground"
                aria-hidden="true"
              />
              {t("dashboard.pace.lastPeriod")}
              <span className="tabular-nums">
                {t("dashboard.pace.inTotal", { amount: formatCurrency(pace.previousTotal) })}
              </span>
            </li>
          )}
        </ul>
      </CardContent>
    </Card>
  );
}

export function SpendingPaceCardSkeleton() {
  return (
    <Card>
      <CardHeader className="pb-3">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="mt-1 h-4 w-64" />
      </CardHeader>
      <CardContent>
        <Skeleton className="h-[230px] w-full" />
        <Skeleton className="mt-2 h-4 w-56" />
      </CardContent>
    </Card>
  );
}
