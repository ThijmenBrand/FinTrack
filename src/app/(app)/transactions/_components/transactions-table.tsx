"use client";

import type { Dispatch, ReactNode, SetStateAction } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Upload,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { HeaderFilterDropdown, SortArrow } from "./header-filter-dropdown";
import {
  PaginationBarSkeleton,
  TransactionCardsSkeleton,
  TransactionRowsSkeleton,
} from "./transactions-skeleton";
import type { Pagination } from "@/types/api";
import { COL, LIST_TABLE } from "./columns";
import { useI18n } from "@/lib/i18n/client";
import { QueryError } from "@/components/query-error";
import { useMediaQuery } from "@/hooks/use-browser";

type Option = { value: string; label: string; color?: string | null };

/** Page counter + prev/next — shared by the full table and the simple list. */
export function PaginationBar({
  pagination,
  setPagination,
}: {
  pagination: Pagination;
  setPagination: Dispatch<SetStateAction<Pagination>>;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-col sm:flex-row items-center justify-between gap-2 border-t px-4 py-3">
      <p className="text-xs sm:text-sm text-muted-foreground">
        {t("tx.table.showing", {
          from: (pagination.page - 1) * pagination.limit + 1,
          to: Math.min(pagination.page * pagination.limit, pagination.total),
          total: pagination.total,
        })}
      </p>
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={pagination.page <= 1}
          onClick={() => setPagination((p) => ({ ...p, page: p.page - 1 }))}
        >
          <ChevronLeft className="h-4 w-4" />
          <span className="hidden sm:inline">{t("common.previous")}</span>
        </Button>
        <span className="text-xs sm:text-sm text-muted-foreground px-2">
          {t("tx.table.pageOf", {
            page: pagination.page,
            total: pagination.totalPages,
          })}
        </span>
        <Button
          variant="outline"
          size="sm"
          disabled={pagination.page >= pagination.totalPages}
          onClick={() => setPagination((p) => ({ ...p, page: p.page + 1 }))}
        >
          <span className="hidden sm:inline">{t("common.next")}</span>
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

interface TransactionsTableProps {
  /** Names the list when it is one part of the page, e.g. "Not in a pot". */
  title?: string;
  /** Beside the title, such as what those rows add up to. */
  titleAside?: ReactNode;
  pagination: Pagination;
  setPagination: Dispatch<SetStateAction<Pagination>>;
  loading: boolean;
  /** Set when the query failed, so the table says so instead of showing "no transactions". */
  error?: unknown;
  onRetry?: () => void;
  fetching: boolean;
  rowCount: number;
  hasActiveFilters: boolean;
  onClearFilters: () => void;
  onUpload: () => void;
  allSelected: boolean;
  onToggleSelectAll: () => void;
  sortBy: string;
  sortOrder: "asc" | "desc";
  onSort: (col: string) => void;
  accountOptions: Option[];
  categoryOptions: Option[];
  typeOptions: Option[];
  accountFilter: string[];
  categoryFilter: string[];
  typeFilter: string[];
  onAccountChange: (v: string) => void;
  onCategoryChange: (v: string) => void;
  onTypeChange: (v: string) => void;
  renderRows: (layout: "table" | "card") => ReactNode;
  /** Show the who-added-it column — only when a shared account is in view. */
  showCreator: boolean;
  /** Phone list: whether rows are in selection mode, and its Select/Done toggle. */
  selecting: boolean;
  onToggleSelecting: () => void;
}

export function TransactionsTable({
  title,
  titleAside,
  pagination,
  setPagination,
  loading,
  error,
  onRetry,
  fetching,
  rowCount,
  hasActiveFilters,
  onClearFilters,
  onUpload,
  allSelected,
  onToggleSelectAll,
  sortBy,
  sortOrder,
  onSort,
  accountOptions,
  categoryOptions,
  typeOptions,
  accountFilter,
  categoryFilter,
  typeFilter,
  onAccountChange,
  onCategoryChange,
  onTypeChange,
  renderRows,
  showCreator,
  selecting,
  onToggleSelecting,
}: TransactionsTableProps) {
  const { t, plural } = useI18n();
  // Tailwind's `md`. The rows are the expensive part of this page, and hiding
  // the other layout with CSS alone still renders every one of them twice.
  const isDesktop = useMediaQuery("(min-width: 48rem)");
  return (
    // overflow-clip, not -hidden: hidden makes this box a scroll container,
    // which pins the phone list's sticky day headings to it instead of <main>.
    <div className="overflow-clip glass rounded-xl border text-card-foreground">
      {/* Toolbar */}
      <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
        {/* No "0 transactions" while the count is still on its way. */}
        {loading ? (
          <Skeleton className="h-4 w-28" />
        ) : (
          <h2 className="text-sm font-medium">
            {title}
            <span className={title ? "ml-2 font-normal text-muted-foreground" : undefined}>
              {plural(pagination.total, "common.transactions.one", "common.transactions.other")}
            </span>
          </h2>
        )}
        <div className="flex items-center gap-3">
          {titleAside}
          {/* No column of its own: the rows say what they are in words. */}
          <div className="hidden text-sm text-muted-foreground md:block">
            <HeaderFilterDropdown
              label={t("common.type")}
              allLabel={t("tx.table.allTypes")}
              options={typeOptions}
              value={typeFilter}
              onChange={onTypeChange}
            />
          </div>
          {/* Phones have no checkbox column; this (or holding a row) opens one. */}
          {!loading && rowCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="-my-1 -mr-2 h-9 px-3 text-[15px] font-medium text-primary hover:text-primary md:hidden"
              onClick={onToggleSelecting}
            >
              {selecting ? t("common.done") : t("tx.select")}
            </Button>
          )}
          <Select
          value={String(pagination.limit)}
          onValueChange={(v) =>
            setPagination((p) => ({ ...p, limit: Number(v), page: 1 }))
          }
        >
          <SelectTrigger className="w-[130px] hidden sm:flex">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[10, 25, 50, 100].map((n) => (
              <SelectItem key={n} value={String(n)}>
                {t("tx.table.rows", { count: n })}
              </SelectItem>
            ))}
          </SelectContent>
          </Select>
        </div>
      </div>

      {!loading && error ? (
        <QueryError error={error} onRetry={onRetry} retrying={fetching} variant="inline" />
      ) : !loading && rowCount === 0 ? (
        <div className="flex flex-col items-center justify-center px-4 py-16">
          <FileSpreadsheet className="h-16 w-16 text-muted-foreground/30 mb-4" />
            <h3 className="text-lg font-medium text-muted-foreground mb-1">
              {t("tx.table.emptyTitle")}
            </h3>
            <p className="text-sm text-muted-foreground mb-4">
              {hasActiveFilters
                ? t("tx.table.emptyFiltered")
                : t("tx.table.emptyImport")}
            </p>
            {hasActiveFilters ? (
            <Button variant="outline" onClick={onClearFilters}>
              {t("tx.table.clearFilters")}
            </Button>
          ) : (
            <Button onClick={onUpload}>
              <Upload className="mr-2 h-4 w-4" />
              {t("tx.importCsv")}
            </Button>
          )}
        </div>
      ) : (
        // The header renders during the first load too, with skeleton rows
        // beneath it, so the columns are already in place when the data lands.
        <div
          aria-busy={loading || fetching}
          className={
            fetching ? "opacity-50 transition-opacity pointer-events-none" : "transition-opacity"
          }
        >
          {/* Desktop Table View */}
          <div className="hidden md:block">
            <Table className={LIST_TABLE}>
                <TableHeader>
                  <TableRow>
                    <TableHead className={COL.check}>
                      <Checkbox
                        checked={allSelected}
                        onCheckedChange={onToggleSelectAll}
                        aria-label={t("tx.table.selectAll")}
                      />
                    </TableHead>
                    {showCreator && (
                      <TableHead className={COL.creator}>
                        <span className="sr-only">{t("tx.table.addedBy")}</span>
                      </TableHead>
                    )}
                    <TableHead
                      className={`${COL.date} cursor-pointer select-none whitespace-nowrap`}
                      onClick={() => onSort("date")}
                    >
                      <span className="flex items-center">
                        {t("common.date")}
                        <SortArrow active={sortBy === "date"} order={sortOrder} />
                      </span>
                    </TableHead>
                    <TableHead
                      className={`${COL.name} cursor-pointer select-none`}
                      onClick={() => onSort("description")}
                    >
                      <span className="flex items-center">
                        {t("common.description")}
                        <SortArrow active={sortBy === "description"} order={sortOrder} />
                      </span>
                    </TableHead>
                    <TableHead className={`${COL.account} select-none`}>
                      <HeaderFilterDropdown
                        label={t("common.account")}
                        allLabel={t("tx.table.allAccounts")}
                        options={accountOptions}
                        value={accountFilter}
                        onChange={onAccountChange}
                      />
                    </TableHead>
                    <TableHead className={`${COL.category} select-none`}>
                      <HeaderFilterDropdown
                        label={t("common.category")}
                        allLabel={t("tx.table.allCategories")}
                        options={categoryOptions}
                        value={categoryFilter}
                        onChange={onCategoryChange}
                      />
                    </TableHead>
                    <TableHead
                      className={`${COL.amount} cursor-pointer select-none whitespace-nowrap`}
                      onClick={() => onSort("amount")}
                    >
                      <span className="flex items-center justify-end">
                        {t("common.amount")}
                        <SortArrow active={sortBy === "amount"} order={sortOrder} />
                      </span>
                    </TableHead>
                    <TableHead className={COL.menu} />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? (
                    <TransactionRowsSkeleton showCreator={showCreator} />
                  ) : (
                    isDesktop && renderRows("table")
                  )}
                </TableBody>
              </Table>
            </div>

            {/* Mobile List View */}
            {loading ? (
              <div className="md:hidden">
                <TransactionCardsSkeleton />
              </div>
            ) : (
              <div className="md:hidden">
                {!isDesktop && renderRows("card")}
              </div>
            )}

            {loading ? (
              <PaginationBarSkeleton />
            ) : (
              <PaginationBar pagination={pagination} setPagination={setPagination} />
            )}
        </div>
      )}
    </div>
  );
}
