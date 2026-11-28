# Post-Trial Monetized Free Cycle & Ad-Supported Tier

*   **Author:** Devin
*   **Status:** Draft
*   **Date:** 2026-11-27

--------------------------------------------------------------------------------

## Overview

Nkuku Companion App currently gives every new organization a 14-day Business-level trial starting at signup, after which the billing cron locks the org into read-only mode (`402 SUBSCRIPTION_REQUIRED`) until a paid plan is chosen. The approved monetization plan deliberately retired the permanent free tier, and the shipped advertising system (Phase 4b) was built to serve that now-retired free tier — so today it has effectively no audience, while paying Basic subscribers see ads through a plan-code aliasing quirk.

This design replaces the instant post-trial lock with a time-boxed, ad-supported "Free Cycle": signup and setup are untimed but pre-activation flocks are confined to an overview-only setup mode; the first chick-collection event activates a flock and starts the 14-day trial; at trial end the org drops to a restricted state — one user-picked active flock, premium features gated, house ads shown — for up to roughly one production cycle; at cycle end it must pay or lose write access. Premium-feature gates offer a K50/7-day promotional pass that unlocks Basic-tier features (except the flock limit) and removes ads, pressuring upgrade to Basic at K150/mo.

## The Problem

Three concrete problems motivate this redesign:

1. **The post-trial cliff loses users.** A farmer who has just finished their first 14 days — often mid-flock-cycle, with 4–6 weeks of bird-rearing still ahead — hits a hard read-only wall. There is no middle path between "pay K150/mo" and "stop using the app during the most data-intensive weeks of the production cycle." Every flock record (growth, feed, water, mortality) is daily work; locking it mid-cycle damages trust and the datasets the product's value depends on.

2. **The advertising system has no audience.** Phase 4b shipped a complete house-ad stack (campaigns, serving, metering, admin UI, remove-ads add-on), but `shouldShowAds` resolves to the `basic` plan code — meaning paying Basic subscribers see ads while trial and locked orgs see none. The ad inventory is mis-targeted and the intended free-tier audience does not exist.

3. **The activation moment is wasted.** The trial clock starts at signup, before the user has real data or a real flock. A user who signs up, configures the farm, and waits three weeks for chicks arrives with 11 days of trial left. Conversely, gating everything on signup punishes slow onboarders while the exploitable alternative (clock starts at chick collection) would allow infinite free use for orgs that never activate.

The proposed solution converts the post-trial dead zone into a monetized grace period tied to real production: one flock cycle of restricted-but-usable access, funded by supplier ads, with a low-friction paid escape hatch.

## Goals

*   Replace the instant read-only lock at trial end with a defined, time-boxed "Free Cycle" state that keeps one flock fully trackable for up to ~6 weeks.
*   Anchor the trial to first flock activation (chick collection) while preventing the never-activate abuse path via setup-mode gating.
*   Show house-sold ads to the Free Cycle audience through the existing Phase 4b ad stack, with ad-removal offered as a K50/7-day promotional pass.
*   Preserve data integrity on live flocks: non-selected flocks retain minimal write access (mortality, feed, water) even when read-only.
*   Keep personal-data export available to locked orgs per Zambia DPA portability obligations; only premium financial-report exports are payment-gated.
*   Define an explicit per-tier ad policy matrix covering setup, trial, Free Cycle, Basic, Grower/Business, and locked states — fixing the current mis-targeting where paying Basic subscribers see ads.
*   Retire the monthly `remove_ads_addon` in favor of the K50/7-day pass, with a migration path for existing add-on subscribers.
*   Leave paid tiers fully ad-free for launch; contextual "Partner offer" placements on paid tiers are designed for but deferred until advertisers are secured.

## Non-Goals

