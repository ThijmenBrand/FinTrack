# FinTrack Wrapped — technical design

**Status:** reviewed (v2), ready to implement
**Feature:** a Spotify-Wrapped-style "your year in money" story, served from a
precomputed snapshot rather than aggregated per request.

> v2 incorporates a code-level design review. The changes it forced are marked
> **[rev]** where they matter, because several of them are the difference
> between a design that reconciles and one that only claims to.

---

## 1. What it is

A full-screen, slide-by-slide story about one financial year: what came in,
what went out, the months and categories and merchants that defined it, what
was saved. Tap/swipe/arrow to advance, a progress strip at the top, big type,
one idea per slide.

Two hard constraints from `PRODUCT.md` shape it:

- **Anti-reference: gamified consumer fintech** (confetti, mascots, streaks).
  So: no confetti, no "you're in the top 1% of coffee drinkers!", no awards.
  The drama comes from typography, scale, colour and motion — not from
  praise. Every slide is a fact about the user's money, stated large.
- **Every euro reconciles**, and principle 1 says discrepancies are *bugs*.

### 1.1 The reconciliation promise, stated exactly **[rev]**

The first draft promised that "a number on a Wrapped slide equals the same
number on Insights". That promise is only meaningful if its scope is exact,
so here it is:

**In scope.** Wrapped's headline figures (income, expenses, net, transaction
count), its per-category totals and its per-month series equal what
`GET /api/insights` returns for the same date range **with no `accountId` and
no `budgetId`** — Insights' own default scope. Wrapped achieves this by
reusing Insights' exact SQL semantics, not by re-deriving them (§3.1).

**Explicitly out of scope**, and why:

- **A budget-plan Insights view** (`?budgetId=…`). That view re-scopes to the
  plan's accounts, reads as the plan owner, and — when
  `countCrossBudgetTransfers` is on — counts cross-plan transfers as
  income/expense (`insights/route.ts:38-79`). It is a different question about
  different money. Wrapped is whole-life, not per-plan.
- **An Insights view with an account filter selected.** Same reason.
- **The merchant slide**, which mirrors Insights' `topMerchants` exactly and
  therefore inherits its gross (not net) semantics — see §3.1.

**And one genuine inconsistency, inherited deliberately [rev].** Insights'
annual expense figure floors pot spend *per pot over the whole range*
(`potSpentAmount()` = `MAX(-SUM(amount), 0)`, `insights/route.ts:151`), while
its monthly series uses *signed, unfloored* pot deltas
(`insights/route.ts:196`) — the route documents this as a "deliberate edge".
Consequence: for a user with a pot that nets positive over the year, twelve
monthly figures do **not** sum to the annual figure. In Insights, and
therefore in Wrapped.

The first draft proposed a test asserting *both* equality-with-Insights and
that the twelve months sum to the year. Those two are mutually exclusive here.
**Wrapped keeps equality-with-Insights and drops the tiling claim.** The
month-shape slide shows a *shape*, never "these twelve add up to the headline",
and the copy never invites that sum. Tiling is asserted only for the
pot-free case, where it does hold.

Non-goals for v1: image export / shareable PNG, comparing against other
users, any kind of prediction or advice.

---

## 2. Precomputation: the core decision

### 2.1 Why not on the fly

The full story needs ~10 aggregate passes over a year of transactions. On
hosted libsql each awaited statement is a network round trip — the reason
`src/lib/db-batch.ts` exists at all — and the story is opened repeatedly.
Computing per request would make the one screen meant to feel instant the
slowest in the app.

### 2.2 The snapshot

One new table, one row per (user, year), holding the finished payload as JSON.

```ts
export const wrappedSnapshots = sqliteTable("wrapped_snapshots", {
  id: text("id").primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  // Financial year (§2.4), named after the calendar year its first financial
  // month starts in.
  year: integer("year").notNull(),
  // Bumped whenever the payload SHAPE changes: a snapshot written by an older
  // build is ignored and rebuilt, so adding a slide needs no migration.
  payloadVersion: integer("payload_version").notNull(),
  // The whole story, already rounded and ordered. Nothing queries inside it.
  payload: text("payload").notNull(),
  // Cheap signature of the rows this payload was built from (§2.3).
  fingerprint: text("fingerprint").notNull(),
  generatedAt: text("generated_at").notNull(),
  createdAt: text("created_at").notNull().$defaultFn(() => new Date().toISOString()),
}, (table) => [
  uniqueIndex("idx_wrapped_snapshots_user_year").on(table.userId, table.year),
]);
```

