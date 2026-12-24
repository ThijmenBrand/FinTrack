import {
  useQuery,
  useMutation,
  useIsMutating,
  useQueryClient,
  keepPreviousData,
  notifyManager,
} from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import { apiFetch } from "@/lib/api";
import { announceLearnedRule } from "@/lib/learned-rule-notice";
import { cachedCategory } from "@/hooks/use-budgets";
import type { SearchReading } from "@/lib/transaction-search";
import { toIsoDate } from "@/lib/utils";
import type {
  Transaction,
  Pagination,
  PendingTransaction,
  PotCategory,
  PotRangeTotal,
  ReimbursementDetail,
  SubCategoryOption,
} from "@/types/api";

interface TransactionFilters {
  page?: number;
  limit?: number;
  sortBy?: string;
  sortOrder?: string;
  search?: string;
  /** A search of which only the typed period ("last week") narrows the rows. */
  periodOf?: string;
  accountId?: string;
  groupId?: string;
  categoryIds?: string[];
  tagIds?: string[];
  excludeCategoryIds?: string[];
  excludeTypes?: string[];
  types?: string[];
  dateFrom?: string;
  dateTo?: string;
  uncategorized?: boolean;
  /** Only the rows outside every pot; totals still cover everything. */
  noPot?: boolean;
}

interface TransactionsResponse {
  data: Transaction[];
  pagination: Pagination;
  distinctTypes?: string[];
  /** How the free-text search was understood; null without one. */
  search?: SearchReading | null;
  potTotals?: PotRangeTotal[];
  noPotNet?: number;
  totals?: { income: number; expense: number; transfers: number; reimbursements: number; net: number };
}

/** What every cached read of rows has, a full list or not. */
type RowsResponse = Pick<TransactionsResponse, "data">;

export function useTransactions(filters: TransactionFilters) {
  const params = new URLSearchParams();
  if (filters.page) params.set("page", String(filters.page));
  if (filters.limit) params.set("limit", String(filters.limit));
  if (filters.sortBy) params.set("sortBy", filters.sortBy);
  if (filters.sortOrder) params.set("sortOrder", filters.sortOrder);
  if (filters.search) params.set("search", filters.search);
  if (filters.periodOf) params.set("periodOf", filters.periodOf);
  // "Yesterday" is counted from here, not from the server's clock.
  if (filters.search || filters.periodOf) params.set("today", toIsoDate(new Date()));
  if (filters.accountId) params.set("accountId", filters.accountId);
  if (filters.groupId) params.set("groupId", filters.groupId);
  filters.categoryIds?.forEach((id) => params.append("categoryId", id));
  filters.tagIds?.forEach((id) => params.append("tagId", id));
  filters.excludeCategoryIds?.forEach((id) => params.append("excludeCategory", id));
  filters.excludeTypes?.forEach((t) => params.append("excludeType", t));
  filters.types?.forEach((t) => params.append("type", t));
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  if (filters.uncategorized) params.set("uncategorized", "true");
  if (filters.noPot) params.set("noPot", "true");

  return useQuery({
    queryKey: ["transactions", filters],
    queryFn: () => apiFetch<TransactionsResponse>(`/api/transactions?${params}`),
    staleTime: 15 * 1000,
    // Keep the current page's rows on screen while the next page loads instead
    // of collapsing to a skeleton on every page/filter change.
    placeholderData: keepPreviousData,
  });
}

/**
 * The freshest copy of a row, so a dialog opened from a row follows the writes
 * made in it. Several lists can be on screen at once (one per pot), and a split
 * part lives inside its parent, so this looks through the cache rather than at
 * one list. No list has to hold the row at all: some pages keep their own
 * copies, and a write can take it out of a filtered list. So it is also a read
 * of its own, which starts from the row as it was opened and only goes to the
 * server once a write has made that stale.
 */
