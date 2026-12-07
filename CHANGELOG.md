# Changelog

## [1.67.0] — 2026-12-07

### Track D — impersonation handoff, sync P0 fixes, console CSV; offline-sync phase 2; self-hosted Umami

Three feature commits since v1.66.0 (`87fbed5`, `ff7dc31`, `54999a5`):

**Track D — impersonation handoff, sync P0 fixes, console CSV (`87fbed5`)**

- **Impersonation handoff** — one-time handoff token + `nkuku://` deep link
  from staff admin into the tenant app; tenant app shows a banner while a
  staff impersonation session is active.
- **Admin-web access-review CSV** — new export button for access reviews.
- **Staff onboarding runbook** documented.
- **Mobile `chicksCollected` P0 fix** — field now maps to the `/collect`
  endpoint correctly.

**Self-hosted Umami analytics (`ff7dc31`, D-6)**

- Self-hosted Umami deployed for the marketing site, live at
  `analytics.deeztechnology.solutions` — marketing routes only.

**Offline-sync hardening phase 2 (`54999a5`, D-2)**

- **Sync P0 fixes** — retry logic, non-2xx error bodies surfaced, sync
  queue survives logout.
- **Idempotent creates** — client-generated UUIDs across 9 API modules;
  safe retry of offline creates without duplicates.
- **Temp→server ID remap** — pending offline records re-linked to real
  server IDs after sync.
- **Offline record reads** — local reads of recently-synced records.
- **Sync status UI** in the mobile app.

- **Version** — mobile pubspec bumped to `1.67.0+172`.

## [1.66.0] — 2026-12-07

### Billing — payment provider go-live prep (Track B)

Track B of the billing roadmap — wires the Lenco/DPO payment providers
whose adapters shipped in P-4 but were unreachable in Docker and unsafe
for async push payments.

- **Compose env forwarding** — `LENCO_*`/`DPO_*` vars now forwarded in
  `docker-compose.yml` and `docker-compose.prod.yml`; adapters were
  silently in mock mode inside containers. `.env.example` gains the
  missing `*_BASE_URL` overrides.
- **Pending-status guard** — `processPaymentEvent` no longer flips
  trialing subscriptions to `past_due` or pages staff for async pending
  verification statuses (pay-offline, pending, processing, …); the
  PaymentEvent is still recorded for audit.
- **tx_ref on provider redirects** — hosted checkout redirect URLs
  (DPO BackURL/RedirectURL) now carry `tx_ref`, so callbacks land on
  `/billing/callback` with a verifiable reference.
- **Org currency in access payloads** — `/organizations/me/access` and
  `/billing/subscription` expose the org currency.
- **Web billing UX** — ZMW orgs get an MTN/Airtel/Zamtel mobile-money
  operator picker; checkouts without a `paymentLink` (Lenco push) show an
  approve-on-phone panel with a check-status action; plan/pass prices
  render in org currency.
- **Tests** — `payment-pending.test.ts` covers the pending guard
  (2 tests).

Providers remain in mock mode until real `LENCO_SECRET_KEY` /
`DPO_COMPANY_TOKEN` are set in `.env`; pilot transactions remain the
Track B-4 exit.

- **Version** — mobile pubspec bumped to `1.66.0+171`.

## [1.65.0] — 2026-12-06

### Free-cycle monetization — Phase 5: rollout

Phase 5 of `docs/designs/free-cycle-monetization.md` — activates
activation-anchored trials for new signups and closes out the program.

- **`ACTIVATION_TRIAL_ENABLED` flipped to `enabled_by_default=true`** on
  the dev database (shared-postgres/nkuku_db) — safe now that collect,
  the pending allowlist, pick enforcement, minimal-write tail, and the
  archive sweep are all live (v1.63.0/v1.64.0). Flag cache TTL ~60s.
  Rollback without redeploy: set `enabled_by_default=false` — in-flight
  untimed trials are unaffected either way since the cron already
  handles null `trialEndsAt`.
- **Design doc rollout-status section** — version map (v1.61.0–v1.64.0),
  prod flip SQL (`UPDATE feature_flags SET enabled_by_default=true WHERE
  key='ACTIVATION_TRIAL_ENABLED'`), flag-cache note, rollback path, and
  ops/analytics review points (`OrgLifecycleEvent` conversion sink,
  `remove_ads_addon` retirement timeline).
- **AGENTS.md flag note** updated to reflect the enabled state since
  v1.65.0.
- **No code changes** — documentation + flag-state rollout only.

This completes the free-cycle monetization program (v1.61.0–v1.65.0).

- **Version** — mobile pubspec bumped to `1.65.0+170`.

## [1.64.0] — 2026-12-06

### Free-cycle monetization — Phase 4: UX surfaces

Phase 4 of `docs/designs/free-cycle-monetization.md` — surfaces the
free-cycle lifecycle (pick, pending, minimal-write, archived, pass) to users
on web and mobile. No backend changes; consumes the Phase 3 gates.

- **New free-cycle web components** (`apps/web/src/components/free-cycle/`):
  `CollectFlockToggle` (mark-as-collected + un-collect), `PickFlockDialog` +
  pick button, `PendingFlockNotice`, `MinimalWriteBadge`, and
  `SetupArchiveBanner` (mounted beside `TrialBanner`).
- **OrgAccess lifecycle fields + API helpers** — `client.ts` `OrgAccess`
  gains `lifecycleState`/`freeCycle*`/`minimalWrite`/`setupWarnedAt`/
  `archivedAt`/`activePass`; new helpers `collectFlock`, `uncollectFlock`,
  `pickFreeCycleFlock`, `purchaseTierPass`, `getPassStatus`.
  `notifyIfPlanLimit` now dispatches `nkuku:org-gate` events for
  `PENDING_FLOCK`, `FLOCK_NOT_PICKED`, `MINIMAL_WRITE`, `ORG_ARCHIVED`,
  `SETUP_INCOMPLETE`, `PICK_LOCKED`, `UNCOLLECT_WINDOW_CLOSED`.
- **Org-gate 402 dialog** — `UpgradePromptProvider` gains a third dialog for
  org-gate 402s with a 7-day pass CTA (`/billing?pass=1`) on
  `MINIMAL_WRITE`/`FLOCK_NOT_PICKED`.
- **Flock pages** — detail header gains collect toggle, pick button,
  minimal-write badge, and pending notice; flock list page gains pick
  button.
- **Pricing & billing** — activation-anchored trial + Free Cycle copy;
  `free_cycle` hidden from plan grids; per-tier 7-day pass pricing line and
  Free Cycle card; `remove_ads_addon` retired from the UI; 7-day tier-pass
  purchase section (free_cycle/minimal_write only) with lifecycle banners
  and `?pass=1` deep-link scroll.
- **Mobile** — `OrgAccess` model gains all lifecycle fields +
  `isFreeCycle`/`isMinimalWrite`/`isArchived` getters; `collectFlock`/
  `uncollectFlock` service methods; flock-detail pending card with collect
  confirm, Free Cycle badge on picked flock, non-picked read-only banner
  with web deep-link, minimal-write banner, and record-entry FAB gating
  (welfare tabs stay writable; pending flock blocks all record entry);
  `FreeCycleBadge` on dashboard; locked screen mentions the 7-day pass;
  `upgrade_sheet` distinguishes org-gate 402s from plan limits. No mobile
  pick/purchase UI — web deep-links per spec.
- **Version** — mobile pubspec bumped to `1.64.0+169`.

## [1.63.0] — 2026-12-06

### Free-cycle monetization — Phase 3: gates & enforcement

Phase 3 of `docs/designs/free-cycle-monetization.md` — enforces the free-cycle
rules end to end: flock pick/collect lifecycle, write permissions, minimal-write
mode, ad policy, and setup-tier archival sweep. Includes a security-audit
hardening pass on the flock write gate.

- **Collect / uncollect endpoints** — flock-level collect lifecycle for
  `free_cycle` orgs: `POST /api/v1/broiler-flocks/:id/collect` and
  `DELETE /api/v1/broiler-flocks/:id/collect` (uncollect), with the picked
  flock counting as the single collected flock allowed on the free tier.
- **Pending-flock permission set** — free-cycle orgs get a restricted
  permission set while a flock pick is pending: only pick, view, and minimal
  write operations are allowed; mutating ops on non-picked flocks are denied.
- **Free-cycle pick enforcement** — `freeCyclePickCount` enforcement on flock
  creation, plus new `POST /api/v1/organizations/free-cycle-pick` to select
  which flock the free cycle applies to.
- **Minimal-write mode** — `free_cycle` orgs can record only essential
  operations (growth, feed, mortality essentials); non-essential writes are
  rejected with a clear upgrade prompt.
- **Ad-policy matrix** — new `resolveAdPolicy` resolves whether ads may be
  shown per org/tier (paid tiers ad-free, free-cycle per plan features).
- **Setup-tier default-deny + archive sweep** — orgs stuck in setup tier
  beyond the grace window default-deny write access; a daily sweep warns at
  90 days (`setupWarnedAt`) and archives at 180 days (`archivedAt`).
- **`lastActiveAt` tracking** — orgs now record last activity, feeding the
  archive sweep and pass-aware resolution.
- **Pass-aware tier resolution** — entitlement/pass-aware tier resolution
  extended through gates and permission checks so an active 7-day pass lifts
  restrictions without changing the org's plan.
- **Sale-payment gating** — recording a flock sale/payment is gated so
  sale proceeds only count once payment is confirmed.
- **Security hardening** — audit fixes on the flock write gate: tightened
  permission checks and edge-case handling (see `60ac1ad`).
- **Tests** — expanded integration coverage for free-cycle gates; suite green.
- **Version** — mobile pubspec bumped to `1.63.0+168`.

## [1.62.0] — 2026-12-06

### Free-cycle monetization — Phase 2: billing core

