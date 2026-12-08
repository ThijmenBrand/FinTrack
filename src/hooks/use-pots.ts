import { useIsMutating, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import type { Pot, PotBudgetLineInput, PotBudgetLineOption, PotBudgetTree, PotCategory, PotDetails, PotsMonthRollup } from "@/types/api";

export function usePots() {
  return useQuery({
    queryKey: ["pots"],
    queryFn: () => apiFetch<Pot[]>("/api/pots"),
  });
}

/** Under ["pots"], so every pot mutation's invalidation refreshes it too. */
export function usePotsMonth() {
  return useQuery({
    queryKey: ["pots", "month"],
    queryFn: () => apiFetch<PotsMonthRollup>("/api/pots/month"),
  });
}

export function usePotDetails(id: string | null) {
  return useQuery({
    queryKey: ["pots", id, "details"],
    queryFn: () => apiFetch<PotDetails>(`/api/pots/${id}/details`),
    enabled: !!id,
  });
}

/** A pot's budget as written — fetched on demand by "copy lines from…". */
export function potBudgetQuery(id: string) {
  return {
    queryKey: ["pots", id, "budget"],
    queryFn: () => apiFetch<PotBudgetTree>(`/api/pots/${id}/budget`),
  };
}

interface PotMutationPayload {
  name: string;
  categoryId: string | null;
  targetAmount?: number | null;
  targetDate?: string | null;
  archived?: boolean;
  /** Create only: budget lines saved with the pot. */
  lines?: PotBudgetLineInput[];
}

export function useCreatePot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: PotMutationPayload) =>
      apiFetch<{ success: boolean; id: string }>("/api/pots", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["pots"] });
      qc.invalidateQueries({ queryKey: ["recurring-forecast"] });
      qc.invalidateQueries({ queryKey: ["insights-balance"] });
    },
  });
}

export function useUpdatePot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { id: string } & Partial<PotMutationPayload>) =>
      apiFetch("/api/pots", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }),
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["pots"] }),
        qc.invalidateQueries({ queryKey: ["transactions"] }),
        qc.invalidateQueries({ queryKey: ["recurring-forecast"] }),
        qc.invalidateQueries({ queryKey: ["insights-balance"] }),
      ]),
  });
}

/** Replace a pot's whole budget; the total is its targetAmount. */
export function useSavePotBudget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...budget }: { id: string; targetDate?: string | null } & PotBudgetTree) =>
      apiFetch(`/api/pots/${id}/budget`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(budget),
      }),
    // Awaited, so the editor closes onto the saved budget, not the old one.
    onSuccess: () =>
      Promise.all([
        // ["pots"] prefix-matches the details and budget queries too.
        qc.invalidateQueries({ queryKey: ["pots"] }),
        qc.invalidateQueries({ queryKey: ["transactions"] }),
        qc.invalidateQueries({ queryKey: ["recurring-forecast"] }),
        qc.invalidateQueries({ queryKey: ["insights-balance"] }),
      ]),
  });
}

export function useAllocateToPot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { potId: string; amount: number }) =>
      apiFetch<{ success: boolean; fundedAmount: number }>("/api/pots/allocate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["pots"] });
      qc.invalidateQueries({ queryKey: ["recurring-forecast"] });
      qc.invalidateQueries({ queryKey: ["insights-balance"] });
    },
  });
}

export function useDeletePot() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/api/pots?id=${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["pots"] });
      qc.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

/** Tags every in-flight pot membership write so a row can find its own. */
const POT_MEMBERSHIP_KEY = ["pots", "membership"] as const;

/**
 * True while a pot is still being written for any of these transactions — the
 * add, the move and the remove alike. Nothing here updates optimistically (the
 * pot's own totals move too, and guessing those would be worse than waiting),
 * so this is the only thing between the click and the refreshed list that can
 * say the click landed.
 *
 * Takes a list because a split parent is in a pot through its PARTS: the ids
 * to watch for it are theirs, not its own.
 */
export function useIsPotChanging(transactionIds: string | string[] | null | undefined) {
  const ids =
    typeof transactionIds === "string" ? [transactionIds] : (transactionIds ?? []);
  return (
    useIsMutating({
      mutationKey: POT_MEMBERSHIP_KEY,
      predicate: (m) => {
        const id = (m.state.variables as { transactionId?: string } | undefined)?.transactionId;
        return !!id && ids.includes(id);
      },
    }) > 0
  );
}

/**
 * `awaitRefresh: false` for a caller that awaits one write after another: the
 * refetch still fires, but the next write no longer queues behind it. A bulk
 * add of 50 rows would otherwise refetch the whole list 50 times, once between
 * each POST. Leave it alone for a single write, where the wait IS the point.
 */