*   Interstitials, pop-ups, forced ads, or minimum-watch-time ad gates (rejected — store-policy and UX risk).
*   Rewarded video ads or "watch ad to unlock" mechanics (deferred until AdMob account approval and real inventory exist; AdSense has no rewarded format so web parity would be impossible).
*   A permanent free tier (the 2026-11-11 retirement stands; Free Cycle is time-boxed, not permanent).
*   Paid-tier advertising of any kind at launch, including contextual partner offers.
*   The supplier marketplace / outcome-based ad products (partner offers must not preclude this later).
*   Changes to plan pricing (Basic K150/mo, Grower K250/mo, Business K800/mo unchanged), per-seat billing, or Enterprise packaging.
*   Ad-network activation (AdSense/AdMob) — flag-gated infrastructure stays inert until accounts exist.
*   Mobile app-store distribution changes; the mobile app continues to deep-link billing to web.

## Open Questions

*   ~~**OQ-1 — Free Cycle state representation**~~ **RESOLVED:** new non-purchasable `PlanCode` `free_cycle` in `plans.ts`/`PLAN_CODES`, assigned only by the trial-expiry transition (never on `/pricing` or self-serve checkout). Reuses `getEffectivePlanCode`, feature gates, 402 handling, and per-plan ad policy; requires cron invoice-sweep exemption and seed/alias updates.
*   ~~**OQ-2 — Per-flock write enforcement**~~ **RESOLVED:** org stores the picked flock (field on `Organization` or the `free_cycle` subscription); a gate middleware extending the existing flock-resolution/`check-flock-locked` pattern rejects mutations scoped to non-picked flockIds when effective plan is `free_cycle`. Flock `status` enum untouched — writability is derived state. Route-by-route coverage of all flock-child modules must be verified in implementation.
*   ~~**OQ-3 — Free-state termination precedence**~~ **RESOLVED:** Free Cycle ends at picked-flock completion/close OR a ~10-week outer bound, whichever first. At the outer bound a still-live flock drops to minimal-write-only (mortality/feed/water) rather than full lock, continuing until completion or payment. Minimal-write field set = mortality, feed, water records (per author decision).
*   ~~**OQ-4 — Setup-tier allowlist**~~ **RESOLVED ("setup essentials"):** zero-active-flock orgs may use flock CRUD, org settings, read-only reference data (diseases, vaccines, breed targets, catalogs), supplier records, and user invites. Documents, journal/ledger entries, and all flock-child records are blocked until first activation.
*   ~~**OQ-5 — Setup-state hygiene expiry**~~ **RESOLVED ("soft expiry + archive"):** orgs with no active flock for ~90 days get a warning notification; at ~180 days the org is archived to read-only (data retained). Returning users reactivate on login or upgrade. Requires a cron sweep + notification.
*   ~~**OQ-6 — K50 pass billing shape**~~ **RESOLVED:** purchase creates a paid `Invoice` plus a standalone expiring `Entitlement` row (orgId, kind=`basic_pass_7d`, expiresAt) consulted by premium gates alongside effective plan — the pass is not a subscription. `remove_ads_addon` retired: existing subscribers honored until `currentPeriodEnd`, then renewal invoicing stops; K50 pass becomes the only ad-removal path.
*   ~~**OQ-7 — Migration matrix**~~ **RESOLVED (approved):** pre-deploy `trialing` orgs keep signup-anchored `trialEndsAt` and enter `free_cycle` at expiry (activation-anchored trial applies only to new orgs); `past_due`/`suspended` unchanged (no retroactive free_cycle); grandfathered `priceOverride=0` orgs keep effective `basic` and see house ads (they are the original ad audience); `isDemo` orgs unchanged/excluded; existing `remove_ads_addon` subscribers honored until `currentPeriodEnd` then renewal stops.
*   ~~**OQ-8 — Ad eligibility matrix**~~ **RESOLVED (approved):** house ads serve `free_cycle`, grandfathered `priceOverride=0` orgs, and locked/suspended orgs (reactivation inventory). No ads for setup, trial, paying tiers, active K50 pass, active legacy add-on, or `isDemo` orgs. Replaces boolean `shouldShowAds` with a per-state policy table.

## Critical User Journeys (CUJs)

### CUJ 1: New org activates first flock