Phase 2 of `docs/designs/free-cycle-monetization.md` — monetizes the
post-trial free cycle with 7-day tier passes and ships the activation-anchored
trial shape behind a disabled-by-default flag. Also includes a security-audit
hardening pass.

- **7-day tier passes** — `POST /api/v1/billing/pass/purchase` and
  `GET /api/v1/billing/pass/status` for `free_cycle` orgs. Purchases create an
  invoice with `planCode='tier_pass_7d'` and `billingCycle='pass_7d'`, carry
  the pass as `Invoice.metadata`, and grant an `Entitlement` on payment.
  Refund/chargeback revokes the entitlement; a duplicate settlement for the
  same pass extends it rather than double-granting.
- **Pass-aware feature gating** — new
  `src/core/entitlements/entitlement.service.ts`; `feature-gate.ts` gains
  pass-aware `effectiveTierCode` / `effectiveTierLimits` /
  `effectivePlanFeatures`, and `requireFeature` + `checkDocumentLimit` now
  resolve through them so an active pass lifts limits without changing the
  org's plan.
- **Activation-anchored trial shape** — new trial lifecycle behind
  `ACTIVATION_TRIAL_ENABLED` (seeds DISABLED — enable only after the
  `/collect` endpoint and archive sweep ship).
- **Daily cron** — expired activated trials transition to `free_cycle`
  (10-week outer bound, default pick); termination on picked-flock
  completion/cancel/sale or outer-bound+4wk; `free_cycle` orgs are exempt
  from renewal invoicing.
- **`remove_ads_addon` retired** — `ADDON_RETIRED`; honored until
  `currentPeriodEnd` for existing subscribers.
- **Staff admin** — platform plan-price endpoint accepts the `pass_7d` cycle.
- **Tests** — +12 integration tests in `free-cycle-billing.test.ts`; 569
  green.
- **Version** — mobile pubspec bumped to `1.62.0+167`.

## [1.61.0] — 2026-12-02

### Free-cycle monetization — Phase 1: schema foundation

Phase 1 of `docs/designs/free-cycle-monetization.md` — post-trial monetization.
Schema/plumbing only; enforcement and billing logic land in later phases.

- **Schema** — new `Entitlement` and `OrgLifecycleEvent` models; `Invoice.metadata`
  (Json?); `BillingCycle` enum gains `pass_7d`; Organization gains six lifecycle
  columns (`firstFlockActivatedAt`, `freeCycleFlockId` FK → broiler_flocks
  SET NULL, `freeCyclePickCount`, `setupWarnedAt`, `archivedAt`, `lastActiveAt`)
  plus a `firstFlockActivatedAt` backfill.
- **Migration** — `20261202000001_free_cycle_monetization` (applied to dev and
  test DBs).
- **Billing plans** — `PlanCode` gains `free_cycle` (non-self-serve, 1 collected
  flock, 1 user, basic features); `pass_7d` billing cycle added across
  `plans.ts`, `plan-store.ts`, and `seed-plans.ts`, with pass prices derived
  per OQ-6 formula (ceil(monthly ÷ 4.33 × 1.25)) in ZMW/BWP/USD.
- **Compliance** — `organizations/lifecycle.service.ts` model registry now
  includes `entitlement` and `orgLifecycleEvent` so DPA export/purge covers
  them (security-audit fix).
- **Version** — mobile pubspec bumped to `1.61.0+166`.

## [1.60.1] — 2026-11-26

### Follow-up patch — v1.60.0 limitation items

- **API hardening** — per-IP rate limit (`PUBLIC_MEDIA_RATE_LIMIT`, default
  300/min) on the public catalogue media proxy; `disease-insights` mortality
  query capped at 200 events; `/mortality-events/summary` gains
  `diseaseBreakdown` (per-disease tagged-mortality counts).
- **Web** — vaccination record form gains a "Disease Prevented" picker;
  mortality analysis page shows a "By Disease" breakdown card.
- **Mobile** — vaccination event form disease dropdown; "Mortality by
  disease" card on the flock mortality tab; Drift offline cache
  (`CachedMortalityEvents`) gains `diseaseId`/`diseaseName` columns
  (schema v5); vaccination `toJson` emits explicit `diseaseId: null` so
  PATCH clears a previously-set disease link.
- **Admin-mobile** — susceptible-age fields get client-side numeric/range
  validation instead of silently coercing bad input.
- **Tests** — diseaseBreakdown coverage added; 555+ suite green.

## [1.60.0] — 2026-11-26

### Next-queue phases A–F — disease↔flock integration, media self-hosting, regional content

- **Phase A/B** — mobile release APK built and archived; `egm_lite_checklist.md`
  protocol artifact recorded the queue execution.
- **Phase C — media self-hosting** — new `apps/api/src/modules/media/` module:
  public catalogue-media proxy serving self-hosted images/videos, `SOURCE_TYPES`
  extended with `'media'` (web `SOURCE_TYPE_LABELS` updated), plus
  `src/scripts/upload-catalogue-media.ts` upload script and DB `imageUrl`
  backfill (data-only, no schema change).
- **Phase D — housekeeping** — `docker-compose.test.yml` bind mounts fixed to
  target the real WORKDIR `/workspace/apps/api` (previously `/app`, vestigial);
  admin JSON-clear UX in `admin-web` diseases tab and `admin-mobile` catalogue
  screen; alias-sunset prep: mobile now sends `X-App-Version` header (synced
  with pubspec version) for API-side deprecation tracking.
- **Phase E — regional content** — DB-only: `regional_notes` merged, 3 stub
  diseases deleted (no code change).
- **Phase F — disease↔flock integration** — three migrations
  (`20261201000001` disease_flock_links, `20261201000002`
  disease_risk_alert_unique_idx, `20261201000003` disease_fk_indexes);
  `disease_id` FKs added to mortality_events, vaccination_events,
  vaccination_schedule_items, alerts; `diseases.keywords` +
  `susceptible_age` fields; new disease-insights endpoint; `disease_risk`
  alert type with generation; `core/disease-matching.ts` matching service;
  web/mobile/admin UI surfaces (disease insights card, disease refs on
  mortality/vaccination forms, alerts); new `disease-links.test.ts`
  integration suite.
- **Tests** — `sale-payments.test.ts` reversalOf pagination fix and
  `disease-links.test.ts` flockId filter + timeout fixes included.
- **Version** — `pubspec.yaml` bumped to `1.60.0+164`.

## [1.59.0] — 2026-11-26

### Disease reference catalogue — source-cited, region-aware, media-ready

- **Data** — disease reference grew from 12 plain-text seed entries to
  **32 diseases** seeded across `diseases-{1,2,3}.ts`, each with curated
  authoritative sources (Merck Veterinary Manual, WOAH, FAO, university
  extension) and SADC / East-Africa regional notes.
- **Schema** — `Disease` model extended with `imageUrl`, `videoUrl`,
  `videoProvider`, and `sources` / `regionalNotes` / `evidence` JSONB
  columns. `organicTreatments` renamed to `supportiveTreatments` (TEXT);
  `incubation` and `mortalityRate` widened to TEXT.
  **Migrations:** `20261126000001` (RENAME COLUMN, data-preserving) and
  `20261126000002` (new columns / widened types). Deploy runs
  `migrate deploy` automatically on API boot.
- **API** — shared zod contracts in
  `src/modules/diseases/schemas.ts`: https-only media URLs (max 500),
  canonical YouTube-embed / Vimeo-player video URLs, `regionalNotes`
  keyed by ISO alpha-2 country code with mandatory `general` fallback,
  evidence enum validation. PATCH merge-validation applied on both
  tenant routes and the platform catalogue; all disease responses keep
  the deprecated `organicTreatments` alias for backwards compatibility.
  Platform catalogue gained `serialize` / `patchValidate` hooks.
- **Web** (`/diseases`) — disease cards now show image, embedded
  YouTube/Vimeo video, evidence badges, region-specific note with
  org-country auto-select plus manual override, source list, and a
  medical disclaimer.
- **Admin** — `admin-web` diseases tab and `admin-mobile` catalogue
  screen cover all new fields including JSON editors and explicit-null
  media clearing.
- **Mobile** — `Disease` model + `diseases_screen.dart` rewritten with
  `cached_network_image`, `youtube_player_flutter` embeds
  (`^9.1.1`), region override dropdown, evidence chips, and source
  list; generated macOS/Windows plugin registrants updated.
- **Docs** — `docs/MEDIA-STORAGE-OPTIONS.md` records the MinIO vs
  Garage vs SeaweedFS evaluation for future media hosting.
- **Tests** — full suite **541/541 green**; typechecks and security
  audit clean.
- **Version** — `pubspec.yaml` bumped to `1.59.0+163`.

## [1.58.1] — 2026-11-23

### Fix — mobile Projection Calculator double-counted feed variants

- **Bug** — `projections_screen.dart` issued a single unfiltered
  `POST /api/v1/projections/calculate` for the selected supplier. Feed
  stages exist in 25 kg and 50 kg variants, so the response summed BOTH
  bag-size variants of every feed stage — roughly doubling Total Expenses
  and corrupting Gross/Net Profit.
- **Fix** — the calculator now detects which feed-stage bag sizes the
  selected supplier actually uses (`unitSizeKg` 25 / 50) and fires one
  calculation per size with the `bagSize` parameter, matching web
  behaviour. Each size renders as its own scenario section with
  Total Expenses / Projected Revenue / Gross Profit / Net Profit KPI
  cards, bar chart, and grouped breakdown. Suppliers without a size
  split still receive a single unfiltered projection.
- **Version** — `pubspec.yaml` bumped to `1.58.1+162`.

## [1.58.0] — 2026-11-23

### Mobile — paged stat-card grids & grouped projection breakdown

