"use client";

import { useMemo } from "react";
import { ChevronDown, ChevronRight, Package, Repeat, Tag } from "lucide-react";
import { cn } from "@/lib/utils";
import { useCreateCategory } from "@/hooks/use-categories";
import { useAccounts } from "@/hooks/use-accounts";
import { useBudgets } from "@/hooks/use-budgets";
import { useI18n } from "@/lib/i18n/client";
import { SearchCreatePicker, type ExtraCreate } from "@/components/search-create-picker";
import { CategoryIcon } from "@/components/category-icon";
import type { BudgetData, SubCategoryOption } from "@/types/api";

interface PickerCategory {
  id: string;
  name: string;
  color: string | null;
  icon?: string | null;
}

const DEFAULT_COLOR = "#94a3b8";

/**
 * Categories and sub-categories share one flat list, so the ids are prefixed
 * to say which table a row came from: a category, a budget sub-line, a
 * recurring plan filed under a category, or a category of the row's pot.
 */
const CATEGORY = "c:";
const SUB = "s:";
const PLAN = "r:";
const POT = "p:";

const PREFIX: Record<SubCategoryOption["kind"], string> = { line: SUB, plan: PLAN, pot: POT };

interface Row {
  id: string;
  name: string;
  depth?: number;
  group?: { id: string; name: string };
  color: string | null;
  icon?: string | null;
  /** A sub-category: same colour as its category, a smaller dot. */
  sub: boolean;
  /** A recurring plan as sub-category — marked with the repeat icon instead of a dot. */
  plan?: boolean;
  /** A category of the row's pot — marked with the pot's icon instead of a dot. */
  pot?: boolean;
  /** Band heading — set only when the list is split by the budget plan. */
  section?: string;
}

/**
 * The categories a budget plan covers: its spending lines and its income lines
 * both — the budget page lists the two, so the picker's top band does too.
 * Null for a plan with no lines yet: a heading over an empty band is worse
 * than no heading. Exported for its test.
 */
export function planCategoryIds(
  budget: Pick<BudgetData, "allocations" | "fixedCosts" | "incomeLines"> | null | undefined,
): Set<string> | null {
  if (!budget) return null;
  const planned = [
    ...budget.allocations.map((a) => a.categoryId),
    ...budget.fixedCosts.map((f) => f.categoryId),
    ...budget.incomeLines.map((l) => l.categoryId),
  ];
  return planned.length === 0 ? null : new Set(planned);
}

/**
 * The categories the account's budget plan covers — null for an account
 * outside a plan, or none given. Every picker on a page asks with the same
 * keys, so a list of rows fetches each plan once, and only once a picker for
 * it is mounted.
 */
export function usePlanCategoryIds(
  accountId: string | undefined,
  { enabled = true }: { enabled?: boolean } = {},
): Set<string> | null {
  const { data: accounts } = useAccounts();
  const budgetId = (accountId && accounts?.find((a) => a.id === accountId)?.budgetId) || null;
  const { data: budget } = useBudgets({
    budgetId: budgetId ?? undefined,
    noScale: true,
    enabled: enabled && !!budgetId,
  });
  // Without a plan the query is disabled, and whatever it still holds isn't
  // this account's plan.
  return useMemo(() => (budgetId ? planCategoryIds(budget) : null), [budgetId, budget]);
}

/**
 * Split the categories into the ones the budget plan covers and the rest.
 * A separator needs two sides: with the plan covering everything, or nothing,
 * both headings would label a band that is already the whole list, so the
 * list stays flat. Exported for its test.
 */
export function bandByPlan<T extends { id: string }>(
  categories: T[],
  planIds: Set<string> | null | undefined,
): { inPlan: T[]; rest: T[]; banded: boolean } {
  const flat = { inPlan: [] as T[], rest: categories, banded: false };
  if (!planIds) return flat;
  const inPlan = categories.filter((c) => planIds.has(c.id));
  const rest = categories.filter((c) => !planIds.has(c.id));
  return inPlan.length && rest.length ? { inPlan, rest, banded: true } : flat;
}

/**
 * The sub-category a row shows, from what it is filed under: its sub-line,
 * else the plan it is linked to — as the line that stands for that plan, if
 * one does. Only ever an option of `categoryId` itself: a line or plan left
 * behind by a recategorization resolves to nothing, and the row reads as its
 * category alone. Mirrors `subLineName` in GET /api/transactions. A pot
 * category, when the row has one of `categoryId`'s, comes first: it is the
 * narrowest answer the row has.
 */