*   **Given**: org signed up, created flock(s) in setup mode (overview only, records locked).
*   **When**: user marks chicks collected on a flock (`chicksCollected: false→true`).
*   **Then**: `Organization.firstFlockActivatedAt` is set once; that flock becomes writable; the org's trial subscription gets `trialEndsAt = now + 14d`; all flock-child record endpoints unlock for that flock.

### CUJ 2: Trial expires into Free Cycle

*   **Given**: org in `trialing` past `trialEndsAt` with ≥1 collected flock.
*   **When**: daily billing cron processes expiry.
*   **Then**: org's subscription transitions to `free_cycle` (new plan code, non-purchasable); org enters pick-a-flock flow (default: most recently activated flock, changeable once); non-picked flocks become read-only for all records except mortality/feed/water minimal-write; premium features (ledger, documents, GAAP, exports, extra users) return 402 with pass/upgrade CTA; house ads begin serving.

### CUJ 3: Free Cycle ends

*   **Given**: org in `free_cycle`; picked flock completes/closes OR ~10-week outer bound reached.
*   **When**: daily cron detects termination condition.
*   **Then**: if picked flock still live at outer bound → minimal-write-only mode (mortality/feed/water) continues; on flock completion or payment lapse → org suspends into existing read-only lock; personal-data export remains available; premium financial exports stay gated.

### CUJ 4: K50 pass purchase

*   **Given**: org in `free_cycle` hits a premium-feature gate.
*   **When**: user buys the K50/7-day pass via Flutterwave checkout.
*   **Then**: paid `Invoice` + `Entitlement(kind=basic_pass_7d, expiresAt=now+7d)` created; for 7 days the org gets Basic-tier features (ledger, documents, exports) and ad-free experience — but the 1-active-flock limit remains; at expiry, gates re-engage.

### CUJ 5: Never-activating org ages out

*   **Given**: org with zero active flocks.
*   **When**: ~90 days since last activity → warning notification; ~180 days → archived read-only.
*   **Then**: data retained; returning user reactivates on login or upgrade.

## Technical Plan (Architecture)

### Lifecycle state machine

```text
signup ──► setup (zero active flocks; untimed; setup-essentials allowlist)
   │         │  ~90d warn / ~180d archive-to-read-only (cron)
   │         ▼
   │    firstFlockActivatedAt set + trialEndsAt = +14d  (once per org, ever)
   ▼
trialing (14d, Business-level features, no ads)
   │  trialEndsAt reached (daily cron)
   ▼
free_cycle (PlanCode 'free_cycle'; 1 picked flock writable;
   │        others read-only + minimal-write; premium gated;
   │        house ads on; ends at flock completion OR ~10wk bound)
   │        │
   │        ├── flock completes/closes ──► suspended (read-only lock)
   │        ├── ~10wk bound, flock live ──► minimal-write-only mode
   │        └── payment (any paid plan) ──► active:<tier>
   ▼
suspended ──► pay or stay locked (existing 402 machinery;
              personal-data export always allowed;
              live flocks retain mortality/feed/water minimal-write)
```

### Schema changes (Prisma, additive)

*   `plans.ts` / seed: new non-purchasable `PlanCode 'free_cycle'` with limits (1 active flock writable, premium features off) and `purchasable: false`.
*   `Organization`: `firstFlockActivatedAt Timestamptz?`, `freeCycleFlockId Uuid?` (picked flock), `freeCycleStartedAt`/`freeCycleOuterBoundAt` or derive from subscription timestamps.
*   New `Entitlement` model: `id, organizationId, kind ('basic_pass_7d'), expiresAt, invoiceId?, createdAt` — the K50 pass record; gates check `expiresAt > now`.
*   No `FlockStatus` changes; writability is derived (plan + pick + flock lifecycle), per OQ-2.

### Enforcement points