- **New `StatCardPager` widget** (`lib/widgets/stat_card.dart`) —
  horizontally-paged 2×2 grid of `StatCard`s with a fixed card height and
  dot indicators, so dashboards keep a stable layout while card content
  scrolls page-by-page.
- **Sales dashboard** — the KPI card area is now a `StatCardPager`:
  12 cards across 3 pages including Total Costs, Total Profit, Profit
  less Outstanding, Cash Profit, Avg Costs/Bird, and Avg Profit/Bird.
  Tap-to-filter behaviour is preserved; the Margin card was removed to
  keep an even 2×2 page layout.
- **Per-flock Sales tab** (`flock_detail_screen.dart`) — same pager with
  10 cards (core KPIs plus all six profit metrics) across 3 pages.
- **Projection Calculator** — feed breakdown now groups feed stages by
  bag size ("50 kg bags", "25 kg bags", …), each with its own subtotal,
  and non-feed costs under "Other costs". `ProjectionBreakdown` parses
  `unitSizeKg`/`itemsRaw` from the API and exposes a `groupLabel`.
- **Version** — `pubspec.yaml` bumped to `1.58.0+161`.

## [1.57.1] — 2026-11-22

### Additions — avg costs per bird on sales profit fields

- **API** — `profitFields()` on sale-records endpoints now returns
  `avgCostsPerBird` (totalCosts ÷ birdsSold), alongside the existing
  `avgProfitPerBird`. Integration tests updated.
- **Web** — `SaleProfitFields` type extended; an "Avg Costs/Bird" stat card
  added to the global `/sales` page and the per-flock
  `broiler-flocks/[id]/sales` page.
- **Mobile** — Avg Costs/Bird stat on the sales dashboard screen.

## [1.57.0] — 2026-11-22

### Sales cost & profit KPIs — cost basis, profit, and cash-profit across API, web, mobile

- **API: cost & profit fields on sales endpoints** — `GET /sale-records/dashboard`
  and `GET /sale-records/summary` now return `totalCosts`, `totalProfit`
  (accrual), `profitLessOutstanding`, `cashProfit`, and `avgProfitPerBird`.
  New `computeCostTotals()` sums non-income/non-projection `FinancialRecord`s
  for the flocks behind the filtered sales (or an explicit `flockId`), with a
  chick-price × count fallback plus `FlockOverheadAllocation` sums; it is
  period-aware via `fromDate`/`toDate`. `profitFields()` derives the profit
  metrics from those totals.
- **Tests** — 3 new integration tests covering the summary fields, dashboard
  fields, and date-filter behaviour (442 integration + 96 unit tests green).
- **Web** — `SaleProfitFields` type added; the global `/sales` page and the
  per-flock `broiler-flocks/[id]/sales` page each gained 5 profit cards
  (costs, profit, profit less outstanding, cash profit, avg profit/bird).
- **Mobile** — `sales_dashboard_screen.dart` gained Total Costs, Total Profit,
  Profit less Outstanding, Cash Profit, Avg Profit/Bird, and Margin stat
  cards.

## [1.56.1] — 2026-11-22

### Fixes — feed stock counts & sales outstanding totals

- **Feed "In stock" now counts physical bags** — per-(flock, stage) stock is
  computed from `FeedBag` rows not marked `finished`, so the projection
  table shows real bag counts (e.g. 1×50kg instead of the kg-math mix of
  2@50kg + 4@25kg). Added `bagsToPurchase` (procurement deficit) to the
  feed-projection API; web `feed-projection-table` gained a "To buy"
  column; mobile models/UI updated to match. `FeedRecord` consumption no
  longer inflates purchased-bag counts — `consumedKg` is reported
  separately. Flock-card mini-projection uses the same semantics.
- **Sales outstanding totals** — `paymentBreakdown` now returns
  `outstandingAmount` (unpaid remainder = max(0, total − paid)) alongside
  `totalAmount`; web and mobile sales dashboards show the outstanding
  remainder for pending/partial buckets and the full total for paid.
  Also in this batch: payment status is now derived at read time (the
  persisted column could go stale vs `amountPaidZmw`), the global sales
  page maps `outstanding` → pending/partial correctly, and a
  `fieldReference` filter bug was fixed (Prisma `fieldReference`
  preview feature enabled client-side only — no migration).

## [1.56.0] — 2026-11-17

### P7 — platform console hardening & docs

- **Denied-call alerting** — every HTTP 403 on `/api/v1/platform/*` is
  counted per client IP in a 5-minute Redis window; at
  `PLATFORM_DENIED_ALERT_THRESHOLD` (default 20) a priority-4 ntfy alert
  fires to `platform-ops`. Best-effort, never breaks requests.
- **Staff-access review export** — `GET /api/v1/platform/staff/access-review.csv`
  (`audit.read`) returns a CSV snapshot of all StaffUsers with role,
  active status, TOTP enrolment, last login, live session count and
  unused recovery codes — for the quarterly access-certification review.
  The export itself is audit-logged (`staff.access_review_export`).
- **`docs/PLATFORM_CONSOLE.md`** — full staff-console operations doc:
  role/permission matrix, auth flow, env vars, runbooks (invite,
  offboard, break-glass TOTP reset, IP allowlist, secret rotation,
  quarterly review, denied-call alerts), audit-trail description, and an
  OWASP ASVS L2 pen-test checklist.
- **Admin-mobile release signing** — `android/key.properties` + release
  keystore support mirroring the tenant app; release builds now fail
  without a keystore instead of silently using the debug key.
- Fixed a pre-existing `tsc` error in
  `src/db/seeds/reseed-lighting-schedules.ts` that was breaking Docker
  builds.
- Docs: `ADMIN_GUIDE.md` platform-console section; `AGENTS.md`
  platform-console notes.

## [1.55.0] — 2026-11-16

### P6 — admin-mobile staff console (Wave 2, P4+P5 parity)

- New **Manage** tab (5th nav destination) hosting the P4/P5 surfaces,
  each gated by staff permissions client-side (API still enforces):
  - **Catalogue** — all five global reference-data entities (diseases,
    breeds, vaccination schedules with item lists, performance targets,
    supplier-category templates) with search, create/edit forms and
    delete. CSV import/export stays web-only.
  - **Plans & Pricing** — tier list with limits/features/price chips,
    full editor (metadata, limits, feature checkboxes incl. preserving
    unlisted keys, self-serve/active/trial toggles, per-currency price
    matrix PUT).
  - **Announcements** — list with severity/audience/window/dismissal
    info, composer (severity, audience all/plans/orgs with plan chips
    and org-id entry, link, schedule window, dismissible).
  - **Feature Flags** — default toggle, expandable tri-state plan
    overrides (inherit/on/off) and org overrides, create/delete.
  - **Analytics** — date-range KPIs (MRR, signups, WAU/MAU, net MRR
    movement), fl_chart MRR-by-plan area, signups/activations bars,
    WAU/MAU lines, subscription funnel + country split, retention
    cohort grid, CSV export (copied to clipboard).
- **Re-auth on mobile** — `ensureReauth()` helper + dialog (password
  or TOTP) wrapping every dangerous write, matching the web console's
  `withReauth`; fresh login counts as re-auth (`markReauth`), server
  `reauthAt` claim decoded from the access token for freshness.
- Role→permission map mirrors PLAN-super-admin-console §3 for the
  Wave 2 permissions.

### P6 — admin-mobile staff console (Wave 1, new package `apps/admin-mobile`)

- New Flutter app `solutions.deeztechnology.nkuku_admin` — the staff
  console companion to admin-web:
  - **Staff auth** — password login → TOTP verify or first-time enrollment
    (secret + recovery-code display), persisted access/refresh tokens,
    401→refresh→retry interceptor, logout.
  - **Overview** — growth KPIs (MRR, sub funnel, signups, WAU/MAU, dunning)
    + platform health RAG strip.
  - **Tenants** — search + plan/suspension list → org dossier (members,
    plan, subscription, flock + support summary).
  - **Support** — inbox (status chips, awaiting-reply badge) → thread with
    public reply / internal note + lifecycle status actions.
  - **Ops** — cron freshness board, active impersonation sessions
    (end-session action), comms log.
  - Global bottom SafeArea; `INTERNET` permission in main manifest; CI job
    (analyze + test).
- Impersonation *start* and re-auth-gated mutations stay web-only for
  Wave 1 — the minted tenant token has no consumer inside this app.
- Artifact: `nkuku-releases/admin-v1.0.0/nkuku-admin-v1.0.0.apk` (48 MB,
  SHA256SUMS alongside).

### Husbandry guidance corrections (R-1 audit vs Ross 2025 / UGA extension)

- **Grow-out RH band widened** 50–60% → **50–70%** (Ross 2025 acceptable
  grow-out band; below 50% risks dust/dehydration, above 70% wet litter).
- **Brooding light** now holds 23L/1D through **day 4** (was day 3), then
  steps down days 5–7 landing on 19L/5D — matching "23h for the first days,
  gradually reaching 4–6h darkness by day 7".
- **Generic fallback week-1 temp** 32°C → **33°C** (middle of the UGA
  32–35°C extension range; spot-brooding edge stays +2°C).
- **Placement water temperature** guidance added to brooding notes
  (18–21°C per Ross 2025).
- Prod schedules regenerated for all organizations via
  `src/db/seeds/reseed-lighting-schedules.ts` (idempotent — deleteMany +
  regenerate on name-keyed upserts).

## [1.54.1] — 2026-11-14

### Mobile bug fixes + sales figure drill-downs

- **Android navigation overlap (B-1):** global `SafeArea(top: false)` wrapper
  in `MaterialApp.builder` — every screen now clears the gesture/3-button nav
  bar instead of drawing content under it.
- **Weight-vs-target chart (B-2):** the mobile `PerformanceTarget` model was
  parsing `targetWeightG`/`feedConversionRatio` but the API returns
  `targetWeight`/`targetFcr`, so the target series was always empty. Model now
  accepts both key sets, and both charts (mobile + web) draw the target as a
  continuous 0–56 day curve instead of dots only at weigh-in ages.
