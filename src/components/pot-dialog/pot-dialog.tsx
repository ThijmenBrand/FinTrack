"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Loader2 } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AllocateToPotDialog } from "@/components/allocate-to-pot-dialog";
import { PotDetailSkeleton } from "@/components/pot-detail-skeleton";
import { useCategories } from "@/hooks/use-categories";
import {
  useCreatePotCategory,
  useDeletePot,
  usePotCategories,
  usePotDetails,
  usePots,
  useSavePotBudget,
  useUpdatePot,
} from "@/hooks/use-pots";
import { potPhase } from "@/lib/pot-budget";
import { toIsoDate } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/client";
import { lineNamer, potFacts, potSpendGroups, type PotSpendGroup } from "@/lib/pot-insights";
import type { PotBudgetTree, PotBudgetView } from "@/types/api";
import { PotHero, PotTimeline } from "./pot-hero";
import { Facts, WhereItWent } from "./overview";
import { BudgetView } from "./budget-view";
import { BudgetEditor } from "./budget-editor";
import { TransactionsTab } from "./transactions-tab";
import { SettingsTab } from "./settings-tab";
import {
  addFromUnplanned,
  draftChanged,
  draftFromTree,
  toPayload,
  validateDraft,
  type PotBudgetDraft,
} from "./draft";

export type PotTab = "overview" | "transactions" | "settings";

interface PotDialogProps {
  /** The pot to show; null closes the dialog. */
  potId: string | null;
  onOpenChange: (open: boolean) => void;
  initialTab?: PotTab;
  /** After anything is saved — e.g. a server-rendered card refreshing itself. */
  onSaved?: () => void;
}

/**
 * Everything about one pot in one place: what it's at, and tabs for where the
 * money went against the budget, its transactions and its settings. A phone gets it as a
 * full-height bottom sheet.
 */