*   **Trial trigger**: `broiler-flocks` PATCH path where `chicksCollected` transitions false→true — if `firstFlockActivatedAt` is null, set it and stamp `trialEndsAt` on the org's trial subscription (created at signup with `trialEndsAt = null`; cron skips null). Toggling back to false never resets it.
*   **Setup-mode flock gate**: flock-child mutation routes check `flock.chicksCollected`; uncollected flocks allow overview/read only → 402-style "collect chicks to activate tracking" response.
*   **Setup-tier allowlist**: org-level gate — orgs with zero collected flocks may use flock CRUD, org settings, reference data reads, supplier records, user invites; documents/journal/ledger mutations return 402.
*   **Free Cycle pick + gate**: at trial→free_cycle transition the cron sets `freeCycleFlockId` to the most recently activated flock (user-changeable once via new endpoint); middleware extending `check-flock-locked` rejects mutations to non-picked flockIds for `free_cycle` orgs, with mortality/feed/water endpoints exempted (minimal-write).
*   **Minimal-write on locked flocks**: the read-only lock middleware gains an allowlist exception — mortality/feed/water record mutations pass when the target flock `status='active'`, for any locked org (welfare protection is plan-independent).
*   **Pass gates**: premium feature checks resolve `effectiveEntitlements = plan features ∪ active Entitlement rows`; `basic_pass_7d` grants Basic-level features but the flock-count check reads plan code only (pass never raises flock limit).
*   **Ad policy**: new `core/ads/policy.ts` — `resolveAdPolicy(org)` returns `{banner, native}` per the approved matrix (setup/trial/paying/pass/demo → off; free_cycle/grandfathered/locked → on); `shouldShowAds` becomes a policy lookup; `/ads/serve` unchanged contract.
*   **Cron additions**: trial-expiry → `free_cycle` transition (replacing direct past_due for new-model orgs); free_cycle termination check (completion or outer bound → minimal-write or suspend); setup-archive sweep (90d warn / 180d archive); `remove_ads_addon` renewal-invoice exemption.

### Billing pass flow

```text
premium gate 402 ──► web/mobile shows K50/7-day pass CTA
        │
        ▼
POST /billing/pass/purchase ──► Flutterwave checkout (K50 ZMW;
        │                        BWP/USD price rows per org currency)
        ▼
webhook ──► Invoice(paid) + Entitlement(basic_pass_7d, expiresAt=+7d)
        │
        ▼
gates consult entitlement until expiry; ads suppressed while active
```

### Ad serving (existing rails, new eligibility)

Phase 4b infrastructure is reused unchanged: `AdCampaign`/`AdEvent`, `/ads/serve`, web `AdSlot`/`AdNativeCard`, mobile `AdSlot`, `/admin/ads` campaign UI. The only change is eligibility resolution (policy table) and the audience now actually existing (`free_cycle` + grandfathered + locked orgs). Network fallback stays flag-gated inert. House-ad sales is a business milestone running in parallel — the surfaces are ready when campaigns land.

### Web & mobile surfaces

*   Web: pick-your-flock dialog at trial→free_cycle transition; setup-mode locked-state screens on flock detail tabs; pass purchase CTA in the existing `UpgradePromptProvider` 402 dialog; minimal-write badges on locked flocks.
*   Mobile: same states surfaced read-only with deep-link to web billing (existing pattern); ad `AdSlot` already wired on dashboard/projections.
*   `/pricing` copy updated: "14-day trial" → activation-anchored trial + Free Cycle description; `free_cycle` never listed as purchasable.

### Migration & rollout

*   Deploy order: schema migration (new plan code, org fields, Entitlement table) → cron/gate changes → web/mobile UX → addon retirement flag. Pre-deploy `trialing` orgs keep signup-anchored clocks per approved matrix; activation-anchored trial applies only to orgs created after deploy.
*   `MONETIZATION_PLAN.md` amendment required: record the two deliberate reversals (time-boxed Free Cycle replaces instant lock; K50 pass replaces monthly add-on) before implementation.

## Alternatives Considered

### Alternative A: Keep signup-triggered trial + existing grace + read-only lock (status quo)