- **FCR dash (B-3):** `/growth-records/analysis` now estimates FCR from the
  breed target weight when no weigh-in exists (`fcrEstimated: true`, shown as
  `1.72 (est)`), and returns `fcrHint` (`no_feed` / `no_weight`) so the UI can
  say *why* it's blank instead of a bare dash. Applied on web + mobile.
- **Clickable figure cards (F-1):** `paymentStatus` filter now accepts a
  comma-separated list (`pending,partial` = "Outstanding"). Web: flock
  Total Cost/Total Revenue/Sales & Outstanding rows link to the financial and
  filtered sales views; sales-page KPI cards (Revenue/Paid/Outstanding)
  toggle the filter; filter bar gained an "Outstanding" option; the sales
  list honours `?paymentStatus=` deep links. Mobile: flock "Sales &
  Outstanding" rows and sales-dashboard KPI cards are tappable;
  `SalesDashboardScreen` accepts initial flock/status presets; filter sheet
  gained an "Outstanding" chip.

## [1.54.0] — 2026-11-15

### P5 — Growth & finance analytics (admin console)

**`platform_daily_stats` materialised rollups** via a new `platform_analytics`
cron (00:30, 90-day rolling backfill in the `cronJobs` registry — manual run
through `POST /platform/ops/cron/platform_analytics/run`, freshness tracked by
the health panel):

- Signups, first-flock **activations**, WAU/MAU (tenant audit activity,
  impersonated actions excluded)
- **MRR by plan** — paid-invoice coverage normalized to monthly ZMW, plus a
  live-sub fallback for fresh upgrades; **new / expansion / churned MRR**
- **Dunning touches + failed-payment recoveries**; active-org **country split**;
  live **subscription funnel** (trialing/active/past_due/suspended/cancelled +
  ever-paid orgs)
- Demo orgs and staff excluded everywhere

**Endpoints** (`analytics.read`, staff): `GET /platform/analytics/overview`,
`/cohorts`, `/export.csv` — cohorts compute live (signup-month × months-active
retention from audit activity).

**Console `/analytics`** under a new Insights nav section: KPI cards, MRR-by-
plan stacked area, signups/activations bars, WAU/MAU lines, funnel + country
split, cohort heat-map, date range + CSV export.

_No mobile changes — v1.53.2+158 remains the current app build._

## [1.53.2] — 2026-11-14

### Feed-bag consumption: daily spread + owner/manager bag override

**Daily spread on finish:** a finished bag's consumption is now spread evenly
across its opened→finished days — one linked feed record per calendar day —
instead of a single spike on the finish date. Daily, per-chick, and overall
consumption analytics now reflect when the feed was actually eaten. Partial
`kgFed` spreads the same way; row notes mark `day N/M`.

**New `PATCH /api/v1/feed-bags/:id` (owner+manager):**
- Direct status correction: sealed / open / finished.
- Editable `openedAt` / `finishedAt`; changing either on a finished bag
  resyncs the linked records' dates and span while preserving total kg.
- Leaving `finished` asks each time what to do with the linked auto-records:
  `removeFeedRecords` deletes them, omitted keeps them as consumption.
- `kgFed` stays capped at bag size (`KG_EXCEEDS_BAG`); a bag re-finished
  after record deletion resets to bag size unless kg is re-entered.

**UI:** pencil on every bag row → edit dialog (status, dates, kg fed,
delete-records prompt); pencil on feed records → correction dialog
(date/kg/notes). Mobile mirrors both via `patchFeedBag`; `FeedBag` carries
`feedRecordCount`. Feed-record responses now include `feedBag.id` so
auto-sourced rows stay distinguishable per bag.

## [1.53.1] — 2026-11-14

### Audited chick additions — fixes initial/current count drift

**Bug fix:** editing "Initial Bird Count" updated `initialCount` but never
`currentCount` (mortality only decrements `currentCount`), so the two drifted —
e.g. Flock A October showed `279 of 295`. Raw count fields are removed from
`PATCH /broiler-flocks/:id`; all count changes now flow through audited
additions on web and mobile.

**New `FlockChickAddition` ledger + endpoints:**
- `GET/POST/DELETE /api/v1/broiler-flocks/:id/chick-additions` — every addition
  records count, date, reason, notes, and creator; POST bumps both
  `initialCount` and `currentCount`, DELETE reverses both.
- Reasons: `hatchery_extra` (free — no cost), `purchase` (editable unit price →
  `chick_purchase` financial record + auto-posted journal Dr 1030 / Cr 1010),
  `correction` (the only reason allowed to go negative).
- Underflow guards are atomic `updateMany` conditions inside the transaction;
  DELETE commits counts before unwinding the journal so failures can't strand
  a finrec-less addition.
- Chick-cost display now sums `chick_purchase` financial records instead of
  `price × initialCount`, so free extras no longer inflate cost.

**Production repair:** Flock A October corrected to 280 ordered + 5 hatchery
extras + 11 purchased @ K17.50 (K192.50) = **296 received, 295 current** after
1 mortality. Script: `apps/api/src/db/seeds/repair-flock-a-october-additions.ts`.

## [1.53.0] — 2026-11-12

### P4 — Five-tier subscriptions, trial lock, feature flags, announcements, catalogue

**DB-driven plans (replaces hardcoded `PLANS` map):**
- New `Plan` + `PlanPrice` models; runtime reads via cached plan-store with the
  `PLANS` const as seed authority and fallback.
- Five tiers: **trial** (14-day, Business-level) → **basic** (K150/mo, 12
  flocks/1 user, core + basic financials) → **grower** (K250) → **business**
  (K800) → **enterprise** (custom). `free` retired (`PLAN_CODE_ALIASES`
  free→basic); `api_access` moved business→enterprise.
- `Subscription.priceOverride` — flat invoice amount for grandfathered/custom
  deals; legacy free orgs migrated to basic @ 0; Nkuku Demo Farm comped to
  business via TenantOverride.

**Trial + read-only lock:**
- New signups get a 14-day trial subscription; expiry flows through the
  existing dunning sweep.
- Suspended orgs: mutations return `402 SUBSCRIPTION_REQUIRED` (GETs,
  billing/support/auth/announcements exempt; staff impersonation exempt).
- `GET /api/v1/organizations/me/access` → state/plan/trial-days-left.

**Feature flags:** `FeatureFlag` model, org > plan > default precedence;
`GET /api/v1/me/flags` + platform CRUD under `flags.write`.

**Announcements:** audience targeting (all/plans/orgs) + scheduling +
per-user dismissal; tenant `GET /api/v1/announcements/active` + dismiss;
platform CRUD. Web banner + mobile card wired on both apps.

**Catalogue lockdown:** global reference data (diseases, breeds, performance
targets, vaccination schedules, supplier category templates) writes now
require staff (`catalogue.write`); platform `/platform/catalogue/:entity` CRUD.

**Admin console:** `/plans` editor (limits, features, 3×3 price matrix),
`/flags` tri-state overrides, `/announcements` scheduling/audience,
`/catalogue` five-tab editor.

**Web + mobile:** announcement banners, trial badge/countdown, locked-org
shell, updated pricing surfaces for the new tier model.

### Hatch-day counting convention (Day 0 vs Day 1)
- New org setting `hatch_day_convention`: `day1` (default — hatch day labels
  as Day 1, preserving existing display) or `day0` (raw elapsed days).
- Applied across flock calendar, schedules, dashboards and labels on
  web + mobile; display-only, internal logic unchanged.
- Editable under Settings → Flock defaults.

### Fixes
- CORS now advertises PUT/PATCH/DELETE — unblocked the admin console's P4
  editors (plans/flags/announcements/catalogue) cross-origin.

## [1.52.0] — 2026-11-11

### Feed bag lifecycle + multi-supplier procurement

**FeedBag lifecycle (`/api/v1/feed-bags`):**
- New `FeedBag` model with statuses `sealed` → `open` → `finished`, materialized
  from `FeedPurchase` records.
- Endpoints for list, create, open, consume, finish, and delete with status
  transition validation.
- Loose `feed_records` are reconciled against finished bags; `looseRecord`
  attribution is preserved where no bag exists.

**Multi-supplier procurement:**
- `FeedPurchase.fulfillsFeedType` lets a purchase explicitly fulfill one feed
  type independent of supplier configuration, fixing projection attribution when
  the same type is bought from different suppliers.
- `FeedBag` creation resolves the target type from `fulfillsFeedType` (or
  supplier fallback) and the chosen bag size.

**Web + mobile UI:**
- Supplier/type pickers on both platforms use the new `fulfillsFeedType` flow.
- Flock Feed tab and `/feed` page show a dedicated **loose records** section.
- Bag stock card displays sealed / open / finished counts and available feed
  per type.

**Security + data hardening:**
- Transactional bag removal reverts feed records and journal impact atomically.
- `DELETE /api/v1/feed-bags/:id` guard prevents removing consumed bags except
  by the owner.
- Atomic backfill converted 83 bags and 18 loose records without orphaning
  purchases or journals.

**Fixed:**
- `JournalSourceType.feed_purchase` repair: 8 missing journal entries posted for
  historical feed purchases that were not auto-journaled.

## [1.51.1] — 2026-11-11

### Domain revert — zeendeefood.solutions → deeztechnology.solutions

