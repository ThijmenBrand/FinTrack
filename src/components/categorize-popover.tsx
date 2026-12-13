"use client";

import { useMemo, useState, type ReactElement } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tag, Check, Zap, SlidersHorizontal, ArrowUpRight, Loader2, Package } from "lucide-react";
import { extractPattern, findMatchingRule } from "@/lib/csv-utils";
import { MATCH_TYPES, MATCH_FIELDS } from "@/lib/match-types";
import { CategoryIcon } from "@/components/category-icon";
import { CategoryPicker, selectedSubCategory } from "@/components/category-picker";
import { useCategorizeTransaction, useIsCategorizing } from "@/hooks/use-transactions";
import { useCategoryRules } from "@/hooks/use-categories";
import { useSubCategories } from "@/hooks/use-budgets";
import { useCreatePotCategory, useFileUnderPotLine, usePotCategories, usePotLines } from "@/hooks/use-pots";
import type { Category, SubCategoryOption } from "@/types/api";
import { useI18n } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { useResetOnChange } from "@/hooks/use-reset-on-change";
import { useMediaQuery } from "@/hooks/use-browser";

interface CategorizePopoverProps {
  transactionId: string;
  transactionDescription: string;
  /** The row's raw name/memo, so the rule that claims it is found the way the
   *  server matches (see ruleMatchTarget). Without it the description above
   *  stands in for both halves. */
  transactionText?: { name: string | null; description: string };
  currentCategoryId: string | null;
  currentCategoryName: string | null;
  currentCategoryColor: string | null;
  currentCategoryIcon?: string | null;
  /** The budget sub-line the row is filed under, inside the current category. */
  currentSubLineId?: string | null;
  currentSubLineName?: string | null;
  /** The recurring plan the row is linked to — a sub-category when it is filed under the row's category. */
  currentRecurringId?: string | null;
  /**
   * The pot the row is in. Its own categories (Transport › Flight) are
   * offered under their parents, and new ones can be added from the search.
   */
  pot?: { id: string; name: string } | null;
  currentPotCategoryId?: string | null;
  currentPotCategoryName?: string | null;
  categories: Category[];
  /**
   * Sub-lines of the account's budget plan. Omit it and the popover fetches
   * them for `accountId` itself once opened.
   */
  subCategories?: SubCategoryOption[];
  /** Account the transaction belongs to — new categories land in its owner's space. */
  accountId?: string;
  /** Off on someone else's account — rules are the owner's config, and the
   *  server drops rule creation from anyone else (see the categorize route). */
  canCreateRule?: boolean;
  onCategorized?: (categoryId?: string | null) => void;
  /** Replaces the default category-name button, e.g. the phone row's icon. */
  trigger?: ReactElement;
}

/**
 * The `pot` prop for a row: its pot, when it has one and the caller owns it —
 * pots, and the categories inside them, are the owner's alone.
 */
export function rowPot(
  tx: { groupId: string | null; groupName: string | null },
  owner: boolean,
): { id: string; name: string } | null {
  return owner && tx.groupId && tx.groupName ? { id: tx.groupId, name: tx.groupName } : null;
}