*   **Pros**: zero new states, already built and tested; bounded free window.
*   **Cons**: monetizes nothing during the post-trial window; locks farmers mid-cycle with 4–6 weeks of daily records still ahead; wastes the real activation moment; the ad system keeps serving nobody.
*   **Reason for Rejection**: Rejected by author: the post-trial cliff is the problem being solved; status quo offers lapsed users no reason to return.

### Alternative B: Permanent freemium tier

*   **Pros**: simplest funnel, maximum top-of-funnel, no time pressure.
*   **Cons**: directly re-litigates the 2026-11-11 retirement of the free tier; creates a standing free audience that must be monetized forever; weaker upgrade pressure.
*   **Reason for Rejection**: Rejected by author: user revised to a time-boxed Free Cycle tied to one production cycle.

### Alternative C: "Watch ad to unlock" premium features (rewarded ads)

*   **Pros**: ad-funded access without payment; industry-standard rewarded format on mobile.
*   **Cons**: no rewarded inventory exists (AdSense has no rewarded format — web parity impossible); impression beacon is spoofable without server-side verification; creates a parallel entitlement system; ad-blockers break it for the target demographic.
*   **Reason for Rejection**: Rejected by author: replaced by the K50/7-day promotional pass at premium gates; rewarded mechanics deferred until ad-network accounts exist.

### Alternative D: Ads in paid tiers (banners/interstitials or ambient partner cards)

*   **Pros**: more ad inventory to sell; direct revenue from the largest audience segment.
*   **Cons**: reverses the locked paid-tiers-ad-free decision; devalues the subscription (users compare paid UX to free); "nothing near financial flows" contradicts the existing document-search placement; needs DPA ad-consent work first.
*   **Reason for Rejection**: Rejected by author: paid tiers stay fully clean at launch; contextual partner offers deferred to a future phase pending real advertisers.

### Alternative E: K50 pass as recurring subscription or BillingCycle extension

*   **Pros**: stays inside subscription machinery; smallest schema diff.
*   **Cons**: forces non-recurring semantics into monthly-recurring machinery — cron renewal invoicing, BillingCycle enum, `getOrCreateSubscription` plan-code filters all assume renewal.
*   **Reason for Rejection**: Rejected by author (OQ-6): chose paid `Invoice` + standalone expiring `Entitlement` record — a pass is not a subscription.

### Alternative F: Free Cycle as entitlement overlay / org state orthogonal to plan

*   **Pros**: avoids touching plan-code queries.
*   **Cons**: creates two sources of truth for "what can this org do" — the documented add-on shadowing bug pattern; every gate must check both.
*   **Reason for Rejection**: Rejected by author (OQ-1): chose new non-purchasable `PlanCode` so Free Cycle rides existing plan machinery.

### Alternative G: Per-flock `read_only` status or writable flag for the 1-flock limit

*   **Pros**: explicit per-flock state.
*   **Cons**: enum change ripples across API, dashboard splits, and the mobile Drift schema; conflates lifecycle with entitlement; flag approach is denormalized and needs sync on pick change.
*   **Reason for Rejection**: Rejected by author (OQ-2): chose org-level picked flock + gate middleware — writability derived, statuses untouched.

### Alternative H: Hard 6-week cap on Free Cycle

*   **Pros**: bounded free window, simplest termination rule.
*   **Cons**: locks live birds mid-cycle on longer breeds (Cobb 500 ~8 weeks); reintroduces the mid-cycle lockout problem.
*   **Reason for Rejection**: Rejected by author (OQ-3): chose flock-completion-wins with ~10-week outer bound degrading to minimal-write, not full lock.

### Alternative I: Rewarded-ad verification via AdMob SSV / engagement-gated unlocks

