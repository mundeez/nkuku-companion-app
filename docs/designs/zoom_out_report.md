# Stage 5 — Initial Zoom Out Review

**Target:** `docs/designs/free-cycle-monetization.md` (full file)
**Context:** `docs/MONETIZATION_PLAN.md`, `docs/ADVERTISING_PLAN.md`, `concepts_brief.md`
**Mode:** REVIEW

## Reviewer dispatch

| Reviewer | Leg used | Skipped legs | Notes |
|---|---|---|---|
| zoom_out | `egm:egm-zoom-out` (leg 1, plugin profile) | — | persona in profile; verified against live code |
| inventive_catalyst | `egm:egm-inventive-catalyst` (leg 1, plugin profile) | — | persona in profile |

---

## zoom_out findings

### 1. [Blocker] Activation trigger bypass via flock creation
`POST /broiler-flocks` accepts `chicksCollected` in the create body — a user can create an already-collected flock without ever hitting the PATCH transition, leaving `firstFlockActivatedAt` null and `trialEndsAt` null = unbounded free Business-level state. **Fix:** activation hook must fire on both create and update paths (shared post-write check).

### 2. [Major] Read-only lock cannot express flock-scoped minimal-write as described
The billing lock is an inline block in `authenticate()` with a URL-prefix allowlist, flock-agnostic, firing before flock resolution. "Mortality/feed/water mutations pass when target flock status='active'" cannot be done via prefix exemptions alone (would allow writes on any flock status; `checkFlockNotLocked` only blocks `completed`, bypasses for owner role). **Fix:** state explicitly how auth-allowlist exemption and `check-flock-writable` compose — exempt the three module prefixes in `authenticate()`; flock-status enforcement lives entirely in `check-flock-writable` without the owner bypass.

### 3. [Major] Setup-archive sweep is speculative scope; notification mechanism doesn't exist
90d-warn/180d-archive adds two org fields, a cron sweep, a new "archived" state, and a notification — but no org-level Notification model exists (only flock `Alert` and staff `Announcement`). Recommendation: defer to post-launch or replace with a creation cap (draft flocks/uploads), which the setup-tier allowlist already gates.

### 4. [Nit] "Route registration only" understates child-module wiring
Most flock-child mutations are PATCH/DELETE on record IDs, not flock IDs — each needs record→flock resolution inline (existing `check-flock-locked.ts` documents this). File-list annotation will mislead scoping.

### 5. [Nit] Factual error in Problem §2
"trial and locked orgs see none" — suspended orgs resolve effective plan `basic`, `shouldShowAds` returns true, and `/ads/serve` passes the lock: locked orgs already see ads today (accidentally). Approved matrix keeps the behavior; the problem statement misstates current reality.

### 6. [Nit] `PlanCode` ripples not fully enumerated
`Plan` has `isSelfServe`/`isTrial`, no `purchasable` field (design invents one without noting the equivalent). Adding `free_cycle` flows into `getOrCreateSubscription` filters (intended), admin-ops subscription counts, every `getEffectivePlanCode` consumer (`me`, `announcements`, `platform/tenants`) returning a code no UI label maps. File list omits these consumers.

### 7. [Nit] "Minimal-write-only mode" has no stated representation
Fourth lifecycle condition not represented in schema section — derivable from `freeCycleOuterBoundAt` + flock status but unstated.

**Altitude verdict:** right altitude overall; main risks are under-specification at two enforcement boundaries (findings 1–2).

---

## inventive_catalyst findings

### 1. [Major] Never-activated expiring orgs have no defined transition
Migration matrix says pre-deploy `trialing` orgs "enter `free_cycle` at expiry" unconditionally — but `free_cycle` requires a collected flock and a pick. An org expiring with zero collected flocks has nothing to pick; `firstFlockActivatedAt` is null; the state machine has no state for "expired, never activated." **Resolution:** segment the cron expiry on `firstFlockActivatedAt IS NULL` — never-activated expiring orgs route to setup-archive/suspended path; define what happens if such an org later collects chicks post-expiry.

### 2. [Major] K50 pass feature set contradicts `plans.ts`
Doc says pass unlocks "Basic-tier features (ledger, documents, exports)" — but Basic's actual features are `core_tracking, disease_db, basic_alerts, basic_financials` only; ledger/documents/GAAP/export are Grower/Business features. Literal-Basic reading = pass unlocks almost nothing; Basic∪premium reading = K50/wk ≈ K214/mo for near-Grower features, undercutting Grower (K250) and making Basic irrational. **Resolution:** name the pass's feature set explicitly as its own mapping; consider purchase caps; define pass eligibility (free_cycle only? suspended orgs buying a pass = paywall bypass or useless trap?); prevent stacked purchases while active.

### 3. [Major] "Extra users return 402" not enforceable by existing machinery
`checkUserLimit` only gates new invite creation, never restricts existing members — an org that invited 3 users during trial keeps all 3 in free_cycle. Asymmetric vs. flock demotion which IS enforced. **Resolution:** declare the invariant "plan limits gate acquisition of new resources, not possession of existing ones" (consistent with how `maxActiveFlocks` behaves on downgrades) and fix CUJ 2 copy — or explicitly spec a per-user member gate as new scope.