export function useLiveTransaction(snapshot: Transaction | null): Transaction | null {
  const qc = useQueryClient();
  const id = snapshot?.id;
  useQuery({
    queryKey: ["transactions", "row", id],
    queryFn: () => apiFetch<RowsResponse>(`/api/transactions?id=${id}`),
    enabled: !!id,
    staleTime: Infinity,
    initialData: snapshot ? { data: [snapshot] } : undefined,
    // Older than anything a list has fetched.
    initialDataUpdatedAt: 0,
  });
  const subscribe = useCallback(
    (onChange: () => void) => qc.getQueryCache().subscribe(notifyManager.batchCalls(onChange)),
    [qc],
  );
  const find = () => {
    if (!id) return null;
    let found: Transaction | null = null;
    let foundAt = -1;
    for (const query of qc.getQueryCache().findAll({ queryKey: ["transactions"] })) {
      if (query.state.dataUpdatedAt <= foundAt) continue;
      const rows = (query.state.data as RowsResponse | undefined)?.data;
      // The prefix also holds reads that are not lists of rows.
      if (!Array.isArray(rows)) continue;
      const row =
        rows.find((r) => r.id === id) ??
        rows.flatMap((r) => r.splits ?? []).find((r) => r.id === id);
      if (row) {
        found = row;
        foundAt = query.state.dataUpdatedAt;
      }
    }
    return found;
  };
  return useSyncExternalStore(subscribe, find, () => null) ?? snapshot;
}

/** A repayment, with the part of it that counts towards the expense asked about. */
export type Repayment = Transaction & { share: number };

const withShares = (r: RowsResponse) =>
  r.data.map((p): Repayment => ({ ...p, share: p.amount / (p.repaidExpenseCount || 1) }));

/** Who paid an expense back, and how much of each payment counts towards it. */
export function useRepayments(expense: Transaction | null, enabled = true) {
  return useQuery({
    // Under "transactions", like the expenses below: any write to a repayment,
    // deleting it included, changes what this says.
    queryKey: ["transactions", "repayments", expense?.id],
    queryFn: () =>
      apiFetch<RowsResponse>(
        `/api/transactions?reimbursesExpenseId=${expense!.id}&limit=50&sortOrder=asc`,
      ),
    select: withShares,
    enabled: enabled && !!expense && expense.reimbursementCount > 0,
  });
}

/** The expenses a repayment covers. */
export function linkedExpensesQuery(repaymentId: string | undefined) {
  return {
    queryKey: ["transactions", "linked-expenses", repaymentId],
    queryFn: () =>
      apiFetch<{ expenses: ReimbursementDetail[] }>(
        `/api/transactions/reimburse/expenses?reimbursementId=${repaymentId}`,
      ).then((r) => r.expenses),
  };
}

/**
 * Bank entries not booked yet. Its own query, not a slice of useTransactions:
 * these are never filtered, sorted or paged with the real rows, and they go
 * stale on the bank's clock rather than the user's — hence the short
 * staleTime and the refetch when the window comes back.
 */
export function usePendingTransactions(accountId?: string) {
  const params = new URLSearchParams();
  if (accountId) params.set("accountId", accountId);
  return useQuery({
    queryKey: ["transactions", "pending", accountId ?? "all"],
    queryFn: () => apiFetch<{ data: PendingTransaction[] }>(`/api/transactions/pending?${params}`),
    staleTime: 60 * 1000,
    refetchOnWindowFocus: true,
  });
}