export function selectedSubCategory(
  options: SubCategoryOption[] | undefined,
  categoryId: string | null,
  subLineId: string | null | undefined,
  recurringTransactionId: string | null | undefined,
  potCategoryId?: string | null,
): SubCategoryOption | undefined {
  if (!options || !categoryId) return undefined;
  const own = options.filter((o) => o.categoryId === categoryId);
  if (potCategoryId) {
    const pot = own.find((o) => o.kind === "pot" && o.id === potCategoryId);
    if (pot) return pot;
  }
  if (subLineId) {
    const line = own.find((o) => o.kind === "line" && o.id === subLineId);
    if (line) return line;
  }
  if (!recurringTransactionId) return undefined;
  return (
    own.find((o) => o.kind === "line" && o.recurringTransactionId === recurringTransactionId) ??
    own.find((o) => o.kind === "plan" && o.id === recurringTransactionId)
  );
}

function Swatch({ color, sub, plan, pot }: { color: string | null; sub?: boolean; plan?: boolean; pot?: boolean }) {
  if (pot) {
    return (
      <Package
        className="h-3 w-3 shrink-0 opacity-80"
        style={{ color: color || DEFAULT_COLOR }}
        aria-hidden
      />
    );
  }
  if (plan) {
    return (
      <Repeat
        className="h-3 w-3 shrink-0 opacity-70"
        style={{ color: color || DEFAULT_COLOR }}
        aria-hidden
      />
    );
  }
  return (
    <span
      className={cn("shrink-0 rounded-full", sub ? "h-1.5 w-1.5 opacity-60" : "h-2 w-2")}
      style={{ backgroundColor: color || DEFAULT_COLOR }}
    />
  );
}

/**
 * Searchable category picker with create-on-the-fly — the one control for
 * choosing a category anywhere in the app. Given an account, it bands that
 * account's budget plan to the top on its own.
 */
