# Stage 7 — Critic Review

**Target:** `docs/designs/free-cycle-monetization.md`, FeatureRange lines 1–273
**Standard:** `feature-spec-standard` (design_critic, structural); style per persona
**Context:** `docs/MONETIZATION_PLAN.md`, `docs/ADVERTISING_PLAN.md`, `concepts_brief.md`
**Reviewers:** design_critic (`egm:egm-design`), structural (`egm:egm-structural`), style (`egm:egm-style`) — all leg-1 plugin profiles, direct dispatch

## Consolidated findings

| # | Finding | Reviewer | Severity |
|---|---|---|---|
| C1 | **"Outer bound" is not a bound**: post-`currentPeriodEnd` minimal-write-only mode is derived solely on picked flock `status='active'` with no expiry — a farmer who never closes the flock gets mortality/feed/water writes (incl. auto-posting feed costs) indefinitely at zero cost. Violates the "time-boxed, not permanent" Non-Goal; reintroduces permanent-free-tier through a side door. Needs a hard terminal condition (minimal-write expiry, absolute flock-age cap, or required closure). | design_critic | 🔴 Blocker |
| C2 | **Feed-purchase contradiction**: OQ-3/line 156 say minimal-write = mortality/feed-**records**/water-**records** only, `/feed-purchases`+`/feed-bags` stay locked — but line 147 says "feed purchases during minimal-write DO auto-post journal entries." If literal, locked orgs keep generating AP/journal writes inside "minimal" state. Rewrite line 147 to name exact route prefixes. | design_critic | 🟡 Major |
| C3 | **Pending feed-purchase "bounded risk" is false**: archive sweep keys on `lastActiveAt` inactivity — an engaged org accrues supplier AP/journal entries indefinitely with no trial clock. Bound is disengagement, not time. Needs absolute cap (purchase count/amount, pending-state time limit, or collection-before-Nth-purchase). | design_critic | 🟡 Major |
| C4 | **Ad-policy resolver inputs unspecified**: `resolveAdPolicy(org)` must read raw `Subscription.status`/`planCode` + org fields, NOT `getEffectivePlanCode` — suspended orgs resolve to `'basic'` and would silently lose ads, reproducing the aliasing bug being fixed. Pin inputs + test suspended-free_cycle vs suspended-basic. | design_critic | 🟡 Major |
| C5 | **No economics**: pass pricing defined only as "weekly > monthly equivalent" (ambiguous formula, no price points, K214 unexplained); house ads have zero committed advertisers, no fill-rate assumption, no kill-criterion — unfalsifiable business case. Needs pricing table, fill-rate/revenue assumption, order-of-magnitude math. | design_critic + style | 🟡 Major |
| C6 | **Missing risks/failure-modes section** (standard-required): entitlement uniqueness ambiguous (partial index OR app check), no idempotency key on pass purchase, no refund/chargeback reversal, cron re-run behavior unspecified, dangling `freeCycleFlockId` on flock DELETE undefined, denormalized `Organization.planCode` sync unaddressed, renewal-sweep ordering vs `currentPeriodEnd` unspecified. | design_critic + structural | 🟡 Major |
| C7 | **Pricing comparison ambiguous** (style M1): "weekly price above monthly equivalent" self-contradictory; three phrasings differ; K214/mo-equivalent underived. State formula once or concrete prices. | style | 🟡 Major |
| C8 | **Triple-stated rules**: OQ resolutions duplicate enforcement-point mechanics near-verbatim — divergence guaranteed. Keep decision+rationale in OQs, mechanics in Enforcement, cross-reference. | style | 🟡 Major |
| C9 | **Run-on normative sentences**: CUJ-1 `Then` (~6 behaviors), CUJ-4 `Then`, minimal-write composition (~120-word sentence). Convert to bullet lists. | style | 🟡 Major |
| C10 | **"closed" not a FlockStatus**: vocabulary says "close/closed" but enum is `active\|sold\|completed\|cancelled` (`closed` is BatchStatus). Standardize termination vocabulary. | design_critic | 🟢 Nit |
| C11 | **Signup provisioning ambiguity**: `getOrCreateSubscription` lazily provisions `trialEndsAt=now+14d` for legacy orgs — spec should state both paths; never-collecting active org stays `trialing` indefinitely with nominal Business features (pending gate does real restriction) — state as accepted. | design_critic | 🟢 Nit |
| C12 | **Stale sibling docs**: `ADVERTISING_PLAN.md` documents free-tier-only ads/`shouldShowAds`/`remove_ads_addon` — all invalidated; item 25 amends only `MONETIZATION_PLAN.md`. Also `MONETIZATION_PLAN.md` §1.3 still asserts "free tier always exists." | design_critic | 🟢 Nit |
| C13 | **Ads-on-locked churn/PR risk unanalyzed**: house ads adjacent to 402 paywall for delinquent *paying* customers — brand-risk trade-off worth surfacing. | design_critic | 🟢 Nit |
| C14 | **"Rejected by author" attribution**: standard prohibits unattributed maintainer rejection; compress to "Rejected (author decision): …"; link review artifacts where referenced (e.g., Stage-5 F1). | structural + style | 🟢 Nit |
| C15 | **CUJ numbering asymmetric**: `CUJ 2b` sibling breaks sequence — renumber or name. | structural | 🟢 Nit |
| C16 | **Comprehension carryover** (from Stage 6, still open): product/terms undefined (poultry app, org/flock, plan tiers+currency, Phase 4b/house ads, code symbols, DPA, Flutterwave, AdSense/AdMob, 2026-11-11 history, HTTP 402); un-collect endpoint ambiguous (`DELETE /:id/collect` vs `POST /:id/uncollect`); "free orgs" undefined; pass prices marked undecided; external docs unverifiable. | comprehension | 🔴/🟡 (see comprehension_report.md) |
| C17 | **Misc style nits**: "accidentally" editorializing (line 21); "declared deliberately" tic ×2; "4–6 weeks" unverified quantification; vague "roughly one production cycle" vs precise bound; separator-length inconsistency; OQ strikethrough convention undeclared. | style + structural | 🟢 Nit |