export function useDeleteTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch(`/api/transactions?id=${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["accounts"] });
      qc.invalidateQueries({ queryKey: ["budgets"] });
      qc.invalidateQueries({ queryKey: ["insights"] });
    },
  });
}

/** Hand-enter one income/expense row — money no bank export will report. */
export function useCreateTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      accountId: string;
      date: string;
      description: string;
      amount: number;
      type: "income" | "expense";
      categoryId: string | null;
      /** Sub-line under `categoryId`; the server refuses one of another category. */
      subLineId: string | null;
      /** A plan picked as the sub-category; null lets the server match one. */
      recurringTransactionId: string | null;
      notes: string | null;
    }) =>
      apiFetch<Transaction>("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["accounts"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["budgets"] });
      qc.invalidateQueries({ queryKey: ["insights"] });
    },
  });
}

export function useDetectTransfers() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => apiFetch<{ success: boolean; matchedPairs: number; totalTransactionsUpdated: number }>("/api/transactions/detect-transfers", { method: "POST" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["transactions"] }); },
  });
}

/** The far leg an undo rewrote: another account, now plain uncategorized income/expense. */
export type UndoneCounterpart = {
  id: string;
  amount: number;
  accountId: string;
  accountName: string | null;
  description: string;
};

/** Undo one wrong transfer pairing — both legs go back to income/expense. */
export function useUndoTransfer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<{ success: boolean; reverted: number; counterparts: UndoneCounterpart[] }>(
        `/api/transactions/detect-transfers?id=${id}`,
        { method: "DELETE" },
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["budgets"] });
      qc.invalidateQueries({ queryKey: ["insights"] });
    },
  });
}

type CategorizePayload = {
  transactionId: string;
  categoryId: string | null;
  /** Sub-line under `categoryId`; the server clears it whenever the category changes. */
  subLineId?: string | null;
  /** Link the row to this plan (null unlinks); omitted leaves the link alone. */
  recurringTransactionId?: string | null;
  /** One of the row's pot's own categories, under `categoryId`; cleared when left out. */
  potCategoryId?: string | null;
  createRule?: boolean;
  rulePattern?: string;
  ruleMatchType?: string;
  ruleMatchField?: string;
};

type TransactionsQueryKey = readonly [string, TransactionFilters];

/** Tags every in-flight categorisation so a row can find its own. */
const CATEGORIZE_KEY = ["transactions", "categorize"] as const;

/**
 * True while this transaction's category change is still with the server.
 * The optimistic update already shows the new category, so a row uses this to
 * say "not settled yet" rather than to hide anything.
 */
export function useIsCategorizing(transactionId: string) {
  return (
    useIsMutating({
      mutationKey: CATEGORIZE_KEY,
      predicate: (m) =>
        (m.state.variables as CategorizePayload | undefined)?.transactionId ===
        transactionId,
    }) > 0
  );
}

export function useCategorizeTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: CATEGORIZE_KEY,
    mutationFn: (payload: CategorizePayload) =>
      apiFetch<{ learnedPattern: string | null; alsoLinkedIds: string[] }>(
        "/api/transactions/categorize",
        { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) },
      ),
    onMutate: async (payload) => {
      await qc.cancelQueries({ queryKey: ["transactions"] });

      const previous = qc.getQueriesData<TransactionsResponse>({ queryKey: ["transactions"] });

      const target = payload.categoryId ? cachedCategory(qc, payload.categoryId) ?? null : null;
      // The name behind the chosen sub-category — a line, or a plan picked as
      // one — from whichever account's list the picker was filled from, so the
      // row reads right before the refetch.
      const options = qc
        .getQueriesData<SubCategoryOption[]>({ queryKey: ["budgets", "sub-categories"] })
        .flatMap(([, list]) => list ?? []);
      const subLineName = payload.subLineId
        ? options.find((o) => o.kind === "line" && o.id === payload.subLineId)?.name ?? null
        : payload.recurringTransactionId
          ? options.find((o) => o.kind === "plan" && o.id === payload.recurringTransactionId)
              ?.name ?? null
          : null;
      const potCategoryName = payload.potCategoryId
        ? qc
            .getQueriesData<PotCategory[]>({ queryKey: ["pots"] })
            .flatMap(([key, list]) => (key[2] === "categories" && Array.isArray(list) ? list : []))
            .find((c) => c.id === payload.potCategoryId)?.name ?? null
        : null;

      for (const [key, data] of previous) {
        // Not every read under this prefix is a list of rows.
        if (!Array.isArray(data?.data)) continue;
        const filters = (key as TransactionsQueryKey)[1] ?? {};
        const isUncategorizedList = filters.uncategorized === true;

        if (isUncategorizedList && payload.categoryId) {
          const filtered = data.data.filter((tx) => tx.id !== payload.transactionId);
          if (filtered.length === data.data.length) continue;
          qc.setQueryData<TransactionsResponse>(key, {
            ...data,
            data: filtered,
            pagination: {
              ...data.pagination,
              total: Math.max(0, data.pagination.total - 1),
              totalPages: Math.max(
                1,
                Math.ceil(Math.max(0, data.pagination.total - 1) / data.pagination.limit)
              ),
            },
          });
        } else {
          let changed = false;
          const next = data.data.map((tx) => {
            if (tx.id !== payload.transactionId) return tx;
            changed = true;
            return {
              ...tx,
              categoryId: payload.categoryId,
              categoryName: target?.name ?? null,
              categoryColor: target?.color ?? null,
              categoryIcon: target?.icon ?? null,
              subLineId: payload.subLineId ?? null,
              // Blank when the link is left alone: whether its plan is a
              // sub-category of the new category is the refetch's to say.
              subLineName,
              potCategoryId: payload.potCategoryId ?? null,
              potCategoryName,
              ...(payload.recurringTransactionId !== undefined
                ? { recurringTransactionId: payload.recurringTransactionId }
                : {}),
            };
          });
          if (changed) qc.setQueryData<TransactionsResponse>(key, { ...data, data: next });
        }
      }

      return { previous };
    },
    onSuccess: (data, payload) => {
      // Filing a row under a plan is linking it, which can teach the plan a
      // rule — announced the same way as a link from the plan's own page.
      if (data.learnedPattern && payload.recurringTransactionId) {
        announceLearnedRule({
          planId: payload.recurringTransactionId,
          pattern: data.learnedPattern,
          linkedIds: data.alsoLinkedIds,
        });
      }
    },
    onError: (_err, _vars, ctx) => {
      if (!ctx?.previous) return;
      for (const [key, data] of ctx.previous) {
        qc.setQueryData(key, data);
      }
    },
    onSettled: (_data, _err, payload) => {
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["categories"] });
      qc.invalidateQueries({ queryKey: ["budgets"] });
      qc.invalidateQueries({ queryKey: ["insights"] });
      // A pot row's category decides which pot budget line its spend lands
      // on, so the pot views (details, month rollup) move with it.
      qc.invalidateQueries({ queryKey: ["pots"] });
      if (payload.recurringTransactionId !== undefined) {
        qc.invalidateQueries({ queryKey: ["dashboard"] });
        qc.invalidateQueries({ queryKey: ["recurring"] });
        qc.invalidateQueries({ queryKey: ["recurring-forecast"] });
      }
    },
  });
}

export function useUpdateTransactionNotes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { transactionId: string; notes: string | null }) =>
      apiFetch("/api/transactions/notes", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}

export function useBulkCategorizeTransactions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { transactionIds: string[]; categoryId: string | null }) =>
      apiFetch("/api/transactions/categorize", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["categories"] });
      qc.invalidateQueries({ queryKey: ["budgets"] });
      qc.invalidateQueries({ queryKey: ["insights"] });
    },
  });
}

export function useBulkDeleteTransactions() {
  const qc = useQueryClient();
  return useMutation({
    // One request for the whole selection — DELETE /api/transactions takes a
    // comma-separated id list and runs the linked-transfer cascade set-based.
    mutationFn: (ids: string[]) =>
      apiFetch(`/api/transactions?id=${ids.map(encodeURIComponent).join(",")}`, {
        method: "DELETE",
      }),
    // onSettled so already-deleted rows leave the cache even when a later delete fails
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["accounts"] });
      qc.invalidateQueries({ queryKey: ["budgets"] });
      qc.invalidateQueries({ queryKey: ["insights"] });
    },
  });
}

export function useLinkRecurringTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      transactionId: string;
      recurringTransactionId: string | null;
    }) =>
      apiFetch<{ success: boolean; learnedPattern: string | null; alsoLinkedIds: string[] }>("/api/transactions/recurring", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    // A first link can teach the plan a rule and link its whole history, so
    // the plan's own views (detail page, next date) go stale too — and the
    // user is told what was learned, with a way to take it back.
    onSuccess: (data, payload) => {
      if (data.learnedPattern && payload.recurringTransactionId) {
        announceLearnedRule({
          planId: payload.recurringTransactionId,
          pattern: data.learnedPattern,
          linkedIds: data.alsoLinkedIds,
        });
      }
      qc.invalidateQueries({ queryKey: ["transactions"] });
      // A link can fill the row's category from its plan.
      qc.invalidateQueries({ queryKey: ["categories"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["budgets"] });
      qc.invalidateQueries({ queryKey: ["insights"] });
      qc.invalidateQueries({ queryKey: ["recurring"] });
      qc.invalidateQueries({ queryKey: ["recurring-forecast"] });
    },
  });
}

export function useReimburseTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: { transactionId: string; expenseIds: string[] }) =>
      apiFetch("/api/transactions/reimburse", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["budgets"] });
      qc.invalidateQueries({ queryKey: ["insights"] });
    },
  });
}

export function useDeleteReimbursement() {
  const qc = useQueryClient();
  return useMutation({
    /** With `expenseId` only that link goes; a repayment left with none is income again. */
    mutationFn: ({ id, expenseId }: { id: string; expenseId?: string }) => {
      const params = new URLSearchParams({ id });
      if (expenseId) params.set("expenseId", expenseId);
      return apiFetch(`/api/transactions/reimburse?${params}`, { method: "DELETE" });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["transactions"] });
      qc.invalidateQueries({ queryKey: ["budgets"] });
      qc.invalidateQueries({ queryKey: ["insights"] });
    },
  });
}

export interface SplitPartInput {
  amount: number;
  categoryId?: string | null;
  description?: string | null;
  notes?: string | null;
}

/** Create (POST) or replace (PUT) a transaction's splits. */
export function useSplitTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      transactionId,
      splits,
      isEdit,
    }: {
      transactionId: string;
      splits: SplitPartInput[];
      isEdit: boolean;
    }) =>
      apiFetch<{ success: boolean; childIds: string[] }>(
        `/api/transactions/${transactionId}/split`,
        {
          method: isEdit ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ splits }),
        },
      ),
    // Awaited: the editor closes onto whatever the list holds, and the parts
    // only exist there after the refetch. Resolving at the POST puts the old,
    // unsplit row back on screen for a beat — which reads as a save that was
    // dropped, right when the user is watching for the parts to appear.
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["transactions"] }),
        qc.invalidateQueries({ queryKey: ["budgets"] }),
        qc.invalidateQueries({ queryKey: ["insights"] }),
      ]),
  });
}

/** Delete a transaction's splits and restore it to a normal, uncategorized row. */
export function useUnsplitTransaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (transactionId: string) =>
      apiFetch(`/api/transactions/${transactionId}/split`, { method: "DELETE" }),
    // Awaited for the same reason as the split above.
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ["transactions"] }),
        qc.invalidateQueries({ queryKey: ["budgets"] }),
        qc.invalidateQueries({ queryKey: ["insights"] }),
      ]),
  });
}

export interface SplitRuleLineInput {
  categoryId: string;
  percentage?: number;
  amount?: number;
  isRemainder?: boolean;
  sortOrder: number;
}

/** Create a split rule (the "split future transactions like this" follow-up). */
export function useCreateSplitRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: {
      pattern: string;
      matchType: string;
      matchField: string;
      mode: "percentage" | "fixed";
      lines: SplitRuleLineInput[];
      applyToExisting?: boolean;
    }) =>
      apiFetch<{ success: boolean; ruleId: string; applied: number }>("/api/split-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    onSuccess: (_data, vars) => {
      qc.invalidateQueries({ queryKey: ["split-rules"] });
      // A rule only reshapes existing rows when applied retroactively.
      if (vars.applyToExisting) qc.invalidateQueries({ queryKey: ["transactions"] });
    },
  });
}
