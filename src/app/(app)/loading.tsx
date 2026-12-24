import { Skeleton } from "@/components/ui/skeleton";
import { PeriodSummarySkeleton } from "./_components/period-summary";
import { BudgetCategoriesSkeleton } from "./_components/budget-categories";
import { UpcomingMoneyCardSkeleton } from "./_components/upcoming-money-card";

export default function DashboardLoading() {
  return (
    <div className="space-y-4">
      <div>
        <Skeleton className="h-8 w-40" />
        <Skeleton className="mt-1.5 h-4 w-72" />
      </div>
      <PeriodSummarySkeleton />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <BudgetCategoriesSkeleton />
        <UpcomingMoneyCardSkeleton />
      </div>
    </div>
  );
}