export function CategorizePopover({
  transactionId,
  transactionDescription,
  transactionText,
  currentCategoryId,
  currentCategoryName,
  currentCategoryColor,
  currentCategoryIcon,
  currentSubLineId,
  currentSubLineName,
  currentRecurringId,
  pot,
  currentPotCategoryId,
  currentPotCategoryName,
  categories,
  subCategories,
  accountId,
  canCreateRule = true,
  onCategorized,
  trigger,
}: CategorizePopoverProps) {
  const { t } = useI18n();
  // Phones (the card list's breakpoint) get a bottom sheet with the list laid
  // out in it, where one tap files the row: a popover holding a dropdown and a
  // Save button is three targets too many for a thumb.
  const sheet = useMediaQuery("(max-width: 767px)");
  const [open, setOpen] = useState(false);
  const [selectedCategoryId, setSelectedCategoryId] = useState(
    currentCategoryId || ""
  );
  // Untouched, the row keeps the sub-line it arrived with; the picker clears it
  // as soon as the category moves, so the two can never disagree.
  const [selectedSubLineId, setSelectedSubLineId] = useState<string | null>(
    currentSubLineId ?? null
  );
  // The plan the picked sub-category stands for; undefined until the user
  // picks something, so an untouched save never rewrites the row's link.
  const [selectedPlanId, setSelectedPlanId] = useState<string | null | undefined>(undefined);
  const [selectedPotCategoryId, setSelectedPotCategoryId] = useState<string | null>(
    currentPotCategoryId ?? null
  );
  // A budget line of the row's pot picked here and not saved yet. Saving
  // turns it into the pot category that line collects (see useFileUnderPotLine).
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [lineError, setLineError] = useState<string | null>(null);
  const [createRule, setCreateRule] = useState(false);
  const [rulePattern, setRulePattern] = useState("");
  const [ruleMatchType, setRuleMatchType] = useState("contains");
  const [ruleMatchField, setRuleMatchField] = useState("both");
  const categorize = useCategorizeTransaction();
  // Any save for this row, from this popover or another copy of it (the list
  // row and the detail dialog each render one).
  const saving = useIsCategorizing(transactionId);

  // Fetched only while the popover is open — a long list would otherwise have
  // every row subscribe — and only where the rules are ours: on someone else's
  // account they are the owner's config, invisible and uneditable from here.
  const { data: rules = [] } = useCategoryRules({ enabled: open && canCreateRule });
  // Same reasoning for the sub-lines when the caller didn't hand them over:
  // one query per account, shared by every row, and only once a popover opens.
  const { data: fetchedSubCategories } = useSubCategories(accountId, {
    enabled: open && !subCategories,
  });
  // The pot's own categories ride along as sub-categories of their parents —
  // first under each, since inside a pot they're the answer being looked for.
  const { data: potCategories } = usePotCategories(pot?.id, { enabled: open });
  const createPotCategory = useCreatePotCategory();
  const { data: potLines = [] } = usePotLines(pot?.id, { enabled: open });
  const fileUnderLine = useFileUnderPotLine();
  // The line the row counts toward as picked: a pending line pick, else the
  // line collecting its pot category, else the one collecting its category —
  // the same order the pot budget attributes spend in (lineForSpend).
  const activeLineId =
    selectedLineId ??
    (selectedPotCategoryId
      ? potLines.find((l) => l.potCategoryIds.includes(selectedPotCategoryId))?.id
      : undefined) ??
    (selectedCategoryId
      ? potLines.find((l) => l.categoryIds.includes(selectedCategoryId))?.id
      : undefined) ??
    null;
  const budgetSubCategories = subCategories ?? fetchedSubCategories;
  const pickerSubCategories = useMemo<SubCategoryOption[] | undefined>(() => {
    if (!potCategories?.length) return budgetSubCategories;
    return [
      ...potCategories.map((c) => ({
        id: c.id,
        kind: "pot" as const,
        categoryId: c.parentCategoryId,
        name: c.name,
        depth: 1,
        recurringTransactionId: null,
      })),
      ...(budgetSubCategories ?? []),
    ];
  }, [potCategories, budgetSubCategories]);
  const pickerPot = pot
    ? {
        name: pot.name,
        onCreate: async (name: string, parentCategoryId: string) => {
          try {
            const created = await createPotCategory.mutateAsync({ potId: pot.id, name, parentCategoryId });
            return created.id;
          } catch (err) {
            console.error("Failed to create pot category:", err);
            return null;
          }
        },
      }
    : undefined;
  // Which rule (if any) already claims this row. Prefer one filing into the
  // category the row sits in, so the link points at the rule that put it there.
  const matchedRule = findMatchingRule(
    rules,
    transactionText?.name ?? null,
    transactionText?.description ?? transactionDescription,
    currentCategoryId
  );
  // A rule's row lives under its own category in settings; without a rule the
  // link just opens the category that is selected here.
  const settingsCategoryId =
    matchedRule?.categoryId || selectedCategoryId || currentCategoryId;
  const settingsHref =
    `/settings/categories?category=${encodeURIComponent(settingsCategoryId ?? "")}` +
    (matchedRule ? `&rule=${encodeURIComponent(matchedRule.id)}` : "");

  // Extract a sensible default pattern from the description
  useResetOnChange(open ? transactionDescription : null, () => {
    if (open && transactionDescription) {
      setRulePattern(extractPattern(transactionDescription));
    }
  });

  const handleSave = (
    categoryId: string,
    subLineId: string | null,
    planId: string | null | undefined,
    potCategoryId: string | null,
  ) => {
    // The link changes only when the plan shown as the sub-category does. A
    // link to a plan of some other category isn't shown here, so picking a
    // plain category leaves it alone; picking away from the plan the row
    // showed unlinks it — that sub-category IS the link.
    const shownPlanId =
      selectedSubCategory(budgetSubCategories, currentCategoryId, currentSubLineId, currentRecurringId)
        ?.recurringTransactionId ?? null;
    // A pot category says nothing about the plan, so picking one leaves the
    // link alone.
    const recurringTransactionId =
      planId === undefined || potCategoryId || planId === shownPlanId ? undefined : planId;
    setOpen(false);
    onCategorized?.(categoryId || null);
    categorize.mutate(
      {
        transactionId,
        categoryId: categoryId || null,
        subLineId,
        recurringTransactionId,
        potCategoryId,
        createRule,
        rulePattern: createRule ? rulePattern : undefined,
        ruleMatchType: createRule ? ruleMatchType : undefined,
        ruleMatchField: createRule ? ruleMatchField : undefined,
      },
      {
        onError: (err) => {
          console.error("Failed to categorize:", err);
        },
      }
    );
  };

  // Files the row under a budget line: the line's pot category first (made if
  // need be), then the usual categorize with it. Stays open on an error so
  // the message can say what to do.
  const saveToLine = async (lineId: string, categoryId: string) => {
    if (!pot) return;
    setLineError(null);
    try {
      const potCategory = await fileUnderLine.mutateAsync({
        potId: pot.id,
        lineId,
        parentCategoryId: categoryId,
      });
      handleSave(categoryId, null, undefined, potCategory.id);
    } catch (err) {
      setLineError(err instanceof Error ? err.message : t("common.somethingWentWrong"));
    }
  };

  const handleOpenChange = (next: boolean) => {
    // Every opening starts from the row as it is now: a pick left over
    // from a cancelled edit, or from before a refetch, would otherwise be
    // saved as if it were this one's.
    if (next) {
      setSelectedCategoryId(currentCategoryId || "");
      setSelectedSubLineId(currentSubLineId ?? null);
      setSelectedPlanId(undefined);
      setSelectedPotCategoryId(currentPotCategoryId ?? null);
      setSelectedLineId(null);
      setLineError(null);
    }
    setOpen(next);
  };

  const triggerElement = trigger ?? (
    <button
      data-tour="tx-category"
      aria-busy={saving}
      className="flex min-w-0 items-center gap-1.5 text-sm rounded-md px-2 py-1 hover:bg-accent transition-colors text-left"
    >
      {currentCategoryName ? (
        // The sub-line hangs under its category the way a split part hangs
        // under its row — same rule, same look.
        <span className="flex min-w-0 flex-col items-start gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <CategoryIcon icon={currentCategoryIcon ?? null} color={currentCategoryColor} size="sm" />
            <span className="truncate">{currentCategoryName}</span>
          </span>
          {currentPotCategoryName ? (
            // The pot's own category, marked with the pot's icon so it reads
            // as belonging to the pot rather than to the budget.
            <span
              className="ml-4 flex min-w-0 items-center gap-1 border-l-2 border-muted-foreground/20 pl-3 text-xs text-muted-foreground"
              title={pot ? t("categorize.potCategoryHint", { pot: pot.name }) : undefined}
            >
              <Package className="h-3 w-3 shrink-0" aria-hidden />
              <span className="truncate">{currentPotCategoryName}</span>
            </span>
          ) : currentSubLineName && (
            // ml-4 + the rule + pl-3 lands the name exactly under the
            // category's own text, past its icon.
            <span className="ml-4 truncate border-l-2 border-muted-foreground/20 pl-3 text-xs text-muted-foreground">
              {currentSubLineName}
            </span>
          )}
        </span>
      ) : (
        <span className="text-muted-foreground flex items-center gap-1">
          <Tag className="h-3 w-3" />
          {t("categorize.trigger")}
        </span>
      )}
      {/* The new category is already shown; this says the server hasn't
          confirmed it yet. */}
      {saving && (
        <Loader2
          className="h-3 w-3 shrink-0 animate-spin text-muted-foreground"
          aria-label={t("categorize.saving")}
        />
      )}
    </button>
  );

  // Why this row is where it is — and the way out to the rule that decides it.
  const ruleLink = canCreateRule && settingsCategoryId && (
    <Link
      href={settingsHref}
      onClick={() => setOpen(false)}
      className={cn(
        "group/rule-link flex w-full items-center gap-2 rounded-md border border-dashed px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-solid hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        sheet && "min-h-11 px-3 text-sm",
      )}
    >
      {matchedRule ? (
        <Zap className="h-3 w-3 shrink-0 text-primary" />
      ) : (
        <SlidersHorizontal className="h-3 w-3 shrink-0" />
      )}
      <span className="min-w-0 flex-1 truncate">
        {matchedRule
          ? t("categorize.matchedRule", { pattern: matchedRule.pattern })
          : t("categorize.manageRules")}
      </span>
      <ArrowUpRight className="h-3 w-3 shrink-0 opacity-60 transition-transform group-hover/rule-link:-translate-y-px group-hover/rule-link:translate-x-px" />
    </Link>
  );

  // The pot's budget lines as one-tap targets. A line has no category of its
  // own to pick, so it files the row under the selected category, narrowed to
  // a pot category only this pot knows.
  const linePicker = pot && potLines.length > 0 && (
    <div className="space-y-1.5">
      <p id={`pot-lines-${transactionId}`} className="flex items-center gap-1 text-xs font-medium">
        <Package className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />
        <span className="truncate">{t("categorize.potLines.label", { pot: pot.name })}</span>
      </p>
      <div
        role="radiogroup"
        aria-labelledby={`pot-lines-${transactionId}`}
        className="flex flex-wrap gap-1.5"
      >
        {potLines.map((line) => {
          const checked = activeLineId === line.id;
          return (
            <button
              key={line.id}
              type="button"
              role="radio"
              aria-checked={checked}
              disabled={!selectedCategoryId || fileUnderLine.isPending}
              onClick={() => {
                setLineError(null);
                if (sheet) void saveToLine(line.id, selectedCategoryId);
                else setSelectedLineId(line.id);
              }}
              className={cn(
                "inline-flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
                checked
                  ? "border-primary bg-primary/10 font-medium text-primary"
                  : "hover:bg-accent",
                sheet && "min-h-9 px-3 text-sm",
              )}
            >
              {checked && <Check className="h-3 w-3 shrink-0" aria-hidden />}
              <span className="truncate">
                {line.parentName ? `${line.parentName} › ${line.name}` : line.name}
              </span>
            </button>
          );
        })}
      </div>
      {!selectedCategoryId ? (
        <p className="text-xs text-muted-foreground">{t("categorize.potLines.needCategory")}</p>
      ) : lineError ? (
        <p role="alert" className="text-xs text-destructive">{lineError}</p>
      ) : null}
    </div>
  );

  const ruleOptions = canCreateRule && (
    <div className="rounded-md border p-3 space-y-3">
      <div className="flex items-start gap-2">
        <Checkbox
          id={`create-rule-${transactionId}`}
          checked={createRule}
          onCheckedChange={(checked) =>
            setCreateRule(checked === true)
          }
          className="mt-0.5"
        />
        <div>
          <Label htmlFor={`create-rule-${transactionId}`} className="text-sm font-medium cursor-pointer">
            {t("categorize.applyToAll")}
          </Label>
          <p className="text-xs text-muted-foreground mt-0.5">
            {t("categorize.applyToAllHint")}
          </p>
        </div>
      </div>

      {createRule && (
        <div className="space-y-2 pl-6">
          <div className="space-y-1">
            <Label className="text-xs">{t("categorize.matchPattern")}</Label>
            <Input
              value={rulePattern}
              onChange={(e) => setRulePattern(e.target.value)}
              placeholder={t("categorize.patternPlaceholder")}
              className={sheet ? "h-10 text-base" : "h-8 text-sm"}
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t("categorize.matchField")}</Label>
            <Select value={ruleMatchField} onValueChange={setRuleMatchField}>
              <SelectTrigger className={sheet ? "h-10" : "h-8 text-sm"}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MATCH_FIELDS.map((f) => (
                  <SelectItem key={f.value} value={f.value}>
                    {t(f.labelKey)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">{t("categorize.matchType")}</Label>
            <Select
              value={ruleMatchType}
              onValueChange={setRuleMatchType}
            >
              <SelectTrigger className={sheet ? "h-10" : "h-8 text-sm"}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MATCH_TYPES.map((m) => (
                  <SelectItem key={m.value} value={m.value}>
                    {t(m.labelKey)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}
    </div>
  );

  if (sheet) {
    return (
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogTrigger asChild>{triggerElement}</DialogTrigger>
        <DialogContent>
          <DialogHeader className="text-left">
            <DialogTitle>{t("categorize.title")}</DialogTitle>
            <DialogDescription className="break-words">
              {transactionDescription}
            </DialogDescription>
          </DialogHeader>

          {/* Above the list, not under it: a tap there files the row, so the
              rule has to be set up before it. */}
          {ruleOptions}

          {linePicker}

          <CategoryPicker
            inline
            value={selectedCategoryId || null}
            subLineId={selectedSubLineId}
            recurringTransactionId={currentRecurringId}
            potCategoryId={selectedPotCategoryId}
            pot={pickerPot}
            onChange={handleSave}
            categories={categories}
            subCategories={pickerSubCategories}
            accountId={accountId}
            // ponytail: no create-on-the-fly here — the pick is saved at once,
            // and a save racing the new category's POST points at nothing.
            // Create one from the desktop picker or settings.
            allowCreate={false}
          />

          {ruleLink}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>{triggerElement}</PopoverTrigger>
      {/* The body scrolls, the buttons don't: a pot with a dozen budget lines
          makes this taller than the screen, and Save is the one control the
          user came here for. `p-0` moves the padding onto the two panes so the
          scrollbar runs the full height instead of floating inside it. */}
      <PopoverContent
        className="flex w-80 flex-col overflow-y-hidden p-0"
        align="start"
      >
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
          <div>
            <h4 className="font-medium text-sm mb-1">{t("categorize.title")}</h4>
            <p className="text-xs text-muted-foreground break-words">
              {transactionDescription}
            </p>
          </div>

          <div className="space-y-2">
            <Label className="text-xs">{t("common.category")}</Label>
            <CategoryPicker
              value={selectedCategoryId || null}
              subLineId={selectedSubLineId}
              recurringTransactionId={
                selectedPlanId === undefined ? currentRecurringId : selectedPlanId
              }
              potCategoryId={selectedPotCategoryId}
              pot={pickerPot}
              onChange={(categoryId, subLineId, planId, potCategoryId) => {
                setSelectedCategoryId(categoryId);
                setSelectedSubLineId(subLineId);
                setSelectedPlanId(potCategoryId ? undefined : planId);
                setSelectedPotCategoryId(potCategoryId);
                // An explicit pot category is a line choice of its own.
                if (potCategoryId) setSelectedLineId(null);
              }}
              categories={categories}
              subCategories={pickerSubCategories}
              accountId={accountId}
              className="h-8 text-sm"
            />
            {ruleLink}
          </div>

          {linePicker}

          {ruleOptions}
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t px-4 py-3">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setOpen(false)}
          >
            {t("common.cancel")}
          </Button>
          <Button
            size="sm"
            onClick={() =>
              selectedLineId
                ? void saveToLine(selectedLineId, selectedCategoryId)
                : handleSave(selectedCategoryId, selectedSubLineId, selectedPlanId, selectedPotCategoryId)
            }
            disabled={saving || fileUnderLine.isPending || !selectedCategoryId}
          >
            {saving || fileUnderLine.isPending ? t("categorize.saving") : t("common.save")}
            {!saving && !fileUnderLine.isPending && <Check className="ml-1 h-3 w-3" />}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