`payload` is JSON rather than columns on purpose: it is a *rendered story*,
not a queryable fact table. The unique index is the only index needed — the
only read is "give me this user's 2026".

**The FK cascade is a backstop, not the mechanism [rev].** This repo documents
twice that hosted libsql may not have `foreign_keys=ON`
(`schema.ts` on `parentTransactionId`, `import-batches/route.ts:116`). So the
admin user-delete path (`src/app/api/admin/users/route.ts:251+`, which already
sweeps every tenant table by hand) gets a
`DELETE FROM wrapped_snapshots WHERE user_id = ?` line like all the others.

**Three registrations that are easy to miss [rev]:**

1. `TENANT_TABLES` in `src/db/index.ts` — the tenant tripwire refuses any DML
   on an unregistered-but-user-owned table's *sibling* and, once registered,
   refuses any statement here that doesn't name `user_id`. Every query in
   §3.2 names it.
2. `src/lib/test-db.ts` — **both** the DDL list *and* the `TABLES` array used
   by `reset()`. A table missing from `TABLES` leaks rows between tests; the
   array is reverse-dependency-ordered, so `wrapped_snapshots` goes above
   `"user"`.
3. Migration `0044_*`, generated with `pnpm db:generate` (never hand-written).

### 2.3 Staleness — what the fingerprint really catches **[rev]**

Transactions have no `updated_at`, so no single column proves "nothing
changed". Three layered mechanisms, now with an honest account of each.

**1. Fingerprint — one scan, five signals.** The first draft used count +
sum(amount) + max(created_at), which left a `type` flip and a within-year
`date` move completely invisible — each of which can move a headline figure by
a whole transaction's amount, not "cents". Two more aggregates ride along on
the *same* scan for free.

**The start day is in the prefix [impl].** `financialMonthStartDay` decides
what a "year" even IS. Move it and every boundary moves, which can leave the
same rows summing to the same totals over a window that is no longer the one
the story claims. It costs nothing to put it in the string.

```sql
SELECT COUNT(*),
       COALESCE(ROUND(SUM(amount), 2), 0),
       COALESCE(MAX(created_at), ''),
       -- a type flip changes this and nothing else would
       COALESCE(SUM(CASE type WHEN 'income' THEN 1 WHEN 'expense' THEN 2
                              WHEN 'internal_transfer' THEN 3 ELSE 4 END), 0),
       -- a date move inside the year changes this
       COALESCE(SUM(CAST(REPLACE(date, '-', '') AS INTEGER)), 0)
FROM transactions WHERE <visible> AND date BETWEEN ? AND ?
```

**The range covers the comparison year too [rev].** Slide 10 compares against
the previous financial year, so a fingerprint scoped to *this* year could
never notice that last year changed. The range is
`[previousYearStart, thisYearEnd]`.

**A second cheap aggregate for the out-of-table inputs [rev].** The payload
also depends on `recurring_transactions` (slide 7's yearly cost — changing a
plan's amount touches no transaction row at all) and `transaction_groups` (pot
category). Both get `COUNT(*) + SUM(amount)` / `COUNT(*) + MAX(created_at)`,
batched alongside.

**Plans need more than their amount [impl].** What a plan costs in a year is
its amount times how often it runs, over the part of the year it was live
for — so `monthly → weekly` quadruples the cost and moves the amount not at
all, and an end date or the on/off switch can take a plan out of the year
entirely. Two more sums over the same scan carry the frequency, kind, day of
month and active flag (`shapeSum`) and the start/end dates (`spanSum`). This
is why `POST`/`PUT`/`DELETE /api/recurring` need no explicit invalidation.

**What the scan cannot see, stated plainly:** a **re-categorisation** of an
existing row between two existing categories, a **reimbursement link**, a
**pot assignment**, and a **category renamed or recoloured**. Each moves a
figure the story shows without moving a count, a sum, a type or a date. A
sixth signal over `category_id` was considered and rejected: SQLite has no
hash function, and every cheap proxy (length sums, first-character codepoint
sums) is a collision-prone hack that would read as precision it doesn't have.
All four are handled by mechanism 2 instead — **[impl]** the first draft left
single-row edits to the TTL, and the code review was right that that is the
case a person is most likely to hit: you fix one transaction's category,
reopen the story, and it still shows the old one.

**2. Explicit invalidation at every write the scan can't see [impl].**
`src/lib/wrapped/invalidate.ts`, its own module because `commit.ts` calls it
and also runs inside the bank-sync worker — one esbuild bundle, and
`snapshot.ts` reaches for `@sentry/nextjs`.