*   **Pros**: fraud-resistant unlock grants; gamifies data completeness.
*   **Cons**: requires AdMob account (weeks of approval), server-side callbacks, new grant schema — a full subsystem for marginal revenue at current scale.
*   **Reason for Rejection**: Deferred, not rejected outright: revisit if ad-unlock demand proves out after launch; engagement-gated unlocks remain a fallback.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Privacy**: personal-data export must remain available to locked orgs (Zambia DPA portability) — the export endpoint gets an explicit allowlist entry in the read-only lock. House ads carry no tracking pixels; the deferred DPA ad-consent purpose is required before network ads or paid-tier partner offers, not before launch. The K50 pass purchase reuses the existing Flutterwave webhook verification — no new payment surface.
*   **Performance & Latency**: all new gates are single-row lookups (`Organization.firstFlockActivatedAt`, `freeCycleFlockId`, active `Entitlement`) resolved alongside the existing plan lookup — no N+1 risk. Ad policy resolution is an in-memory table lookup. Cron additions are daily sweeps over indexed subscription/org fields.
*   **Rollout & Rollback**: deploy is additive — new plan code, nullable org fields, new table. Feature-flag the trial-trigger change (`ACTIVATION_TRIAL_ENABLED`) so signup-anchored behavior can be restored without a deploy; `free_cycle` transition is cron-driven and reversible by re-running with the flag off. `remove_ads_addon` retirement is honored-until-period-end, so rollback is simply not starting the K50 pass endpoint.
*   **Data integrity**: flock writability is derived state — no backfill needed for flock rows; `firstFlockActivatedAt` backfills lazily (null = pre-activation semantics for orgs that never collected).

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify

#### Schema & seeds

1. `apps/api/prisma/schema.prisma` — **Modify**
   *   Add to `Organization`: `firstFlockActivatedAt DateTime? @map("first_flock_activated_at")`, `freeCycleFlockId String? @map("free_cycle_flock_id") @db.Uuid`, `setupWarnedAt DateTime?`, `archivedAt DateTime?`.
   *   Add model `Entitlement`: `id Uuid @id @default(uuid())`, `organizationId Uuid`, `kind VarChar(50)` (values: `basic_pass_7d`), `expiresAt Timestamptz`, `invoiceId Uuid?`, `createdAt`; index on `(organizationId, kind, expiresAt)`.

2. `apps/api/prisma/migrations/<timestamp>_free_cycle_entitlements/migration.sql` — **Create** (via `prisma migrate dev`)
   *   Columns + table + indexes only; no data backfill (all new fields nullable).

3. `apps/api/src/core/billing/plans.ts` — **Modify**
   *   Add `'free_cycle'` to `PlanCode`/`PLAN_CODES` with limits: `maxActiveFlocks: 1`, `maxUsers: 1`, premium features off, `purchasable: false` (excluded from `/pricing` and self-serve checkout paths).

4. `apps/api/src/db/seeds/seed-plans.ts` — **Modify**
   *   Seed `free_cycle` plan row + price metadata (no price — non-purchasable).

5. `apps/api/src/core/billing/plan-store.ts` — **Modify**
   *   Register `free_cycle` metadata; ensure `PLAN_CODE_ALIASES` does not alias anything to it; staff-editable fields stay consistent.

#### Billing core

6. `apps/api/src/core/billing/billing.service.ts` — **Modify**
   *   `createSignupTrialSubscription`: create trial subscription with `trialEndsAt = null` for orgs created after `ACTIVATION_TRIAL_ENABLED` flag; legacy path unchanged for flag-off.
   *   `runDailyBillingCron`: (a) skip `trialing` rows with `trialEndsAt = null`; (b) on trial expiry for activation-model orgs, transition subscription planCode → `free_cycle` (set `currentPeriodEnd`/`freeCycleOuterBoundAt` = now + 10 weeks, default `freeCycleFlockId` = most recently activated flock) instead of `past_due`; (c) daily check for `free_cycle` orgs: picked flock completed/closed → suspend; outer bound reached + flock live → minimal-write mode flag; (d) exempt `free_cycle` from renewal invoicing sweep; (e) stop renewal invoicing for `remove_ads_addon` subscriptions past deploy date (honor until `currentPeriodEnd`).

7. `apps/api/src/core/entitlements/entitlement.service.ts` — **Create**
   *   `hasActiveEntitlement(prisma, orgId, kind)`, `grantEntitlement(...)`, `effectiveFeatures(orgId)` = plan features ∪ active entitlements. `basic_pass_7d` maps to Basic-tier feature set.

