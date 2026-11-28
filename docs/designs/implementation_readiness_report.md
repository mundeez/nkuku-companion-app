# Stage 9 — Implementation Readiness Test

**Target:** `docs/designs/free-cycle-monetization.md`, DetailedRange lines 319–402
**Standard:** `implementation-readiness-standard` (implementation_readiness, codebase_details); style per persona
**Context:** `docs/MONETIZATION_PLAN.md`, `docs/ADVERTISING_PLAN.md`, `concepts_brief.md`
**Reviewers:** implementation_readiness (`egm:egm-implementation-readiness`), codebase_details (`egm:egm-codebase-details`), style (`egm:egm-style`) — all leg-1 plugin profiles, direct dispatch; both standard-bearing reviewers verified against live code

## Consolidated findings

| # | Finding | Reviewer | Severity |
|---|---|---|---|
| I1 | **`Invoice.metadata` does not exist** — the pass flow's `metadata.entitlementPlanCode`/`entitlementKind` carrier has no column; `Invoice` schema (schema.prisma:281–311) has no JSON extras field and item 1 adds none. Pass `planCode='tier_pass_7d'` doesn't encode the tier, so the tier must persist somewhere recoverable at webhook time. Unimplementable as written — Zero-Decision violation. | codebase_details + impl_readiness | 🔴 Blocker |
| I2 | **Pass invoice row shape under-specified** — `Invoice.subscriptionId` is a required non-nullable FK and `billingCycle` is a required enum (`monthly\|cycle_3mo\|annual`); plan never states which subscription the pass invoice attaches to (free_cycle row?) nor which cycle value a 7-day pass carries. | codebase_details + impl_readiness | 🔴 Blocker |
| I3 | **Pass price storage undefined** — `PlanPrice.billingCycle` uses the same `BillingCycle` enum; no weekly cycle exists. Storing pass prices as `billingCycle='monthly'` rows would corrupt `getPrice()`. Must name mechanism: extend enum + `PlanPricing` shape, new table, JSON column, or code constants. | impl_readiness | 🔴 Blocker |
| I4 | **`core/ads/plans-addon.ts` does not exist** — only `ad-serving.service.ts` under `core/ads/`; add-on logic lives in `core/billing/addons.ts` (+ feature-gate, billing routes). Item 8's Modify target is phantom (ADVERTISING_PLAN.md is stale). | codebase_details + impl_readiness | 🟡 Major |
| I5 | **`POST /organizations/free-cycle-pick` module ownership wrong** — path mounts under `/api/v1/organizations` (organizations module) but item 12 files it under `broiler-flocks/routes.ts` → would mount at wrong prefix. Belongs in `modules/organizations/routes.ts` (item 17). | codebase_details + style + impl_readiness | 🟡 Major |
| I6 | **`feed-purchases` module missing from item 15** — it's the module that must enforce the pending 20-purchase cap and pending allowlist; also `medication`/`environmental`/`chick-additions` aren't module dirs (actual: `medication-records`, `environmental-records`; chick-additions is a route inside broiler-flocks). Cap has no listed enforcement file. | codebase_details + style | 🟡 Major |
| I7 | **`checkSetupTier` default-deny scope unspecified** — many mutation surfaces unclassified (overhead, batches, expansion-plan, lighting-temperature-schedules, vaccine-inventory, supplier-templates, account, media, support, users, finance, dashboard, projections); plan never states default for unlisted modules. | codebase_details | 🟡 Major |
| I8 | **Refund/chargeback revocation has no implementation step** — Risks promises entitlement revocation but `processPaymentEvent` has no refund branch and no item lists the change. | codebase_details | 🟡 Major |
| I9 | **Analytics sink undefined** — "emit lifecycle analytics events" names no mechanism (no tenant analytics-event table exists; only AdEvent/PaymentEvent/PlatformAuditEvent). | codebase_details + impl_readiness | 🟡 Major |
| I10 | **One-active-pass enforcement mechanism unresolved** — "service layer + DB check constraint OR app-level guard": CHECK can't express temporal uniqueness; partial index not expressible in Prisma → must hand-author SQL or accept app-only. Pick one. | style + impl_readiness | 🟡 Major |
| I11 | **`check-flock-writable` naming ambiguous** — is it a rename, new file, or new export in `check-flock-locked.ts`? | style | 🟡 Major |
| I12 | **Item 6 billing.service.ts bullet is a ~7-change run-on** — unauditable; split into sub-bullets. | style | 🟡 Major |
| I13 | **`shouldShowAds`→policy return-shape ripples unspecified** — `resolveAdPolicy` returns `{banner,native}` but 3 callers expect boolean; mapping rule + caller updates unstated. | impl_readiness | 🟢 Nit |
| I14 | **Subscription-info payload file wrong** — canonical endpoint is `GET /api/v1/billing/subscription` (billing routes), not organizations routes; also `GET /me/access` `state` field needs `free_cycle`/minimal-write values — which payload(s) get the new fields unstated. | codebase_details | 🟢 Nit |
| I15 | **Minimal-write auto-post suppression is moot** — verified none of mortality/feed-records/water-records post journals today; resolve conditional to definitive "no suppression needed" (feed-purchases does post but stays locked). | codebase_details | 🟢 Nit |
| I16 | **Personal-data export allowlist entry is a no-op** — it's a GET; `authenticate()` only gates mutations. Remove or reword (guarantee comes from read access, not the allowlist). | codebase_details | 🟢 Nit |
| I17 | **`trialEndsAt=null` sibling fields unspecified** — `currentPeriodStart/End` also stamped from trialEnd; lazy `getOrCreateSubscription` create path also needs the null rule stated. | codebase_details | 🟢 Nit |
| I18 | **Entitlement relations/cascade + DPA scope unspecified** — no relation to Organization/Invoice, no onDelete behavior; org purge/DPA export scope unaddressed. | impl_readiness | 🟢 Nit |
| I19 | **`free_cycle` "1 writable flock" limit mislabels** — `PlanLimits.maxActiveFlocks` counts status='active' flocks; writability is the pick-gate, not a plan limit. Reword. | codebase_details | 🟢 Nit |
| I20 | **Mobile "plan-status screen" target vague** — no such screen; actual candidates `locked_screen.dart`, `suspended_screen.dart`, `more_screen.dart`, `account_settings_screen.dart`. | impl_readiness | 🟢 Nit |
| I21 | **Style nits:** "most recent flock"→"most recently activated"; "post-flag orgs" undefined; redundant "formula is canonical"; "(or pass.routes.ts)" undecided filename; "first login"→"first successful login"; `freeCycleOuterBoundAt` defined-then-disclaimed; "Verify each planCode site" lacks method; `pnpm vitest run`→`pnpm run test:unit`; "~35+ assertions" ungrounded estimate; smoke-test bullet run-on. | style | 🟢 Nit |

