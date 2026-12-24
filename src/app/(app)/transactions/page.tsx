"use client";

import {
  useCallback,
  useEffect,
  useState,
  useMemo,
  useRef,
  Suspense,
  type Dispatch,
  type MouseEvent,
  type SetStateAction,
} from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { AddToPotDialog } from "@/components/add-to-pot-dialog";
import { AddTransactionDialog } from "@/components/add-transaction-dialog";
import { TransactionDetailDialog } from "@/components/transaction-detail-dialog";
import { ReimbursementPicker } from "@/components/reimbursement-picker";
import { CreatePotDialog, PotDialog } from "@/components/pot-dialog";
import { PotTransactionPicker } from "@/components/pot-transaction-picker";
import {
  Upload,
  ArrowLeftRight,
  Loader2,
  Plus,
  History,
  PenLine,
  MoreHorizontal,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAccounts } from "@/hooks/use-accounts";
import { useAccountCategories, useCategories } from "@/hooks/use-categories";
import { usePots, useDeletePot, useAddToPot, useRemoveFromPot, useCreatePot } from "@/hooks/use-pots";
import { useBulkTagTransactions, useCreateTag, useVisibleTags } from "@/hooks/use-tags";
import { linkedExpensesQuery, useTransactions, usePendingTransactions, useDeleteTransaction, useDetectTransfers, useDeleteReimbursement, useBulkCategorizeTransactions, useBulkDeleteTransactions, useUnsplitTransaction } from "@/hooks/use-transactions";
import { usePreferences } from "@/hooks/use-preferences";
import { useBudgetScope } from "@/hooks/use-budget-scope";
import { BudgetScopeSelect } from "@/components/budget-scope-select";
import type { Transaction, Pot, Pagination } from "@/types/api";
import { useI18n } from "@/lib/i18n/client";
import { toast } from "@/lib/toast";
import {
  TransactionSearchBar,
  computeDateRange,
  TYPE_OPTIONS,
} from "./_components/transaction-search-bar";
import { TransactionRow, type RowDate, type RowLayout } from "./_components/transaction-row";
import { TransactionDays } from "./_components/transaction-days";
import {
  PotHeader,
  PotSection,
  type PotInRange,
  type PotView,
} from "./_components/pot-section";
import {
  TransactionContextMenu,
  TransactionNoteDialog,
  TransactionTagDialog,
  type ContextMenuState,
} from "./_components/transaction-context-menu";
import { PendingTransactions } from "./_components/pending-transactions";
import { SearchReadingLine } from "./_components/search-reading";
import { TransactionTotals } from "./_components/transaction-totals";
import { TransactionBulkBar } from "./_components/transaction-bulk-bar";
import { TransactionsTable } from "./_components/transactions-table";
import { SimpleTransactionList } from "./_components/simple-transaction-list";
import { TransactionsPageSkeleton } from "./_components/transactions-skeleton";
import { useResetOnChange } from "@/hooks/use-reset-on-change";

// The import wizard drags in the CSV parser and the whole review step; load it
// when someone imports, not with every visit to the list.
const CsvUploadDialog = dynamic(() =>
  import("@/components/csv-upload-dialog").then((m) => m.CsvUploadDialog),
);

// --- Main Page ---
export default function TransactionsPageWrapper() {
  return (
    // The same skeleton loading.tsx shows, so the page's own suspension
    // (useSearchParams) never flashes an empty screen between the two.
    <Suspense fallback={<TransactionsPageSkeleton />}>
      <TransactionsPage />
    </Suspense>
  );
}

