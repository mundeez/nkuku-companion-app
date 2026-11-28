# Stage 8 — Intermediate Zoom Out Review

**Target:** `docs/designs/free-cycle-monetization.md` (full file, ~401 lines)
**Standard:** `zoom-out-standard`
**Context:** `docs/MONETIZATION_PLAN.md`, `docs/ADVERTISING_PLAN.md`, `concepts_brief.md`, plus prior reports `zoom_out_report.md`, `comprehension_report.md`, `critic_report.md`
**Reviewer:** `egm:egm-zoom-out` (leg-1 plugin profile, direct dispatch)

## Prior-resolution verification

All claimed resolutions verified against doc and live code: C1 terminal bound (coherent derived-state chain), C2/C3 minimal-write prefixes + 20-purchase cap, C4 raw-field ad-policy resolver (verified `plan-store.ts:148` alias + `getEffectivePlanCode` consumers), R1–R16 pass-payment collision / subscription status / sweep ordering / dangling-pick / TenantOverride / CUJ renumbering / Risks section / terminology. Owner-bypass claim verified (`check-flock-locked.ts:23`); `chicksCollected` payload bypass verified (`routes.ts:484,573`).

## New findings (introduced/exposed by recent changes)

| # | Finding | Severity |
|---|---|---|
| Z1 | **`sold` flock status creates permanent free_cycle limbo** — termination conditions key on only 2 of 4 `FlockStatus` values (`completed`/`cancelled` → suspend; `active` → minimal-write). A picked flock at `sold` (reachable via owner PATCH, `routes.ts:586`) leaves org in free_cycle forever: no writable flock, no minimal-write, no suspend, ads indefinite — reintroduces the non-terminal hole C1 closed. Fix: include `sold` in terminal set (or treat as live for minimal-write) — one line in OQ-3/CUJ 4. | 🟡 Major |
| Z2 | **Trial-expiry split has no migration path for existing orgs** — `firstFlockActivatedAt` is a new nullable column; every pre-deploy org has null, including `trialing` orgs with `chicksCollected=true` flocks. They'd take the never-activated pay-or-lock path — the exact mid-cycle cliff this design removes; default pick also has no activation timestamp to sort by. Fix: split on "exists flock with `chicksCollected=true`" (query, not stored field) + pick by `collectionDate`/`createdAt`, OR one-time backfill of `firstFlockActivatedAt`. | 🟡 Major |
| Z3 | Pass price suggestion (~K60–70/wk) contradicts fixed formula (K44/wk Basic) — implementer seeding `plans.ts` hits a fork. Fix: align suggestion to formula or drop numbers. | 🟢 Nit |
| Z4 | `invoiceId` uniqueness relied on for idempotent grants but not declared `@unique` in Entitlement schema — money bug on webhook retry. Fix: `invoiceId Uuid? @unique`. | 🟢 Nit |
| Z5 | "Free orgs" un-collect eligibility ambiguous for `free_cycle` orgs (active non-paid subscription — does the paid carve-out include it?). Fix: define as "no paid plan subscription and no active Entitlement (free_cycle/suspended/setup all count as free)". | 🟢 Nit |

## Verdict

Right altitude; no speculative abstractions; Stage 6/7 additions verified. **Conditionally approvable after fixing Z1 + Z2** (both one-to-few-line spec fixes); Z3–Z5 fold-in nits.

## Resolution (egm-resolve pass, author-approved)

All five findings fixed in `docs/designs/free-cycle-monetization.md`:

- **Z1:** `sold` added to the terminal flock-status set everywhere — OQ-3, CUJ 4, state machine, pick+gate bullet, cron termination, items 6/11. Picked flock `completed`/`cancelled`/`sold` → suspend; minimal-write still derives only on `status='active'`.
- **Z2:** legacy-org backfill specified — deploy migration sets `firstFlockActivatedAt` = earliest collected flock's `collectionDate ?? createdAt` for orgs with ≥1 `chicksCollected=true` flock; default pick = latest `collectionDate ?? createdAt` (Migration & rollout + item 1).
- **Z3:** item 3 price suggestion replaced with the canonical OQ-6 formula (~K44/wk Basic-equivalent).
- **Z4:** `Entitlement.invoiceId` declared `@unique` in schema notes and item 1.
- **Z5:** "free orgs" defined at CUJ 1 (no paid plan subscription AND no active Entitlement; setup/trialing/free_cycle/suspended all count as free) and referenced consistently in enforcement points + item 12.