- All app references reverted to `deeztechnology.solutions`: app host `nkuku.deeztechnology.solutions`, staff console `admin.nkuku.deeztechnology.solutions`, push server `ntfy.deeztechnology.solutions`, and all `@deeztechnology.solutions` email identities (staff login `admin@deeztechnology.solutions`, demo owner + SMTP sender `nkuku@deeztechnology.solutions`).
- New nginx vhosts (conf.d, non-ISPConfig) + LE certs for all three hosts; GoDaddy A records created for `admin.nkuku` and `ntfy`.
- `zeendeefood` vhosts left serving (no redirect) so deployed mobile builds keep working; `CORS_ORIGINS` allows both domains during transition. `SMTP_HOST` remains `mailguy.zeendeefood.solutions` (the mail server's TLS identity; mailbox verified to share credentials).

## [1.51.0] — 2026-11-11

### P3 — support, comms & operations console

**Support tickets (tenant web + mobile):**
- Tenant "Contact support" create/list/reply/close; app version (`1.51.0+153`)
  and device info captured on every ticket; per-user rate limits; internal
  staff notes hidden from tenants.
- Admin console `/support` inbox: filters/search/assignment/status, thread view,
  staff replies + internal notes, and impersonate-from-ticket.

**Comms log:**
- All outbound email routed through a comms-logging `deliver()` service.
- Admin `/comms` viewer with channel/status/org/date filters, error inspection,
  and resend-with-verbatim-body (reauth-gated).

**Health & ops:**
- `GET /platform/health` aggregates DB/Redis/MinIO/ClamAV/disk/uptime/
  cron-freshness/DB-size/backup-marker into a RAG status.
- Admin `/health` dashboard with auto-refresh, cron "run now", and
  maintenance-mode toggle (both reauth-gated).

**Cron registry & platform flags:**
- `CronRun` tracking for `scheduled_reports`, `daily_recalc`, `billing_daily`,
  and `tenant_purge` via the cron registry.
- Maintenance mode platform flag returns `503 MAINTENANCE_MODE` on tenant routes
  (auth and staff paths are unaffected); tenant web `/maintenance` page and
  mobile maintenance screen; 10 s cache invalidated on write.
- Staff alerts via ntfy topic `platform-ops` for new P1 tickets, cron failures,
  red health, and payment-verification failures (consumed by admin-mobile in P6).

**Database:**
- New tables: `support_tickets`, `ticket_messages`, `comms_log`, `cron_runs`,
  `platform_flags` (migration `20261112000000_p3_support_comms`).

**Fixed:**
- admin-web audit tables now render the nested `actor` object returned by the
  API instead of treating it as a string (previously crashed with React #31,
  `68663ca`).

**Verification:**
- 465/465 isolated tests, clean typecheck, all builds green.

## [1.50.0] — 2026-11-10

### Platform staff console — tenant operations (P2 of PLAN-super-admin-console)

**New app: `apps/admin-web`** — standalone Next.js console for
`admin.nkuku.zeendeefood.solutions` (staff JWT + TOTP + reauth modal +
permission-filtered nav): dashboard, tenant search/list/detail, staff
management, platform audit viewer. Production service on `127.0.0.1:30030`
in `docker-compose.prod.yml`; ISPConfig directives in
`infra/ispconfig/nginx-directives-admin.conf`.

**Tenant ops API (`/api/v1/platform`, all requireStaff + IP allowlist;
mutations also require re-auth):**
- `GET /tenants` + `GET /tenants/:id` — search/filter/sort/paginate,
  members, usage vs limits, subs, invoices, dual audit feeds.
- `POST /tenants/:id/override` — `TenantOverride` rows (plan comp, limit
  lifts, expiry); `getEffectivePlanCode`/`getEffectivePlanLimits` consult
  the newest active override before the subscription.
- `POST /tenants/:id/suspend|reactivate` — suspended orgs 423
  `ORG_SUSPENDED` on every route except `GET /api/v1/billing/*` and
  `/api/v1/auth/*` (so the tenant can still pay up); finance role only.
- Support ops — reset-password (emails link + revokes sessions),
  force-logout, resend-verification, change-owner.
  `User.tokensValidAfter` gives a global sign-out marker enforced on both
  access and refresh paths (`<=` comparison so a same-second login can't
  outlive revocation).
- `POST /tenants/:id/delete` — typed-name confirm (`422 CONFIRM_MISMATCH`),
  reuses the 30-day soft-delete/purge path.
- **Impersonation** — `POST /tenants/:id/impersonate` (reason required,
  platform audit written before mint) issues a 30-min non-refreshable
  tenant JWT with an `impersonation` claim; `POST /impersonation/:id/end`
  and `GET /impersonation` manage sessions. Denylist enforced via
  `denyImpersonation` (403) on credential changes, billing writes, org/
  member deletes, journal post/reverse, user create/patch/delete, nested
  impersonation. Tenant `AuditLog` rows record `impersonatedByStaffId` so
  farmers can see support actions in their own audit log.
- `GET /audit-events` — paginated platform audit feed for the console.

**Tenant-side UX:**
- `POST /api/v1/auth/impersonation-session` exchanges the staff-minted
  Bearer JWT for the web app's HttpOnly cookie (clears refresh cookie —
  a leftover real session must not silently re-auth mid-impersonation).
- Web `/impersonate?token=` handoff page + persistent countdown banner
  with end-session; web + mobile route 423 `ORG_SUSPENDED` to dedicated
  suspended screens carrying the staff-set message.
- Fixed: `/auth/me` and the impersonation-session response no longer
  include `passwordHash`.

**CORS:** `admin.nkuku.zeendeefood.solutions` added to `CORS_ORIGINS`.

### Tests
- 24 new integration tests (`platform-tenants.test.ts`) + shared staff
  helpers; full suite 437/437 on the isolated stack.

## [1.49.0] — 2026-11-09

### Platform staff console — foundation (P1 of PLAN-super-admin-console)
- **Staff identity is separate from tenant users**: `staff_users`,
  `staff_sessions`, `staff_recovery_codes`, `platform_audit_events`
  (append-only via CREATE RULE), `impersonation_sessions` tables.
- Staff roles per approved matrix: `super_admin`, `support`, `finance`,
  `content_editor`, `marketing`, `auditor` — explicit permission strings
  checked by `requireStaff`/`requirePermission`.
- `/api/v1/platform` auth: login → **mandatory TOTP enrolment** (otplib,
  10 hashed recovery codes) → 15-min access + 30-day refresh sessions;
  `POST /auth/reauth` required within 5 min for dangerous permissions.
- IP allowlist hook on all `/api/v1/platform/*` (`PLATFORM_ALLOWED_CIDRS`);
  approved escape hatch — `PLATFORM_ALLOWLIST_BYPASS_TOTP=true` lets a
  super_admin pass from any IP and logs `security.allowlist_bypass` to the
  immutable platform audit log.
- Staff management (`staff.manage` + re-auth): list, invite (emails
  bootstrap link), disable, change role, reset TOTP. Guards: can't disable
  yourself, can't disable the last super_admin, TOTP reset for a
  super_admin requires a different super_admin.
- Bootstrap: first boot with empty staff table creates
  `PLATFORM_SUPER_ADMIN_EMAIL` (admin@zeendeefood.solutions) and logs a
  one-time password to stderr.
- Legacy `/api/v1/admin/*` keeps working one release: super_admin staff
  JWTs are accepted there via a shim; `isPlatformAdmin` flag path remains
  until the console ships (P2).

### Tests & data hygiene (P0)
- Integration suite now runs against `docker-compose.test.yml`
  (dedicated postgres `nkuku_test` + redis + minio + api:3002) with a
  globalSetup guard that refuses non-test targets. Production purge
  applied separately (786 test orgs / 869 test users removed).

## [1.48.0] — 2026-11-09

### Sale payment history + Accounts Receivable
- **Payment history per sale** (`sale_payments`): amount, date, method
  (cash / Airtel / MTN / Zamtel mobile money / bank transfer / other),
  reference, note. "Record payment" on the sale detail (web drawer + mobile
  sheet); owner-only delete. Existing paid amounts backfilled as one
  "Opening balance" entry per sale.
- "Amount paid" stays editable for **owners only** as a correction — each
  change is logged as a signed `adjustment` entry.
- API: `GET/POST /sale-records/:id/payments`, `DELETE …/payments/:paymentId`
  (`PAYMENT_EXCEEDS_DUE`, `PAYMENT_EDIT_OWNER_ONLY`); sale responses gain
  `remainingDueZmw`, `paidPct`, `paymentsCount`.
- **Ledger:** sales now post Dr Cash 1010 (paid) + Dr Accounts Receivable 1020
  (unpaid) / Cr Bird Sales 4010 at creation; each payment posts Dr 1010 /
  Cr 1020; adjustments and deletions reverse correctly. Previously sales were
  only journaled by the one-off migration script and always as full Cash.
- One-time correction (`correct-sales-receivables.ts`) applied to production:
  125 sales re-posted with the Cash/AR split, 118 old entries reversed;
  trial balance balanced, 1020 = ZMW 13,830.00 = sum of remaining dues.
- Zero-value sales (free birds) are not journaled.

### Revenue / outstanding visibility (web + mobile)
- Home dashboard: **Revenue** and **Outstanding** KPI tiles (`kpis.totalCollected`,
  `kpis.totalOutstanding`).
- Flock list cards: "Revenue ZMW x · Outstanding ZMW y" + collected-vs-outstanding bar.
- Sale tiles everywhere: "Paid ZMW x · Due ZMW y" with the % inside the bar.

### Fixed
- Mobile flock Sales tab lost its active filter after editing/deleting a sale or
  pull-to-refresh (list showed everything while the filter badge stayed on).

### Ops note
- `JournalSourceType` gained `sale` / `sale_payment`. `ALTER TYPE … ADD VALUE`
  needs the type owner, so on fresh DBs apply `infra/sql/add-sale-source-types.sql`
  as a superuser before `prisma migrate deploy`.

## [1.47.0] — 2026-11-08

### Vaccination schedule — single source of truth (web + mobile)
- **Root cause fixed:** four surfaces resolved "the" schedule differently
  (schedule tab/tasks → Ross 308 Zambia; calendar/print/mobile calendar →
  Ross 308 Comprehensive; web tab → static guide doc; mobile schedules screen
  starred Standard Broiler). All now go through one resolver:
  **flock choice → org default → breed default** (Ross 308 → Zambia schedule).