8. `apps/api/src/core/billing/addons.ts` + `apps/api/src/core/ads/plans-addon.ts` — **Modify**
   *   Mark `remove_ads_addon` retired: `eligiblePlans` emptied / purchase endpoint returns 410-ish "replaced by K50 pass"; `hasAddon` still honored for existing subscribers until `currentPeriodEnd`.

9. `apps/api/src/modules/billing/routes.ts` (or new `apps/api/src/modules/billing/pass.routes.ts`) — **Modify/Create**
   *   `POST /api/v1/billing/pass/purchase` — creates Flutterwave checkout for K50 (price rows per org currency: ZMW K50, BWP/USD equivalents); `GET /api/v1/billing/pass/status` — active pass info for UI.
   *   Webhook handler: on payment success → `Invoice(paid)` + `Entitlement(basic_pass_7d, expiresAt = now+7d)`.

#### Gates & enforcement

10. `apps/api/src/core/billing/feature-gate.ts` — **Modify**
    *   `shouldShowAds` → delegate to new ad policy resolver; add `checkSetupTier` (zero-collected-flock orgs: allow flock CRUD/settings/reference/suppliers/invites; 402 on documents/journal/ledger mutations); add `checkFreeCycleFlock` (non-picked flockId mutations → 402 for `free_cycle` orgs, exempting mortality/feed/water routes); premium feature checks consult `effectiveFeatures` (plan ∪ entitlements) — flock-count check reads plan code only so the pass never raises flock limit.

11. `apps/api/src/modules/broiler-flocks/check-flock-locked.ts` — **Modify**
    *   Extend pattern into `check-flock-writable`: resolves flock, checks `chicksCollected` (setup-mode → 402 "collect chicks to activate"), and for `free_cycle` orgs checks flockId == `Organization.freeCycleFlockId` (non-picked → 402, mortality/feed/water exempted).

12. `apps/api/src/modules/broiler-flocks/routes.ts` — **Modify**
    *   PATCH path where `chicksCollected` transitions false→true: if `Organization.firstFlockActivatedAt` is null → set it + stamp `trialEndsAt = now+14d` on the org's trial subscription (gated by `ACTIVATION_TRIAL_ENABLED`).
    *   New `POST /broiler-flocks/:id/select-free-cycle` (or org-level pick endpoint): change `freeCycleFlockId`, allowed once per free_cycle (track via org field or entitlement flag).

13. `apps/api/src/modules/ads/` + `apps/api/src/core/ads/ad-serving.service.ts` — **Modify**
    *   New `apps/api/src/core/ads/policy.ts`: `resolveAdPolicy(org)` → `{banner, native}` per approved matrix (on: `free_cycle`, grandfathered `priceOverride=0`, locked/suspended; off: setup, trial, paying tiers, active pass, active legacy addon, `isDemo`). `shouldShowAds` becomes policy lookup; `/ads/serve` contract unchanged.

14. `apps/api/src/modules/auth/routes.ts` — **Modify**
    *   Read-only lock allowlist: add personal-data export endpoint + mortality/feed/water record mutations (when target flock `status='active'`) so locked orgs keep welfare-critical writes and DPA export.

15. Flock-child modules (`growth-records`, `feed-records`, `water-records`, `mortality-events`, `vaccination-events`, `financial-records`, `medication`, `environmental`, `flock-tasks`, `sale-records`, `alerts`) — **Modify (route registration only)**
    *   Wire `check-flock-writable` preHandler alongside existing ownership checks; minimal-write exemption list = mortality/feed/water only.

16. `apps/api/src/modules/documents/`, `apps/api/src/modules/journal/`, `apps/api/src/modules/ledger/`, `apps/api/src/modules/accounts/` — **Modify (route registration only)**
    *   `checkSetupTier` preHandler: mutations 402 for zero-collected-flock orgs; reads unaffected.