### 4. [Nit] Pick-once rule doesn't control what it appears to control
The ~10-week outer bound caps free-cycle duration regardless of pick; re-picking a younger flock only delays completion-triggered termination. Once-rule adds state + endpoint + support burden for near-zero security. **Resolution:** allow free re-pick (outer bound is the real invariant) or re-label honestly as UX choice.

### 5. [Nit] Setup tier has no count caps
Untimed setup inherits trial-level limits (`maxActiveFlocks: -1`, `maxUsers: 5`) — a never-activating org can create unlimited draft flocks/suppliers/invites for 90 days. Brief explicitly flagged "max draft flocks/uploads" as needed; design adopted timeout but dropped caps. **Resolution:** give setup tier tight limits (draft flock cap ~3–5, invite cap) via limits machinery.

### 6. [Nit] No instrumentation/measurement contract
Monetization thesis rests on unmeasured assumptions (ad demand, free_cycle→paid conversion). No funnel events, no fill-rate threshold, no kill-switch criterion. Cron already computes every transition — emit analytics events; write revisit triggers into the MONETIZATION_PLAN amendment.

**Explicitly endorsed by this reviewer:** minimal-write on locked flocks (correct inventive move); `free_cycle` as non-purchasable PlanCode; ads on locked orgs as reactivation inventory (legitimate blessing-in-disguise, worth stating trade-off); K50 pass as Invoice+Entitlement.

---

## Consolidated severity summary

| # | Finding | Source | Severity |
|---|---|---|---|
| F1 | Activation bypass via POST create path | zoom_out | 🔴 Blocker |
| F2 | Pass feature set contradicts plans.ts (Basic lacks ledger/docs) | inventive | 🟡 Major |
| F3 | Never-activated expiring orgs: undefined transition | inventive | 🟡 Major |
| F4 | Lock/minimal-write composition unspecified | zoom_out | 🟡 Major |
| F5 | Setup-archive sweep speculative; no notification model | zoom_out | 🟡 Major |
| F6 | User-seat limit unenforceable for existing members | inventive | 🟡 Major |
| F7 | Setup tier lacks count caps | inventive | 🟢 Nit |
| F8 | Pick-once rule security theater | inventive | 🟢 Nit |
| F9 | No instrumentation/measurement contract | inventive | 🟢 Nit |
| F10 | Problem §2 factual error (locked orgs see ads) | zoom_out | 🟢 Nit |
| F11 | PlanCode ripple consumers unenumerated | zoom_out | 🟢 Nit |
| F12 | minimal-write-only mode representation unstated | zoom_out | 🟢 Nit |
| F13 | "Route registration only" understates wiring | zoom_out | 🟢 Nit |

---

# Re-audit #1 (post-manual-edits)

Revisions verified: F1–F6 resolved as designed (collect endpoint, never-activated split, prefix-exemption composition, org-field banner, acquisition-invariant, factual fix). Both reviewers confirmed prior findings closed; new findings below stem from the revisions themselves.

## New findings

