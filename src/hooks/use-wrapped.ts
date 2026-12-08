import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";

/**
 * Which years have a story behind them.
 *
 * Long `staleTime`: the answer only changes when a year crosses the
 * eligibility threshold, which is a once-per-year event for almost everyone,
 * and this runs on two pages a person visits often.
 */
export function useWrappedYears() {
  return useQuery({
    queryKey: ["wrapped-years"],
    queryFn: () => apiFetch<{ years: number[]; currentYear: number }>("/api/wrapped/years"),
    staleTime: 60 * 60 * 1000,
  });
}