export function CategoryPicker({
  categories,
  subCategories,
  budgetCategoryIds: budgetCategoryIdsProp,
  value,
  subLineId,
  recurringTransactionId,
  potCategoryId,
  pot,
  onChange,
  onClear,
  allowCreate = true,
  disabled = false,
  className,
  placeholder,
  emptyLabel,
  trailing,
  accountId,
  inline = false,
}: {
  categories: PickerCategory[];
  /**
   * Budget sub-lines the rows may be narrowed to, flat and pre-ordered (see
   * useSubCategories). Omit and the picker offers categories alone.
   */
  subCategories?: SubCategoryOption[];
  /**
   * The categories to band to the top: the plan's lines first, then everything
   * else under a heading. Nothing is hidden — a plan says what you meant to
   * spend on, not what you can. Left out, it is `accountId`'s budget plan;
   * null keeps the list flat (e.g. while editing the plan itself).
   */
  budgetCategoryIds?: Set<string> | null;
  value: string | null;
  subLineId?: string | null;
  /**
   * The plan the row is linked to. Shown as the sub-category when that plan
   * (or a line standing for it) is one of `value`'s — see selectedSubCategory.
   */
  recurringTransactionId?: string | null;
  /** The pot category the row is narrowed to (a `kind: "pot"` option). */
  potCategoryId?: string | null;
  /**
   * The row's pot, when it is in one with categories of its own to offer
   * (passed as `kind: "pot"` sub-categories). With `onCreate`, typing a name
   * offers to add it to the pot under the selected category.
   */
  pot?: { name: string; onCreate?: (name: string, parentCategoryId: string) => Promise<string | null> };
  /**
   * A sub-category also sets the category it belongs to; the two never
   * disagree. `planId` is the recurring plan the pick stands for — the plan
   * itself, or the one a sub-line stands for — and null for anything else.
   * `potCategoryId` is set when the pick is one of the pot's own categories.
   */
  onChange: (
    categoryId: string,
    subLineId: string | null,
    planId: string | null,
    potCategoryId: string | null,
  ) => void;
  /** Adds a "No category" row — shown even with nothing selected when `placeholder` is set. */
  onClear?: () => void;
  /**
   * Off where a pick is written straight away from a dropdown: the new
   * category's id comes back before its POST lands, and a write racing it
   * would point at nothing. (`inline` waits for the POST, so it can create.)
   */
  allowCreate?: boolean;
  disabled?: boolean;
  className?: string;
  /** Shown instead of the selected category — set for a "set category" style trigger. */
  placeholder?: string;
  /** Shown while nothing is selected, e.g. to say the field is optional. */
  emptyLabel?: string;
  /** Extra trigger content, e.g. the auto-match badge. */
  trailing?: React.ReactNode;
  /** Account these rows belong to — created categories land in its owner's space. */
  accountId?: string;
  /** The list itself in place of a trigger — see SearchCreatePicker. */
  inline?: boolean | "compact";
}) {
  const { t } = useI18n();
  const createCategory = useCreateCategory(accountId);
  const accountPlanIds = usePlanCategoryIds(accountId, {
    enabled: budgetCategoryIdsProp === undefined,
  });
  const budgetCategoryIds =
    budgetCategoryIdsProp === undefined ? accountPlanIds : budgetCategoryIdsProp;

  // One flat list, each category followed by its own sub-lines in plan order.
  // The picker indents them; nothing here is a tree.
  const rows = useMemo<Row[]>(() => {
    const byCategory = new Map<string, SubCategoryOption[]>();
    for (const sub of subCategories ?? []) {
      const list = byCategory.get(sub.categoryId);
      if (list) list.push(sub);
      else byCategory.set(sub.categoryId, [sub]);
    }
    const rowsFor = (cat: PickerCategory, section?: string): Row[] => [
      { id: CATEGORY + cat.id, name: cat.name, color: cat.color, icon: cat.icon, sub: false, section },
      ...(byCategory.get(cat.id) ?? []).map((line) => ({
        id: PREFIX[line.kind] + line.id,
        name: line.name,
        depth: line.depth,
        group: { id: CATEGORY + cat.id, name: cat.name },
        color: cat.color,
        sub: true,
        plan: line.kind === "plan",
        pot: line.kind === "pot",
        section,
      })),
    ];
    const { inPlan, rest, banded } = bandByPlan(categories, budgetCategoryIds);
    if (!banded) return rest.flatMap((cat) => rowsFor(cat));
    return [
      ...inPlan.flatMap((cat) => rowsFor(cat, t("categoryPicker.inBudget"))),
      ...rest.flatMap((cat) => rowsFor(cat, t("categoryPicker.outsideBudget"))),
    ];
  }, [categories, subCategories, budgetCategoryIds, t]);

  const selected = categories.find((c) => c.id === value);
  const selectedSub = selectedSubCategory(subCategories, value, subLineId, recurringTransactionId, potCategoryId);

  // "Add Flight to Costa Rica under Transport": only with a category picked to
  // hang it under, and only when that category doesn't already have it.
  const potCreates = (name: string): ExtraCreate[] => {
    if (!pot?.onCreate || !name || !value || !selected) return [];
    const lower = name.toLowerCase();
    const exists = (subCategories ?? []).some(
      (o) => o.kind === "pot" && o.categoryId === value && o.name.toLowerCase() === lower,
    );
    if (exists) return [];
    const create = pot.onCreate;
    return [
      {
        key: "pot",
        label: (
          <span className="flex min-w-0 items-center gap-2">
            <Package className="h-3.5 w-3.5 shrink-0" style={{ color: selected.color || DEFAULT_COLOR }} aria-hidden />
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{t("categoryPicker.createInPot", { name, parent: selected.name })}</span>
              <span className="truncate text-xs text-muted-foreground">
                {t("categorize.potCategoryHint", { pot: pot.name })}
              </span>
            </span>
          </span>
        ),
        onCreate: async () => {
          const id = await create(name, value);
          if (!id) return false;
          onChange(value, null, null, id);
          return true;
        },
      },
    ];
  };

  const label = selected
    ? selectedSub
      ? `${selected.name} › ${selectedSub.name}`
      : selected.name
    : placeholder ?? emptyLabel ?? t("categorySelect.placeholder");

  return (
    <SearchCreatePicker
      inline={inline}
      items={rows}
      value={
        selectedSub
          ? PREFIX[selectedSub.kind] + selectedSub.id
          : value
            ? CATEGORY + value
            : null
      }
      onSelect={(id) => {
        if (id.startsWith(SUB)) {
          const line = (subCategories ?? []).find(
            (s) => s.kind === "line" && s.id === id.slice(SUB.length),
          );
          if (line) onChange(line.categoryId, line.id, line.recurringTransactionId, null);
          return;
        }
        if (id.startsWith(PLAN)) {
          const plan = (subCategories ?? []).find(
            (s) => s.kind === "plan" && s.id === id.slice(PLAN.length),
          );
          if (plan) onChange(plan.categoryId, null, plan.id, null);
          return;
        }
        if (id.startsWith(POT)) {
          const potCategory = (subCategories ?? []).find(
            (s) => s.kind === "pot" && s.id === id.slice(POT.length),
          );
          if (potCategory) onChange(potCategory.categoryId, null, null, potCategory.id);
          return;
        }
        const categoryId = id.slice(CATEGORY.length);
        // Picking the category itself clears any sub-line under it — the
        // narrower answer can't survive a change to the broader one, and it
        // is how you go back to the category alone. The exception is a picker
        // that was given no sub-categories to show: re-picking the same
        // category there must not silently drop one this control could never
        // have offered.
        // `?.length`, not just the prop: the detail dialog defaults it to `[]`
        // while the query loads, and leaves it empty for an account outside a
        // plan — both are pickers that could never have offered the line.
        const keep = !subCategories?.length && categoryId === value;
        onChange(categoryId, keep ? subLineId ?? null : null, null, keep ? potCategoryId ?? null : null);
      }}
      onClear={onClear}
      // An action-style trigger ("set category") never shows a selection, so
      // "No category" is one more thing it can set, not an undo.
      clearWhenEmpty={!!placeholder}
      creating={createCategory.isPending}
      extraCreates={pot?.onCreate ? potCreates : undefined}
      onCreate={allowCreate ? async (name) => {
        // The id is ours, so the picker can close on the new category right
        // away; the hook drops the row from the list again if the POST fails,
        // which leaves anything holding this id back on "no category".
        const id = crypto.randomUUID();
        // ponytail: default grey + no icon; recolor in settings if it matters.
        const category = { id, name, color: DEFAULT_COLOR, icon: null };
        if (inline) {
          // An inline pick files its row at once, so the category has to exist
          // first. On a failure the typed name stays put for another try.
          try {
            await createCategory.mutateAsync(category);
          } catch (err) {
            console.error("Failed to create category:", err);
            return null;
          }
        } else {
          createCategory.mutate(category);
        }
        return CATEGORY + id;
      } : undefined}
      labels={{
        search: "categoryPicker.search",
        empty: "categoryPicker.empty",
        create: "categoryPicker.create",
        clear: "categorySelect.none",
      }}
      renderLeading={(row) =>
        // A finger-sized list has room for the icon the transaction rows show,
        // which is what the eye goes looking for; the dot stays for sub-lines.
        inline === true && !row.sub ? (
          <CategoryIcon icon={row.icon ?? null} color={row.color} size="sm" className="h-7 w-7" />
        ) : (
          <Swatch color={row.color} sub={row.sub} plan={row.plan} pot={row.pot} />
        )
      }
      trigger={
        <button
          type="button"
          aria-haspopup="listbox"
          aria-label={label}
          disabled={disabled}
          title={selectedSub ? label : undefined}
          className={cn(
            "flex h-9 w-full items-center justify-between gap-2 rounded-md border bg-transparent px-3 py-1 text-sm shadow-xs outline-none hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent",
            className,
          )}
        >
          {selected && !placeholder ? (
            <span className="flex min-w-0 items-center gap-1.5 overflow-hidden">
              <Swatch color={selected.color} />
              {/* The sub-category is the answer the user picked, so it keeps
                  its width (shrink-0) and the category above it is the one
                  that gives way — a cell too narrow for both ellipsises the
                  broader half, never the specific one. */}
              <span className={cn("truncate", selectedSub && "text-muted-foreground")}>
                {selected.name}
              </span>
              {selectedSub && (
                <>
                  <ChevronRight className="h-3 w-3 shrink-0 opacity-40" />
                  {selectedSub.kind === "pot" && (
                    <Package className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />
                  )}
                  <span className="shrink-0 truncate">{selectedSub.name}</span>
                </>
              )}
              {trailing}
            </span>
          ) : (
            <span className="flex items-center gap-1.5 truncate text-muted-foreground">
              <Tag className="h-3 w-3 shrink-0" />
              <span className="truncate">
                {placeholder ?? emptyLabel ?? t("categorySelect.placeholder")}
              </span>
            </span>
          )}
          <ChevronDown className="h-4 w-4 shrink-0 opacity-50" />
        </button>
      }
    />
  );
}