17. `apps/api/src/modules/organizations/routes.ts` — **Modify**
    *   Subscription-info payload: add `lifecycleState` (setup/trial/free_cycle/locked/active), `firstFlockActivatedAt`, `freeCycleFlockId`, `freeCycleOuterBoundAt`, `activePass` — consumed by web/mobile UX.

18. `apps/api/src/core/cron/cron.service.ts` — **Modify**
    *   Register new daily sweeps: setup-archive (90d warn via notification, 180d `archivedAt` + read-only), free_cycle termination check.

#### Web frontend

19. `apps/web/src/app/pricing/page.tsx` + billing settings page — **Modify**
    *   Copy: activation-anchored trial + Free Cycle explanation; `free_cycle` never listed; K50 pass card replaces remove-ads add-on card; pass purchase via existing Flutterwave checkout pattern.

20. `apps/web/src/components/` (new `PickFlockDialog.tsx`, `SetupLockedNotice.tsx`, `MinimalWriteBadge.tsx`) + flock detail pages — **Create/Modify**
    *   Pick-your-flock dialog on first `free_cycle` entry; locked-state screens for uncollected flocks and non-picked flocks; minimal-write indicator on mortality/feed/water tabs of locked flocks.

21. `apps/web/src/components/UpgradePromptProvider` (402 dialog) — **Modify**
    *   Pass CTA variant for premium-gate 402s during `free_cycle`; distinct copy for flock-gate 402s ("pick a flock" vs "upgrade").

#### Mobile frontend

22. `apps/mobile/lib/` — **Modify**
    *   Plan-status screen: show lifecycle state + deep-link to web for pass purchase/pick (existing billing deep-link pattern); flock detail read-only states for setup/non-picked flocks. `AdSlot` widget unchanged (eligibility now server-driven).

#### Tests

23. `apps/api/tests/unit/` — **Create** `free-cycle-policy.test.ts`, `ad-policy.test.ts`, `entitlement.test.ts`
    *   Policy matrix all rows; entitlement expiry boundaries; pass-vs-flock-limit independence.

24. `apps/api/tests/integration/` — **Create** `free-cycle-lifecycle.test.ts`, `activation-trial.test.ts`, `k50-pass.test.ts`; **Modify** `ads.test.ts`, `billing.test.ts`, `p4-monetization.test.ts`
    *   Activation trigger once-per-org + un-collect no-reset; trial→free_cycle transition + pick default/change-once; flock-gate 402s across child modules + minimal-write exemptions; pass purchase→entitlement→expiry; ad matrix per state; migration matrix for grandfathered/demo orgs; addon retirement honoring.

#### Docs

25. `docs/MONETIZATION_PLAN.md` — **Modify**: amendment recording the two deliberate reversals (Free Cycle replaces instant lock; K50 pass replaces monthly add-on) + new tier table row.
26. `docs/ADVERTISING_PLAN.md` — **Modify**: update audience section (free_cycle/grandfathered/locked), ad policy matrix, addon deprecation note.
27. `AGENTS.md` — **Modify**: new plan code, entitlement model, gate middleware, test commands unchanged.

### Verification Plan

*   **Unit tests**: `cd apps/api && pnpm vitest run tests/unit` — policy matrix, entitlement expiry, gate logic.
*   **Integration tests**: `cd apps/api && pnpm run test:compose` (isolated test stack only — never dev/prod data) — full lifecycle, flock gates, pass billing, ad eligibility, migration paths.
*   **Build**: `docker compose up --build -d` then `curl -s http://localhost:30001/health`; web `pnpm build` in `apps/web`.
*   **Lint/typecheck**: `tsc --noEmit` (api + web); `flutter analyze` for mobile changes.
*   **Manual smoke**: register → create flock (setup mode) → collect chicks (trial starts) → force-expire trial (test clock) → verify free_cycle pick/gates/ads → buy pass → verify entitlement → complete flock → verify lock + minimal-write.
*   **Test count**: suite must stay green; new tests added per repo convention (~30+ new assertions expected across lifecycle/gates/pass/ads).