export function PotDialog({ potId, onOpenChange, initialTab = "overview", onSaved }: PotDialogProps) {
  // Asked before closing: true keeps the dialog open (unsaved budget edits).
  const holdOpenRef = useRef<() => boolean>(() => false);
  // A phone sheet can't be held open once a swipe has started, so with
  // unsaved edits it can't be swiped at all; the footer's Cancel still works.
  const [dirty, setDirty] = useState(false);

  return (
    <Dialog
      open={!!potId}
      dismissible={!dirty}
      onOpenChange={(open) => {
        if (!open && holdOpenRef.current()) return;
        onOpenChange(open);
      }}
    >
      <DialogContent className="h-[90dvh] bg-popover-solid gap-0 p-0 sm:h-[85vh] sm:max-h-[56rem] sm:max-w-4xl">
        {potId && (
          <PotDialogBody
            key={potId}
            potId={potId}
            initialTab={initialTab}
            holdOpenRef={holdOpenRef}
            onDirtyChange={setDirty}
            close={() => onOpenChange(false)}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The view's lines as an editable tree: what the editor starts from. */
function viewToTree(budget: PotBudgetView): PotBudgetTree {
  return {
    total: budget.total,
    lines: budget.lines.map((l) => ({
      name: l.name,
      amount: l.planned,
      categoryIds: l.categoryIds,
      potCategoryIds: l.potCategoryIds,
      children: l.children.map((c) => ({
        name: c.name,
        amount: c.planned,
        categoryIds: c.categoryIds,
        potCategoryIds: c.potCategoryIds,
        children: [],
      })),
    })),
  };
}

function PotDialogBody({
  potId,
  initialTab,
  holdOpenRef,
  onDirtyChange,
  close,
  onSaved,
}: {
  potId: string;
  initialTab: PotTab;
  holdOpenRef: RefObject<() => boolean>;
  onDirtyChange: (dirty: boolean) => void;
  close: () => void;
  onSaved?: () => void;
}) {
  const { t } = useI18n();
  const { data, isLoading } = usePotDetails(potId);
  const { data: pots = [] } = usePots();
  const { data: categories = [], isLoading: categoriesLoading } = useCategories();
  // Its own query rather than the details' copy: one created from the editor
  // lands in it at once, before the details refetch.
  const { data: potCategories = [] } = usePotCategories(potId);
  const createPotCategory = useCreatePotCategory();
  const deletePot = useDeletePot();
  const updatePot = useUpdatePot();
  const saveBudget = useSavePotBudget();

  const [tab, setTab] = useState<PotTab>(initialTab);
  // The category the transactions tab is narrowed to, by its group key.
  const [categoryKey, setCategoryKey] = useState<string | null>(null);
  // Non-null while the budget is being edited; `baseline` is what it started as.
  const [draft, setDraft] = useState<PotBudgetDraft | null>(null);
  const [baseline, setBaseline] = useState<PotBudgetDraft | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [showAllocate, setShowAllocate] = useState(false);

  const todayIso = toIsoDate(new Date());
  const dirty = !!draft && !!baseline && draftChanged(draft, baseline);
  const validation = draft ? validateDraft(draft) : null;

  useEffect(() => {
    holdOpenRef.current = () => {
      if (!dirty) return false;
      setTab("overview");
      setConfirmDiscard(true);
      return true;
    };
    onDirtyChange(dirty);
    return () => {
      holdOpenRef.current = () => false;
      onDirtyChange(false);
    };
  }, [dirty, holdOpenRef, onDirtyChange]);

  const categoryInfo = useMemo(
    () => categories.map((c) => ({ id: c.id, name: c.name, color: c.color, icon: c.icon })),
    [categories],
  );
  const categoryMap = useMemo(() => new Map(categoryInfo.map((c) => [c.id, c])), [categoryInfo]);
  const potCategoryMap = useMemo(() => new Map(potCategories.map((c) => [c.id, c])), [potCategories]);
  const copySources = useMemo(
    () => pots.filter((p) => p.id !== potId && p.lineCount > 0).map((p) => ({ id: p.id, name: p.name, lineCount: p.lineCount })),
    [pots, potId],
  );

  const groups = useMemo(() => potSpendGroups(data?.transactions ?? []), [data?.transactions]);
  const facts = useMemo(() => potFacts(data?.transactions ?? []), [data?.transactions]);
  const lineOf = useMemo(() => lineNamer(data?.budget.lines ?? []), [data?.budget.lines]);

  // The categories too: without them everything reads as uncategorized.
  if (isLoading || categoriesLoading || !data) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto sm:p-0">
        <PotDetailSkeleton />
      </div>
    );
  }

  const { pot } = data;
  const phase = potPhase(pot, todayIso);

  const colorOf = (g: PotSpendGroup) => (g.categoryId ? categoryMap.get(g.categoryId)?.color ?? null : null);
  const nameOf = (g: PotSpendGroup) => {
    const category = g.categoryId ? categoryMap.get(g.categoryId)?.name : undefined;
    const potCategory = g.potCategoryId ? potCategoryMap.get(g.potCategoryId)?.name : undefined;
    return [category ?? t("pots.budget.uncategorized"), potCategory].filter(Boolean).join(" › ");
  };
  const shownGroups = groups.filter((g) => g.spent !== 0);
  const filterGroup = groups.find((g) => g.key === categoryKey);

  const seedDraft = () => draftFromTree(viewToTree(data.budget), pot.targetDate);
  const startEditing = (apply?: (d: PotBudgetDraft) => PotBudgetDraft) => {
    const base = seedDraft();
    setBaseline(base);
    setDraft(apply ? apply(draft ?? base) : draft ?? base);
    setSaveError(null);
    setTab("overview");
  };
  const stopEditing = () => {
    setDraft(null);
    setBaseline(null);
    setSaveError(null);
    setConfirmDiscard(false);
  };

  const save = async () => {
    if (!draft || !validation?.ok) return;
    // Nothing to write: the draft already is what the pot holds. Clearing the
    // date and typing the same one back lands here, and a Save that did
    // nothing and said nothing read as broken — close the editor instead, the
    // same thing a real save does.
    if (!dirty) {
      stopEditing();
      return;
    }
    setSaveError(null);
    try {
      const { targetDate, ...payload } = toPayload(draft);
      // Leave the date out unless edited here: Settings may have saved a newer
      // one since this draft was seeded, and the route keeps it when omitted.
      await saveBudget.mutateAsync({
        id: pot.id,
        ...payload,
        ...(draft.targetDate !== baseline?.targetDate ? { targetDate } : {}),
      });
      stopEditing();
      onSaved?.();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : t("pots.settings.saveFailed"));
    }
  };

  const addAsLine = (group: PotSpendGroup & { categoryId: string }) => {
    const potCategory = group.potCategoryId ? potCategoryMap.get(group.potCategoryId) : undefined;
    const category = potCategory
      ? { id: potCategory.id, name: potCategory.name, pot: true }
      : { id: group.categoryId, name: categoryMap.get(group.categoryId)?.name ?? "" };
    startEditing((d) => addFromUnplanned(d, category, group.spent));
  };

  const editorPot = {
    name: pot.name,
    categories: potCategories,
    onCreate: async (name: string, parentCategoryId: string) => {
      try {
        return (await createPotCategory.mutateAsync({ potId: pot.id, name, parentCategoryId })).id;
      } catch (e) {
        setSaveError(e instanceof Error ? e.message : t("pots.settings.saveFailed"));
        return null;
      }
    },
  };

  // Both close the dialog, so unsaved budget edits get the same question a
  // plain close would ask. Failures propagate to the Settings tab to show.
  const handleDelete = async () => {
    if (holdOpenRef.current()) return;
    await deletePot.mutateAsync(pot.id);
    onSaved?.();
    close();
  };
  const handleArchive = async () => {
    if (holdOpenRef.current()) return;
    await updatePot.mutateAsync({ id: pot.id, archived: !pot.archivedAt });
    onSaved?.();
    close();
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="space-y-4 sm:px-6 sm:pt-6">
          <PotHero
            data={data}
            phase={phase}
            todayIso={todayIso}
            groups={shownGroups}
            nameOf={nameOf}
            colorOf={colorOf}
            onAllocate={() => setShowAllocate(true)}
          />
        </div>

        <Tabs
          value={tab}
          onValueChange={(v) => {
            setTab(v as PotTab);
            setCategoryKey(null);
          }}
        >
          <div className="sticky top-0 z-10 bg-popover-solid pb-2 pt-4 sm:px-6">
            <TabsList className="grid w-full grid-cols-[1fr_auto_1fr] sm:grid-cols-3">
              <TabsTrigger value="overview">{t("pots.dialog.tabOverview")}</TabsTrigger>
              <TabsTrigger value="transactions">
                {t("pots.dialog.tabTransactions")}
                <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">{data.transactions.length}</span>
              </TabsTrigger>
              <TabsTrigger value="settings">{t("pots.dialog.tabSettings")}</TabsTrigger>
            </TabsList>
          </div>
          <div className="pb-6 pt-2 sm:px-6">
            <TabsContent value="overview" className="mt-0">
              {draft ? (
                <BudgetEditor
                  draft={draft}
                  onChange={(d) => {
                    setDraft(d);
                    setConfirmDiscard(false);
                  }}
                  categories={categoryInfo}
                  copySources={copySources}
                  fundedAmount={pot.targetDate ? pot.fundedAmount : 0}
                  pot={editorPot}
                  idPrefix="pot-budget"
                />
              ) : (
                <div className="space-y-6">
                  {phase === "saving" && <PotTimeline data={data} phase={phase} todayIso={todayIso} />}
                  {facts && <Facts facts={facts} />}
                  <div className="grid gap-6 md:grid-cols-2 [&>:only-child]:col-span-full">
                    {shownGroups.length > 0 && (
                      <WhereItWent
                        groups={shownGroups}
                        nameOf={nameOf}
                        colorOf={colorOf}
                        lineOf={lineOf}
                        hasLines={data.budget.lines.length > 0}
                        onSelect={(key) => {
                          setCategoryKey(key);
                          setTab("transactions");
                        }}
                        onAddAsLine={addAsLine}
                      />
                    )}
                    <BudgetView
                      budget={data.budget}
                      targetDate={pot.targetDate}
                      categories={categoryMap}
                      potCategories={potCategoryMap}
                      categoryColor={pot.categoryColor}
                      onEdit={() => startEditing()}
                    />
                  </div>
                  {phase !== "saving" && <PotTimeline data={data} phase={phase} todayIso={todayIso} />}
                </div>
              )}
            </TabsContent>
            <TabsContent value="transactions" className="mt-0">
              <TransactionsTab
                key={categoryKey}
                data={data}
                potCategories={potCategoryMap}
                lineOf={lineOf}
                filter={filterGroup ? { key: filterGroup.key, name: nameOf(filterGroup) } : null}
                onClearFilter={() => setCategoryKey(null)}
                onLeave={() => {
                  if (holdOpenRef.current()) return false;
                  close();
                  return true;
                }}
              />
            </TabsContent>
            <TabsContent value="settings" className="mt-0">
              <SettingsTab
                pot={pot}
                categories={categoryInfo}
                potCategories={potCategories}
                onArchive={handleArchive}
                archiving={updatePot.isPending}
                onDelete={handleDelete}
                deleting={deletePot.isPending}
                onSaved={onSaved}
              />
            </TabsContent>
          </div>
        </Tabs>
      </div>

      {draft && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3 sm:px-6 sm:pb-4">
          {confirmDiscard ? (
            <>
              <p className="mr-auto text-sm">{t("pots.dialog.discardConfirm")}</p>
              <Button variant="outline" size="sm" onClick={() => setConfirmDiscard(false)}>
                {t("pots.dialog.keepEditing")}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => {
                  stopEditing();
                  close();
                }}
              >
                {t("pots.dialog.discard")}
              </Button>
            </>
          ) : (
            <>
              <p
                className={
                  saveError
                    ? "mr-auto min-w-0 text-xs text-red-600 dark:text-red-400"
                    : "mr-auto min-w-0 text-xs text-muted-foreground"
                }
                role={saveError ? "alert" : undefined}
              >
                {saveError ?? (validation && !validation.ok ? t(validation.error) : null)}
              </p>
              <Button variant="outline" size="sm" onClick={stopEditing}>
                {t("common.cancel")}
              </Button>
              {/* Enabled whenever the draft is savable, changed or not: a button
                  that goes dead on its own says nothing about why. What does
                  disable it — a broken draft, a save in flight — says so right
                  here, in the message beside it or its own spinner. */}
              <Button size="sm" onClick={save} disabled={!validation?.ok || saveBudget.isPending}>
                {saveBudget.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                {t("pots.budget.save")}
              </Button>
            </>
          )}
        </div>
      )}

      {data.spike && pot.targetAmount != null && (
        <AllocateToPotDialog
          open={showAllocate}
          onOpenChange={setShowAllocate}
          potId={pot.id}
          potName={pot.name}
          targetAmount={pot.targetAmount}
          fundedAmount={pot.fundedAmount}
          suggestedAmount={data.spike.suggestedAllocation}
          onAllocated={onSaved}
        />
      )}
    </div>
  );
}
