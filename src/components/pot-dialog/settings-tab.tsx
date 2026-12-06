"use client";

import { useState } from "react";
import { Archive, ArchiveRestore, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CategoryPicker } from "@/components/category-picker";
import { ConfirmDeleteButton } from "@/components/confirm-delete-button";
import { useUpdatePot } from "@/hooks/use-pots";
import { useI18n } from "@/lib/i18n/client";
import type { Pot, PotCategory } from "@/types/api";
import type { CategoryInfo } from "./category-chips";
import { PotCategoriesSection } from "./pot-categories-section";

interface SettingsTabProps {
  pot: Pot;
  categories: CategoryInfo[];
  potCategories: PotCategory[];
  onArchive: () => void | Promise<void>;
  archiving: boolean;
  onDelete: () => void | Promise<void>;
  deleting: boolean;
  /** After a rename or recategorisation lands. */
  onSaved?: () => void;
}

/**
 * Name, category and date, then the pot's lifecycle. The total lives with the
 * budget it belongs to; this tab never sends it, so saving a rename can't
 * touch the plan.
 *
 * The date is here, not with the budget, because it is a fact about the thing
 * the pot is for — when the trip is — and a pot with no budget at all still
 * has one. Behind the budget's "Set a budget" button it was unreachable for
 * exactly those pots.
 */
export function SettingsTab({
  pot,
  categories,
  potCategories,
  onArchive,
  archiving,
  onDelete,
  deleting,
  onSaved,
}: SettingsTabProps) {
  const { t, formatCurrency: fc } = useI18n();
  const updatePot = useUpdatePot();
  const [name, setName] = useState(pot.name);
  const [categoryId, setCategoryId] = useState<string | null>(pot.categoryId);
  const [targetDate, setTargetDate] = useState(pot.targetDate ?? "");
  const [error, setError] = useState(false);
  const [actionError, setActionError] = useState(false);

  const act = (run: () => void | Promise<void>) => async () => {
    setActionError(false);
    try {
      await run();
    } catch {
      setActionError(true);
    }
  };

  const trimmed = name.trim();
  const storedDate = pot.targetDate ?? "";
  const dirty =
    trimmed !== pot.name || categoryId !== pot.categoryId || targetDate !== storedDate;
  // A bare total with a deadline is a goal you put money aside for; once the
  // total is broken into lines it is a plan you spend down, and the date only
  // says when. See potPhase — the hint has to tell the user which one they have.
  const savingToward = pot.targetAmount != null && pot.lineCount === 0;
  // Clearing the date resets what was set aside (PUT /api/pots), as it does
  // from the budget editor — so say so, and ask before saving.
  const resetNotice =
    storedDate && !targetDate && pot.fundedAmount > 0
      ? t("pots.budget.dateClearedHint", { amount: fc(pot.fundedAmount) })
      : null;

  const save = async () => {
    if (!trimmed || !dirty) return;
    if (resetNotice && !window.confirm(resetNotice)) return;
    setError(false);
    try {
      await updatePot.mutateAsync({
        id: pot.id,
        ...(trimmed !== pot.name ? { name: trimmed } : {}),
        ...(categoryId !== pot.categoryId ? { categoryId } : {}),
        ...(targetDate !== storedDate ? { targetDate: targetDate || null } : {}),
      });
      onSaved?.();
    } catch {
      setError(true);
    }
  };

  return (
    <div className="space-y-6">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="pot-settings-name">{t("common.name")}</Label>
          <Input id="pot-settings-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
        </div>
        <div className="space-y-1.5">
          <Label>{t("common.category")}</Label>
          <CategoryPicker
            categories={categories}
            budgetCategoryIds={null}
            value={categoryId}
            onChange={(id) => setCategoryId(id)}
            onClear={() => setCategoryId(null)}
            emptyLabel={t("pots.form.categoryPlaceholder")}
          />
          <p className="text-xs text-muted-foreground">{t("pots.settings.categoryHint")}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="pot-settings-date">{t("pots.settings.dateLabel")}</Label>
          <div className="flex gap-1.5">
            <Input
              id="pot-settings-date"
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              className="min-w-0 flex-1"
            />
            {targetDate && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="shrink-0"
                onClick={() => setTargetDate("")}
                aria-label={t("pots.budget.clearDate")}
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {resetNotice ?? t(savingToward ? "pots.settings.dateHintSaving" : "pots.settings.dateHint")}
          </p>
        </div>
        <div className="flex items-center justify-end gap-3">
          {error && <span className="text-xs text-red-600 dark:text-red-400">{t("pots.settings.saveFailed")}</span>}
          <Button type="submit" size="sm" disabled={!trimmed || !dirty || updatePot.isPending}>
            {updatePot.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            {t("pots.edit.saveChanges")}
          </Button>
        </div>
      </form>

      <PotCategoriesSection potId={pot.id} potCategories={potCategories} categories={categories} />

      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <Button variant="ghost" size="sm" onClick={act(onArchive)} disabled={archiving}>
          {pot.archivedAt ? (
            <>
              <ArchiveRestore className="h-4 w-4" />
              {t("pots.detail.unarchive")}
            </>
          ) : (
            <>
              <Archive className="h-4 w-4" />
              {t("pots.detail.archive")}
            </>
          )}
        </Button>
        <ConfirmDeleteButton
          variant="text"
          label={t("pots.detail.deletePot")}
          onConfirm={act(onDelete)}
          pending={deleting}
          message={t("pots.detail.deleteConfirm")}
        />
        {actionError && (
          <p role="alert" className="w-full text-xs text-red-600 dark:text-red-400">
            {t("pots.settings.actionFailed")}
          </p>
        )}
      </div>
    </div>
  );
}