- **Per-flock schedule picker** on the flock form (web + mobile), "Auto" by
  default; the first explicit choice is remembered as the org default.
- **Settings → Flock Defaults** (owner): default vaccination schedule +
  ambient temperature (°C, default 25) — web and mobile.
- Web flock Vaccination tab now shows the resolved schedule table
  (Day / Vaccine / Type / Route / Status) instead of only a doc link.
- **Day 1 = day-old** display convention everywhere (schedules, calendar,
  tasks); storage stays 0-based.
- Calendar pre/post-vaccination guidance (vitamins ±24h, chlorination off
  48h before, skim-milk stabiliser) is now derived from the resolved schedule
  instead of hardcoded Day 10/14/18/21 text.

### Water requirement (Aviagen Ross 308 Handbook)
- Daily flock water shown as a range on calendar/print/tasks:
  min = feed kg × 1.6 × birds (21 °C); max = feed kg × 1.8 × birds ×
  (1 + 6.5 % per °C above 21 °C at the org's ambient temperature).
- Drinking-water vaccine days show the mixing volume: 2-hour share of the
  daily range, plus the field rule (day × birds ÷ 1000 L) as a cross-check.
- Schema: `broiler_flocks.vaccination_schedule_id`,
  `organizations.default_vaccination_schedule_id`, `organizations.ambient_temp_c`
  (migration `20261023000000_flock_vaccination_schedule`, additive).

## [1.46.2] — 2026-11-08

### Play Store packaging
- **applicationId corrected** to `com.deeztechnologysolutions.nkuku`
  (mirrors `deeztechnology.solutions`; fixes the "techology" typo from
  1.46.1). `namespace` and `MainActivity` moved to match.
- Version `1.46.2+148` → AAB stamps `versionCode=148`.
- **Final package identity for Play Console:** `com.deeztechnologysolutions.nkuku`
  — immutable after first upload. Discard all earlier AABs.

## [1.46.1] — 2026-11-08

### Play Store packaging
- **applicationId changed** to `com.deeztechologysolutions.nkuku` (from
  `com.nkuku.nkuku_mobile`) — done now because the ID is immutable after the
  first Play Console upload. `namespace` and `MainActivity` moved to match.
- Version bumped to `1.46.1+147` → AAB stamps `versionCode=147`.

## [1.46.0] — 2026-11-08

### Play Store packaging
- **Android versionCode discipline** — pubspec now carries a `+146` build
  number so the AAB stamps `versionCode=146`, `versionName=1.46.0` (Play
  requires strictly increasing codes on every upload; previously every build
  defaulted to code 1). Increment the suffix on every future release.
- **Launcher label** — `android:label` changed from `nkuku_mobile` to
  **Nkuku Companion** (the name shown under the installed app icon).
- First signed release AAB produced:
  `build/app/outputs/bundle/release/app-release.aab` — package
  `com.nkuku.nkuku_mobile`, minSdk 24, targetSdk 36.

## [1.46.0-alpha] — 2026-10-30

### Mobile: flock lifecycle parity with web
- **Complete Flock** — flock detail now exposes the web's `POST /:id/complete`
  flow: a green "Complete Flock" button on the overview plus an app-bar menu
  action (owner/manager, active flocks only). Confirmation dialog warns about
  outstanding payments before completing; the API's warning message is shown
  after completion.
- **Owner status transitions** — "Change status" bottom sheet (owner only)
  offers Active / Sold / Completed / Cancelled via PATCH, matching the web
  status dropdown. `soldDate` is surfaced on the overview.
- **Completed-flock lock UX** — non-owners on a completed flock lose the
  add-record FAB and get a persistent lock banner ("records are read-only —
  the owner can still edit"), matching the web's lock icons on tabs. Sale
  payment edits stay available (the API only locks sale POST and birdCount
  changes).
- **Sales & Outstanding card** — the overview now shows Revenue collected,
  Outstanding payments, Profit less outstanding, Avg sale price/bird, and
  Unrealised profit using the computed fields already returned by
  `GET /broiler-flocks/:id` (previously dropped by the mobile model).
- **Status badge** — the overview shows the web-style Pending / Active /
  Completed / Sold / Cancelled chip instead of raw text.
- **Edit flock from detail** — app-bar menu item opens the existing flock
  edit form (previously only reachable from the flocks list popup menu).
- Sales tab: adds Paid and Outstanding stat cards (web shows 4; mobile
  showed 2), a payment-progress bar on each sale tile, and taps now open the
  SaleDetailSheet (payment breakdown + attachments + edit/delete) instead of
  jumping straight into the edit form — matching the web's detail drawer.

## [1.45.5-alpha] — 2026-10-29

### Mobile: grouped feed projection + web hardening
- Mobile Feed tab now renders the `types[]` grouped view like web: one card
  per feed type with a coverage progress bar (%, color by status), per-size
  "Req / Bought / Left" lines, "Spent · To go" money line, and the
  over-purchased badge. Falls back to the old stage table if `types` is
  absent (older API).
- Mobile feed purchase form: Bag Size becomes a dropdown of the selected
  stage's sibling sizes (same normalized type) with an "Other…" free entry;
  picking a size fills its list price.
- Web totals row: Status cell now shows the same money format as the type
  rows — an overall coverage bar (purchasedKg/requiredKg %) with
  "Spent ZMW x · To go ZMW y" underneath, replacing the "n / m kg secured" text.
- Web defensive guards: `feedProjection.types` is now accessed with optional
  chaining on the flock Feed tab, /feed page and purchase dialog — a stale
  cached projection response (pre-`types` field) no longer crashes the tab.
- Docs index: `/docs` no longer 404s — catch-all made optional (`[[...path]]`)
  with an index page listing the published markdown docs. Fixes the
  `/docs?_rsc` prefetch error seen in browser consoles.

## [1.45.4-alpha] — 2026-10-29

### Feed projection — grouped per-type table (product decisions applied)
- `/feed-projection` now returns a `types[]` view alongside `stages[]`: one row
  per feed type with per-size columns (required/purchased/remaining bags and
  projected cost for each configured bag size), `coveragePct`, `spentZmw`
  (actual money paid), `remainingCostZmw`, `overPurchasedKg` and kg totals.
  `stages[]` is unchanged so the mobile app keeps working.
- Web: new shared `FeedProjectionTable` component renders the grouped layout
  on the flock Feed tab and the /feed page — Remaining clamps at 0 with a
  green "over-purchased +Nkg" badge; Status is a coverage bar with the %
  inside plus "Spent ZMW x · To go ZMW y" underneath.
- Purchase dialog: Bag Size is now a dropdown of the type's configured sizes
  with an "Other…" free entry; choosing a size fills its list price.
- Integration tests: new describe block builds a supplier with 50kg + 25kg
  variants of one feed type and asserts the grouped response — single kg
  requirement, cross-size purchase credit, clamp + over-purchased flag.

## [1.45.3-alpha] — 2026-10-29

### Fix: feed projection — alternative bag sizes no longer summed
- `/feed-projection` now computes the requirement **once per feed type in kg**
  ("Starter", "Starter (25kg)" are one requirement), then expresses
  Required/Remaining in each bag size. Previously each variant computed its
  own requirement from the same kg need and totals summed 25kg + 50kg bags
  into meaningless counts (61 → now 21 in 50kg-equivalents on real data).
- **Cross-size credit**: buying any bag size credits the type's purchasedKg —
  3×50kg Starter reduces the 50kg remaining (5→2) *and* the 25kg remaining
  (9→3). Free-text purchases (no feedStageId) match by normalized stage name.
- Status is now type-level (same on both size rows); feed_records count as
  kg secured without inflating the physical purchased-bag count.
- Totals use each type's primary (largest) bag size for coherent units and
  add explicit `requiredKg` / `purchasedKg` / `remainingKg`.

## [1.45.2-alpha] — 2026-10-29

### Feed tab parity: projection & procurement on web flock detail
- Flock detail Feed tab now shows the **Feed Projection & Procurement** table
  (per-stage Required / Purchased / Remaining / Projected cost / Status badges
  + totals) above Feed Purchases — matching the mobile Feed tab layout.
- Demo seed: supplier now includes feed stages (Starter/Grower/Finisher +
  Day-old Chicks) so the projection renders on the demo org.

## [1.45.1-alpha] — 2026-10-29

### Fix: mobile feed purchases invisible on web flock Feed tab
- Mobile's Feed tab tracks **feed purchases** (procurement model), but the web
  flock detail Feed tab only showed the legacy daily `feed_records` log —
  entries added on mobile appeared to "not show" on web.
- Flock detail Feed tab now shows a **Feed Purchases** card (date, stage,
  supplier, bags, total cost) above the daily Feed Records table, with a
  "Manage purchases & projection" link to the full Feed page. Tab badge counts
  records + purchases.
- `/feed` page: Purchase History no longer hides when the supplier has no
  feed stages or the projection endpoint fails — it renders whenever
  purchases exist.

## [1.45.0-alpha] — 2026-10-29

### C-2 follow-up: demo data + real marketing screenshots
- `src/db/seeds/seed-demo-farm.ts` — idempotent seeder for the is_demo org:
  3 flocks (harvested Batch 41 with 3 sales + full cost story, active day-26
  Batch 42, day-6 Batch 43), growth/feed/water/mortality/vaccination records,
  supplier, alerts; then `migrate-to-double-entry` populates the journal so
  ledger/statement views show a real balanced trial balance (ZMW 41,660).
- 7 real screenshots captured via Playwright against production
  (dashboard, flock detail, sales, ledger, alerts, billing, mobile view) —
  WebP, ~40–60 KB each in `apps/web/public/screenshots/`.
- Marketing page: 6-tile screenshot grid with captions + phone-framed
  mobile shot in the "Built for the field" section — placeholders gone.
- Demo user `nkuku@zeendeefood.solutions` password set (demo login works).

## [1.43.0-alpha] — 2026-10-21

### P-6 + store launch — data residency, tenant lifecycle, release pipeline
- **Tenant export** — `GET /api/v1/organizations/export` (owner-only):
  gzip'd JSON of all org-scoped tables — flocks + all flock records, sales,
  journal entries + lines, ledger balances, suppliers, batches, documents
  metadata, subscriptions/invoices, members, member user identities (no
  password hashes). DPA data portability.
- **Tenant soft-delete + purge** — `POST /api/v1/organizations/delete`
  (owner-only, org-name confirmation) sets `deletedAt`/`purgeAfter`(+30d)
  and deactivates the org; `authenticate` now rejects org-inactive tokens
  immediately. Daily 01:30 purge cron hard-deletes all org data in FK-safe
  order, removes S3 objects, deactivates orphaned member users, and
  temporarily disables journal immutability rules to remove those rows.
- **Web Settings → Data & Privacy** (owner-only): export download button +
  delete-organization danger zone with name confirmation.
- **Portable compose**: bundled `minio` service behind `self-contained`
  profile — a fresh host needs no external Postgres/MinIO.
- **`release.yml`** — on `v*` tags: signed AAB + release APK (keystore via
  repo secrets, `versionCode` = run number), artifacts attached to the
  GitHub release; unsigned iOS build check on `macos-14`.
- Docs: `docs/RUNBOOK-tenant-migration.md`, `docs/STORE-LAUNCH.md`
  (Play Data Safety + iOS strict-mode posture documented).
- Migration `20261022000000_org_soft_delete` applied on prod.
- Verified: signed AAB builds locally (54.4 MB); api tsc + 68/68 unit
  tests; web tsc clean.

## [1.42.0-alpha] — 2026-10-21

### M-5 — Ledger parity: date ranges, mobile export, role gating
- **Web journal**: from/to date pickers wired to the M-1 `fromDate`/`toDate`
  params (matches the mobile journal filters that already existed).
- **Mobile trial balance**: share/export action downloads the CSV from
  `GET /api/v1/ledger/export/trial-balance` and hands it to the OS share
  sheet via `share_plus` — first mobile ledger export surface.
- **Role-gating audit + fixes** (mobile was lagging the API):
  - `users_screen`: invite FAB, edit, delete, and row-tap now owner-only
    (API enforces `requireRole('owner')` on all user mutations).
  - `overheads_screen`: add-FAB gated to owner/manager, delete gated to
    owner (matches `/overheads` route roles exactly).
  - Verified web + mobile journal mutations were already correctly gated
    (new entry: owner/manager; reversal: owner only).
- Web statement pages already expose CSV export links on
  income-statement/balance-sheet/cash-flow — confirmed working, no change.
- Validated: web tsc clean, mobile analyze 0 errors (31-issue baseline),
  55/55 tests, release APK builds (71.8 MB).

## [1.41.0-alpha] — 2026-10-21

### M-4 — Mobile billing awareness + forgot password
- **Plan card** on the mobile More/Settings screen: current plan name,
  billing status, and flocks/users usage vs. limits (∞ for unlimited),
  served by a new `BillingService` reading `GET /api/v1/billing/subscription`.
- **402 → upgrade sheet**: `ApiService` gains a Dio interceptor that detects
  HTTP 402 (plan-limit) responses globally and surfaces a bottom sheet with
  the server message and a usage bar — instead of a raw error. Guarded so
  parallel requests don't stack sheets.
- **Store-posture flag** `--dart-define=APP_STORE_MODE=strict|link`
  (default `link`): `strict` (iOS review posture) renders "Manage your plan
  on the web" as plain text; `link` renders a tappable "Upgrade on the web"
  button that opens the web `/billing` page via url_launcher. Web URL is
  derived from `APP_API_BASE_URL`.
- **Forgot password**: "Forgot password?" link on the login screen → new
  `forgot_password_screen.dart` → `POST /api/v1/account/password/reset`
  → always shows "check your email" (anti-enumeration). Reset itself stays
  on the web `/reset-password` page the emailed link opens.
- Validated: `flutter analyze` 0 errors (unchanged baseline), 55/55 tests,
  release APK builds (71.8 MB).

## [1.40.0-alpha] — 2026-10-21

### M-3 — Search toolbars across web + mobile
- Web: new shared `SearchInput` (debounced ~300ms, clear button, Escape
  clears) wired into flocks, alerts, suppliers, vaccine inventory, users,
  journal and sales — all pass `?q=` to the M-1 list endpoints.
- Mobile: new `DebouncedSearchBar` widget on the same 7 screens; services
  gained optional `q` params. Flock search bypasses the offline SWR cache;
  alerts offline fallback filters client-side so stale unfiltered results
  aren't shown while searching.
- Sales: `q` flows to both `/sale-records/all` and `/sale-records/dashboard`
  so the KPI cards stay consistent with the filtered list.
- Every list gets a "No results match your search" empty state when `q` is
  active. Validated: web tsc + build, mobile analyze (0 new issues) + 55/55
  tests.

## [1.39.0-alpha] — 2026-10-21

### C-2 — Marketing site + Umami + demo org flag
- `/` is now a full 10-section static marketing page (hero, trust strip,
  feature grid, how-it-works, screenshots, pricing preview, mobile, security
  cards, FAQ, final CTA) — screenshot slots are placeholders until the demo
  org data is populated.
- Umami analytics wired via `NEXT_PUBLIC_UMAMI_SRC` + `NEXT_PUBLIC_UMAMI_WEBSITE_ID`
  (build-arg'd through the web Dockerfile; absent = no script, zero cost).
- `Organization.isDemo` flag (migration applied on prod): demo orgs are
  excluded from billing cron (trials/suspend/invoices), admin metrics
  (counts, MRR, revenue, failed payments), and admin org lists.
- "Nkuku Demo Farm" created on prod as `is_demo=true`, owned by
  `nkuku@zeendeefood.solutions` (password placeholder — reset via
  forgot-password before first login).

## [1.38.0-alpha] — 2026-10-21

### P-5 — Deprecated financial-engine removal + legal pages
- API: `/api/v1/financial-engine/*` is gone. `modules/financial-engine` →
  `modules/finance` mounted under `/api/v1/ledger`; core services renamed
  `core/financial-engine` → `core/finance` (all imports updated). Duplicate
  statement endpoints + `/periods/close` dropped — `/api/v1/ledger/*` is the
  single financial API surface. Kept under ledger: `/summary`,
  `/monthly-trend`, `/flock-profitability`, `/audit-log`, `/export/*`,
  `/scheduled-reports*`, `/overheads*`, `/projections*`.
- Web: `/financials` and statement pages now redirect to `/ledger/*`
  (meta-refresh, static). Overheads, scheduled-reports and audit-log pages
  moved to `/ledger/{overheads,scheduled-reports,audit-log}` re-pointed at
  the new endpoints; navbar "Financials" item removed.
- Mobile: financial dashboard + overheads re-pointed to `/api/v1/ledger/*`.
- Legal pages live at `/legal/{terms,privacy,refunds,dpa}` (static,
  unauthenticated) + linked from the marketing footer — unblocks store
  submissions and merchant-account reviews.
- Tests: renamed + re-pointed integration/unit suites; removed the
  deprecation-header block (feature deleted). `grep financial-engine apps/`
  → 0 code refs.

## [1.37.0-alpha] — 2026-10-21

### M-2 — Per-flock sales filtering on mobile
- Flock detail → Sales tab now has a filter button (badge with active-count)
  opening the shared `SalesFilterSheet` with the flock picker hidden —
  date range, payment status, customer search, and sort field/direction.
- Active filters render as removable chips plus a one-tap Clear; empty
  state distinguishes "no records" from "no records match filters".
- Reuses `BroilerService.getSaleRecords/getSaleRecordSummary(flockId,
  filter:)` — the server-side filtering landed in M-1.
- Verified: flutter analyze 0 errors (baseline infos only), 55/55 tests.

## [1.36.0-alpha] — 2026-10-21

### M-1 — List API standardisation + search infrastructure
- New shared `list-query` helper (`src/core/list-query.ts`): `q`, `limit`,
  `offset`, `sortBy`, `sortDir`, `fromDate`, `toDate` — all optional so
  existing clients get identical responses until they opt in (M-2/M-3).
- Search fields: flocks (name, breed), alerts (title, message, flock),
  suppliers (name, contact), users (name, email), vaccine inventory (name,
  disease, supplier, batch number + expiry range), sale records (customer,
  phone, notes), journal (description, entry number + sortBy).
- Search uses case-insensitive contains; migration
  `20261021180000_list_search_trgm` adds `pg_trgm` + 12 GIN trigram
  indexes (applied to prod) so ILIKE %q% stays fast on large tables.
- sortBy is allowlist-gated per endpoint; unknown values keep the prior
  default ordering (no injection, no broken queries).
- Verified against prod DB: all OR/`is` where shapes execute; api rebuilt
  and healthy.

## [1.35.0-alpha] — 2026-10-21

### P-4 — Payment provider abstraction + dunning
- New `PaymentProvider` interface (`apps/api/src/core/billing/providers/`) with
  three adapters: **flutterwave** (existing, fallback), **lenco** (ZMW
  mobile-money push collections via Lenco/Broadpay API), **dpo** (DPO Pay
  hosted checkout + tokenisation for BWP).
- Currency-based routing with credential-aware fallback: ZMW → lenco, BWP →
  dpo, everything else → flutterwave; unconfigured providers fall back to
  flutterwave so an org is never stranded without a way to pay.
- ZMW orgs with a phone + operator (mtn/airtel/zamtel) get a mobile-money
  push collection instead of a redirect; missing details fall back to
  Flutterwave hosted checkout.
- `Invoice.provider` records which provider owns each invoice; webhooks and
  payment verification resolve the provider from the invoice, not a global.
- Dunning: open invoices trigger reminder emails at T-7 / T-1 / T+1 / T+5
  relative to due date, each sent exactly once via a `remindersSent` bitmask
  + `lastReminderAt`; reminders include the invoice payment link.
- `sendBillingReminderEmail` in the email service (EMAIL_DISABLED-safe).
- `POST /plans/:code/subscribe` accepts optional `momoOperator`; mock-pay
  endpoint now gated on ALL providers being in mock mode.
- Migration `20261021140000_billing_provider_dunning` adds `provider`,
  `remindersSent`, `lastReminderAt` to `invoices` (applied to prod).
- 12 new unit tests covering provider routing, mock checkout, and verification.

## [1.34.0-alpha] — 2026-10-21

### P-3: CI, backups, observability

#### Added — CI
- `.github/workflows/ci.yml`: three jobs — **API** (lint, typecheck, unit tests, then seeded Postgres service + `AUTH_RATE_LIMIT=0`/`TEST_MODE` + `migrate deploy` for integration tests), **Web** (lint, typecheck, build), **Mobile** (flutter analyze + test). Frozen-lockfile installs via pnpm workspace.

#### Added — backups & uptime
- `infra/scripts/backup.sh`: nightly `pg_dump` of `nkuku_db` from `shared-postgres` (custom format, verified non-empty ≥70 table-data entries) + MinIO `nkuku-documents` bucket mirror via `mc`; retention 14 daily + monthly first-of-month snapshots for a year.
- `infra/scripts/restore-drill.sh`: restores latest dump into a scratch DB and verifies row counts — **drill PASSED** against real backup.
- `infra/scripts/uptime-check.sh`: probes `/health?deep=1`, `/`, `/login` every 5 min (cron) with state-aware transitions — posts DOWN/recovered alerts to ntfy `nkuku-alerts`.
- Host cron installed: backup `30 3 * * *`, uptime `*/5 * * * *`.

#### Added — observability
- Deep health: `GET /health?deep=1` returns 200/503 with per-check results for Postgres, Redis, and MinIO/S3 (3 s per-check timeout). Plain `/health` unchanged for LB probes.
- Sentry wired (no-op without DSN): API `@sentry/node` init + 5xx capture in the global error handler; web `@sentry/nextjs` via `instrumentation.ts` (server) + `instrumentation-client.ts` (lazy client chunk — zero bundle cost when disabled); mobile `sentry_flutter` gated on `--dart-define=APP_SENTRY_DSN`.
- `SENTRY_*` env vars documented in `.env.example`.

#### Validation
- backup.sh run end-to-end (dump verified, MinIO mirror attempted); restore-drill green; uptime probes live-verified (all `ok`).
- API `tsc` clean; web `next build` green (shared JS unchanged at 103 kB); mobile analyze 0 errors, tests 55/55.

#### Pending input
- Sentry DSNs (account required) — code ships disabled until set.

## [1.33.0-alpha] — 2026-10-21

### P-2: Prisma migration baseline + compiled production API

#### Changed — database
- **Real Prisma migrations**: baseline `prisma/migrations/20261021000000_init` generated from the full schema (1638-line DDL) with `documents-search.sql` and `journal-immutability.sql` folded in — fresh DBs get search_vector, GIN index, immutability rules and CHECK constraints via `migrate deploy` alone.
- Baseline marked applied on production via `migrate resolve --applied` (zero-drift verified: `migrate diff` prod-vs-migrated-scratch → empty, after creating the missing `sale_records_organization_id_customer_name_idx` on prod).
- `prisma db push` is retired — AGENTS.md documents the `migrate dev`/`migrate diff` workflow.
- `journal-immutability.sql` CHECK constraints rewritten with valid `DO $$` blocks (the previous `ADD CONSTRAINT IF NOT EXISTS` is not valid Postgres and would fail on fresh application).

#### Changed — production runtime
- Prod API now runs **compiled TypeScript** (`node dist/main.js`): `pnpm run build` (tsc) added to the Dockerfile base stage; prod CMD/compose command updated.
- **`prisma db seed` removed from prod boot** (it ran on every start); seed is now manual via `node dist/db/seeds/main.js` in prod images (tsx not installed).

#### Ops
- Pre-change prod backup: `~/.godaddy_devin/backups/p2-baseline/nkuku-pre-p2-v1.dump` (custom format, verified via `pg_restore --list`). NOTE: prod DB lives on `shared-postgres`, not the bundled postgres container — corrected a misleading near-empty dump of the wrong DB.

#### Validation
- `migrate deploy` on a fresh scratch DB → clean; prod ↔ migrated-scratch `migrate diff` → empty.
- Prod api recreated: `migrate deploy` no-op at boot, server on `node dist/main.js`, `/health` 200 live.
- `tsc` build passes in Docker production stage; `prisma` CLI confirmed present in prod image.

## [1.32.0-alpha] — 2026-10-21

### C-1: Route split — public marketing group + authenticated app group

#### Changed
- Next.js route groups introduced: `app/(app)/` hosts all authenticated routes; `app/(marketing)/` hosts `/` (landing), `/login`, `/signup`, `/accept-invite`, `/forgot-password`, `/reset-password`, `/pricing`, `/docs/*`.
- The former dashboard at `/` moved to `/dashboard`. All 19 `router.push("/")` / `replace("/")` sites and the navbar logo now target `/dashboard`.
- App-only providers (`QueryProvider`, `UpgradePromptProvider`, `Navbar`, `SyncStatusIndicator`) moved from the root layout into `app/(app)/layout.tsx` — public routes no longer load QueryClient/IndexedDB machinery.
- New `app/(marketing)/layout.tsx`: public header (logo, Features/Pricing/Docs, Log in, Start free) + footer with legal-link placeholders and contact email.

#### Added
- Public landing page at `/` (static, ~109 kB first load): hero, 3-feature strip. Full 10-section marketing page lands in C-2.
- Logged-in visitors to `/` see a "Go to dashboard" CTA instead of an automatic redirect.
- `NEXT_PUBLIC_MARKETING_ENABLED=false` (build-time, Docker `ARG` + compose arg) makes `/` redirect to `/login` for white-label/self-hosted deployments; documented in `.env.example`.

#### Fixed
- `reset-password` page: `useSearchParams()` now wrapped in `<Suspense>` (was masked while the whole tree was dynamic; required once the page became statically prerendered under `(marketing)`).

#### Validation
- `tsc --noEmit` clean; `next lint` warnings only (pre-existing `<img>` / exhaustive-deps); `next build` green — all 41 routes generated, `/` static.
- Smoke-tested via `next start`: `/`, `/dashboard`, `/login`, `/pricing` → 200; marketing chrome present on `/`, absent app navbar.

## [1.31.0-alpha] — 2026-10-21

### P-1: Production domain cutover (zeendeefood.solutions) + infrastructure hardening

#### Changed — domain
- Completed the `deeztechnology.solutions` → `zeendeefood.solutions` move: web `metadataBase`, branding defaults (web + API), pricing contact (`nkuku@zeendeefood.solutions`), README, AGENTS.md, DEPLOYMENT_CHECKLIST, OAuth docs.
- Rebuilt and redeployed prod `api`/`web` images; OG metadata now resolves to the new domain.

#### Added — infrastructure & security
- `ntfy.zeendeefood.solutions` is live end-to-end: GoDaddy DNS A record, ISPConfig site (id 16), Let's Encrypt cert.
- **ntfy access control enabled** (`auth-default-access: deny-all`): anonymous publish to any topic now returns 403; anonymous read kept on `nkuku-alerts` for mobile SSE; API publishes via `NTFY_AUTH_TOKEN` bearer token.
- Security headers on both production vhosts: HSTS, CSP (frame-ancestors 'none'), X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Permissions-Policy.
- `infra/ispconfig/nginx-directives.conf` corrected: removed `upstream` blocks (illegal in ISPConfig server context — had caused a silent rollback of the previous update).

#### Fixed
- `BroilerFlock` web type: added `sold` status + `soldDate` (unblocks `next build` typecheck).
- `bulk-operations` integration test used nonexistent `alertType: 'custom'` → `'environmental'`.
- `pnpm-lock.yaml` regenerated — now covers `apps/web` (fixes frozen-lockfile installs).

#### Security / dependencies
- `fastify` 5.12.7, `nodemailer` 10.1.7 (bundled types; dropped `@types/nodemailer`), `@fastify/swagger-ui` 6.1.2, `mammoth` 1.13.0.
- pnpm overrides: `brace-expansion` (per-major pinned to patched), `fast-uri` ≥4.1.5, `postcss-selector-parser` ≥7.1.6, `source-map-js` ≥1.2.2.
- Residual (no fix published): `braces` (build-time DoS), `sprintf-js` via mammoth.
- `AGENTS.md` documents the GoDaddy/ISPConfig helper paths for future infra work.

#### Validation
- API: lint clean, typecheck clean, unit 56/56, integration 274/274 (fresh Postgres, seeded + migration data).
- Web: lint warnings only, `tsc` clean, production `next build` green in image.
- Mobile: `flutter analyze` 0 errors, 55/55 tests; release APK `nkuku-companion-v1.31.0-alpha` pending rebuild.
- Live: `/health` 200, `/api/v1/billing/plans` 200, ntfy publish→SSE verified, TLS valid to Jan 2027 both hosts.

#### Repo hygiene (in `638d02d`)
- 8 `.bak-premove` files removed; stray `{apps/` dir removed; 14 plan docs → `docs/plans/`; APKs archived to `~/DevWorkz/nkuku-releases/` (removed ~300 MB of tracked binaries).
