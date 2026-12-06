# Plan: the month rollup on the Pots page

Status: **built** — `getMonthCommitments` (dashboard-queries), `GET /api/pots/month`,
`MonthRollup` on the Pots page. Open questions taken at their simple answer:
the current financial month only, and a spike's remainder counts (it is money
the month still has to find, even if moving it is a transfer). Step 1 was done
inside the new reader rather than by loosening `loadSpikeRowsBetween`, so the
dashboard's spike list is unchanged.

## What it has to answer

> Based on these allocations and planned spendings, how much will that month
> total be — and how does that sit with the budget, since these are
> out-of-budget things?

## The finding that changes the framing

Pot spending is **not** outside the budget. `mergeCategorySpend`
(`src/lib/month-money.ts:159`) merges per-category spend from ungrouped
transactions and from pots into one map, and `GET /api/budgets` has a
`potSpendingQuery` (`src/app/api/budgets/route.ts:270`) that groups pot spend
by the **pot's** category and folds it into the budget. Every transaction
lands in exactly one of the two inputs (`groupId IS NULL` vs `IS NOT NULL`).

So what the budget already knows is what each pot has **spent**. What it is
blind to is what a pot has **promised and not yet spent**:

- a spike's unfunded remainder — `targetAmount - fundedAmount`
- a budget pot's unspent plan — `targetAmount - spentAmount`

That — not "pots are extra" — is the real out-of-budget number, and it is
what the bar should show sticking out past the plan.

## The visual

One horizontal bar for the financial month, on the Pots page above the
sections (it is about the pots, so it belongs there, not on the dashboard).

```
December
[────────── budget plan ──────────│── Skiën ──── Costa Rica ──]
                                  ^ plan ends here
  €4,652.91 of this isn't in your budget plan
```

- First segment: the month's planned total, muted — this is the part the
  budget already accounts for.
- Then one segment per committed pot, in its category colour, so you can see
  which pot is doing the damage rather than just a lump.
- A marker where the plan ends. Everything past it is the out-of-budget
  amount, stated in one line underneath.
- The headline number is the total: plan + unspent commitments.

Deliberately **not** a big number with stat tiles under it — that is the
default treatment and it answers "how much" while hiding "on top of what".
The whole point is the relationship, so spend the one bold mark on the bar
and keep everything around it quiet.

## Implementation steps

1. **Let dated amountless pots into the month view.** `loadSpikeRowsBetween`
   (`src/app/(app)/_lib/dashboard-queries.ts`) requires `targetAmount`, and
   its result type makes it non-null. A pot like Weekend Turijn (date, no
   amount) is invisible to every month surface until this loosens. It should
   appear in the month list with a commitment of 0 — it is a December thing
   with nothing promised, which is worth seeing and worth not double-counting.
   `upcoming-money.ts` deliberately leaves dated pots to this card; keep that.

2. **A reader for the month's commitments.** Per pot dated inside the
   financial month: `{ id, name, categoryColor, kind, committed }` where
   committed is the unfunded remainder for a spike, the unspent plan for a
   budget pot, and 0 for a plain dated pot. Floor each at 0 — an overfunded
   spike owes nothing, and a negative must not cancel another pot's number.
   Put it next to `getPotBudgets` / `getSavingTowardSpikes` so the three stay
   in step, and reuse the `hasBudgetLines` predicate already in that file.

3. **The plan total.** `getBudgetOverview` (same file, line 93) already
   returns `totalBudgeted` / `totalBudgetSpent`; `period-summary.tsx` uses
   them. Reuse it rather than writing new SQL — and note it is `cache`d, so
   asking again on the same request is free.

4. **The component.** New, on `src/app/(app)/pots/page.tsx` above the
   sections. Keep it quiet when there is nothing committed this month: no
   bar, no empty state shouting at an empty month.

5. **Tests.** A db test beside `dashboard-pot-budgets-db.test.ts` covering:
   an overfunded spike commits 0; a plain dated pot commits 0 but is listed;
   a pot dated outside the month is left out; an archived pot is left out.

## Open questions

- **Which month?** Simplest is the current financial month, matching what
  "this month" means everywhere else. A month picker is scope; decide before
  building, because it changes whether the reader takes a range.
- **Does a spike's remainder belong in a spend total at all?** Funding a
  spike is an internal transfer, not spending. The bar says "what December
  costs"; putting money aside is arguably not a cost. Worth sanity-checking
  against how `monthPotSpendTotal` treats internal transfers (it excludes
  them) so the bar and Free to Spend do not contradict each other.