| # | Finding | Source | Severity |
|---|---|---|---|
| R1 | **Pass payment path unspecified → collides with `processPaymentEvent`**: if the pass reuses the existing webhook handler, success sets `org.planCode=<tier>` + `status='active'` + period fields → free_cycle org silently becomes a monthly subscriber and the renewal cron invoices them. Pass invoice must carry a non-plan `planCode` or the handler needs an entitlement branch; must not rewrite the free_cycle subscription's period fields. | zoom_out | 🔴 Blocker |
| R2 | **`free_cycle` Subscription status never specified**: existing sweeps require `status='active'` (past_due sweep suspends after 7d; `trialing`+null never expires). Must state: `status='active'`, `planCode='free_cycle'`, exempt from renewal invoicing. | zoom_out | 🟡 Major |
| R3 | **Tier-pass arbitrage vs. possession invariant**: pass grants tier limits for 7 days but acquired users/flocks persist after expiry (limits gate acquisition, not possession) — ~1 week of Business pricing buys permanent Business-scale holdings, renewable forever. Needs pass-resource tagging/soft-demotion, feature-only pass limits, or explicit accept-and-price. | catalyst | 🟡 Major |
| R4 | **Pending allowlist not plan-scoped**: pending-flock writes (chick adds, feed purchases) keyed only on `chicksCollected=false` — may survive into suspended/locked orgs (post-paywall write channel) and allow ~6mo of free commercial data accumulation pre-activation. Predicate must be `firstFlockActivatedAt IS NULL`; consider non-financial "purchase intent" records for pending flocks. | catalyst | 🟡 Major |
| R5 | **`freeCycleOuterBoundAt` storage location missing** from schema fields — must live on subscription `currentPeriodEnd` (with R1's warning) or be a new column. | zoom_out | 🟡 Major |
| R6 | **Picked-flock `cancelled` is a lifecycle hole**: cancelling the picked flock leaves free_cycle with dead pick + `freeCyclePickUsed=true`, no termination/re-pick path. | zoom_out | 🟡 Major |
| R7 | **`archivedAt` read-only enforcement + activity signal unspecified**: nothing suspends setup orgs (trialEndsAt=null forever); "90 days since last activity" needs a defined timestamp (last login vs last mutation). | zoom_out | 🟡 Major |
| R8 | **Un-collect forbidden = no error-correction path**: fat-fingered collection has no self-serve or support remediation; recommend bounded undo window (until first child record written). | catalyst | 🟡 Major |
| R9 | Collect stamps `trialEndsAt=now+14d` unconditionally → migrated orgs get silent +12d extension; specify `GREATEST(existing, now+14d)` or "only if null". | catalyst | 🟢 Nit |
| R10 | Minimal-write CRUD/auto-post semantics unstated: may locked orgs edit/delete mortality/feed/water records? Do minimal-write feed purchases fire `auto-post.service` journal entries in suspended orgs? Declare create+amend-unposted, no delete. | catalyst | 🟢 Nit |
| R11 | Re-pick rule can strand wrong flock: once-ever pick + flock completing early leaves live flocks unwritable; allow re-pick while no child records written against current pick (or cap at 2). | catalyst | 🟢 Nit |
| R12 | `free_cycle` flock-creation semantics unspecified: does a second pending flock creation 402? Interaction with pick gate unstated. | zoom_out | 🟢 Nit |
| R13 | "mortality/feed/water prefixes" ambiguous at URL level — must enumerate exact prefixes (`/mortality-events`, `/feed-records`, `/water-records` for records; `/feed-purchases`, `/feed-bags` procurement stays locked); allowlist and exemption list must match verbatim. | zoom_out | 🟢 Nit |
| R14 | `POST /:id/collect` date inputs unspecified: `startDate` drives age/day calcs — endpoint should accept backdatable `collectionDate`. | zoom_out | 🟢 Nit |
| R15 | Cron file target wrong: item 18 says `core/cron/cron.service.ts` (registry wrapper only) — should be `main.ts` cronJobs registry + `billing.service.ts`. | zoom_out | 🟢 Nit |
| R16 | `effectiveTierLimits` must inherit `TenantOverride.limitsJson` merge like `getEffectivePlanLimits` or staff overrides silently stop applying during passes. | zoom_out | 🟢 Nit |

## Re-audit verdict

Stage 5 re-audit cap reached (1 of 1). Architectural direction remains sound; R1 (Blocker) and R2–R8 (Majors) are spec-level holes that will produce divergent or broken implementations — all are one-to-few-line design decisions, no re-architecture needed. Recommend resolving in doc before Stage 6; residual nits R9–R16 can be folded into the same edit pass.

## Resolution (egm-resolve pass, author-approved)

All 16 findings resolved in `docs/designs/free-cycle-monetization.md`:

- **R1:** pass invoices carry non-plan `planCode='tier_pass_7d'` + entitlement metadata; `processPaymentEvent` entitlement branch returns before the subscription-update path (OQ-6, CUJ 4, billing flow, items 6/9).
- **R2/R5:** `free_cycle` subscription = `status='active'`, `planCode='free_cycle'`, `currentPeriodEnd`=+10wk doubles as outer bound; renewal-exempt by planCode (OQ-3, CUJ 2, schema, items 6/17/18).
- **R3:** accept-and-price — pass-acquired resources persist per possession invariant; weekly>monthly pricing self-corrects (OQ-6, author decision).
- **R4:** pending allowlist scoped to `firstFlockActivatedAt IS NULL`; post-activation pending flocks read-only; feed purchases keep normal financial side-effects, bounded by archive sweep (OQ-4 sub-bullets, author decision).
- **R6:** picked-flock cancel/complete/close → suspend (OQ-3, CUJ 3).
- **R7:** `lastActiveAt` org field + `archivedAt` read-only check in `authenticate()`; first login clears `archivedAt` (OQ-5, CUJ 5, items 14/18).
- **R8:** un-collect window (<24h OR no child records) for free orgs only; paid orgs unrestricted (CUJ 1, enforcement points, item 12, author decision).
- **R9:** `trialEndsAt = max(existing, now+14d)` (CUJ 1, enforcement points).
- **R10:** minimal-write = create + amend unposted, no delete; auto-post declared (schema notes, enforcement points).
- **R11:** `freeCyclePickUsed` boolean → `freeCyclePickCount Int`; re-pick until first non-minimal child record on current pick (schema, CUJ 2, enforcement points, items 1/11/12).
- **R12:** free_cycle flock limit counts collected flocks; pending capped at 3/org (enforcement points).
- **R13:** exact exempt prefixes enumerated — `/mortality-events`, `/feed-records`, `/water-records` only (enforcement points, item 14).
- **R14:** `POST /:id/collect` accepts backdatable `collectionDate` (CUJ 1, enforcement points, item 12).
- **R15:** item 18 retargeted to `main.ts` + `billing.service.ts`.
- **R16:** `effectivePlanFeatures`/`effectiveTierLimits` inherit `TenantOverride` merge (enforcement points, item 7).