## Severity summary

- 🔴 Blockers: 3 (I1 Invoice.metadata, I2 invoice row shape, I3 pass-price storage)
- 🟡 Majors: 9 (I4–I12)
- 🟢 Nits: 9 (I13–I21)

## Reviewer dispatch

| Reviewer | Leg | Notes |
|---|---|---|
| implementation_readiness | `egm:egm-implementation-readiness` (leg 1) | — |
| codebase_details | `egm:egm-codebase-details` (leg 1) | verified every path/name against repo |
| style | `egm:egm-style` (leg 1) | no document standard (per stage spec) |

---

## Resolution

All 21 findings resolved in `docs/designs/free-cycle-monetization.md` (2026-… session continuation). User-approved design decisions: I1–I3 resolved as **BillingCycle enum + `Invoice.metadata Json?`**; I9 resolved as a new **`OrgLifecycleEvent` table**.

| # | Disposition | Applied change |
|---|---|---|
| I1 | PROPOSE FIX (approved: enum + metadata Json) | `BillingCycle` enum gains `'pass_7d'`; `Invoice.metadata Json?` added as the tier carrier; schema § + item 1 updated. |
| I2 | PROPOSE FIX (approved) | Pass invoice fully specified: `billingCycle='pass_7d'`, `subscriptionId` = org's `free_cycle` subscription row, `periodStart/End` = now/+7d, `metadata={entitlementPlanCode, entitlementKind}`; OQ-6 payment path, CUJ 5, flow diagram, item 9 all updated consistently. |
| I3 | PROPOSE FIX (approved) | `pass_7d` `PlanPrice` rows (one per paid tier per currency, `billingCycle='pass_7d'`, formula `ceil(monthly ÷ 4.33 × 1.25)`); seeds item extends `CYCLES`/`PlanPricing`; `getPrice()` corruption risk documented. |
| I4 | PROPOSE FIX | Phantom `core/ads/plans-addon.ts` removed; item 8 targets only `core/billing/addons.ts` + its call sites. |
| I5 | PROPOSE FIX | `POST /organizations/free-cycle-pick` moved to item 17 (`modules/organizations/routes.ts`); item 12 note added. |
| I6 | PROPOSE FIX | Item 15 module list corrected (`feed-purchases`, `medication-records`, `environmental-records`; chick-additions noted as broiler-flocks routes); `feed-purchases` POST owns the 20-record pending cap. |
| I7 | PROPOSE FIX | `checkSetupTier` declared explicit-allowlist/default-deny with unlisted mutation surfaces enumerated (enforcement points + item 16). |
| I8 | PROPOSE FIX | Refund/chargeback branch added to `processPaymentEvent` spec (item 6) + Risks section already promised it — now backed. |
| I9 | PROPOSE FIX (approved: LifecycleEvent table) | New `OrgLifecycleEvent` model in schema § + item 1; cron writes event rows (item 18); NFR instrumentation + Risks idempotency reference it; DPA export/purge scope noted. |
| I10 | PROPOSE FIX | One-active-pass = service-layer guard + hand-authored partial unique index in migration SQL (Prisma can't express temporal uniqueness) — items 1, 7. |
| I11 | PROPOSE FIX | `check-flock-writable` declared the renamed/extended export of `checkFlockNotLocked` in `check-flock-locked.ts` — item 11. |
| I12 | PROPOSE FIX | Item 6 split into 5 sub-bullets (signup/lazy trial shape, cron split, termination, invoice exemptions, payment-event branches). |
| I13 | PROPOSE FIX | `shouldShowAds` transition mapping stated: returns `policy.banner \|\| policy.native`; named its 3 boolean callers. |
| I14 | PROPOSE FIX | Both payloads specified: `GET /billing/subscription` (canonical) + `GET /organizations/me/access`; `/me/access` `state` gains `free_cycle`/minimal-write values; `freeCycleOuterBoundAt` disclaimer removed (= `currentPeriodEnd`). |
| I15 | PROPOSE FIX | Minimal-write auto-post resolved definitively: verified none of the 3 modules posts today; regression assertion added (schema § + enforcement + item wording). |
| I16 | PROPOSE FIX | Personal-data export allowlist entry removed (GET unaffected); NFR Security wording corrected. |
| I17 | PROPOSE FIX | `currentPeriodStart/End = null` on untimed trial rows; lazy `getOrCreateSubscription` path emits same shape; cron skips null `trialEndsAt` (item 6 + activation trigger). |
| I18 | PROPOSE FIX | `Entitlement` relations specified: FK→Organization cascade, FK→Invoice, `invoiceId @unique`; `OrgLifecycleEvent` covers analytics; DPA/purge scope noted. |
| I19 | PROPOSE FIX | `free_cycle` limit reworded: `maxActiveFlocks` applies to *collected* flocks; writability is the pick-gate (schema § + item 3). |
| I20 | PROPOSE FIX | Mobile targets named: `locked_screen.dart` / `suspended_screen.dart` + flock detail screens (item 22). |
| I21 | PROPOSE FIX | Style nits applied: "most recently activated", "first successful login", pick-endpoint filename decided (`routes.ts`), redundant phrase removed, verification method for planCode consumers specified (grep command), `pnpm run test:unit`, assertion estimate de-grounded, smoke bullet split. |

**Residual:** none blocking. Comprehension-report (Stage 6) findings were resolved in the Stage-7 batch; no open items remain across stages 5–9.