**It marks rather than deletes [impl].** Deleting the row loses a race the
fingerprint cannot referee: a read that started before the write is still
building, and it stores a payload made from pre-change data under a
fingerprint that — for exactly the edits this exists to catch — never moved.
The next read finds it fresh and serves it for the whole TTL. Stamping the
row with an empty payload and a new `generated_at` leaves something for
`write()`'s fence to reject, and an empty payload reads exactly like a missing
one. It doesn't close the window when there was no row to stamp, but then
nothing stale was being served either.

**Three entry points**, so a caller never has to work out who can see a row:
`invalidateWrapped(userIds, years?)`; `invalidateWrappedForTransactions(ids,
alsoUsers?)`, which resolves each row's owner *and* every accepted member of
its account in one join, because a row keeps its owner's `user_id` however
many people read it; and `invalidateWrappedForUserAndPeers(userId)`, the blunt
one, for writes that change something the story reads but name no row — a
category renamed, a pot's target moved.

The verified set (the first draft named three; two were wrong):

| Path | File |
|---|---|
| CSV import **and** bank-sync commit (they share it) | `src/lib/import/commit.ts` |
| Import-batch undo — `DELETE /api/import-batches?id=…`, **not** `/[id]` | `src/app/api/import-batches/route.ts` |
| "Recalculate All" | `src/app/api/categories/rules/reapply/route.ts` |
| Creating or editing a rule with *apply to existing* | `src/app/api/categories/rules/route.ts` |
| Re-categorising rows (up to 500 at a time) **[impl]** | `src/app/api/transactions/categorize/route.ts` |
| Renaming, recolouring or deleting a category **[impl]** | `src/app/api/categories/route.ts` |
| Adding or removing a statistics reset **[impl]** | `src/app/api/stat-resets/route.ts` |
| Moving a row into or out of a pot **[impl]** | `src/app/api/pots/transactions/route.ts` |
| Creating, editing, deleting or funding a pot **[impl]** | `src/app/api/pots/route.ts`, `pots/allocate/route.ts` |
| Linking or unlinking a reimbursement **[impl]** | `src/app/api/transactions/reimburse/route.ts` |
| Linking a row to a recurring plan **[impl]** | `src/app/api/transactions/recurring/route.ts` |
| Undoing a learned rule **[impl]** | `src/app/api/recurring/[id]/undo-learned-rule/route.ts` |
| Splitting and unsplitting **[impl]** | `src/app/api/transactions/[id]/split/route.ts` |

Not wired, deliberately, each with its reason recorded in the coverage test:
`POST`/`DELETE /api/transactions` (moves `count` and `amountSum`),
`/api/recurring` (moves the plan fingerprint), `/api/transactions/notes` and
`/api/budgets*` (the story reads neither).

Two constraints on the helper:

- It must be **plain Drizzle with no Next-only imports** (`next/server`,
  `revalidatePath`): `commit.ts` also runs inside the bank-sync worker
  process.
- It takes **user *ids*, plural [rev]**. Import-batch undo deliberately
  mutates the far leg of a transfer that may belong to *another* user
  (`import-batches/route.ts:80-113`), so that user's snapshot is stale too.
  That path passes every distinct `user_id` it touched.

**On "spreading it across forty call sites is how it stops being called"
[impl].** That was the first draft's reason for not wiring the single-row
writes, and the risk is real — but the conclusion was wrong, because the cost
of being wrong falls on the person who just corrected their own data. Three
chokepoints were investigated and rejected first: `assertTenantScoped` is a
textual regex and cannot say *which* user a statement touches; `withUser`
never sees the request, so it cannot tell a GET from a PUT, and invalidating
on GET would defeat the cache entirely; and no `updated_at` column exists on
any of the four tables.

What answers the risk instead is a test, not a chokepoint:
`src/lib/wrapped/invalidation-coverage.test.ts` walks every `route.ts` under
`src/app/api`, finds the ones that write to `transactions`, `categories`,
`transaction_groups` or `recurring_transactions`, and fails unless each is
either wired or exempt **with a written reason**. A new route that
re-categorises rows cannot be merged silently; a route that stops writing
can't be left in the list; and a route listed as wired that no longer calls an
invalidator fails too, so an orphaned import can't read as coverage.

**3. TTL.** 6 hours for the current financial year, 30 days for a closed one.

Plus a user-facing **Recalculate** in the story's menu, which rebuilds
unconditionally.

