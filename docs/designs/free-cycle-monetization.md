# Post-Trial Monetized Free Cycle & Ad-Supported Tier

*   **Author:** Devin
*   **Status:** Draft
*   **Date:** 2026-11-27

--------------------------------------------------------------------------------

## Overview

Nkuku Companion App is a poultry farm management app — an "org" is a farm tenant and a "flock" is a group of chickens raised together through a ~6–10 week production cycle. It currently gives every new organization a 14-day Business-level trial starting at signup (Business = top paid tier, K800/mo; other tiers: Basic K150/mo, Grower K250/mo — prices in ZMW, Zambian Kwacha), after which the billing cron locks the org into read-only mode (HTTP 402 Payment Required) until a paid plan is chosen. The approved monetization plan deliberately retired the permanent free tier on 2026-11-11, and the shipped advertising system — "Phase 4b," the house-ad stack of campaigns/serving/metering built for that retired tier, where "house ads" means self-sold non-network campaigns — has effectively no intended audience, while paying Basic subscribers see ads through a plan-code aliasing quirk.

This design replaces the instant post-trial lock with a time-boxed, ad-supported "Free Cycle": signup and setup are untimed but pre-collection flocks are confined to a pending state with a restricted action set; a dedicated "Mark as collected" action on the flock overview activates the flock and starts the 14-day trial; at trial end the org drops to a restricted state — one user-picked active flock, premium features gated, house ads shown — for up to ~10 weeks plus a 4-week minimal-write tail (~14 weeks maximum — always terminal); at cycle end it must pay or lose write access. Premium-feature gates offer a **7-day tier pass** — a time-boxed version of any paid plan, priced at `monthly ÷ 4.33 × 1.25` per week to push upgrades. Ads are house-sold to agricultural suppliers first, with Google AdSense/AdMob (Google's web/mobile ad networks) fallback later; ad surfaces are built ready within weeks while supplier sales proceeds as a milestone. Contextual "Partner offer" cards on paid tiers are deferred to a future phase pending real advertisers.

## The Problem

Three concrete problems motivate this redesign:

1. **The post-trial cliff loses users.** A farmer who has just finished their first 14 days — typically mid-flock-cycle, with roughly 4–6 weeks of bird-rearing still ahead — hits a hard read-only wall. There is no middle path between "pay K150/mo" and "stop using the app during the most data-intensive weeks of the production cycle." Every flock record (growth, feed, water, mortality) is daily work; locking it mid-cycle damages trust and the datasets the product's value depends on.

2. **The advertising system has no intended audience.** Phase 4b shipped a complete house-ad stack (campaigns, serving, metering, admin UI, remove-ads add-on), but `shouldShowAds` resolves to the `basic` plan code — meaning paying Basic subscribers see ads while trial orgs see none (locked orgs also see ads today, as a side effect of the suspended→`basic` fallback — the approved matrix keeps that behavior deliberately). The ad inventory is mis-targeted and the intended free-tier audience does not exist.

3. **The activation moment is wasted.** The trial clock starts at signup, before the user has real data or a real flock. A user who signs up, configures the farm, and waits three weeks for chicks arrives with 11 days of trial left. Conversely, gating everything on signup punishes slow onboarders while the exploitable alternative (clock starts at chick collection via a raw field) would allow unbounded free use — a flock can be created already-collected through the create endpoint, bypassing any PATCH-only trigger.

The proposed solution converts the post-trial dead zone into a monetized grace period tied to real production: one flock cycle of restricted-but-usable access, funded by supplier ads, with a low-friction paid escape hatch.

## Goals

*   Replace the instant read-only lock at trial end with a defined, time-boxed "Free Cycle" state that keeps one flock fully trackable for up to ~10 weeks, then minimal-write-only for a further 4 weeks before hard lock (~14 weeks maximum — always terminal).
*   Anchor the trial to an explicit "Mark as collected" action on the flock overview — a dedicated activation path that cannot be bypassed by create/update payloads — while pending flocks retain a defined pre-activation permission set.
*   Route never-activated orgs that expire from trial to the existing pay-or-lock path (no Free Cycle entry — there is no flock to pick).
*   Show house-sold ads to the Free Cycle audience through the existing Phase 4b ad stack, with ad-removal offered via 7-day tier passes.
*   Preserve data integrity on live flocks: pending/non-selected/locked flocks retain minimal write access (mortality, feed, water) where birds are alive.
*   Keep personal-data export available to locked orgs per Zambia Data Protection Act (DPA) portability obligations; only premium financial-report exports are payment-gated.
*   Define an explicit per-state ad policy matrix covering setup, trial, Free Cycle, paid tiers, and locked states — fixing the current mis-targeting where paying Basic subscribers see ads.
*   Replace the monthly `remove_ads_addon` with 7-day tier passes priced per the OQ-6 formula (monthly-equivalent × 1.25 uplift), with a migration path for existing add-on subscribers.
*   Leave paid tiers fully ad-free for launch; contextual "Partner offer" placements on paid tiers are designed for but deferred until advertisers are secured.

## Non-Goals

*   Interstitials, pop-ups, forced ads, or minimum-watch-time ad gates (rejected — store-policy and UX risk).
*   Rewarded video ads or "watch ad to unlock" mechanics (deferred until AdMob account approval and real inventory exist; AdSense has no rewarded format so web parity would be impossible).
*   A permanent free tier (the 2026-11-11 retirement stands; Free Cycle is time-boxed, not permanent).
*   Paid-tier advertising of any kind at launch, including contextual partner offers.
*   The supplier marketplace / outcome-based ad products (partner offers must not preclude this later).
*   Changes to monthly plan pricing (Basic K150/mo, Grower K250/mo, Business K800/mo unchanged); per-seat billing; Enterprise packaging.
*   Ad-network activation (AdSense/AdMob) — flag-gated infrastructure stays inert until accounts exist.
*   Mobile app-store distribution changes; the mobile app continues to deep-link billing to web.
*   Per-user seat eviction on downgrade — plan limits gate acquisition of new resources, not possession of existing ones (existing invariant, unchanged).

## Open Questions

*   ~~**OQ-1 — Free Cycle state representation**~~ **RESOLVED:** new non-purchasable `PlanCode` `free_cycle` in `plans.ts`/`PLAN_CODES`, assigned only by the trial-expiry transition (never on `/pricing` or self-serve checkout). Reuses `getEffectivePlanCode`, feature gates, 402 handling, and per-plan ad policy; requires cron invoice-sweep exemption and seed/alias updates.
*   ~~**OQ-2 — Per-flock write enforcement**~~ **RESOLVED:** org stores the picked flock (`Organization.freeCycleFlockId`); a gate middleware extending the flock-resolution pattern rejects mutations scoped to non-picked flockIds when effective plan is `free_cycle`. Flock `status` enum untouched — writability is derived state.
*   ~~**OQ-3 — Free-state termination precedence**~~ **RESOLVED:** Free Cycle ends at picked-flock `completed`/`cancelled`/`sold` OR a ~10-week outer bound, whichever first. At the outer bound a still-live flock drops to minimal-write-only (mortality/feed/water records) rather than full lock. Minimal-write field set = mortality, feed, water **records** (procurement — feed purchases/bags — stays locked). The outer bound is stored as the `free_cycle` subscription's `currentPeriodEnd` (= transition time + 10 weeks); "minimal-write-only mode" is derived (`currentPeriodEnd` passed + picked flock `status='active'`), no stored flag. **Minimal-write itself is time-boxed: it expires 4 weeks after `currentPeriodEnd` (~14 weeks max from transition) → full suspend** — the free state is always terminal. Any terminal flock status (`completed`/`cancelled`/`sold`) terminates the cycle → suspend.
*   ~~**OQ-4 — Setup-tier allowlist**~~ **RESOLVED ("pending flock permission set"):** a flock before collection is in pending state. Allowed: chick functions (add/create), feed add/purchase (but feed bags cannot be opened, sealed, or finished), flock status changes to `active` or `cancelled` only (never `sold`/`completed`), plus org settings, read-only reference data, supplier records, user invites. All other flock functionality is blocked with the message: "This flock needs to be changed from pending to collected before it can be accessed." Activation happens only via the "Mark as collected" toggle on the flock overview page — not via raw `chicksCollected` payload fields.
    *   **Plan scoping:** the pending permission set applies ONLY while `Organization.firstFlockActivatedAt IS NULL` (genuinely pre-activation). Once any flock is collected — including orgs in `free_cycle`, `suspended`, or locked — pending flocks degrade to read-only (status→`cancelled` still allowed for cleanup). This prevents pending writes surviving the paywall.
    *   **Feed purchases:** pending-state feed purchase records create normal supplier/AP/auto-post side-effects — allowed as-is BUT capped at **20 purchase records per org** while pending (21st → 402 "collect a flock first"); the cap bounds financial exposure for active orgs that the inactivity-keyed archive sweep would never catch. (Purchase-intent records were rejected as extra machinery; the count cap achieves the same bound cheaply.)
*   ~~**OQ-5 — Setup-state hygiene expiry**~~ **RESOLVED ("soft expiry + archive"):** orgs with zero collected flocks for ~90 days **since `Organization.lastActiveAt`** (touched on login and on mutations, throttled) get `setupWarnedAt` set → in-app warning banner on login/dashboard (no notification model — the banner is driven entirely by org fields); at ~180 days `archivedAt` set → `authenticate()` treats `archivedAt != null` orgs as read-only (data retained); the first successful login clears `archivedAt` (self-serve reactivation) or the user upgrades. No email/notification plumbing required.
*   ~~**OQ-6 — Pass billing shape**~~ **RESOLVED (revised):** a **7-day tier pass for all plans** — the org picks a plan tier and receives that tier's full feature set (including its flock/user limits) for 7 days. **Pricing formula:** `weekly_pass_price = ceil(monthly_price ÷ 4.33 × 1.25)` per tier per currency (≈25% uplift over the monthly-equivalent weekly rate; e.g., Basic K150/mo → ~K44/wk). Concrete price points are a tracked commercial decision — see Tracked Open Items. Purchase creates a paid `Invoice` + `Entitlement(kind='tier_pass_7d', planCode=<tier>, expiresAt=now+7d)`. One active pass at a time; purchasable only by `free_cycle` orgs (locked orgs must subscribe — avoids paywall bypass). `remove_ads_addon` retired: existing subscribers honored until `currentPeriodEnd`, then renewal invoicing stops.
    *   **Payment path (collision-proof):** pass invoices carry `planCode='tier_pass_7d'` — a non-plan code NOT in `PLAN_CODES` — `billingCycle='pass_7d'` (new `BillingCycle` enum value), `subscriptionId` = the org's `free_cycle` subscription row, `periodStart/End` = now/+7d, plus `Invoice.metadata Json?` = `{entitlementPlanCode:<tier>, entitlementKind:'tier_pass_7d'}` (new nullable JSON column — the tier must persist somewhere recoverable at webhook time since `planCode` deliberately doesn't encode it). `processPaymentEvent` gains an entitlement branch keyed on `billingCycle='pass_7d'`: grants the `Entitlement` and returns early — it must NEVER run the subscription-update path (no `status`/`planCode`/`currentPeriod*` writes on the org's subscription). This is the add-on-shadowing pattern applied defensively: a pass is not a subscription.
    *   **Acquisition arbitrage — accepted:** resources created during a pass persist after expiry per the possession invariant (same exposure as the 14-day trial today). Weekly price > monthly equivalent means perpetual pass-renewal costs more than subscribing; documented as an accepted trade-off, not a loophole to engineer away.
*   ~~**OQ-7 — Migration matrix**~~ **RESOLVED (approved, amended):** pre-deploy `trialing` orgs keep signup-anchored `trialEndsAt`; at expiry they split on activation: orgs WITH a collected flock enter `free_cycle`; orgs with ZERO collected flocks go to the existing pay-or-lock path (suspended/read-only with standard tier offers — no Free Cycle, nothing to pick). If such an org later activates post-lock, it resumes under whatever plan it holds. `past_due`/`suspended` unchanged; grandfathered `priceOverride=0` orgs keep effective `basic` and see house ads; `isDemo` orgs unchanged/excluded; existing `remove_ads_addon` subscribers honored until `currentPeriodEnd`.
*   ~~**OQ-8 — Ad eligibility matrix**~~ **RESOLVED (approved):** house ads serve `free_cycle`, grandfathered `priceOverride=0` orgs, and locked/suspended orgs (reactivation inventory). No ads for setup/pending, trial, paying tiers, active tier pass, active legacy add-on, or `isDemo` orgs. Replaces boolean `shouldShowAds` with a per-state policy table.
    *   **Resolver inputs (critical):** `resolveAdPolicy` reads RAW `Subscription.status` + `Subscription.planCode` + `Organization` fields (`priceOverride`, `isDemo`, `archivedAt`) + active `Entitlement` — NEVER `getEffectivePlanCode`, which aliases suspended→`basic` and would silently strip ads from suspended `free_cycle` orgs (reproducing the bug being fixed). Test matrix must include suspended-with-`free_cycle`-planCode vs suspended-with-`basic`-planCode.
    *   **Accepted trade-off:** house ads on locked screens include recently-delinquent paying subscribers — a brand-risk/churn consideration accepted for reactivation inventory; surfaces are minimal so expected revenue is low.

### Tracked Open Items (commercial, not design)

*   Exact pass price points per tier/currency — formula fixed in OQ-6; numbers set at commercial decision point before launch.
*   House-ad fill-rate assumption + kill criterion: if zero house campaigns are live 30 days post-launch, monetization review is triggered (Free Cycle still functions; it is simply unmonetized until advertisers land).

**Convention note:** struck-through OQ headings record resolved decisions and rationale; operative mechanics are canonical in **Enforcement points** — where wording differs, Enforcement wins.

## Critical User Journeys (CUJs)

### CUJ 1: New org activates first flock

*   **Given**: org signed up, created flock(s) in pending state (overview + allowed pre-collection actions only).
*   **When**: user taps "Mark as collected" on the flock overview page.
*   **Then**:
    *   `Organization.firstFlockActivatedAt` is set once; the flock becomes fully writable; all flock-child record endpoints unlock for that flock.
    *   The org's trial subscription gets `trialEndsAt = max(existing non-null value, now + 14d)` — never shortens a running signup-anchored trial.
    *   `chicksCollected` is set only by this dedicated transition (never via create/update payloads); it accepts a backdatable `collectionDate` (default now; `startDate` derives from it).
    *   Un-collect (`POST /broiler-flocks/:id/uncollect`) is permitted only for **free orgs** — defined as orgs with NO paid plan subscription AND NO active `Entitlement` (setup, `trialing`, `free_cycle`, and `suspended` orgs all count as free) — AND only while <24h elapsed OR no flock-child records exist on that flock — it reverts the flock fields and rolls back `firstFlockActivatedAt`/`trialEndsAt` if this activation set them. Paid-tier/entitled orgs may un-collect without the window (trial anchor is moot once paying).

### CUJ 2: Trial expires into Free Cycle

*   **Given**: org in `trialing` past `trialEndsAt` with ≥1 collected flock.
*   **When**: daily billing cron processes expiry.
*   **Then**: org's subscription transitions to `planCode='free_cycle'`, `status='active'`, `currentPeriodEnd = now+10wk` (the outer bound); org enters pick-a-flock flow (default: most recently activated flock; re-pick allowed until the first non-minimal flock-child record is written against the current pick); non-picked flocks become read-only for all records except mortality/feed/water minimal-write; premium features return 402 with tier-pass/upgrade CTA; house ads begin serving. Existing members retain access — plan limits gate new-resource acquisition, not possession (unchanged invariant).

### CUJ 3: Trial expires with zero collected flocks

*   **Given**: org in `trialing` past `trialEndsAt` that never activated a flock.
*   **When**: daily billing cron processes expiry.
*   **Then**: org does NOT enter `free_cycle` — it follows the existing pay-or-lock path (suspended/read-only) with standard tier upgrade offers. If the org later activates a flock while locked, it remains locked until it subscribes; on subscription it resumes normally.

### CUJ 4: Free Cycle ends

*   **Given**: org in `free_cycle`; picked flock `completed`/`cancelled`/`sold` OR ~10-week outer bound (`currentPeriodEnd`) reached.
*   **When**: daily cron detects termination condition.
*   **Then**:
    *   Picked flock `completed`/`cancelled`/`sold` → org suspends into existing read-only lock.
    *   `currentPeriodEnd` passed + flock still `active` → minimal-write-only mode (derived, no state write).
    *   `currentPeriodEnd + 4 weeks` passed + flock still `active` → minimal-write expires → full suspend (free state is always terminal).
    *   Personal-data export remains available throughout; premium financial exports stay gated.

### CUJ 5: 7-day tier pass purchase

*   **Given**: org in `free_cycle` hits a premium-feature gate (or wants ad removal).
*   **When**: user picks a plan tier and buys its 7-day pass via Flutterwave (payment gateway) checkout at the tier's weekly pass price (`monthly ÷ 4.33 × 1.25`, per OQ-6).
*   **Then**:
    *   Paid `Invoice(planCode='tier_pass_7d', billingCycle='pass_7d', subscriptionId=<free_cycle sub>, metadata={entitlementPlanCode:<tier>, entitlementKind='tier_pass_7d'})` + `Entitlement(kind='tier_pass_7d', planCode=<tier>, expiresAt=now+7d)` created via the `processPaymentEvent` entitlement branch — the org's subscription row is never touched.
    *   For 7 days the org receives that tier's full feature set (its own flock/user limits apply) and an ad-free experience; at expiry, gates re-engage.
    *   One active pass at a time; not purchasable while a pass is active or by locked orgs.
    *   Resources acquired during the pass persist after expiry (accepted trade-off — see OQ-6).

### CUJ 6: Never-activating org ages out

*   **Given**: org with zero collected flocks.
*   **When**: ~90 days since `Organization.lastActiveAt` → `setupWarnedAt` set → in-app warning banner; ~180 days → `archivedAt` set → read-only via `authenticate()` org-field check.
*   **Then**: data retained; first successful login clears `archivedAt` (self-serve reactivation) or the user upgrades.

## Technical Plan (Architecture)

### Lifecycle state machine

```text
signup ──► setup/pending (zero collected flocks; untimed;
   │         pending-flock permission set; org-level allowlist)
   │         │  ~90d in-app warn / ~180d archive-to-read-only (cron)
   │         ▼
   │    "Mark as collected" toggle ──► firstFlockActivatedAt set
   │                              + trialEndsAt = max(existing, +14d)
   │                              (once per org for free orgs; paid orgs
   │                               may un-collect freely — see CUJ 1)
   ▼
trialing (14d, Business-level features, no ads)
   │  trialEndsAt reached (daily cron)
   ├── zero collected flocks ──► suspended (existing pay-or-lock path)
   ▼
free_cycle (subscription: status='active', planCode='free_cycle',
   │        currentPeriodEnd=+10wk = outer bound;
   │        1 picked flock writable; others read-only + minimal-write;
   │        premium gated; house ads on;
   │        ends at flock completed/cancelled/sold OR outer bound)
   │        │
   │        ├── flock completed/cancelled/sold ──► suspended (read-only lock)
   │        ├── ~10wk bound, flock live ──► minimal-write-only mode
   │        │      (mortality/feed/water records; expires +4wk
   │        │       after bound → suspended; always terminal)
   │        └── payment (any paid plan or 7-day tier pass) ──► active:<tier/entitlement>
   ▼
suspended ──► pay or stay locked (existing 402 machinery;
              personal-data export always allowed;
              live flocks retain mortality/feed/water minimal-write;
              flock-status enforcement via check-flock-writable,
              NOT the URL-prefix auth allowlist)
```

### Schema changes (Prisma, additive)

*   `plans.ts` / seed: new non-purchasable `PlanCode 'free_cycle'` — limits apply to *collected* flocks (writability is the pick-gate, not a plan limit); premium features off; `isSelfServe: false` (existing field — no new `purchasable` flag needed).
*   `Organization`: `firstFlockActivatedAt Timestamptz?`, `freeCycleFlockId Uuid?`, `freeCyclePickCount Int @default(0)`, `setupWarnedAt DateTime?`, `archivedAt DateTime?`, `lastActiveAt DateTime?` (touched on login + mutations, throttled).
*   `BillingCycle` enum: add `'pass_7d'` — used ONLY by pass `PlanPrice`/`Invoice` rows; no `Subscription` ever carries it.
*   `Invoice`: add `metadata Json?` — pass invoices store `{entitlementPlanCode, entitlementKind}` here (the tier carrier; `planCode='tier_pass_7d'` doesn't encode the tier).
*   `Subscription` (free_cycle row): `status='active'`, `planCode='free_cycle'`, `currentPeriodEnd` = transition+10wk (doubles as the Free Cycle outer bound — exempt from renewal invoicing by planCode).
*   New `Entitlement` model: `id Uuid @id`, `organizationId Uuid` (FK → Organization, cascade delete), `kind VarChar(50)` (`tier_pass_7d`), `planCode VarChar(50)` (tier granted), `expiresAt Timestamptz`, `invoiceId Uuid? @unique` (FK → Invoice, idempotent grant key — webhook retries/double-submits cannot double-grant), `createdAt`; index on `(organizationId, kind, expiresAt)`; one-active-pass enforced by service-layer guard + hand-authored partial unique index in migration SQL (temporal predicate not expressible in Prisma).
*   New `OrgLifecycleEvent` model (analytics sink): `id Uuid @id`, `organizationId Uuid`, `event VarChar(50)` (`trial_started`, `free_cycle_entered`, `pass_purchased`, `pass_expired`, `paid`, `suspended`, `archived`, …), `metadata Json?`, `createdAt`; index on `(organizationId, createdAt)`; included in DPA personal-data export + org purge scope.
*   Flock pending state is derived (`chicksCollected = false`), not a new enum — pending permission set enforced by gate middleware, scoped to `firstFlockActivatedAt IS NULL` orgs only.
*   "Minimal-write-only mode" (post-outer-bound live flock) is derived state — `currentPeriodEnd` passed + picked flock `status='active'` — no stored flag.
*   Minimal-write = create + amend own unposted records on `/mortality-events`, `/feed-records`, `/water-records` only — NO delete, NO cost-bearing writes: verified none of the three modules auto-post journal entries today (unlike `feed-purchases`, which does and stays locked anyway); keep a regression assertion that minimal-write creates no journal lines.
*   No `FlockStatus` changes; writability is derived (plan + pick + flock lifecycle), per OQ-2.

### Enforcement points

*   **Activation trigger (bypass-proof)**: `chicksCollected` becomes read-only via normal PATCH/POST payloads — it can only be set by the dedicated transition `POST /broiler-flocks/:id/collect` (the overview "Mark as collected" toggle). That endpoint accepts a backdatable `collectionDate` (default now; `startDate` derives from it) and sets `chicksCollected=true`; if `Organization.firstFlockActivatedAt` is null → set it + stamp `trialEndsAt = max(existing non-null, now+14d)` on the org's trial subscription (created at signup with `trialEndsAt = null` AND `currentPeriodStart/End = null` — untimed rows carry no period bounds; cron skips null `trialEndsAt`; the lazy `getOrCreateSubscription` create path emits the same null-trial shape for post-`ACTIVATION_TRIAL_ENABLED`-flag orgs). Un-collect (`POST /broiler-flocks/:id/uncollect` — the single endpoint): **free orgs** (per CUJ 1: no paid plan subscription and no active `Entitlement` — `free_cycle`/`suspended`/`setup`/`trialing` all count as free) only, and only while <24h elapsed OR no flock-child records exist on that flock — reverts flock fields and rolls back `firstFlockActivatedAt`/`trialEndsAt` if this activation set them; paid-tier/entitled orgs may un-collect without the window (trial anchor is moot once paying).
*   **Pending-flock permission set**: flock-child mutation routes check `flock.chicksCollected`; pending flocks allow ONLY while `Organization.firstFlockActivatedAt IS NULL`: chick functions (add/create), feed add/purchase record creation (max **20 purchase records per org** while pending — 21st → 402 "collect a flock first"; but feed-bag open/seal/finish operations blocked), flock status → `active`/`cancelled` (never `sold`/`completed`), and reads. Post-activation pending flocks are read-only (status→`cancelled` allowed for cleanup). All other mutations → 402/403 with "This flock needs to be changed from pending to collected before it can be accessed."
*   **Setup-tier allowlist**: org-level gate — orgs with zero collected flocks may use flock CRUD, org settings, reference data reads, supplier records, user invites; documents/journal/ledger mutations return 402. **Default is DENY for unlisted mutation surfaces** (overhead, batches, expansion-plan, lighting-temperature-schedules, vaccine-inventory, supplier-templates, account, media, support, users, finance, dashboard, projections) — `checkSetupTier` applies an explicit allowlist, everything else 402s pre-activation. `free_cycle` flock limit counts *collected* flocks only; pending flocks capped at 3/org; a newly created pending flock is pickable only via the re-pick rule below.
*   **Free Cycle pick + gate**: at trial→free_cycle transition the cron sets `freeCycleFlockId` to the most recently activated flock; re-pick via `POST /organizations/free-cycle-pick` allowed until the first non-minimal flock-child record (anything outside mortality/feed/water) is written against the current pick — `freeCyclePickCount` increments per re-pick for analytics/support; picked-flock `completed`/`cancelled`/`sold` terminates the cycle → suspend. `check-flock-writable` middleware rejects mutations to non-picked flockIds for `free_cycle` orgs, exempting mortality/feed/water **records** routes only.
*   **Minimal-write composition (explicit)**:
    *   The `authenticate()` read-only lock allowlist exempts EXACTLY these URL prefixes — `/api/v1/mortality-events`, `/api/v1/feed-records`, `/api/v1/water-records` (records only; `/feed-purchases` and `/feed-bags` procurement stay locked). Status-agnostic, since the lock fires before flock resolution. (Personal-data export needs NO allowlist entry — it's a GET and `authenticate()` only gates mutations; locked orgs already retain read access.)
    *   ALL flock-status and pick enforcement lives in `check-flock-writable`, which does NOT inherit the owner-role bypass that `checkFlockNotLocked` has. Locked orgs therefore keep welfare writes only on flocks whose `status='active'`, enforced at the flock gate layer.
    *   Minimal-write record rules: create + amend of own unposted records allowed; delete NOT allowed; verified none of the three modules auto-posts journal entries — assert this stays true (no cost-bearing writes survive minimal-write).
*   **Tier-pass gates**: premium feature checks resolve `effectivePlanFeatures(orgId)` = plan features ∪ active Entitlement(planCode) features; flock/user count checks read the *effective tier* via `effectiveTierLimits` — both must apply the `TenantOverride.limitsJson` merge identically to `getEffectivePlanLimits` or staff overrides silently stop applying during passes. A pass grants its purchased tier's limits for 7 days; pass-acquired resources persist after expiry (accepted trade-off, OQ-6); pass never purchasable by locked orgs or while one is active.
*   **Ad policy**: new `core/ads/policy.ts` — `resolveAdPolicy(org)` returns `{banner, native}` per the approved matrix (on: `free_cycle`, grandfathered `priceOverride=0`, locked/suspended; off: setup/pending, trial, paying tiers, active pass, active legacy addon, `isDemo`); `shouldShowAds` becomes a policy lookup returning `policy.banner || policy.native` for its three boolean-expecting callers (`organizations/routes.ts`, `billing/routes.ts`, `ad-serving.service.ts`) during transition — placement-aware callers use `resolveAdPolicy` directly; `/ads/serve` contract unchanged. **Resolver inputs are RAW `Subscription.status`/`planCode` + org fields + active `Entitlement` — never `getEffectivePlanCode`** (suspended→`basic` aliasing would strip ads from suspended `free_cycle` orgs).
*   **Archive enforcement**: `authenticate()` treats `Organization.archivedAt != null` orgs as read-only (same 402 lock path); first successful login clears `archivedAt` and `lastActiveAt` is refreshed (throttled) on login + write requests.
*   **Cron additions** (`main.ts` cronJobs registry + `billing.service.ts`):
    *   Trial-expiry → split on `firstFlockActivatedAt` (activated → `free_cycle` row: `status='active'`, `planCode='free_cycle'`, `currentPeriodEnd=now+10wk`; never-activated → existing suspend path). Transition is idempotent (guarded on current planCode) and writes BOTH `Subscription.planCode` and denormalized `Organization.planCode` to stay in sync; an org that subscribes manually between cron ticks keeps its paid plan (paid status wins).
    *   Free_cycle termination: picked flock `completed`/`cancelled`/`sold` → suspend; `currentPeriodEnd` passed + flock live → derived minimal-write-only; `currentPeriodEnd + 4wk` passed + flock live → suspend. Renewal sweep must check the `free_cycle` planCode exemption BEFORE comparing `currentPeriodEnd` (same timestamp boundary).
    *   Setup-archive sweep (`lastActiveAt` >90d → `setupWarnedAt`; >180d → `archivedAt`).
    *   `remove_ads_addon` renewal-invoice exemption; `free_cycle` exempt from renewal invoicing by planCode.
    *   Dangling pick: `DELETE /broiler-flocks/:id` on the picked flock is blocked while `freeCycleFlockId` points at it (owner must re-pick or cancel via flock status first).

### Billing pass flow

```text
premium gate 402 ──► web/mobile shows 7-day tier-pass CTA
        │            (tier picker: Basic/Grower/Business;
        │             weekly price > monthly equivalent per tier)
        ▼
POST /billing/pass/purchase {planCode} ──► Flutterwave checkout
        │                              (price rows per org currency)
        ▼
webhook ──► Invoice(paid, planCode='tier_pass_7d',
        │      billingCycle='pass_7d', subscriptionId=free_cycle sub,
        │      period=now/+7d, metadata={entitlementPlanCode:<tier>,
        │      entitlementKind='tier_pass_7d'})
        ▼
processPaymentEvent entitlement branch ──► Entitlement(tier_pass_7d,
        │      planCode=<tier>, expiresAt=+7d)
        │      (subscription row NEVER touched — no status/planCode/
        │       currentPeriod* writes; early return before the
        │       subscription-update path)
        ▼
gates resolve effective tier = entitlement planCode while active;
ads suppressed; one active pass enforced
```

### Ad serving (existing rails, new eligibility)

Phase 4b infrastructure is reused unchanged: `AdCampaign`/`AdEvent`, `/ads/serve`, web `AdSlot`/`AdNativeCard`, mobile `AdSlot`, `/admin/ads` campaign UI. The only change is eligibility resolution (policy table) and the audience now actually existing (`free_cycle` + grandfathered + locked orgs). Network fallback stays flag-gated inert. House-ad sales is a business milestone running in parallel — the surfaces are ready when campaigns land.

### Web & mobile surfaces

*   Web: "Mark as collected" toggle on flock overview (pending flocks); pick-your-flock dialog at free_cycle entry; locked-state screens for pending/non-picked flocks with the specified blocked message; pass purchase CTA in the `UpgradePromptProvider` 402 dialog; minimal-write badges on mortality/feed/water tabs of locked flocks; setup-archive warning banner driven by org fields.
*   Mobile: same states surfaced read-only with deep-link to web billing (existing pattern); ad `AdSlot` already wired on dashboard/projections.
*   `/pricing` copy updated: "14-day trial" → activation-anchored trial + Free Cycle description; `free_cycle` never listed; 7-day tier passes listed with weekly pricing.

### Migration & rollout

*   Deploy order: schema migration (new plan code, org fields, Entitlement table) → cron/gate changes → web/mobile UX → addon retirement flag. Pre-deploy `trialing` orgs keep signup-anchored clocks; the activation/never-activated split applies at their expiry per the amended migration matrix. Legacy orgs provisioned via `getOrCreateSubscription`'s lazy path keep `trialEndsAt = now+14d` at first access — both provisioning paths are covered: post-flag signups get `trialEndsAt = null`, pre-existing lazy rows keep their stamped clock.
*   **Legacy-org backfill (required):** `firstFlockActivatedAt` is null for every pre-deploy org, including `trialing` orgs with already-collected flocks — without a backfill they would misroute to pay-or-lock at expiry. The deploy migration backfills `firstFlockActivatedAt` = earliest collected flock's `collectionDate ?? createdAt` for orgs having ≥1 `chicksCollected=true` flock (orgs with zero collected flocks stay null → never-activated path, correct). Default pick for backfilled orgs = flock with latest `collectionDate ?? createdAt`.
*   `MONETIZATION_PLAN.md` amendment required: record the deliberate reversals (time-boxed Free Cycle replaces instant lock for activated orgs; 7-day tier passes replace monthly add-on) before implementation — including fixing its stale §1.3 "free tier always exists" assertion. `ADVERTISING_PLAN.md` amendment required: audience = free_cycle/grandfathered/locked, ad policy matrix, `remove_ads_addon` deprecation.

### Risks & Mitigations

*   **Pass double-grant / webhook retries:** `POST /billing/pass/purchase` carries an idempotency key; `Entitlement` grant is keyed on `invoiceId` (unique) so webhook retries and double-submits cannot double-grant; one-active-pass enforced at service layer AND DB.
*   **Refund/chargeback:** a chargeback/refund webhook on a `tier_pass_7d` invoice revokes the matching `Entitlement` immediately.
*   **Cron re-run / mid-window subscribe:** trial→`free_cycle` transition is idempotent (guarded on current planCode); an org that subscribes between cron ticks keeps its paid plan — paid status always wins over cron transitions.
*   **Dangling pick:** picked-flock DELETE is blocked while `freeCycleFlockId` references it.
*   **Denormalized plan drift:** transitions write `Subscription.planCode` and `Organization.planCode` together.
*   **Sweep ordering:** renewal sweep checks the `free_cycle` planCode exemption before the `currentPeriodEnd` comparison.
*   **Un-collect rollback:** reverts flock fields + `firstFlockActivatedAt`/`trialEndsAt` in one transaction; only permitted while this activation is still the org's sole activation anchor.
*   **Pending financial exposure:** 20-purchase-record cap per pending org (OQ-4).
*   **Ad-policy drift:** `resolveAdPolicy` reads raw subscription/org fields, never `getEffectivePlanCode`; matrix test covers suspended-free_cycle vs suspended-basic.
*   **Scale:** all new gates are single-row lookups beside existing plan resolution; cron additions are daily sweeps over indexed fields; no new hot-path joins.

## Alternatives Considered

### Alternative A: Keep signup-triggered trial + existing grace + read-only lock (status quo)

*   **Pros**: zero new states, already built and tested; bounded free window.
*   **Cons**: monetizes nothing during the post-trial window; locks farmers mid-cycle; wastes the real activation moment; the ad system keeps serving nobody.
*   **Reason for Rejection**: Rejected (author decision): the post-trial cliff is the problem being solved.

### Alternative B: Permanent freemium tier

*   **Pros**: simplest funnel, maximum top-of-funnel.
*   **Cons**: re-litigates the 2026-11-11 retirement; standing free audience to monetize forever; weaker upgrade pressure.
*   **Reason for Rejection**: Rejected (author decision): user revised to a time-boxed Free Cycle.

### Alternative C: "Watch ad to unlock" premium features (rewarded ads)

*   **Pros**: ad-funded access; industry-standard rewarded format on mobile.
*   **Cons**: no rewarded inventory (AdSense has none — no web parity); spoofable impression beacon; parallel entitlement system; ad-blockers break it.
*   **Reason for Rejection**: Rejected (author decision): replaced by 7-day tier passes; rewarded mechanics deferred until ad-network accounts exist.

### Alternative D: Ads in paid tiers

*   **Pros**: more inventory; revenue from largest segment.
*   **Cons**: reverses locked paid-tiers-ad-free decision; devalues subscription; needs DPA ad-consent first.
*   **Reason for Rejection**: Rejected (author decision): paid tiers stay clean at launch; partner offers deferred pending advertisers.

### Alternative E: Pass as recurring subscription / BillingCycle extension / fixed Basic-feature unlock

*   **Pros**: stays inside subscription machinery.
*   **Cons**: non-recurring semantics fight renewal machinery; a fixed "Basic features" pass is nearly worthless (Basic lacks ledger/documents) or, if read as premium-inclusive, undercuts Grower at K214/mo-equivalent.
*   **Reason for Rejection**: Rejected (author decision; revised OQ-6): chose 7-day tier passes for ALL plans at weekly prices above monthly equivalents — a paid preview of the actual tier, priced to push monthly upgrade.

### Alternative F: Free Cycle as entitlement overlay / org state

*   **Pros**: avoids plan-code query churn.
*   **Cons**: two sources of truth — the documented add-on shadowing bug pattern.
*   **Reason for Rejection**: Rejected (author decision; OQ-1): new non-purchasable `PlanCode` rides existing machinery.

### Alternative G: Per-flock `read_only` status or writable flag

*   **Pros**: explicit per-flock state.
*   **Cons**: enum ripples across API/mobile Drift schema; conflates lifecycle with entitlement; flag is denormalized.
*   **Reason for Rejection**: Rejected (author decision; OQ-2): org-level pick + derived writability via middleware.

### Alternative H: Hard 6-week cap on Free Cycle

*   **Pros**: bounded window, simplest rule.
*   **Cons**: locks live birds mid-cycle on longer breeds.
*   **Reason for Rejection**: Rejected (author decision; OQ-3): completion wins with ~10-week outer bound + 4-week minimal-write tail, then hard suspend.

### Alternative I: Raw `chicksCollected` field as activation trigger

*   **Pros**: smallest change — reuse existing boolean.
*   **Cons**: bypassable via `POST /broiler-flocks` create payload (`chicksCollected: true` accepted at creation) and via direct PATCH — unbounded free Business-level state, the exact abuse path the design exists to close.
*   **Reason for Rejection**: Rejected after Stage-5 review (Blocker F1): activation is a dedicated "Mark as collected" transition that owns the field; payload paths cannot set it.

### Alternative J: Rewarded-ad verification via AdMob SSV / engagement-gated unlocks

*   **Pros**: fraud-resistant grants; gamifies data completeness.
*   **Cons**: needs AdMob account + server callbacks + grant schema — a full subsystem for marginal revenue now.
*   **Reason for Rejection**: Deferred: revisit if ad-unlock demand proves out post-launch.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Privacy**: personal-data export stays available to locked orgs (DPA portability — it's a GET, unaffected by the mutation lock); the pending-flock and minimal-write exemptions are URL-prefix level in `authenticate()` with all resource-status enforcement delegated to `check-flock-writable` (no owner bypass). House ads carry no tracking pixels; DPA ad-consent purpose required before network ads or paid-tier partner offers. Pass purchase reuses Flutterwave (payment gateway) webhook verification, carries an idempotency key, and grants are keyed on unique `invoiceId` (retries/double-submits safe); chargeback/refund webhooks revoke the `Entitlement`.
*   **Performance & Latency**: new gates are single-row lookups resolved alongside plan lookup; ad policy is an in-memory table; cron additions are daily sweeps over indexed fields.
*   **Rollout & Rollback**: additive deploy — feature-flag `ACTIVATION_TRIAL_ENABLED` restores signup-anchored trial without redeploy; `free_cycle` transition is cron-driven; pass endpoint simply not launched = rollback for pass; addon retirement honored-until-period-end.
*   **Data integrity**: writability derived — no flock backfill; `firstFlockActivatedAt` null = pre-activation semantics.
*   **Instrumentation**: write `OrgLifecycleEvent` rows at each lifecycle transition (setup→trial→free_cycle→pass→paid/locked) — the cron computes them anyway; write review thresholds (ad fill-rate, free_cycle→paid conversion) into the `MONETIZATION_PLAN.md` amendment as committed decision points.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

### Target Files to Create/Modify

#### Schema & seeds

1. `apps/api/prisma/schema.prisma` — **Modify**
   *   `Organization`: add `firstFlockActivatedAt`, `freeCycleFlockId`, `freeCyclePickCount Int @default(0)`, `setupWarnedAt`, `archivedAt`, `lastActiveAt` (all nullable/defaulted).
   *   `BillingCycle` enum: add `'pass_7d'` (pass `PlanPrice`/`Invoice` rows only — no `Subscription` carries it).
   *   `Invoice`: add `metadata Json?` (pass tier carrier).
   *   Add `Entitlement` model: `id`, `organizationId` (FK→Organization cascade), `kind` (`tier_pass_7d`), `planCode`, `expiresAt`, `invoiceId? @unique` (FK→Invoice), `createdAt`; index `(organizationId, kind, expiresAt)`; one-active-pass = service-layer guard + hand-authored partial unique index in migration SQL.
   *   Add `OrgLifecycleEvent` model: `id`, `organizationId`, `event VarChar(50)`, `metadata Json?`, `createdAt`; index `(organizationId, createdAt)`; DPA export/purge scope.
   *   **Backfill:** set `Organization.firstFlockActivatedAt` = earliest collected flock's `collectionDate ?? createdAt` for orgs with ≥1 `chicksCollected=true` flock.

2. `apps/api/prisma/migrations/<timestamp>_free_cycle_entitlements/migration.sql` — **Create** (via `prisma migrate dev`); additive only.

3. `apps/api/src/core/billing/plans.ts` — **Modify**
   *   Add `'free_cycle'` PlanCode: plan limits `maxActiveFlocks` applies to *collected* flocks (writability itself is the pick-gate, not a plan limit); premium features off; `isSelfServe: false`. Add `pass_7d` pricing: one `PlanPrice` row per paid tier per currency with `billingCycle='pass_7d'`, computed via the OQ-6 formula `ceil(monthly ÷ 4.33 × 1.25)` — e.g., ~K44/wk for Basic-equivalent; exact commercial price points are a tracked open item, formula is canonical.

4. `apps/api/src/db/seeds/seed-plans.ts` — **Modify**: seed `free_cycle` (non-self-serve); extend the `CYCLES`/`PlanPricing` shape with `pass_7d` and seed per-tier pass price rows (`billingCycle='pass_7d'` — never written under `'monthly'`, which would corrupt `getPrice()`).

5. `apps/api/src/core/billing/plan-store.ts` — **Modify**: register `free_cycle`; ensure no alias maps to it; `free_cycle` excluded from purchasable-plan listings.

#### Billing core

6. `apps/api/src/core/billing/billing.service.ts` — **Modify**
   *   `createSignupTrialSubscription` + `getOrCreateSubscription` lazy-create path (post-`ACTIVATION_TRIAL_ENABLED` orgs): `trialEndsAt = null` AND `currentPeriodStart/End = null` (untimed rows carry no period bounds).
   *   `runDailyBillingCron`: skip null `trialEndsAt`; on expiry split on `Organization.firstFlockActivatedAt` — activated → `free_cycle` subscription row (`status='active'`, `planCode='free_cycle'` on BOTH Subscription and denormalized `Organization.planCode`, `currentPeriodEnd=now+10wk` = outer bound, default pick = most recently activated flock); never-activated → existing suspend path. Transition idempotent (guarded on current planCode); org subscribing manually between ticks keeps paid plan.
   *   Free_cycle termination: picked flock `completed`/`cancelled`/`sold` → suspend; `currentPeriodEnd` passed + flock live → derived minimal-write-only; `currentPeriodEnd + 4wk` passed + flock live → suspend. Renewal sweep checks `free_cycle` planCode exemption BEFORE the `currentPeriodEnd` comparison.
   *   Invoice exemptions: `free_cycle` subscriptions + `tier_pass_7d` invoices excluded from renewal invoicing; `remove_ads_addon` renewals stop post-deploy.
   *   `processPaymentEvent`: entitlement branch keyed on `invoice.billingCycle='pass_7d'` — read `invoice.metadata.entitlementPlanCode`/`entitlementKind`, grant `Entitlement`, return early BEFORE the subscription-update path; plus a refund/chargeback branch — refund/chargeback webhook on a `tier_pass_7d` invoice revokes the matching `Entitlement` immediately.

7. `apps/api/src/core/entitlements/entitlement.service.ts` — **Create**
   *   `hasActiveEntitlement`, `grantEntitlement`, `effectivePlanFeatures(orgId)` = plan ∪ entitlement(planCode) features; one-active-pass guard (service layer + hand-authored partial unique index in migration SQL); `effectiveTierLimits` for flock/user counts (pass grants purchased tier's limits). Both resolvers must apply the `TenantOverride.limitsJson` merge identically to `getEffectivePlanLimits`.

8. `apps/api/src/core/billing/addons.ts` — **Modify** (the only real file — `core/ads/plans-addon.ts` does not exist; `ADVERTISING_PLAN.md`'s reference is stale): retire `remove_ads_addon` (purchase → replaced-by-pass response; `hasAddon`/`hasActiveAddon` honored until `currentPeriodEnd`; update `feature-gate.ts` ad-check call site + `modules/billing/routes.ts` addon endpoints accordingly).

9. `apps/api/src/modules/billing/routes.ts` — **Modify**
   *   `POST /api/v1/billing/pass/purchase {planCode}` (free_cycle orgs only; rejects if active pass exists; carries an idempotency key); `GET /api/v1/billing/pass/status`; creates `Invoice(planCode='tier_pass_7d', billingCycle='pass_7d', subscriptionId=<org's free_cycle subscription>, periodStart/End=now/+7d, metadata={entitlementPlanCode:<tier>, entitlementKind:'tier_pass_7d'})` priced from the tier's `PlanPrice(billingCycle='pass_7d')` row; webhook → `processPaymentEvent` entitlement branch → `Entitlement`. Pass invoices use a non-plan `planCode` + `pass_7d` cycle so the subscription-update path can never fire for them.

#### Gates & enforcement

10. `apps/api/src/core/billing/feature-gate.ts` — **Modify**
    *   `shouldShowAds` → ad policy lookup; `checkSetupTier` (org-level allowlist); `checkFreeCycleFlock`; `checkPendingFlock` (pending permission set + blocked message); premium checks via `effectivePlanFeatures`; flock/user limits via `effectiveTierLimits` (pass-aware).

11. `apps/api/src/modules/broiler-flocks/check-flock-locked.ts` — **Modify** (same file — `check-flock-writable` is the renamed/extended export of the existing `checkFlockNotLocked` middleware, not a new file)
    *   Extend into `check-flock-writable`: pending check (`chicksCollected=false` → allowed-actions allowlist ONLY when `firstFlockActivatedAt IS NULL`; post-activation pending flocks read-only + status→cancelled), free_cycle pick check (non-picked → 402; picked flock completed/cancelled/sold handled by cron), minimal-write exemptions (mortality/feed/water records only — create + amend unposted, no delete); NO owner-role bypass.

12. `apps/api/src/modules/broiler-flocks/routes.ts` — **Modify**
    *   Remove `chicksCollected` (and direct `status: sold/completed`) from accepted create/update payloads for pending flocks; add `POST /:id/collect` activation transition (accepts backdatable `collectionDate`, default now; `startDate` derives) + `POST /:id/uncollect` endpoint (free orgs per CUJ 1 definition: <24h OR no child records; paid orgs: unrestricted). (`POST /organizations/free-cycle-pick` lives in item 17 — organizations module, not here.)

13. `apps/api/src/core/ads/policy.ts` — **Create**; `ad-serving.service.ts` + `feature-gate.ts` — **Modify**: `resolveAdPolicy` per approved matrix; `/ads/serve` contract unchanged.

14. `apps/api/src/modules/auth/routes.ts` — **Modify**
    *   Lock allowlist += EXACTLY `/api/v1/mortality-events`, `/api/v1/feed-records`, `/api/v1/water-records` (records only — `/feed-purchases` and `/feed-bags` stay locked); status-agnostic prefix exemption, flock-status enforcement stays in `check-flock-writable`. Personal-data export needs no entry (GET, unaffected by the mutation lock). Also: `archivedAt != null` orgs treated as read-only; `lastActiveAt` refreshed (throttled) on login + write requests; first login clears `archivedAt`.

15. Flock-child modules (`growth-records`, `feed-records`, `feed-purchases`, `water-records`, `mortality-events`, `vaccination-events`, `financial-records`, `medication-records`, `environmental-records`, `flock-tasks`, `sale-records`, `feed-bags`, `alerts`) — **Modify** (chick-additions are routes inside `broiler-flocks/routes.ts`, covered by item 12 — no separate module exists)
    *   Wire `check-flock-writable` per route — NOTE: most mutations are on record IDs, not flock IDs; each route needs record→flock resolution (existing `check-flock-locked.ts` documents the DELETE pattern). Pending allowlist (pre-activation orgs only): chick-additions full CRUD; feed-records create only (no bag open/seal/finish); **`feed-purchases` POST enforces the 20-record pending cap** (count check → 402 "collect a flock first"); mortality/feed/water exempt from pick-gate.

16. `apps/api/src/modules/documents/`, `journal/`, `ledger/`, `accounts/` — **Modify**: `checkSetupTier` on mutations. `checkSetupTier` is an explicit ALLOWLIST gate — all other mutation surfaces (overhead, batches, expansion-plan, lighting-temperature-schedules, vaccine-inventory, supplier-templates, account, media, support, users, finance, dashboard, projections) default-DENY for pre-activation orgs per the enforcement-point spec.

17. `apps/api/src/modules/organizations/routes.ts` — **Modify**
    *   `POST /api/v1/organizations/free-cycle-pick` — re-pick endpoint (re-pick allowed until first non-minimal child record on current pick; increments `freeCyclePickCount`).
    *   Subscription-info payloads: `GET /api/v1/billing/subscription` (billing routes — canonical) AND `GET /api/v1/organizations/me/access` both += `lifecycleState`, `firstFlockActivatedAt`, `freeCycleFlockId`, `activePass`, `setupWarnedAt`/`archivedAt`; `/me/access`'s `state` field gains `free_cycle`/minimal-write values (kept in sync, not replaced). The free-cycle outer bound is the subscription's `currentPeriodEnd` — no separate field added.

18. `apps/api/src/main.ts` (cronJobs registry) + `apps/api/src/core/billing/billing.service.ts` (`runDailyBillingCron`) — **Modify**: setup-archive sweep (`lastActiveAt` >90d → `setupWarnedAt`, >180d → `archivedAt`); free_cycle termination; write `OrgLifecycleEvent` rows at each transition (`trial_started`, `free_cycle_entered`, `pass_purchased`, `pass_expired`, `paid`, `suspended`, `archived`). (`core/cron/cron.service.ts` is only the run-registry wrapper — jobs register in `main.ts`.)

19. Consumers of `getEffectivePlanCode` needing `free_cycle` label handling — **Modify**: `modules/me` (or auth `/me`), `modules/announcements`, `modules/platform/tenants`, admin-ops subscription counts (`free_cycle` counted distinctly, not as "active paid"). Verify each comparison site via `grep -rn "planCode" apps/api/src/modules/` filtered to `IN`/`NOT IN`/`===` usages.

#### Web frontend

20. `apps/web/src/app/pricing/page.tsx` + billing page — **Modify**: activation-anchored trial + Free Cycle copy; 7-day tier-pass cards with per-tier weekly pricing; remove-ads add-on card retired.
21. `apps/web/src/components/` — **Create** `CollectFlockToggle.tsx` (overview "Mark as collected"), `PickFlockDialog.tsx`, `PendingFlockNotice.tsx` (blocked message), `MinimalWriteBadge.tsx`, `SetupArchiveBanner.tsx`; **Modify** flock detail tabs + `UpgradePromptProvider` (pass CTA + flock-gate copy variants).
22. `apps/mobile/lib/` — **Modify**: `locked_screen.dart` / `suspended_screen.dart` gain free_cycle/minimal-write/pass states + web deep-links; flock detail screens show pending/non-picked read-only states. `AdSlot` unchanged.

#### Tests

23. `apps/api/tests/unit/` — **Create** `free-cycle-policy.test.ts`, `ad-policy.test.ts`, `entitlement.test.ts`, `pending-flock.test.ts`.
24. `apps/api/tests/integration/` — **Create** `free-cycle-lifecycle.test.ts`, `activation-trial.test.ts`, `tier-pass.test.ts`; **Modify** `ads.test.ts`, `billing.test.ts`, `p4-monetization.test.ts`, `broiler-management.test.ts` (pending permission set, collect transition, create-payload bypass rejection).

#### Docs

25. `docs/MONETIZATION_PLAN.md` — **Modify**: amendment (Free Cycle for activated orgs; never-activated → existing lock; 7-day tier passes replace add-on; instrumentation thresholds).
26. `docs/ADVERTISING_PLAN.md` — **Modify**: audience = free_cycle/grandfathered/locked; ad policy matrix; addon deprecation.
27. `AGENTS.md` — **Modify**: new plan code, entitlement model, gates, pending-flock rules.

### Verification Plan

*   **Unit**: `cd apps/api && pnpm run test:unit` — policy matrix, entitlement expiry, pending-flock allowlist.
*   **Integration**: `pnpm run test:compose` (isolated stack only) — full lifecycle incl. never-activated split, collect-transition bypass attempts, pick gate, pass purchase/expiry/one-active rule, ad matrix, migration paths.
*   **Build**: `docker compose up --build -d`; `curl localhost:30001/health`; `pnpm build` (web); `flutter analyze` (mobile).
*   **Manual smoke**: register → pending flock (verify allowed/blocked actions + message) → Mark as collected (trial starts) → expire trial → free_cycle pick/gates/ads → buy tier pass → expiry → complete flock → lock + minimal-write; plus never-activated expiry → suspend path.
*   **Test count**: suite green; new unit + integration suites added per items 23–24 (exact assertion count set at implementation time).
---

## Rollout status (Phase 5 — v1.65.0)

All implementation items (1–27) shipped across v1.61.0–v1.64.0:

| Version | Scope |
|---|---|
| v1.61.0 | Schema/migration, `free_cycle` plan, `pass_7d` pricing, Entitlement/OrgLifecycleEvent tables, `firstFlockActivatedAt` backfill |
| v1.62.0 | Billing core: untimed-trial shape (flag-gated), cron free_cycle transitions + termination, pass purchase/status endpoints, entitlement service, refund revocation, pass-aware tier resolution |
| v1.63.0 | Gates & enforcement: collect/uncollect, pending allowlist, pick endpoint + pick gate, minimal-write, ad-policy matrix, archive sweep, lastActiveAt, security hardening |
| v1.64.0 | Web + mobile UX: collect toggle, pick dialog, pending/minimal-write/archive surfaces, pass purchase cards, mobile read-only states + deep-links |

**Flag flip:** `ACTIVATION_TRIAL_ENABLED` set `enabled_by_default=true` on the dev database (shared-postgres/nkuku_db) at v1.65.0 — safe now that collect, the pending allowlist, pick enforcement, minimal-write tail, and the archive sweep are all live. Flag cache TTL is ~60s. Rollback without redeploy: set `enabled_by_default=false` (signup-anchored trials resume for NEW signups; in-flight untimed trials are unaffected either way since the cron already handles null `trialEndsAt`).

**Production rollout:** on the prod VPS (`docker-compose.prod.yml`), apply the same flag flip post-deploy: `UPDATE feature_flags SET enabled_by_default=true WHERE key='ACTIVATION_TRIAL_ENABLED';` — or via the platform console feature-flags surface if exposed. Verify with a fresh signup → flock create (pending) → Mark as collected → confirm `trialEndsAt` ≈ +14d.

**Ops notes:**
- `OrgLifecycleEvent` is the analytics sink — review `free_cycle_entered`/`pass_purchased`/`paid` conversion and ad fill rate (`AdEvent` + `showAds` policy) after ~2 weeks of live traffic.
- Pass price points are seeded per the canonical formula (`ceil(monthly ÷ 4.33 × 1.25)`); commercial review may adjust `PlanPrice` rows (`billingCycle='pass_7d'`) without code changes.
- `remove_ads_addon` fully retires once all honored subscriptions pass `currentPeriodEnd` (cron lapses them); the add-on purchase path already returns `ADDON_RETIRED`.