## Severity summary

- 🔴 Blockers: 1 (C1 — outer bound has no terminal condition)
- 🟡 Majors: 8 (C2–C9)
- 🟢 Nits: 8 (C10–C15, C17) + Stage-6 comprehension backlog (C16)

## Reviewer dispatch

| Reviewer | Leg | Notes |
|---|---|---|
| design_critic | `egm:egm-design` (leg 1) | verified against live code |
| structural | `egm:egm-structural` (leg 1) | — |
| style | `egm:egm-style` (leg 1) | — |

## Resolution (egm-resolve pass, author-approved)

All findings addressed in `docs/designs/free-cycle-monetization.md`:

- **C1:** minimal-write-only now time-boxed — expires `currentPeriodEnd + 4wk` (~14wk max) → full suspend; "always terminal" stated in OQ-3, CUJ 4, state machine, Goals, item 6 (author decision).
- **C2:** minimal-write record rules rewritten — create+amend unposted, no delete, NO auto-post journal entries; procurement routes stay locked (schema notes, enforcement points).
- **C3:** pending feed purchases capped at 20 records/org → 402 (OQ-4, enforcement points).
- **C4:** `resolveAdPolicy` inputs pinned to raw `Subscription.status`/`planCode` + org fields + Entitlement — never `getEffectivePlanCode`; test matrix rows specified (OQ-8, ad-policy bullet).
- **C5:** pricing formula `weekly = ceil(monthly ÷ 4.33 × 1.25)` + example (Basic K150→~K44/wk); Tracked Open Items section for price points + ad fill kill criterion (OQ-6, Overview, Goals, CUJ 5).
- **C6:** new "Risks & Mitigations" section — idempotency key, invoiceId-keyed grants, chargeback revocation, cron idempotency, planCode sync, sweep ordering, dangling-pick DELETE block, un-collect transaction.
- **C7/C8/C9:** formula stated once; OQ-vs-Enforcement canonical note added; CUJ 1/4/5 `Then` blocks converted to bullets; minimal-write bullet split.
- **C10:** "closed" vocabulary purged — `completed`/`cancelled` only.
- **C11:** both provisioning paths documented in Migration & rollout.
- **C12:** `ADVERTISING_PLAN.md` amendment added; `MONETIZATION_PLAN.md` §1.3 stale assertion flagged.
- **C13:** ads-on-locked brand risk recorded as accepted trade-off (OQ-8).
- **C14:** "Rejected by author" → "Rejected (author decision; …)" throughout.
- **C15:** CUJs renumbered 1–6 (2b eliminated).
- **C16 (comprehension backlog):** product/org/flock/tiers/currency/Phase 4b/house-ads/DPA/Flutterwave/AdSense-AdMob/HTTP 402 all defined in Overview; un-collect endpoint fixed to `POST /:id/uncollect`; "free orgs" defined; pass prices marked tracked open item.
- **C17:** "accidentally"→"as a side effect", "declared deliberately" deduped, "4–6 weeks"→"typically", Goals bound made precise, OQ convention note added.