**The exception, argued against principle 1 [rev].** `PRODUCT.md` calls a
discrepancy between views a bug, not a trade-off, so this needs to be argued
rather than waved through. The argument: principle 1 protects the user's
*trust in reconciliation*, and the failure it forbids is two views disagreeing
**at the same moment with no way to tell which is right**. Here the staleness
is bounded (≤ 6 h on the live year), one-directional (Wrapped lags, Insights
is live), its cause is nameable, and the user has a one-click way to force
agreement. Wrapped also shows *when* it was computed, right on the final card,
so a lagging figure explains itself instead of contradicting the app silently.
A discrepancy the user can see, date and fix is a different thing from one
they can only discover. If this still bites, the escalation is a `revision`
counter on `user_preferences` bumped by every write path — strictly more
correct, strictly more fragile.

### 2.4 Scope: which money is in the story **[rev]**

- **Period:** the **financial year** (`src/lib/financial-year.ts`), so Wrapped
  tiles with the user's budgets. With the default
  `financialMonthStartDay = 1` this is Jan 1 – Dec 31. The twelve
  `FinancialMonthSlot`s are the month axis of the per-month slides.
- **Accounts:** everything the user can see — `visibleTransactions(userId)`.
  The first draft defended this against `defaultScopeAccountIds`; that was the
  wrong comparison — that helper is the *dashboard's* scope
  (`(app)/page.tsx:164`). Insights with no `accountId` already defaults to
  every visible transaction (`insights/route.ts:54-55`), so this is not a
  deviation at all: it is the matching default.
- **Row-level rules**, mirroring Insights exactly (§3.1).
- **Statistics resets:** history slides ignore them — `stat-reset.ts` says
  resets never touch "the charts that plot actual history". But **slide 10 is
  a vs-previous-period comparison**, which is exactly what a reset *does*
  silence: Insights returns `previous: null` when the comparison period
  predates the cutoff (`insights/route.ts:400-414`). So slide 10's `enabled()`
  applies `isBeforeCutoff` and the slide drops out, rather than contradicting
  Insights. **[rev]** A reset falling inside the year is drawn as a marker on
  the month-shape slide.
- **Sharing:** the snapshot is keyed by the *viewing* user, so an owner and a
  member of a joint account each get their own row through their own
  visibility.

### 2.5 Eligibility

`buildWrapped` returns `{ status: "insufficient" }` below **25**
income/expense transactions or fewer than **2** distinct financial months. The
count uses **Insights' own counting rule** — `COUNT(DISTINCT
COALESCE(parent_transaction_id, id))` over `group_id IS NULL` rows — so the
threshold and slide 1's "transactions behind this story" agree with the
`txCount` Insights shows **[rev]**. Thresholds are exported constants.

---

## 3. Server architecture

```
src/lib/wrapped/
  types.ts        WrappedPayload + slide payload types, WRAPPED_PAYLOAD_VERSION
  build.ts        buildWrapped(userId, year, startDay) → WrappedPayload
  snapshot.ts     getWrapped() / refreshWrapped() / invalidateWrapped()
  fingerprint.ts  yearFingerprint(userId, from, to)
  eligible.ts     eligibleYears(userId, startDay) — the cheap probe (§3.4)
  story.ts        pure: payload → ordered list of slides to render
