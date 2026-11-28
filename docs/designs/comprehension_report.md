# Stage 6 — Comprehension Test

**Target:** `docs/designs/free-cycle-monetization.md`
**FeatureRange:** lines 1–273 · **DetailedRange:** lines 274–end
**Reviewer:** `egm:egm-comprehension` (direct dispatch, plugin profile leg 1)
**Context:** none (document alone, per spec — no document standard)

## Paraphrase: Feature Spec

This document redesigns the monetization lifecycle of the Nkuku Companion App, a poultry-farm management product (though this is never stated — the reader must infer it from "broiler flocks," "chicks," and "bird-rearing"). Today, every new organization ("org") gets a 14-day trial starting at signup; when it expires, a daily cron locks the org read-only with HTTP 402 until it pays. The already-shipped advertising system (called "Phase 4b," never explained) has no real audience because paying "Basic" subscribers see ads while trial users see none.

The proposal: signup/setup becomes untimed; flocks exist in a "pending" state until a user taps "Mark as collected" on the flock overview, which starts the 14-day trial. At trial end, orgs that activated a flock enter a new non-purchasable `free_cycle` plan: one user-picked flock stays fully writable, other flocks degrade to read-only plus minimal write access (mortality/feed/water records only), premium features are gated behind paywalls, and house-sold ads appear — for up to ~10 weeks, after which a still-live flock drops to minimal-write-only rather than a hard lock. Orgs that never activated a flock go straight to the existing pay-or-lock path. A new "7-day tier pass" lets free_cycle orgs buy any paid plan's full feature set for 7 days at a weekly price above the monthly equivalent, paid via Flutterwave checkout. The ad system is re-targeted to free_cycle, grandfathered zero-price, and locked orgs; the monthly "remove ads" add-on is retired with a migration path. Open questions are all marked resolved with detailed decisions; alternatives A–J are each rejected with reasons.

## Paraphrase: Implementation Plan

A file-by-file build plan: modify the Prisma schema to add org fields (`firstFlockActivatedAt`, `freeCycleFlockId`, `setupWarnedAt`, `archivedAt`, `lastActiveAt`, etc.) and a new `Entitlement` table; add a `free_cycle` plan code and per-tier weekly pass pricing in `plans.ts`/`plan-store.ts`/seeds; extend `billing.service.ts`'s daily cron to handle the trial→free_cycle split, termination checks, and setup-archive sweep; add an entitlement branch to `processPaymentEvent` that grants passes without touching the subscription row; create `entitlement.service.ts`; extend `check-flock-locked.ts` into `check-flock-writable` enforcing pending-flock, pick, and minimal-write rules; make `chicksCollected` settable only via a new `POST /:id/collect` endpoint; add `POST /billing/pass/purchase` and `POST /organizations/free-cycle-pick` routes; create `core/ads/policy.ts` with a per-state ad matrix; update web components (collect toggle, pick dialog, pass CTA, archive banner) and mobile screens; update two referenced planning docs and AGENTS.md; and verify via new unit/integration tests plus a manual smoke walkthrough. Roughly 35+ new test assertions are expected.

## Comprehension Findings

1. **Blocker** — Product never defined (lines 11, 19, 30, etc.): naive reader cannot tell this is poultry/broiler farm management; "flock," "chicks," "birds," "production cycle" used pervasively without definition. **Fix:** one-sentence intro — "Nkuku Companion App is a poultry farm management app where an 'org' is a farm tenant and a 'flock' is a group of chickens raised together."

2. **Major** — Plan tiers/prices unexplained (lines 11, 19, 46, 63, 95, 287): Basic/Grower/Business, K150/K250/K800/mo, "Business-level trial," K-currency never defined. **Fix:** short "Plans & currency" note naming tiers, price points, ZMW = Zambian Kwacha.

3. **Major** — "Phase 4b" and "house ads" never defined (lines 11, 21, 32, 64, 158, 187). **Fix:** one sentence — Phase 4b = previously shipped advertising module; house ads = self-sold non-network campaigns.

4. **Major** — Internal code symbols unexplained (lines 53–58, 152–160, 300, 313): `PlanCode`/`PLAN_CODES`, `getEffectivePlanCode`, `processPaymentEvent`, `check-flock-writable`/`checkFlockNotLocked`, `TenantOverride.limitsJson`, `Entitlement`, `shouldShowAds`. **Fix:** brief glossary line each or source links.

5. **Major** — "DPA" used twice without expansion (lines 34, 266). **Fix:** expand once as "Zambia Data Protection Act."

6. **Major** — Flutterwave never identified as payment gateway (lines 95, 169, 305). **Fix:** "Flutterwave (payment gateway) checkout."

7. **Major** — AdSense/AdMob named without definition (lines 187, 42, 47, 218, 256). **Fix:** "(Google's web/mobile ad networks)" on first use.

8. **Major** — "2026-11-11 retirement" / "approved monetization plan" cited as invisible prior decisions (lines 11, 21, 43, 211). **Fix:** one-sentence summary or link to `MONETIZATION_PLAN.md`.

9. **Nit** — "402" never stated as HTTP 402 Payment Required (lines 78, 90, 132, 153, 156, 191). **Fix:** expand on first use.

10. **Nit** — Un-collect endpoint ambiguous: "`DELETE /:id/collect` or `POST /:id/uncollect`" vs. "un-collect endpoint" (lines 152 vs 316). **Fix:** pick one, state once.

11. **Nit** — Un-collect condition phrasing ambiguous; "free orgs" undefined category (lines 72 vs 152). **Fix:** define eligibility set; unify condition wording.

12. **Nit** — Pass weekly prices explicitly undecided, buried in file-change note (line 287). **Fix:** mark as tracked open item.

13. **Nit** — `MONETIZATION_PLAN.md`/`ADVERTISING_PLAN.md` referenced but unverifiable for self-contained reader (lines 198, 270, 347–348). **Fix:** one-line summary of relevant prior content or mark as external references.