export function useAddToPot({ awaitRefresh = true }: { awaitRefresh?: boolean } = {}) {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: POT_MEMBERSHIP_KEY,
    mutationFn: (payload: { potId: string; transactionId: string }) =>
      apiFetch("/api/pots/transactions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }),
    // Awaited, so the mutation stays pending until the list actually shows the
    // pot. Resolving at the POST would end the spinner on a row still reading
    // "Add to pot", which looks exactly like a click that did nothing.
    onSuccess: () => {
      const refreshed = Promise.all([
        qc.invalidateQueries({ queryKey: ["pots"] }),
        qc.invalidateQueries({ queryKey: ["transactions"] }),
        qc.invalidateQueries({ queryKey: ["pot-picker-transactions"] }),
      ]);
      return awaitRefresh ? refreshed : undefined;
    },
  });
}

export function useRemoveFromPot() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: POT_MEMBERSHIP_KEY,
    mutationFn: (payload: { potId: string; transactionId: string }) =>
      apiFetch(`/api/pots/transactions?potId=${payload.potId}&transactionId=${payload.transactionId}`, { method: "DELETE" }),
    // Awaited for the same reason as the add above.
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["pots"] }),
        qc.invalidateQueries({ queryKey: ["transactions"] }),
      ]),
  });
}

const potCategoriesKey = (potId: string | null | undefined) => ["pots", potId ?? null, "categories"] as const;

/**
 * A pot's own categories. Every row of a pot asks with the same key, so a
 * list fetches each pot's once, and only once a picker for it opens.
 */
export function usePotCategories(potId: string | null | undefined, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: potCategoriesKey(potId),
    queryFn: () => apiFetch<PotCategory[]>(`/api/pots/${potId}/categories`),
    enabled: enabled && !!potId,
    staleTime: 60 * 1000,
  });
}

/**
 * Create a pot category, or get back the one already there under that parent
 * and name. Resolves once the pot's list holds it, so a picker can select it
 * straight away.
 */
export function useCreatePotCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ potId, ...body }: { potId: string; name: string; parentCategoryId: string }) =>
      apiFetch<PotCategory>(`/api/pots/${potId}/categories`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    onSuccess: (created) => {
      qc.setQueryData<PotCategory[]>(potCategoriesKey(created.potId), (list) =>
        !list ? [created] : list.some((c) => c.id === created.id) ? list : [...list, created],
      );
      qc.invalidateQueries({ queryKey: ["pots", created.potId, "details"] });
    },
  });
}

export function useRenamePotCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ potId, categoryId, name }: { potId: string; categoryId: string; name: string }) =>
      apiFetch(`/api/pots/${potId}/categories`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ categoryId, name }),
      }),
    onSuccess: (_r, { potId }) =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["pots", potId] }),
        qc.invalidateQueries({ queryKey: ["transactions"] }),
      ]),
  });
}

export function useDeletePotCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ potId, categoryId }: { potId: string; categoryId: string }) =>
      apiFetch(`/api/pots/${potId}/categories?categoryId=${encodeURIComponent(categoryId)}`, { method: "DELETE" }),
    onSuccess: (_r, { potId }) =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["pots", potId] }),
        qc.invalidateQueries({ queryKey: ["transactions"] }),
      ]),
  });
}

/** A pot's budget lines, for the line picker on its transactions. */
export function usePotLines(potId: string | null | undefined, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["pots", potId ?? null, "lines"],
    queryFn: () => apiFetch<PotBudgetLineOption[]>(`/api/pots/${potId}/lines`),
    enabled: enabled && !!potId,
    staleTime: 60 * 1000,
  });
}

/**
 * The pot category that files a row under a budget line, made and linked if
 * it isn't there yet. Resolves once the pot's category list holds it, so the
 * categorize call that follows can point at it.
 */
export function useFileUnderPotLine() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ potId, ...body }: { potId: string; lineId: string; parentCategoryId: string }) =>
      apiFetch<PotCategory>(`/api/pots/${potId}/lines`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    onSuccess: (created) => {
      qc.setQueryData<PotCategory[]>(potCategoriesKey(created.potId), (list) =>
        !list ? [created] : list.some((c) => c.id === created.id) ? list : [...list, created],
      );
      // Details are refreshed by the categorize call that follows; doing it
      // here would refetch them before the row has moved.
      return qc.invalidateQueries({ queryKey: ["pots", created.potId, "lines"] });
    },
  });
}