```

### 3.1 `build.ts` — the aggregates, and the semantics each must copy

```ts
export async function buildWrapped(
  userId: string, year: number, startDay: number,
): Promise<WrappedPayload | InsufficientPayload>
```

All ten aggregates are independent → **one `db.batch`**, one round trip.
All parameterised; `sql.raw` is banned by `CLAUDE.md` and by an ESLint rule.

| # | Aggregate | Semantics it must mirror |
|---|---|---|
| 1 | income, expense, net, txCount | `directSummaryQuery` + floored pot spend added on top (`totalExpensesWithPots`) |
| 2 | per financial month | **signed, unfloored** pot deltas, like `dailyPotQuery` (§1.1) |
| 3 | per category | `directCategoryExpenses` — expenses **net of income booked to the same category**, floored per category over the range |
| 4 | ~~per category per month~~ **[impl: not built]** | Designed for a stacked month×category slide that was cut — no slide reads it, so no query computes it. Mirror `monthlyCategoryTotals` (cells clamped at 0) if it ever comes back. |
| 5 | top merchants | **`GROUP BY lower(trim(description))`, `MIN(description)` as the label, gross `sum(effectiveExpenseAmount())`, `type = 'expense'`, `group_id IS NULL`** **[rev]** |
| 6 | per weekday | derived from the same rows as #2 |
| 7 | largest single expense | `effectiveExpenseAmount()`, `group_id IS NULL` |
| 8 | recurring plans × yearly cost | `recurring_transactions` active in the year |
| 9 | *(none — savings is derived from #1 and #2)* **[rev]** | — |
| 10 | previous financial year totals + per-category | same rules as #1/#3 |

**On #5 [rev]:** the first draft said merchants came from `name` with an
`extractPattern` fallback. Insights does neither — it groups on
`lower(trim(description))` only, and `extractPattern`
(`src/lib/csv-utils.ts:503`) is an import-time rule-suggestion helper, not an
aggregation key. Grouping by `name` would split and merge merchant buckets
differently from Insights on most rows. Mirrored exactly instead; §1.1 records
that this slide is therefore gross, not net.

**On #9 [rev]:** the first draft had a "pots funded in the year" aggregate.
Pot funding in this app is not a transaction figure at all — it lives in
`transaction_groups.fundedAmount` and the allocation events behind it
(`src/lib/pot-saldo.ts`), so "how much did I put in pots this year" has no
single honest reading. Slide 9 now shows net saved, the savings rate and the
best month for keeping money, all derived from #1 and #2 — unambiguous, and
reconciling by construction.

**Implementation constraint that will bite silently [rev]:**
`effectiveExpenseAmount()` embeds a correlated subquery that references the
outer table **by the literal name `transactions`**
(`src/lib/reimbursement-sql.ts:12-14`). Any query using it must
`select … from(transactions)` **unaliased**. An alias does not error — it just
stops subtracting reimbursements. #5, #7 and #10 are the ones tempted to
alias; none may.

Every money figure is rounded to cents **in the builder**, so two slides can
never disagree by a floating-point tail.

### 3.2 `snapshot.ts`

`getWrapped(userId, year)`:

1. Read the snapshot row **and** compute the fingerprints — one `db.batch`.
2. Serve the stored payload when: the row exists, `payloadVersion` matches,
   `fingerprint` matches, `generatedAt` is within the TTL, **and the JSON
   parses into the expected shape**.
3. Otherwise build, upsert, return the fresh payload.

**The upsert is conditional [rev].** "Concurrent builds are harmless, last
write wins" was not quite true: two builds racing across a concurrent write
produce different payloads with different fingerprints, and the loser's
fingerprint could end up stored beside the winner's payload — precisely the
state the fingerprint exists to prevent. So:

```ts
.onConflictDoUpdate({
  target: [wrappedSnapshots.userId, wrappedSnapshots.year],
  set: { …fresh },
  setWhere: sql`excluded.generated_at > ${wrappedSnapshots.generatedAt}`,
})
```

A payload and its fingerprint then always travel together.

**No rebuild loop on a bad payload [rev].** A parse/shape failure rebuilds
*once*, serves the freshly built payload from memory, and reports the failure
to Sentry. It cannot become "rebuild on every request forever" (the
precomputation goal inverted), because the write that follows is unconditional
on that path.

A failed build throws: the route returns a translated 500 and nothing is
written.

### 3.3 Routes

| Route | Method | Does |
|---|---|---|
| `/api/wrapped/[year]` | GET | `getWrapped` → `{ status, payload }` |
| `/api/wrapped/[year]/refresh` | POST | forced rebuild (Recalculate) |

Both in `withUser(...)`, returning `apiError(...)` keys. `year` is parsed as a
strict integer and clamped to `2000 ≤ year ≤ current + 1`; anything else 404s,
so the route can't be used to make the server aggregate arbitrary ranges. CSRF
on the POST is already handled for unsafe methods in `src/proxy.ts`. Route
params are `Promise`-wrapped in this Next version (`{ params }: { params:
Promise<{ year: string }> }`).

The **page is a server component** (`requireAuth()` → `getWrapped(...)`), like
the dashboard. The GET route serves the client refetch after Recalculate.

### 3.4 Where the page lives, and what it loses **[rev]**

`src/app/wrapped/[year]/page.tsx` — **outside** the `(app)` group, so the
story is genuinely full-bleed. Auth is covered: `/wrapped` is not in
`publicPaths`, so `src/proxy.ts:205` requires a session and `:249` already
redirects admins to `/backoffice`. The root layout
(`src/app/layout.tsx:58-64`) supplies `I18nProvider`, `ThemeProvider` and
`QueryProvider`, so i18n, theme and react-query all work out there.

But `(app)/layout.tsx` is not *only* chrome, and leaving it drops four things.
Decisions:

- **`Toaster` — re-mounted.** Recalculate has to be able to report success or
  failure.
- **`SessionLockWatcher` — re-mounted.** A full-screen auto-advancing story is
  exactly the page someone leaves open; the idle lock must behave as it does
  everywhere else.
- `ViewTransitions`, `ConnectionStatus` — **not** re-mounted; the story owns
  its own transitions and is a single static payload.
- **`PullToRefresh` — deliberately absent, and an argument for this
  placement:** it would fight the story's own vertical gesture.

**PWA status bar [rev].** The root layout sets `themeColor` light/dark and
notes that `ThemeColorSync` (`src/components/theme-provider.tsx:18`) corrects
it to the in-app theme. A story forcing its own dark canvas while the app sits
in light mode would get a near-white status bar above it in the installed PWA
— the "half-dark reads as a bug" problem, relocated. The story therefore sets
its own `theme-color` meta while mounted and restores it on unmount.

`/wrapped` with no year **redirects to the current financial year,
unconditionally [rev]** — that page renders the "not enough yet" screen when
it has to. The first draft said "the most recent year that has a story", which
is only knowable by building every year: the per-request cost §2.1 exists to
avoid.

For the entry points, which *do* need to know which years exist,
`eligibleYears()` is one grouped count over `transactions` by financial year —
cheap, and nowhere near a build.

---

## 4. UI design

### 4.1 The visual idea

Full-bleed slides on a **dark canvas of their own**, independent of the app
theme — the story is a place you go, like a photo viewer. The canvas defines
scoped tokens (`--w-ink`, `--w-paper`, `--w-accent`, …) on `.wrapped` in
`globals.css`, so nothing leaks into the app's light/dark system.

**On principle 4 ("same control = same look on every screen") [rev]:** a
bespoke token set is a real exception to a stated principle. It is scoped to
one route that is explicitly a viewer rather than a working surface, every
*control* in it (buttons, menu) stays the shadcn vocabulary, and the moment
the user is back in the app the tokens are gone. Noted rather than hidden.

**The direction [impl, then revised on the user's call].** The first draft
called for six duotone oklch gradients rotating per slide. During
implementation that was dropped for "the statement, enlarged": one flat ink
field for the whole story, enormous tabular figures, hairline rules that carry
information rather than divide, and a single **semantic** accent per slide.
The reasoning was that rotating gradients are the Spotify house style rather
than this product's — the anti-reference in PRODUCT.md is gamified fintech —
and that a background which changes every slide makes colour *decorative* on
the one screen where the app already spends colour on meaning.

**The user looked at the result and called it boring, and asked for the
reference back: the build-up, the moving colour.** That is their call to make,
and the format is on their side — a story that holds each slide for six
seconds has to earn the six seconds, and a flat field does not. What went back
in, and the one thing that did not:

- **A moving colour field** (`wrapped-field.tsx`). Three heavily blurred
  colour masses drifting on three different periods, a set of five arcs
  turning at five speeds, a scrim, and film grain. Solid circles under a blur
  rather than gradients, so the colour is a plain `background-color` that can
  TRANSITION from one slide's accent to the next's — a gradient would need two
  stacked copies cross-faded.
- **A build-up to the figure.** `useCountUp` now waits a beat, then runs
  ease-out expo over 1.7s while the glyphs climb out of a blur and an accent
  glow burns off as the count lands. The glow is driven by a `data-rolling`
  attribute, so it resolves on the real last frame rather than on a duration
  guessed to match.
- **Colour stays semantic.** This is the part of the original objection that
  survived, and it is why the field is not a decorative palette: the room is
  tinted by the *slide's own accent*, so money out is a red room and money
  kept is a green one. `slideAccent()` in `slides.tsx` is the single source of
  truth for both the field and the figure, so the two can never disagree.
- **The field has its own four tokens** (`--w-field-*`), a darker and more
  saturated cut of the same four hues. The accents are chosen to be read as
  text *on* ink; a mass of one of them behind the type lands around L 0.45 and
  leaves a white figure standing on a surface nearly as light as itself.
  Everything that sits on the field — chips, bar tracks, hairlines — became a
  translucent veil of light, because an opaque dark slab punches a rectangular
  hole in the colour and reads as pasted on.

Type: one enormous figure per slide (`clamp()`-scaled, `tabular-nums
slashed-zero`), a short line above, a short line below.

Motion: CSS only — keyframes plus staggered `animation-delay` (carried to
nested elements as `--w-delay`), a `useCountUp` hook, transform-based
transitions. No animation library, and no external asset: the field's grain is
an inline `feTurbulence` data URI, which the app's CSP allows under
`img-src 'self' data:`. Everything is behind `prefers-reduced-motion: reduce`
(via the existing `useMediaQuery`), and that branch keeps the colour and the
arcs while stopping every drift, every spin and the count — a figure is the
content, and withholding it is not a way to respect a motion preference.
Keyframes go in `globals.css` beside the existing `auth-float` / `bar-wipe`
blocks, which already carry their reduced-motion guards.

The CSP (`next.config.ts:28`) is `img-src 'self' data: blob:` with no external
font or script origins, so the story must be entirely self-contained. It is.

### 4.2 The slides

`story.ts` builds an **ordered, filtered** list — a slide whose data is
missing isn't in the deck, so there is never an empty slide.

| # | Slide | The one idea |
|---|---|---|
| 1 | **Opening** | the year set huge, the user's name, the transaction count behind the story |
| 2 | **In and out** | two columns growing from a centre line: earned vs spent, net below |
| 3 | **The shape of the year** | twelve bars, biggest and smallest month named; a stat-reset marker if one falls inside |
| 4 | **Where it went** | top 5 categories as a ladder, each with colour and share |
| 5 | **The one you saw most** | top merchant: **name set as type**, visit count, total |
| 6 | **The biggest single day** | largest expense: amount, date, what it was |
| 7 | **Quietly, every month** | recurring plans' yearly cost, as a stack of plan logos |
| 8 | **Your rhythm** | day grid coloured by spend; the loudest weekday named |
| 9 | **What stayed** | net saved, savings rate, the best month for keeping money |
| 10 | **Versus last year** | two numbers, one delta, the category that moved most — dropped when there's no previous year **or a stat reset sits between** |
| 11 | **The year in one card** | five headline figures, when it was computed, Recalculate / Done |

**Slide 5 has no logo [rev].** The first draft said "reusing `merchant-logo`".
That module (`src/lib/merchant-logo.ts`) is Node-only (`node:dns`, `sharp`),
resolves *company name → domain → favicon*, and **stores nothing**: the only
persistence is per recurring plan (`recurring_logo.ts:19` →
`/api/recurring/<planId>/logo`). There is no merchant→logo table, no serving
route for an arbitrary description bucket, and the CSP forbids pointing an
`<img>` at a third party. Building one is a workstream this design doesn't
scope. The merchant's *name*, set large, fits "drama from typography" better
anyway. **Slide 7 keeps its logos** — those are recurring plans, and
`logoUrl(planId, key)` already serves them.

**As built [impl]:** the eleven slides live together in
`src/components/wrapped/slides.tsx` on a shared `Slide` / `Figure` / `Rule` /
`BarRow` vocabulary (`slide-frame.tsx`) — each is 20–40 lines, and a file
apiece would have spread one visual system over eleven places. The *rules*
stayed separate as planned: `story.ts` holds `RULES[id](payload)` with no
import of a component, so "which slides does this user get" is tested without
a DOM (`story.test.ts`). `slides.tsx` maps id → element, and nothing else.

### 4.3 The slide engine

`src/components/wrapped/wrapped-story.tsx` (client):

- state: `index`, `paused`, per-slide elapsed;
- auto-advance ~6s, one `requestAnimationFrame` loop so the progress strip and
  the advance share a clock;
- advance: tap right third / `→` / `Space`; back: tap left third / `←`;
  pause: press-and-hold or the pause button; swipe via pointer events;
- `Escape` / Done → back where the user came from.

Accessibility:

- labelled `section` with `aria-roledescription="carousel"`; each slide a
  `group` labelled "3 of 11";
- **real controls, not only tap zones**: visible Previous / Next / Pause
  buttons, keyboard-reachable, `aria-label`led;
- each headline a real `<h2>`; every chart has a text equivalent in the DOM —
  the figure is never only in a graphic;
- `aria-live="polite"` announces the new slide's headline;
- auto-advance **stops** on keyboard focus inside the deck and can be turned
  off entirely — an unstoppable auto-advancing carousel is a WCAG 2.2.2
  failure. It also starts stopped under `prefers-reduced-motion: reduce`;
- **hover-pause dropped [impl].** The story fills the window, so on a desktop
  the pointer is over it nearly always and hover-pause would quietly mean
  "never advances". The Pause button, press-and-hold, keyboard-focus pause and
  the reduced-motion default are what satisfy 2.2.2; hover would only have
  broken the format for everyone who isn't using it;
- **focus is not moved on slide change [impl].** Auto-advance fires every six
  seconds, and moving focus on each one would yank it out from under anyone
  typing or tabbing elsewhere. The `aria-live="polite"` region announces the
  new slide instead, which is what the focus move was for.

### 4.4 Getting in

- **Insights header:** a quiet "2026 Wrapped" link for any year
  `eligibleYears()` returns.
- **Dashboard teaser:** 15 Dec – 31 Jan, one dismissible card linking to the
  story. Dismissal in `localStorage` — a per-device nudge, not a setting. The
  only part of the feature ever pushed at the user, and it is a card, not a
  modal.

### 4.5 i18n

Every string through `en.ts` / `nl.ts` under `wrapped.*`; dates and money
through the locale-bound formatters on `useI18n()`. `nl.ts` is typed against
`en.ts`, so a missed translation is a build error.

---

## 5. Tests

Vitest only picks up `src/**/*.test.ts` (`vitest.config.mts`), so pure logic
lives in `.ts` and the tests import it — the pattern `simple-story.test.ts`
already uses.

**Builder (`wrapped-build-db.test.ts`, real SQLite via `setupTestDb`):**

- **the reconciliation test**: headline totals, per-category totals and the
  month series equal what the Insights aggregates produce over the same range
  with no `accountId`/`budgetId`;
- reimbursements reduce category and merchant figures, never below 0;
- split parents excluded, children counted; `txCount` collapses children onto
  the parent, matching Insights;
- internal transfers excluded from both sides;
- pot spend floored per pot in the headline, **signed in the month series**
  (the §1.1 edge, asserted as the deliberate behaviour it is) **[rev]**;
- merchants group on `lower(trim(description))` and stay gross **[rev]**;
- shared accounts: a member's story sees the owner's rows, a stranger's
  doesn't;
- financial-year boundaries honoured for a non-1 start day;
- twelve months sum to the year **in the pot-free case** **[rev]**;
- insufficient data → `status: "insufficient"`.

**Snapshot (`wrapped-snapshot-db.test.ts`):**

- first call builds and writes; second serves it without rebuilding (asserted
  by mutating the stored payload and seeing the mutation come back);
- a changed fingerprint rebuilds — **including a change in the previous
  year's range**, a `type` flip and a within-year `date` move **[rev]**;
- a recurring plan's amount change rebuilds **[rev]**;
- a bumped `WRAPPED_PAYLOAD_VERSION` rebuilds; an expired TTL rebuilds; a
  fresh one doesn't;
- a stale `generated_at` does **not** overwrite a newer row (the conditional
  upsert) **[rev]**;
- `invalidateWrapped` deletes only the named users/years, and accepts several
  users **[rev]**.

**Pure (`story.test.ts`, `wrapped-math.test.ts`):**

- slide selection: no income → no savings slide; no previous year → no comparison;
  **a stat reset between the years → no comparison** **[rev]**;
- superlatives (biggest/smallest month, loudest weekday) including ties;
- count-up easing hits the exact final value.

---

## 6. Risks

| Risk | Mitigation |
|---|---|
| Wrapped and Insights disagree | Builder mirrors Insights' SQL semantics per aggregate (§3.1); a test asserts equality; the exceptions are enumerated in §1.1 rather than assumed away |
| Stale snapshot after a single-row re-categorisation | Bounded, one-directional, dated on-screen, one click to fix; argued against principle 1 in §2.3 |
| `effectiveExpenseAmount()` silently stops netting under an alias | Called out in §3.1; the reconciliation test would catch it |
| An aliased/forgotten `user_id` | The tenant tripwire throws on first run |
| Auto-advancing carousel is an a11y trap | Pause, stops on focus/hover, full keyboard path, text equivalents |
| First open slow on a big year | Two round trips in parallel — the stored row and the fingerprint's three batched aggregates — then a build only on a miss; snapshot makes it once-per-TTL; `app/wrapped/[year]/loading.tsx` holds the ink field while it runs **[impl]** |
| Payload drifts from its type | `payloadVersion` + a narrow typed reader; parse failure rebuilds once and reports, never loops |

---

## 7. Implementation order

1. Schema + migration `0044`; `TENANT_TABLES`; `test-db.ts` DDL **and**
   `TABLES`; the admin user-delete sweep.
2. `types.ts`, `fingerprint.ts`, `build.ts` + builder tests.
3. `snapshot.ts` + snapshot tests; `invalidateWrapped` at the five verified
   call sites.
4. `eligible.ts`, API routes.
5. `story.ts` + its tests.
6. Story engine, slides, `globals.css` keyframes, i18n strings.
7. Entry points (Insights link, dashboard teaser).