function TransactionsPage() {
  const { t, plural, formatCurrency, formatDate } = useI18n();
  const qc = useQueryClient();
  const searchParams = useSearchParams();

  // Reference data via React Query
  const { data: accounts = [] } = useAccounts();
  // Two lists: everything the user can see (filters, labels, pots) and, per
  // row, the categories of that row's ACCOUNT OWNER — the only ids a write to
  // that row will accept. `ownCategories` is the caller's own space, which is
  // what pots (never shared) live in.
  const { categories, categoriesFor, ownsAccount } = useAccountCategories();
  const { data: ownCategories = [] } = useCategories();
  const { data: pots = [] } = usePots();
  // Names for the `tag:` filter chips and suggestions. Spans accounts, like
  // the category list above it — a filter only needs names to match on.
  const { data: visibleTags = [] } = useVisibleTags();
  const { data: preferences } = usePreferences();
  // Simple mode: the totals, then the list — name, date, category, amount,
  // with one dropdown each for period, category and type. No query syntax, no
  // sorting, no bulk actions, no pots and no transfer detection.
  const simple = preferences?.simpleMode ?? false;

  // Mutations
  // mutateAsync keeps its identity across renders (the mutation object around
  // it does not), which is what lets the row callbacks below stay stable.
  const { mutateAsync: deleteTx } = useDeleteTransaction();
  const detectTransfers = useDetectTransfers();
  const { mutateAsync: deleteReimbursement } = useDeleteReimbursement();
  const deletePot = useDeletePot();
  const { mutateAsync: addToPot } = useAddToPot();
  const { mutateAsync: removeFromPot } = useRemoveFromPot();
  const createPot = useCreatePot();
  const bulkCategorize = useBulkCategorizeTransactions();
  const bulkTag = useBulkTagTransactions();
  const bulkDelete = useBulkDeleteTransactions();
  const unsplitTx = useUnsplitTransaction();

  // Pagination state
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    limit: 25,
    total: 0,
    totalPages: 0,
  });

  // UI state
  const [uploadOpen, setUploadOpen] = useState(
    () => searchParams.get("action") === "upload",
  );
  // Stays mounted once opened, so closing still animates.
  const [uploadUsed, setUploadUsed] = useState(uploadOpen);
  if (uploadOpen && !uploadUsed) setUploadUsed(true);
  const [addOpen, setAddOpen] = useState(false);
  const [transferResult, setTransferResult] = useState<string | null>(null);
  const [selectedTransaction, setSelectedTransaction] = useState<Transaction | null>(null);
  const [reimbursePicker, setReimbursePicker] = useState<Transaction | null>(null);
  const [createPotOpen, setCreatePotOpen] = useState(false);
  const [addToPotPicker, setAddToPotPicker] = useState<Pot | null>(null);
  const [editPot, setEditPot] = useState<Pot | null>(null);
  const [addToPotTx, setAddToPotTx] = useState<Transaction | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [noteTx, setNoteTx] = useState<Transaction | null>(null);
  const [newTagTx, setNewTagTx] = useState<Transaction | null>(null);
  const [splitEditorOpen, setSplitEditorOpen] = useState(false);

  // Bulk selection state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // Phone list: "Select" opens selection before anything is ticked.
  const [selectMode, setSelectMode] = useState(false);
  const [bulkPotOpen, setBulkPotOpen] = useState(false);
  // Sequential "mark as reimbursement" — walk each selected income tx through the
  // picker one at a time; head of the queue is the active one.
  const [reimburseQueue, setReimburseQueue] = useState<Transaction[]>([]);
  const bulkLinkedRef = useRef(false);

  // Filters — initialized from URL params
  const [search, setSearch] = useState(searchParams.get("search") || "");
  // The URL wins: a link that names accounts (a dashboard category row, say)
  // is asking for exactly those, not for the budget's.
  const linkedAccounts = searchParams.get("account");
  const [accountFilter, setAccountFilter] = useState(linkedAccounts || "all");
  // A list narrowed to one account is where a hand-entered row most likely goes.
  const singleAccountFilter =
    accountFilter !== "all" && !accountFilter.includes(",") ? accountFilter : undefined;
  const [potFilter, setPotFilter] = useState(searchParams.get("pot") || "all");
  // By pot, every pot opens into its own rows and the list keeps the rest.
  // Narrowed to one pot there is nothing left to group.
  const [potView, setPotView] = useState<PotView>(
    searchParams.get("view") === "pot" ? "pot" : "date",
  );
  const byPot = !simple && potView === "pot" && potFilter === "all";
  const [categoryFilters, setCategoryFilters] = useState<string[]>(() => searchParams.getAll("category"));
  const [tagFilters, setTagFilters] = useState<string[]>(() => searchParams.getAll("tag"));
  const [excludeCategories, setExcludeCategories] = useState<string[]>(() => searchParams.getAll("excludeCategory"));
  const [excludeTypes, setExcludeTypes] = useState<string[]>(() => searchParams.getAll("excludeType"));
  const [typeFilters, setTypeFilters] = useState<string[]>(() => searchParams.getAll("type"));
  const [periodFilter, setPeriodFilter] = useState(searchParams.get("period") || "all");
  const [dateFromOverride, setDateFromOverride] = useState(searchParams.get("dateFrom") || "");
  const [dateToOverride, setDateToOverride] = useState(searchParams.get("dateTo") || "");
  const [sortBy, setSortBy] = useState(searchParams.get("sortBy") || "date");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">((searchParams.get("sortOrder") as "asc" | "desc") || "desc");

  // The app-wide budget scope narrows the list to that budget's accounts. It
  // is a default, not a lock: the account filter stays yours to change, and a
  // ?account= link is left alone. `narrows` is false with a single budget,
  // where the selector is hidden — quietly dropping unbudgeted accounts out
  // of the list with nothing on screen to undo it is worse than not scoping.
  const { narrows, plan: scopedPlan, isLoading: scopeLoading } = useBudgetScope();
  // Keyed on the account list, not the plan id, so editing which accounts the
  // scoped budget covers moves the list straight away.
  const scopeFilter =
    narrows && scopedPlan && scopedPlan.accounts.length > 0
      ? scopedPlan.accounts.map((a) => a.id).join(",")
      : "all";
  const appliedScopeRef = useRef<string | null>(null);
  const honourLinkRef = useRef(Boolean(linkedAccounts));
  useEffect(() => {
    if (scopeLoading || appliedScopeRef.current === scopeFilter) return;
    appliedScopeRef.current = scopeFilter;
    // A ?account= link names the accounts it wants: the first scope it sees
    // leaves it alone, switching budget afterwards still moves the list.
    if (honourLinkRef.current) {
      honourLinkRef.current = false;
      return;
    }
    setAccountFilter(scopeFilter);
  }, [scopeFilter, scopeLoading]);

  const hasActiveFilters =
    accountFilter !== "all" ||
    potFilter !== "all" ||
    categoryFilters.length > 0 ||
    tagFilters.length > 0 ||
    typeFilters.length > 0 ||
    periodFilter !== "all" ||
    !!dateFromOverride ||
    !!dateToOverride ||
    excludeCategories.length > 0 ||
    excludeTypes.length > 0 ||
    !!search;

  // Sync filters to URL
  useEffect(() => {
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    if (accountFilter !== "all") params.set("account", accountFilter);
    if (potFilter !== "all") params.set("pot", potFilter);
    if (potView !== "date") params.set("view", potView);
    categoryFilters.forEach((id) => params.append("category", id));
    tagFilters.forEach((id) => params.append("tag", id));
    typeFilters.forEach((t) => params.append("type", t));
    if (periodFilter !== "all") params.set("period", periodFilter);
    if (dateFromOverride) params.set("dateFrom", dateFromOverride);
    if (dateToOverride) params.set("dateTo", dateToOverride);
    excludeCategories.forEach((id) => params.append("excludeCategory", id));
    excludeTypes.forEach((t) => params.append("excludeType", t));
    if (sortBy !== "date") params.set("sortBy", sortBy);
    if (sortOrder !== "desc") params.set("sortOrder", sortOrder);
    const qs = params.toString();
    const newUrl = qs ? `/transactions?${qs}` : "/transactions";
    // Not router.replace: that re-runs the server render of a page that is all
    // client state, once per filter change. Next keeps useSearchParams in sync
    // with the native call.
    window.history.replaceState(null, "", newUrl);
  }, [search, accountFilter, potFilter, potView, categoryFilters, tagFilters, typeFilters, periodFilter, dateFromOverride, dateToOverride, excludeCategories, excludeTypes, sortBy, sortOrder]);

  // The "hide internal transfers" preference excludes that type from the query
  // without showing up as a removable filter chip. Asking for transfers
  // explicitly (a money-flow leg, a type chip) beats the preference — otherwise
  // the list comes back empty with nothing on screen explaining why.
  const queryExcludeTypes = useMemo(() => {
    if (!preferences?.hideInternalTransfers) return excludeTypes;
    if (typeFilters.includes("internal_transfer")) return excludeTypes;
    return excludeTypes.includes("internal_transfer")
      ? excludeTypes
      : [...excludeTypes, "internal_transfer"];
  }, [excludeTypes, typeFilters, preferences?.hideInternalTransfers]);

  // Compute dateFrom/dateTo — URL overrides win over period preset
  const { from: dateFrom, to: dateTo } = useMemo(() => {
    if (dateFromOverride || dateToOverride) {
      return { from: dateFromOverride, to: dateToOverride };
    }
    return computeDateRange(periodFilter, preferences?.financialMonthStartDay ?? 1);
  }, [
    periodFilter,
    dateFromOverride,
    dateToOverride,
    preferences?.financialMonthStartDay,
  ]);

  // Transaction data via React Query
  const {
    data: txData,
    isLoading: loading,
    isPlaceholderData: fetching,
    error: txError,
    refetch: refetchTransactions,
  } = useTransactions({
    page: pagination.page,
    limit: pagination.limit,
    sortBy,
    sortOrder,
    search: search || undefined,
    accountId: accountFilter !== "all" ? accountFilter : undefined,
    groupId: potFilter !== "all" ? potFilter : undefined,
    noPot: byPot || undefined,
    categoryIds: categoryFilters.length ? categoryFilters : undefined,
    tagIds: tagFilters.length ? tagFilters : undefined,
    excludeCategoryIds: excludeCategories.length ? excludeCategories : undefined,
    excludeTypes: queryExcludeTypes.length ? queryExcludeTypes : undefined,
    types: typeFilters.length ? typeFilters : undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
  });
  // Memoised: a fresh [] each render would re-run every memo below it.
  const transactions = useMemo(() => txData?.data ?? [], [txData?.data]);
  const distinctTypes = txData?.distinctTypes ?? [];
  const totals = txData?.totals ?? null;

  // Pending bank entries sit above the table, outside every total. They
  // belong to "what is happening on my account right now", so they show on
  // the first page of an unfiltered list and on any account scope — but not
  // once the list is narrowed to a slice of history (a date range, a
  // category, a search). Money that hasn't happened yet answers none of
  // those questions, and showing it there would only muddy the rows that do.
  const historySliced =
    potFilter !== "all" ||
    categoryFilters.length > 0 ||
    tagFilters.length > 0 ||
    typeFilters.length > 0 ||
    periodFilter !== "all" ||
    !!dateFromOverride ||
    !!dateToOverride ||
    excludeCategories.length > 0 ||
    excludeTypes.length > 0 ||
    !!search;
  const showPending = pagination.page === 1 && !historySliced;
  const { data: pendingData } = usePendingTransactions(
    accountFilter !== "all" ? accountFilter : undefined,
  );
  const pendingRows = showPending ? (pendingData?.data ?? []) : [];

  // The pots the filtered list touches, newest first, each with its net over
  // that range rather than its lifetime, so they reconcile with the totals.
  // A pot on someone else's shared account is theirs: it is not in `pots`,
  // and its rows only name it.
  const potsInRange = useMemo(() => {
    const ranges = new Map((txData?.potTotals ?? []).map((range) => [range.groupId, range]));
    return pots
      .flatMap((pot): PotInRange[] => {
        const range = ranges.get(pot.id);
        return range ? [{ pot, range }] : [];
      })
      .sort((a, b) => b.pot.createdAt.localeCompare(a.pot.createdAt));
  }, [pots, txData?.potTotals]);
  const filteredPot =
    potFilter !== "all" ? potsInRange.find((item) => item.pot.id === potFilter) : undefined;

  // Sync pagination from query response
  useResetOnChange(txData?.pagination, () => {
    if (txData?.pagination) setPagination(txData.pagination);
  });

  // Toggle a value in a multi-select include filter; "all" clears it entirely.
  const toggleInclude = (setter: typeof setCategoryFilters, value: string) => {
    if (value === "all") setter([]);
    else setter((prev) => (prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value]));
    setPagination((p) => ({ ...p, page: 1 }));
  };

  const applyFilter = (key: string, value: string) => {
    // Accounts live in one comma-separated param; applying a second account
    // widens the filter instead of replacing the first.
    if (key === "account")
      setAccountFilter((prev) => {
        const ids = prev === "all" ? [] : prev.split(",");
        return ids.includes(value) ? prev : [...ids, value].join(",");
      });
    else if (key === "pot") setPotFilter(value);
    else if (key === "category") setCategoryFilters((prev) => (prev.includes(value) ? prev : [...prev, value]));
    else if (key === "tag") setTagFilters((prev) => (prev.includes(value) ? prev : [...prev, value]));
    else if (key === "type") setTypeFilters((prev) => (prev.includes(value) ? prev : [...prev, value]));
    else if (key === "period") {
      setPeriodFilter(value);
      setDateFromOverride("");
      setDateToOverride("");
    }
    // One exact day: a range whose both ends are that date. The `period:` chip
    // and its remove button cover it, so there is no separate `day` filter.
    else if (key === "day") {
      setPeriodFilter("all");
      setDateFromOverride(value);
      setDateToOverride(value);
    }
    else if (key === "search") setSearch(value);
    setPagination((p) => ({ ...p, page: 1 }));
  };

  const removeFilter = (key: string, value?: string) => {
    if (key === "account")
      setAccountFilter((prev) => {
        const ids = prev.split(",").filter((id) => id !== value);
        return ids.length ? ids.join(",") : "all";
      });
    else if (key === "pot") setPotFilter("all");
    else if (key === "category") setCategoryFilters((prev) => prev.filter((v) => v !== value));
    else if (key === "tag") setTagFilters((prev) => prev.filter((v) => v !== value));
    else if (key === "type") setTypeFilters((prev) => prev.filter((v) => v !== value));
    else if (key === "period") {
      setPeriodFilter("all");
      setDateFromOverride("");
      setDateToOverride("");
    }
    else if (key === "search") setSearch("");
    setPagination((p) => ({ ...p, page: 1 }));
  };

  const applyExclude = (key: "category" | "type", value: string) => {
    const setter = key === "category" ? setExcludeCategories : setExcludeTypes;
    setter((prev) => (prev.includes(value) ? prev : [...prev, value]));
    setPagination((p) => ({ ...p, page: 1 }));
  };

  const removeExclude = (key: "category" | "type", value: string) => {
    const setter = key === "category" ? setExcludeCategories : setExcludeTypes;
    setter((prev) => prev.filter((v) => v !== value));
    setPagination((p) => ({ ...p, page: 1 }));
  };

  const clearAllFilters = () => {
    setAccountFilter("all");
    setPotFilter("all");
    setCategoryFilters([]);
    setTagFilters([]);
    setTypeFilters([]);
    setPeriodFilter("all");
    setDateFromOverride("");
    setDateToOverride("");
    setExcludeCategories([]);
    setExcludeTypes([]);
    setSearch("");
    setPagination((p) => ({ ...p, page: 1 }));
  };

  /**
   * Take a row out of its pot. A split parent is not a pot member itself —
   * its PARTS are, which is also the only way it can read as being in one —
   * so for one of those this clears every part instead. Concurrently, so the
   * invalidations they trigger collapse into a single refetch rather than one
   * per part.
   */
  const handleRemoveFromPot = useCallback(async (tx: Transaction) => {
    const members = (tx.isSplitParent ? (tx.splits ?? []) : [tx]).filter((m) => m.groupId);
    if (!members.length) return;
    try {
      await Promise.all(
        members.map((m) => removeFromPot({ potId: m.groupId!, transactionId: m.id })),
      );
    } catch {
      // Announced by the mutation cache's onError (see QueryProvider).
    }
  }, [removeFromPot]);

  const handleDeletePot = async (pot: Pot) => {
    if (!window.confirm(t("tx.confirmDeletePot", { name: pot.name }))) return;
    try {
      await deletePot.mutateAsync(pot.id);
      if (potFilter === pot.id) removeFilter("pot");
    } catch {
      // Announced by the mutation cache's onError (see QueryProvider).
    }
  };

  const handleAddToPot = async (potId: string, transactionId: string) => {
    try {
      await addToPot({ potId, transactionIds: [transactionId] });
    } catch {
      // Announced by the mutation cache's onError (see QueryProvider).
    }
  };

  const handleCreatePot = async (name: string) => {
    const { id } = await createPot.mutateAsync({ name, categoryId: null }) as { id: string };
    return id;
  };

  const handleDetectTransfers = async () => {
    setTransferResult(null);
    try {
      const data = await detectTransfers.mutateAsync();
      if (data.success) {
        setTransferResult(
          data.matchedPairs > 0
            ? plural(data.matchedPairs, "tx.transfersFound.one", "tx.transfersFound.other", {
                updated: data.totalTransactionsUpdated,
              })
            : t("tx.transfersNone"),
        );
      }
    } catch {
      // Announced by the mutation cache's onError (see QueryProvider).
    }
  };

  const handleSort = (column: string) => {
    if (sortBy === column) {
      setSortOrder((o) => (o === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(column);
      setSortOrder("desc");
    }
    setPagination((p) => ({ ...p, page: 1 }));
  };

  const handleDelete = useCallback(async (id: string) => {
    await deleteTx(id);
  }, [deleteTx]);

  const handleUnlinkReimbursement = useCallback(async (tx: Transaction) => {
    await deleteReimbursement({ id: tx.id });
  }, [deleteReimbursement]);

  const handleContextMenu = useCallback((e: MouseEvent, tx: Transaction) => {
    e.preventDefault();
    // The row's "⋯" button opens the same menu, under itself: a keyboard
    // press carries no cursor position to put it at.
    if (e.type === "click" && e.currentTarget instanceof HTMLElement) {
      const box = e.currentTarget.getBoundingClientRect();
      setContextMenu({ x: box.left, y: box.bottom + 4, tx, returnFocus: e.currentTarget });
      return;
    }
    setContextMenu({ x: e.clientX, y: e.clientY, tx });
  }, []);

  const handleFilterPot = useCallback((potId: string) => {
    setPotFilter(potId);
    setPagination((p) => ({ ...p, page: 1 }));
  }, []);

  // "Pays back …" points at the expense: light it up when it is on screen,
  // and otherwise open the repayment, which lists what it covers.
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  useEffect(() => {
    if (!highlightedId) return;
    const id = setTimeout(() => setHighlightedId(null), 2500);
    return () => clearTimeout(id);
  }, [highlightedId]);
  const handleShowExpense = useCallback(
    async (repayment: Transaction) => {
      const expenses = await qc.fetchQuery(linkedExpensesQuery(repayment.id)).catch(() => []);
      for (const expense of expenses) {
        const row = document.querySelector(`[data-tx-id="${CSS.escape(expense.id)}"]`);
        if (!row) continue;
        const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        row.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
        setHighlightedId(expense.id);
        return;
      }
      setSelectedTransaction(repayment);
    },
    [qc],
  );

  const accountOptions = accounts.map((a) => ({ value: a.id, label: a.name }));
  const categoryOptions = categories.map((c) => ({ value: c.id, label: c.name, color: c.color }));
  const availableTypeOptions = TYPE_OPTIONS.filter((o) =>
    distinctTypes.includes(o.value),
  ).map((o) => ({ value: o.value, label: t(o.labelKey) }));

  // Bulk selection — intersect with the current page so stale ids from other
  // pages/filters are ignored without needing cleanup effects.
  const selectedOnPage = transactions.filter((t) => selectedIds.has(t.id));
  const allOnPageSelected =
    transactions.length > 0 && selectedOnPage.length === transactions.length;

  const selecting = selectMode || selectedOnPage.length > 0;
  const clearSelection = () => {
    setSelectedIds(new Set());
    setSelectMode(false);
  };

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = () => {
    setSelectedIds(
      allOnPageSelected ? new Set() : new Set(transactions.map((t) => t.id))
    );
  };

  // A bulk action clears the selection as it finishes, so the bar that
  // reported "12 selected" is gone by the time the rows update — without a
  // confirmation there is nothing left on screen saying what happened.
  const handleBulkCategorize = async (categoryId: string | null) => {
    const count = selectedOnPage.length;
    await bulkCategorize.mutateAsync({
      transactionIds: selectedOnPage.map((t) => t.id),
      categoryId,
    });
    clearSelection();
    toast.success(plural(count, "ok.categorized.one", "ok.categorized.other"));
  };

  const handleBulkDelete = async () => {
    const count = selectedOnPage.length;
    await bulkDelete.mutateAsync(selectedOnPage.map((t) => t.id));
    clearSelection();
    toast.success(plural(count, "tx.bulk.deleted.one", "tx.bulk.deleted.other"));
  };

  // Derived from the accounts, not the rows: createdByName is only set on
  // shared-account rows, so keying off the current page would make the column
  // appear and disappear as you page through a mixed account.
  const showCreator = accounts.some(
    (a) => a.role !== "owner" || a.sharedWith > 0,
  );

  // Both the category list and the tag list the bulk bar may offer are
  // per-owner, so both start from the owners the selection spans.
  const bulkOwnerIds = useMemo(
    () =>
      new Set(selectedOnPage.map((t) => accounts.find((a) => a.id === t.accountId)?.userId)),
    [selectedOnPage, accounts],
  );
  // What the bulk bar may offer: the categories of every owner the selection
  // spans. ponytail: a selection crossing two owners keeps both lists, and a
  // pick then lands only on that owner's rows — narrow the selection (or filter
  // by account) if that matters.
  const bulkCategories = useMemo(
    () => categories.filter((c) => bulkOwnerIds.has(c.userId)),
    [bulkOwnerIds, categories],
  );
  // The same rule for tags, which are per owner too.
  const bulkTags = useMemo(
    () => visibleTags.filter((tag) => bulkOwnerIds.has(tag.userId)),
    [bulkOwnerIds, visibleTags],
  );
  // Which tags show ticked — and so come OFF on the next pick instead of going
  // on. A tag is ticked when it is on every selected row ITS OWNER owns: the
  // rows a pick could actually reach. Counting the other owner's half too
  // would leave a tag that is already on all of its own rows permanently
  // un-ticked, and so permanently stuck on "add" — no way to take it off a
  // mixed selection at all. A tag can only ever sit on its owner's rows, so
  // the carrier tally needs no owner check of its own.
  const bulkTagIds = useMemo(() => {
    const rowsPerOwner = new Map<string | undefined, number>();
    const carriers = new Map<string, number>();
    for (const row of selectedOnPage) {
      const owner = accounts.find((a) => a.id === row.accountId)?.userId;
      rowsPerOwner.set(owner, (rowsPerOwner.get(owner) ?? 0) + 1);
      for (const tag of row.tags) carriers.set(tag.id, (carriers.get(tag.id) ?? 0) + 1);
    }
    return visibleTags
      .filter((tag) => {
        const owned = rowsPerOwner.get(tag.userId) ?? 0;
        return owned > 0 && carriers.get(tag.id) === owned;
      })
      .map((tag) => tag.id);
  }, [selectedOnPage, accounts, visibleTags]);
  // A created tag has to land in one owner's space; across two owners there
  // is no single answer, so the create row goes away. Any account of that one
  // owner names the space — the API resolves the owner from it.
  const bulkTagAccountId = bulkOwnerIds.size === 1 ? selectedOnPage[0]?.accountId : undefined;
  const createBulkTag = useCreateTag(bulkTagAccountId);
  const handleCreateBulkTag = async (name: string) => {
    // Our own id, so the picker can toggle the tag on in the same gesture —
    // see TagPicker, which creates the same way.
    const id = crypto.randomUUID();
    try {
      return (await createBulkTag.mutateAsync({ id, name })).id;
    } catch (err) {
      console.error("Failed to create tag:", err);
      return null;
    }
  };

  const handleBulkTag = (tagId: string) => {
    // The selection stays: the popover is still open for the next tag, and
    // clearing it here would send the one after that an empty list. Unlike
    // categorizing, tagging is rarely the end of the gesture.
    bulkTag.mutate({
      transactionIds: selectedOnPage.map((t) => t.id),
      tagId,
      action: bulkTagIds.includes(tagId) ? "remove" : "add",
    });
  };
  // A selection on one account bands that account's budget plan to the top;
  // across accounts there is no one plan to put first.
  const bulkAccountIds = new Set(selectedOnPage.map((t) => t.accountId));
  const bulkAccountId = bulkAccountIds.size === 1 ? [...bulkAccountIds][0] : undefined;

  // What a bulk "add to pot" can take: a row already in a pot keeps it, and a
  // split parent is a wrapper the server refuses.
  const potCandidates = selectedOnPage.filter((t) => !t.groupId && !t.isSplitParent);

  // A filter can match a split through one of its parts, so those start open.
  const revealParts = categoryFilters.length > 0 || tagFilters.length > 0 || !!search;

  // One row, for the list and for the pots' own panels. The callbacks take
  // the row they act on rather than closing over this one: the parts and
  // repayments that fold out under it are transactions of their own, and
  // hand themselves up through the very same ones.
  const renderRow = (tx: Transaction, layout: RowLayout, date: RowDate, inPanel: boolean) => (
    <TransactionRow
      key={tx.id}
      tx={tx}
      layout={layout}
      date={date}
      showCreator={showCreator}
      categories={categoriesFor(tx.accountId)}
      canCreateRule={ownsAccount(tx.accountId)}
      selected={!inPanel && selectedIds.has(tx.id)}
      selecting={!inPanel && selecting}
      highlighted={highlightedId === tx.id}
      categoryFilters={categoryFilters}
      revealParts={revealParts}
      showPot={!inPanel && potFilter === "all"}
      // The bulk bar works on the page of the list, which a panel's rows are
      // not on; opening the pot by itself makes them the list.
      onToggleSelect={inPanel ? undefined : toggleSelect}
      onOpen={setSelectedTransaction}
      onContextMenu={handleContextMenu}
      onShowExpense={handleShowExpense}
      // Someone else's pot is not one of yours to narrow the list to.
      onFilterPot={ownsAccount(tx.accountId) ? handleFilterPot : undefined}
    />
  );
  const renderList = (layout: RowLayout) => (
    <TransactionDays
      transactions={transactions}
      layout={layout}
      byDay={sortBy === "date"}
      renderRow={(tx, date) => renderRow(tx, layout, date, false)}
    />
  );
  const potActions = {
    onAddTransactions: setAddToPotPicker,
    onEdit: setEditPot,
    onDelete: handleDeletePot,
  };

  const handleSimpleSearch = useCallback((value: string) => {
    setSearch(value);
    setPagination((p) => ({ ...p, page: 1 }));
  }, []);

  // Simple mode filters are single-select; "all" clears the underlying list.
  const setSingleFilter = (
    setter: Dispatch<SetStateAction<string[]>>,
    value: string,
  ) => {
    setter(value === "all" ? [] : [value]);
    setPagination((p) => ({ ...p, page: 1 }));
  };

  if (simple) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="page-title">{t("tx.title")}</h1>
            <p className="text-muted-foreground">{t("tx.simple.subtitle")}</p>
            <div className="mt-2 md:hidden">
              <BudgetScopeSelect variant="header" />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => setAddOpen(true)}>
              <PenLine className="mr-2 h-4 w-4" />
              {t("tx.add.button")}
            </Button>
            <Button data-tour="import-csv" size="sm" onClick={() => setUploadOpen(true)}>
              <Upload className="mr-2 h-4 w-4" />
              {t("tx.importCsv")}
            </Button>
          </div>
        </div>

        {totals && <TransactionTotals totals={totals} />}

        <PendingTransactions rows={pendingRows} />

        <SimpleTransactionList
          transactions={transactions}
          pagination={pagination}
          setPagination={setPagination}
          loading={loading}
          error={txError}
          onRetry={() => refetchTransactions()}
          fetching={fetching}
          search={search}
          searchReading={txData?.search}
          onSearchChange={handleSimpleSearch}
          period={periodFilter}
          onPeriodChange={(value) => {
            setPeriodFilter(value);
            setDateFromOverride("");
            setDateToOverride("");
            setPagination((p) => ({ ...p, page: 1 }));
          }}
          category={categoryFilters[0] ?? "all"}
          onCategoryChange={(value) => setSingleFilter(setCategoryFilters, value)}
          categories={categories}
          categoriesFor={categoriesFor}
          ownsAccount={ownsAccount}
          type={typeFilters[0] ?? "all"}
          onTypeChange={(value) => setSingleFilter(setTypeFilters, value)}
          typeOptions={availableTypeOptions}
          byDay={sortBy === "date"}
          onOpen={setSelectedTransaction}
          onUpload={() => setUploadOpen(true)}
        />

        {uploadUsed && (
          <CsvUploadDialog
            open={uploadOpen}
            onOpenChange={setUploadOpen}
            accounts={accounts}
          />
        )}

        <AddTransactionDialog
          open={addOpen}
          onOpenChange={setAddOpen}
          accounts={accounts}
          defaultAccountId={singleAccountFilter}
        />

        <TransactionDetailDialog
          transaction={selectedTransaction}
          onOpenChange={(open) => { if (!open) setSelectedTransaction(null); }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      {/* flex-wrap: in a narrow desktop window the five labeled actions drop
          below the title instead of crushing the subtitle. */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1 md:min-w-64">
          <h1 className="page-title">{t("tx.title")}</h1>
          <p className="hidden text-muted-foreground md:block">{t("tx.subtitle")}</p>
          {/* Phones have no sidebar to hold the scope selector. */}
          <div className="mt-2 md:hidden">
            <BudgetScopeSelect variant="header" />
          </div>
        </div>
        {/* Phones: the two everyday actions as round buttons, the rest in a
            menu — five unlabeled icons in a row read as a toolbar, not an app. */}
        <div className="flex shrink-0 items-center gap-2 md:hidden">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                className="rounded-full"
                aria-label={t("tx.moreActions")}
              >
                <MoreHorizontal className="h-5 w-5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              <DropdownMenuItem onSelect={() => setAddOpen(true)}>
                <PenLine />
                {t("tx.add.button")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setCreatePotOpen(true)}>
                <Plus />
                {t("tx.createPot")}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={handleDetectTransfers}
                disabled={detectTransfers.isPending}
              >
                {detectTransfers.isPending ? <Loader2 className="animate-spin" /> : <ArrowLeftRight />}
                {t("tx.detectTransfers")}
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/import-history">
                  <History />
                  {t("tx.importHistory")}
                </Link>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            data-tour="import-csv"
            size="icon"
            className="rounded-full shadow-md"
            onClick={() => setUploadOpen(true)}
            aria-label={t("tx.importCsv")}
          >
            <Upload className="h-5 w-5" />
          </Button>
        </div>
        <div className="hidden flex-wrap items-center gap-2 md:flex">
          <Button variant="outline" size="sm" onClick={() => setCreatePotOpen(true)}>
            <Plus className="sm:mr-2 h-4 w-4" />
            <span className="hidden sm:inline">{t("tx.createPot")}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={handleDetectTransfers}
            disabled={detectTransfers.isPending}
          >
            {detectTransfers.isPending ? (
              <Loader2 className="sm:mr-2 h-4 w-4 animate-spin" />
            ) : (
              <ArrowLeftRight className="sm:mr-2 h-4 w-4" />
            )}
            <span className="hidden sm:inline">{t("tx.detectTransfers")}</span>
          </Button>
          <Button size="sm" variant="outline" asChild>
            <Link href="/import-history">
              <History className="sm:mr-2 h-4 w-4" />
              <span className="hidden sm:inline">{t("tx.importHistory")}</span>
            </Link>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setAddOpen(true)}
            aria-label={t("tx.add.button")}
          >
            <PenLine className="sm:mr-2 h-4 w-4" />
            <span className="hidden sm:inline">{t("tx.add.button")}</span>
          </Button>
          <Button data-tour="import-csv" size="sm" onClick={() => setUploadOpen(true)}>
            <Upload className="sm:mr-2 h-4 w-4" />
            <span className="hidden sm:inline">{t("tx.importCsv")}</span>
          </Button>
        </div>
      </div>

      {/* GitHub-style Filter Bar */}
      <TransactionSearchBar
        search={search}
        accountFilter={accountFilter}
        categoryFilters={categoryFilters}
        tagFilters={tagFilters}
        typeFilters={typeFilters}
        potFilter={potFilter}
        periodFilter={periodFilter}
        dateFromOverride={dateFromOverride}
        dateToOverride={dateToOverride}
        excludeCategories={excludeCategories}
        excludeTypes={excludeTypes}
        accounts={accounts}
        categories={categories}
        tags={visibleTags}
        pots={pots}
        distinctTypes={distinctTypes}
        financialMonthStartDay={preferences?.financialMonthStartDay ?? 1}
        onApply={applyFilter}
        onRemove={removeFilter}
        onApplyExclude={applyExclude}
        onRemoveExclude={removeExclude}
        onClearAll={clearAllFilters}
      />

      {search && <SearchReadingLine reading={txData?.search} />}

      {/* Active filter summary with date range */}
      {(periodFilter !== "all" || dateFromOverride || dateToOverride) && (
        <div className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">
            {t("tx.showingRange", { from: dateFrom ? formatDate(dateFrom) : "" })}
            {dateFrom && dateFrom === dateTo
              ? ""
              : dateTo
                ? ` — ${formatDate(dateTo)}`
                : ` — ${t("tx.rangeToNow")}`}
          </span>
        </div>
      )}

      {/* Cumulative Totals Summary */}
      {hasActiveFilters && totals && <TransactionTotals totals={totals} />}

      {/* Transfer Detection Result Banner */}
      {transferResult && (
        <div className="flex items-center justify-between rounded-lg border bg-muted/50 px-4 py-3">
          <p className="text-sm flex items-center gap-2">
            <ArrowLeftRight className="h-4 w-4 text-muted-foreground" />
            {transferResult}
          </p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setTransferResult(null)}
          >
            {t("tx.dismiss")}
          </Button>
        </div>
      )}

      {/* Bulk Action Bar */}
      {selectedOnPage.length > 0 && (
        <TransactionBulkBar
          count={selectedOnPage.length}
          categories={bulkCategories}
          tags={bulkTags}
          selectedTagIds={bulkTagIds}
          accountId={bulkAccountId}
          canAddToPot={pots.length > 0 && potCandidates.length > 0}
          // Split parts reach this list once it is narrowed to a pot of
          // theirs; the delete endpoint refuses a batch holding one.
          canDelete={selectedOnPage.every((t) => !t.parentTransactionId)}
          canReimburse={selectedOnPage.some((t) => t.type === "income")}
          categorizePending={bulkCategorize.isPending}
          tagPending={bulkTag.isPending}
          deletePending={bulkDelete.isPending}
          onCategorize={handleBulkCategorize}
          onTag={handleBulkTag}
          onCreateTag={bulkTagAccountId ? handleCreateBulkTag : undefined}
          creatingTag={createBulkTag.isPending}
          onAddToPot={() => setBulkPotOpen(true)}
          onReimburse={() => setReimburseQueue(selectedOnPage.filter((t) => t.type === "income"))}
          onDelete={handleBulkDelete}
          onClear={clearSelection}
        />
      )}

      {/* Authorised but not booked — above the table, in no total. */}
      <PendingTransactions rows={pendingRows} />

      {/* Pots: the one the list is narrowed to, or all that it touches */}
      {filteredPot ? (
        <PotHeader
          key={filteredPot.pot.id}
          item={filteredPot}
          onShowAll={() => removeFilter("pot")}
          {...potActions}
        />
      ) : (
        potFilter === "all" &&
        (potsInRange.length > 0 || byPot) && (
          <PotSection
            items={potsInRange}
            view={potView}
            onViewChange={(view) => {
              setPotView(view);
              clearSelection();
              setPagination((p) => ({ ...p, page: 1 }));
            }}
            scope={{
              accountId: accountFilter !== "all" ? accountFilter : undefined,
              dateFrom: dateFrom || undefined,
              dateTo: dateTo || undefined,
              // The pots' totals leave out transfers exactly when the list does.
              excludeTypes: queryExcludeTypes.includes("internal_transfer")
                ? ["internal_transfer"]
                : undefined,
              // A period typed in the search scopes those totals too.
              periodOf: txData?.search?.ranges.length ? search : undefined,
            }}
            renderRow={(tx, layout, date) => renderRow(tx, layout, date, true)}
            onSelect={handleFilterPot}
            {...potActions}
          />
        )
      )}

      {/* Data Table */}
      <TransactionsTable
        title={byPot ? t("tx.pots.notInPot") : undefined}
        titleAside={
          byPot &&
          txData?.noPotNet !== undefined && (
            <span className="whitespace-nowrap font-mono text-sm font-semibold tabular-nums">
              {txData.noPotNet > 0 ? "+" : ""}
              {formatCurrency(txData.noPotNet)}
            </span>
          )
        }
        pagination={pagination}
        setPagination={setPagination}
        loading={loading}
        error={txError}
        onRetry={() => refetchTransactions()}
        fetching={fetching}
        rowCount={transactions.length}
        hasActiveFilters={hasActiveFilters}
        onClearFilters={clearAllFilters}
        onUpload={() => setUploadOpen(true)}
        allSelected={allOnPageSelected}
        onToggleSelectAll={toggleSelectAll}
        sortBy={sortBy}
        sortOrder={sortOrder}
        onSort={handleSort}
        accountOptions={accountOptions}
        categoryOptions={categoryOptions}
        typeOptions={availableTypeOptions}
        accountFilter={accountFilter === "all" ? [] : accountFilter.split(",")}
        categoryFilter={categoryFilters}
        typeFilter={typeFilters}
        onAccountChange={(v) => {
          setAccountFilter((prev) => {
            if (v === "all") return "all";
            const ids = prev === "all" ? [] : prev.split(",");
            const next = ids.includes(v) ? ids.filter((id) => id !== v) : [...ids, v];
            return next.length ? next.join(",") : "all";
          });
          setPagination((p) => ({ ...p, page: 1 }));
        }}
        onCategoryChange={(v) => toggleInclude(setCategoryFilters, v)}
        onTypeChange={(v) => toggleInclude(setTypeFilters, v)}
        renderRows={renderList}
        showCreator={showCreator}
        selecting={selecting}
        onToggleSelecting={() => (selecting ? clearSelection() : setSelectMode(true))}
      />
      {/* The phone bulk bar floats over the list's end; leave room to reach it. */}
      {selectedOnPage.length > 0 && <div aria-hidden className="h-24 md:hidden" />}

      {/* Right-click Context Menu */}
      <TransactionContextMenu
        menu={contextMenu}
        categories={contextMenu ? categoriesFor(contextMenu.tx.accountId) : []}
        onClose={() => setContextMenu(null)}
        onAddNote={setNoteTx}
        onAddToPot={setAddToPotTx}
        onRemoveFromPot={handleRemoveFromPot}
        onReimburse={setReimbursePicker}
        onUnlinkReimbursement={handleUnlinkReimbursement}
        onDelete={(tx) => {
          if (window.confirm(t("tx.confirmDelete"))) handleDelete(tx.id);
        }}
        onFilterByCategory={(tx) => { if (tx.categoryId) applyFilter("category", tx.categoryId); }}
        onFilterByName={(tx) => applyFilter("search", tx.name || tx.description)}
        onFilterByAccount={
          accountFilter === "all" ? (tx) => applyFilter("account", tx.accountId) : undefined
        }
        onNewTag={setNewTagTx}
        onSplit={(tx) => {
          setSelectedTransaction(tx);
          setSplitEditorOpen(true);
        }}
        onUnsplit={(tx) => {
          if (window.confirm(t("tx.split.unsplitConfirm"))) unsplitTx.mutate(tx.id);
        }}
      />

      {/* Note Editor Dialog */}
      {noteTx && (
        <TransactionNoteDialog tx={noteTx} onClose={() => setNoteTx(null)} />
      )}

      {/* New Tag Dialog */}
      {newTagTx && (
        <TransactionTagDialog tx={newTagTx} onClose={() => setNewTagTx(null)} />
      )}

      {/* CSV Upload Dialog */}
      {uploadUsed && (
        <CsvUploadDialog
          open={uploadOpen}
          onOpenChange={setUploadOpen}
          accounts={accounts}
        />
      )}

      {/* Manual Transaction Dialog */}
      <AddTransactionDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        accounts={accounts}
        defaultAccountId={singleAccountFilter}
      />

      {/* Transaction Detail Modal */}
      <TransactionDetailDialog
        transaction={selectedTransaction}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedTransaction(null);
            setSplitEditorOpen(false);
          }
        }}
        openSplitEditor={splitEditorOpen}
        // Only while no account filter is set: with one, every row shown is
        // already on a filtered account and the button would change nothing.
        onFilterByAccount={
          accountFilter === "all"
            ? (accountId) => {
                applyFilter("account", accountId);
                setSelectedTransaction(null);
                setSplitEditorOpen(false);
              }
            : undefined
        }
      />

      {/* Reimbursement Picker */}
      {reimbursePicker && (
        <ReimbursementPicker
          open={true}
          onOpenChange={(open) => { if (!open) setReimbursePicker(null); }}
          transactionId={reimbursePicker.id}
          transactionAmount={reimbursePicker.amount}
          transactionDescription={reimbursePicker.description}
          transactionDate={reimbursePicker.date}
          accountId={reimbursePicker.accountId}
        />
      )}

      {/* Bulk Reimbursement Picker — one transaction at a time */}
      {reimburseQueue.length > 0 && (
        <ReimbursementPicker
          key={reimburseQueue[0].id}
          open={true}
          transactionId={reimburseQueue[0].id}
          transactionAmount={reimburseQueue[0].amount}
          transactionDescription={reimburseQueue[0].description}
          transactionDate={reimburseQueue[0].date}
          accountId={reimburseQueue[0].accountId}
          onLinked={() => { bulkLinkedRef.current = true; }}
          onOpenChange={(open) => {
            if (open) return;
            // Linked → advance to the next queued tx; cancelled → abort the whole run.
            if (bulkLinkedRef.current) {
              bulkLinkedRef.current = false;
              if (reimburseQueue.length <= 1) clearSelection();
              setReimburseQueue((q) => q.slice(1));
            } else {
              setReimburseQueue([]);
            }
          }}
        />
      )}

      {/* Create Pot Dialog */}
      <CreatePotDialog
        open={createPotOpen}
        onOpenChange={setCreatePotOpen}
        categories={ownCategories}
      />

      {/* Edit Pot: the pot dialog, opened on its settings */}
      <PotDialog
        potId={editPot?.id ?? null}
        onOpenChange={(open) => { if (!open) setEditPot(null); }}
        initialTab="settings"
      />

      {/* Add Transaction to Pot Dialog */}
      {addToPotTx && (
        <AddToPotDialog
          open={true}
          onOpenChange={(open) => { if (!open) setAddToPotTx(null); }}
          pots={pots}
          transactionDescription={addToPotTx.description}
          onCreate={handleCreatePot}
          onSelect={async (potId) => {
            await handleAddToPot(potId, addToPotTx.id);
          }}
        />
      )}

      {/* Bulk Add to Pot Dialog */}
      {bulkPotOpen && (
        <AddToPotDialog
          open={true}
          onOpenChange={(open) => { if (!open) setBulkPotOpen(false); }}
          pots={pots}
          transactionDescription={t("tx.selectedTransactions", { count: potCandidates.length })}
          onCreate={handleCreatePot}
          onSelect={async (potId) => {
            await addToPot({ potId, transactionIds: potCandidates.map((t) => t.id) });
            clearSelection();
          }}
        />
      )}

      {/* Pot Transaction Picker */}
      {addToPotPicker && (
        <PotTransactionPicker
          open={true}
          onOpenChange={(open) => { if (!open) setAddToPotPicker(null); }}
          potId={addToPotPicker.id}
          potName={addToPotPicker.name}
        />
      )}
    </div>
  );
}
