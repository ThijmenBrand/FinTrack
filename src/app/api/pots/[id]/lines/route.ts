import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import { apiError } from "@/lib/api-errors";
import { db } from "@/db";
import {
  potBudgetLineCategories,
  potBudgetLinePotCategories,
  potBudgetLines,
  potCategories,
  transactionGroups,
} from "@/db/schema";
import { withUser } from "@/lib/auth";
import { MAX_POT_CATEGORIES, MAX_POT_CATEGORY_NAME, MAX_POT_LINE_CATEGORIES } from "@/lib/pot-budget";
import { loadPotTrees, userOwnsCategories } from "@/lib/pot-budget-db";
import type { PotBudgetLineOption, PotCategory } from "@/types/api";

type Params = { params: Promise<{ id: string }> };
type Reader = Pick<typeof db, "select">;

async function ownsPot(reader: Reader, userId: string, potId: string): Promise<boolean> {
  const row = await reader
    .select({ id: transactionGroups.id })
    .from(transactionGroups)
    .where(and(eq(transactionGroups.id, potId), eq(transactionGroups.userId, userId)))
    .get();
  return !!row;
}

// GET /api/pots/[id]/lines — the pot's budget lines, flat in tree order, with
// the categories each collects. Feeds the line picker on a pot transaction.
export async function GET(_request: NextRequest, { params }: Params) {
  return withUser(async (userId) => {
    const { id } = await params;
    if (!(await ownsPot(db, userId, id))) return apiError("api.potNotFound", 404);
    const tree = (await loadPotTrees(db, userId, [id])).get(id) ?? [];
    const lines: PotBudgetLineOption[] = tree.flatMap((line) => [
      { id: line.id, name: line.name, parentName: null, categoryIds: line.categoryIds, potCategoryIds: line.potCategoryIds },
      ...line.children.map((c) => ({
        id: c.id,
        name: c.name,
        parentName: line.name,
        categoryIds: c.categoryIds,
        potCategoryIds: c.potCategoryIds,
      })),
    ]);
    return NextResponse.json(lines);
  }, "Failed to fetch pot budget lines");
}

/**
 * POST /api/pots/[id]/lines — { lineId, parentCategoryId }: the pot category
 * that files a transaction under this line, made if it isn't there yet.
 *
 * Spend reaches a line only through a category, so "put this on Liftpas"
 * means: a pot category under the row's category that Liftpas collects.
 * Reuses one the line already collects under that parent; else the pot's
 * category named after the line, linked if it's free; else a new one. One
 * transaction, so a half-made link never exists.
 */
export async function POST(request: NextRequest, { params }: Params) {
  return withUser(async (userId) => {
    const { id: potId } = await params;
    const body = await request.json().catch(() => null);
    const lineId = typeof body?.lineId === "string" ? body.lineId : "";
    const parentCategoryId = typeof body?.parentCategoryId === "string" ? body.parentCategoryId : "";

    const outcome = await db.transaction(async (tx) => {
      if (!(await ownsPot(tx, userId, potId))) return apiError("api.potNotFound", 404);
      const line = await tx
        .select({ id: potBudgetLines.id, name: potBudgetLines.name })
        .from(potBudgetLines)
        .where(
          and(
            eq(potBudgetLines.id, lineId),
            eq(potBudgetLines.potId, potId),
            eq(potBudgetLines.userId, userId),
          ),
        )
        .get();
      if (!line) return apiError("api.potLineNotFound", 404);
      if (!parentCategoryId || !(await userOwnsCategories(tx, userId, [parentCategoryId]))) {
        return apiError("api.categoryNotFound", 404);
      }

      const select = {
        id: potCategories.id,
        potId: potCategories.potId,
        parentCategoryId: potCategories.parentCategoryId,
        name: potCategories.name,
      };

      // 1. The line already collects a pot category under this parent.
      const linked = await tx
        .select(select)
        .from(potBudgetLinePotCategories)
        .innerJoin(potCategories, eq(potCategories.id, potBudgetLinePotCategories.potCategoryId))
        .where(
          and(
            eq(potBudgetLinePotCategories.userId, userId),
            eq(potBudgetLinePotCategories.lineId, line.id),
            eq(potCategories.parentCategoryId, parentCategoryId),
          ),
        )
        .get();
      if (linked) return linked;

      // Every link counts toward the line's cap, its own categories included.
      const [catCount, potCatCount] = await Promise.all([
        tx
          .select({ n: sql<number>`count(*)` })
          .from(potBudgetLineCategories)
          .where(and(eq(potBudgetLineCategories.userId, userId), eq(potBudgetLineCategories.lineId, line.id)))
          .get(),
        tx
          .select({ n: sql<number>`count(*)` })
          .from(potBudgetLinePotCategories)
          .where(and(eq(potBudgetLinePotCategories.userId, userId), eq(potBudgetLinePotCategories.lineId, line.id)))
          .get(),
      ]);
      if (Number(catCount?.n ?? 0) + Number(potCatCount?.n ?? 0) >= MAX_POT_LINE_CATEGORIES) {
        return apiError("pots.budget.err.tooManyCategories", 400, { max: MAX_POT_LINE_CATEGORIES });
      }

      // 2. A pot category named after the line already sits under this parent.
      const name = line.name.slice(0, MAX_POT_CATEGORY_NAME);
      const named = await tx
        .select(select)
        .from(potCategories)
        .where(
          and(
            eq(potCategories.userId, userId),
            eq(potCategories.potId, potId),
            eq(potCategories.parentCategoryId, parentCategoryId),
            sql`lower(${potCategories.name}) = lower(${name})`,
          ),
        )
        .get();

      let category: PotCategory;
      if (named) {
        const owner = await tx
          .select({ lineId: potBudgetLinePotCategories.lineId })
          .from(potBudgetLinePotCategories)
          .where(
            and(
              eq(potBudgetLinePotCategories.userId, userId),
              eq(potBudgetLinePotCategories.potCategoryId, named.id),
            ),
          )
          .get();
        // Moving it would quietly take another line's spending with it.
        if (owner) return apiError("pots.line.err.categoryOnOtherLine", 409, { name: named.name });
        category = named;
      } else {
        // 3. Make one.
        const [count] = await tx
          .select({ n: sql<number>`count(*)` })
          .from(potCategories)
          .where(and(eq(potCategories.userId, userId), eq(potCategories.potId, potId)));
        if (Number(count?.n ?? 0) >= MAX_POT_CATEGORIES) {
          return apiError("pots.category.err.tooMany", 400, { max: MAX_POT_CATEGORIES });
        }
        category = { id: crypto.randomUUID(), potId, parentCategoryId, name };
        await tx.insert(potCategories).values({ ...category, userId });
      }

      await tx
        .insert(potBudgetLinePotCategories)
        .values({ userId, potId, lineId: line.id, potCategoryId: category.id });
      return category;
    });
    if (outcome instanceof Response) return outcome;
    return NextResponse.json(outcome);
  }, "Failed to file under pot budget line");
}
