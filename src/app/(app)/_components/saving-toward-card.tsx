import { PiggyBank } from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { getSavingTowardSpikes } from "../_lib/dashboard-queries";
import { SavingTowardList } from "./saving-toward-list";
import { MorePotsLink, VISIBLE_POTS } from "./more-pots-link";
import { getI18n } from "@/lib/i18n/server";

export async function SavingTowardCard({
  userId,
  startDay = 1,
}: {
  userId: string;
  startDay?: number;
}) {
  const [spikes, { t, plural }] = await Promise.all([
    getSavingTowardSpikes(userId, startDay),
    getI18n(),
  ]);

  // No goals, no card: an empty one took the room of three real ones, and Pots
  // already explains itself in the menu.
  if (spikes.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <PiggyBank className="h-4 w-4 text-primary" />
          {t("dashboard.savingToward.title")}
        </CardTitle>
        <CardDescription>
          {plural(
            spikes.length,
            "dashboard.savingToward.goals.one",
            "dashboard.savingToward.goals.other",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="@container">
        <SavingTowardList spikes={spikes.slice(0, VISIBLE_POTS)} />
        <MorePotsLink hidden={spikes.length - VISIBLE_POTS} plural={plural} />
      </CardContent>
    </Card>
  );
}

export function SavingTowardCardSkeleton() {
  return (
    <Card>
      <CardHeader>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-4 w-56 mt-1" />
      </CardHeader>
      <CardContent>
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div key={i} className="rounded-lg border p-3 space-y-2">
              <div className="flex items-center justify-between">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-4 w-20" />
              </div>
              <Skeleton className="h-2 w-full rounded-full" />
              <div className="flex items-center justify-between">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-7 w-20 rounded-md" />
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
