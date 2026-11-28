# Ad-Supported Post-Trial Cycle & Contextual Partner Offers (Nkuku Monetization Redesign)

* **Author:** Devin
* **Date:** 2026-11-27

## Overview

Replace the current "14-day trial → read-only lock" funnel with a monetized grace period: signup/setup is untimed but pre-activation flocks are in "setup mode" (overview page only — all record-keeping locked). When the user marks chicks collected, the flock becomes active and the 14-day Business-level trial starts (first activation only, once per org). After the trial, organizations enter a restricted "Free Cycle" state — one user-picked active flock, premium features gated, ads shown — lasting up to roughly one flock cycle. At free-cycle end they must pay or lose write access (read-only lock; personal-data export remains available per DPA). Premium-feature gates offer a **K50/7-day promotional pass** that unlocks Basic-tier features (except the 1-flock limit) and removes ads, pressuring upgrade to Basic (K150/mo). Ads are house-sold to agricultural suppliers first, with Google AdSense/AdMob network fallback later; ad surfaces are built ready within weeks while supplier sales proceeds as a milestone. Contextual "Partner offer" cards on paid tiers are deferred to a future phase pending real advertisers.

This is a brainstorm artifact, not an approved design. Seven Goldfish reviewers audited the anchored hypothesis against the shipped codebase and the locked decisions in `docs/MONETIZATION_PLAN.md` and `docs/ADVERTISING_PLAN.md`. The findings below are the consolidated critique.

## Analysis

### The single most important discovery: the ad system currently has no audience

Phase 4b shipped a complete house-ad stack (`AdCampaign`, `AdEvent`, serve/impression/click endpoints, web `AdSlot`/`AdNativeCard`, mobile `AdSlot`, platform-admin campaign UI, remove-ads add-on). But it was built to serve the `free` plan — which was **retired on 2026-11-11**. `shouldShowAds` now effectively resolves to `basic`, which means **paying Basic subscribers currently see ads** while trial and locked orgs see none. The v4 concept does not acknowledge this: it assumes a free audience that does not exist and leaves the current mis-targeting unaddressed. Whatever ships must first decide the explicit per-tier ad policy matrix (trial / free-cycle / basic / grower / business / locked) — the current boolean `shouldShowAds` cannot express it.

### Blockers — the concept cannot be built as stated

1. **"Free Cycle" has no representation in the plan/subscription model.** Today's lifecycle is `trialing → past_due (7-day grace) → suspended → 402 read-only lock`, all org-wide. A state where exactly one flock stays writable while others go read-only, with per-feature gates, requires a new `PlanCode` or subscription state, a flock-pick storage field, and per-flock write enforcement across ~10 record modules (growth/feed/water/mortality/vaccination/financial/etc.). None of this exists; the read-only lock is all-or-nothing per request.

2. **"Watch ad to unlock" is the largest net-new subsystem, disguised as a small feature.** The ad pipeline is display-only (`AdPlacement: banner|native`, `AdEventType: impression|click`). There is no rewarded format, no unlock ledger, no server-side proof of viewing — the only client signal is a fire-and-forget impression beacon that is trivially spoofable. A real implementation needs: new placement/event types, a grant table with TTLs, fraud-resistant verification (AdMob rewarded server-side callbacks — which require the AdMob account that does not exist yet), and a cap keyed to flock completion. Note AdSense has no rewarded format, so web cannot fulfill this promise symmetrically even after network activation.

3. **The activation-gated trial clock is exploitable and conflicts with three existing code paths.** `createSignupTrialSubscription` sets `trialEndsAt` at signup in all three registration flows. Gating the clock on chick-collection means: orgs that never collect get infinite free Business-level access (the abandoned-signup path is the majority path); `chicksCollected` is a user-toggleable PATCH field, so un-collect/re-collect could reset the clock; and demo-seeded orgs, grandfathered `basic` orgs, and comp'd tenants have no migration rule. The recommended fix (raised independently by two reviewers): a **dual clock** — an absolute signup cap (e.g., 14 days hard limit, matching the shipped plan) plus an activation-triggered *extension* when the first flock is collected, never user-controlled clock start.

4. **Mid-cycle lockout of live flocks is an animal-welfare and data-integrity problem.** During the 14-day Business trial a user can collect multiple flocks; at trial end all but one go read-only **while birds are still alive** — mortality, feed, and water must be recorded daily. The ~6-week cap can also expire before a Ross 308 (~6–8 weeks) finishes. The concept never defines which trigger wins (time cap vs. flock completion) and treats daily-record write access as a monetization lever rather than a safety requirement. At minimum: non-picked flocks need continued minimal write access for mortality/feed/water, and the cap-vs-completion precedence must be explicit.

5. **The K50/7-day pass conflicts with the shipped add-on machinery.** `remove_ads_addon` is a monthly recurring `Subscription` row (K40/mo, 3-day trial, auto-renewal cron). `BillingCycle` is `monthly|cycle_3mo|annual` only; there is no non-renewing duration model. A 7-day pass needs a new billing shape, expiry sweep, and precedence rules vs. the existing add-on — or the add-on must be explicitly retired with a migration path for existing subscribers. Note also K50/week ≈ K214/month exceeds Basic's K150/month — good pressure gradient, but the pass must not become a loophole that replaces upgrading.

### Major issues

6. **Paid-tier "Partner offers" reverse a locked decision and collide with "nothing near financial flows."** ADVERTISING_PLAN §0 locked "paid tiers ad-free"; the existing `document_search` placement is itself inside the financial/attachments workflow, so the concept's own rule would remove a shipped placement. Partner offers also need new `AdPage`/targeting dimensions (feed stage, vaccine context) that don't exist — targeting today is country + 4 page values only. If pursued, reviewers recommend a **separate model** from `AdCampaign` (different consent/tracking posture, separate metrics) and an explicit per-route allow/denylist.

7. **Contextual ad matching is behavioral profiling — DPA consent prerequisite.** Matching a vaccine offer to a user viewing the vaccination schedule processes behavioral data. ADVERTISING_PLAN §6 already defers a distinct ad-consent purpose under Zambia DPA; the design critic flagged this as a **hard prerequisite** before any contextual or paid-tier ad serving, not a follow-up.

8. **"Data export only on upgrade" collides with Zambia DPA portability rights.** The plan commits to data-subject export as a launch blocker. A locked-out user must still be able to export personal data; only premium *financial-report* exports (GAAP/CSV) can legitimately be gated. Two reviewers flagged this independently.

9. **Untimed setup = unbounded free tier via inaction + unbounded resource consumption.** A user who never collects chicks never pays and can create flocks/documents indefinitely at your cost (the shared Postgres already hit its connection ceiling once). Needs caps (e.g., max draft flocks, max uploads) or an inactivity timeout.

10. **Ad demand is unproven; the free window's cost is concrete.** House ads require a direct sales motion that doesn't exist yet — at zero impressions, CPM/CPC is unsellable and only flat sponsorship could close. Meanwhile the funnel gives away ~8 weeks of Business-level value before payment. No conversion-rate, RPM, or fill-rate assumptions are stated anywhere. The inventive reviewer proposed alternatives: outcome-based supplier placements (lead-gen/flat listing, sellable at zero volume) or deferring ads behind a user-count threshold while running partner "preferred supplier" badges free.

11. **Ad-blockers break the unlock mechanic.** The target demographic (farmers on mobile data) will have meaningful ad-block rates; a user who can't load the ad can't unlock and files "app is broken" tickets. If kept, unlock-ads should be first-party house creatives with a defined failure path.

12. **"Suspended orgs already see ads today"** — `shouldShowAds` resolves suspended subs to `basic`, and GETs pass the read-only lock. This may be desirable (locked users seeing "upgrade" ads is high-intent inventory) but it is currently accidental, not designed.

### Suggested additional ad-unlock candidates (author request)

If the mechanic survives review, candidates beyond disease-treatment details and PDF export: GAAP income statement/balance sheet views, document OCR + full-text search, extra users, priority alerts, CSV export — deliberately chosen as Basic-tier demos so each ad-watch markets the upgrade.

## Goals vs. Non-Goals

* **In-Scope Goals:**
  * Replace read-only-lock-at-day-14 with a time-boxed, ad-supported restricted state tied to one flock cycle.
  * Activation-aware trial timing that is fair to slow onboarders without being exploitable.
  * An explicit per-tier ad policy matrix covering trial, free-cycle, basic, paid tiers, and locked orgs.
  * House-sold supplier ad campaigns (existing Phase 4b rails) with a path to AdSense/AdMob later.
  * A defined ad-removal offer that pressures upgrade to Basic rather than undercutting it.
  * Paid tiers: only clearly-labeled, contextual, non-intrusive partner placements — pending DPA consent work.

* **Out-of-Scope Non-Goals:**
  * Interstitials, pop-ups, and forced/minimum-watch ads (re-affirmed rejection; store-policy risk).
  * Rewarded *video* ads before an AdMob account exists (AdSense has no rewarded format; web parity impossible).
  * A permanent free tier (explicitly retired 2026-11-11 — this concept must either reverse that decision deliberately or be reframed).
  * The deferred supplier marketplace (though partner-offer design should not preclude it).
  * Per-seat billing changes; Enterprise/white-label packaging.

## Alternatives Weighed

* **Rejected by reviewers — keep signup-triggered 14-day trial + existing past_due grace + read-only lock (status quo):** zoom-out and structural reviewers argue the current machinery already provides a bounded post-trial window; a "Free Cycle" is the retired free tier under a new name. Counter: the status quo monetizes nothing during the grace window and offers lapsed users no reason to return.
* **Rejected by reviewers — permanent freemium tier (the original framing):** user revised to time-boxed after discussion; permanent free re-litigates the 2026-11-11 retirement.
* **Rejected by author — "watch ad to unlock" (initial scope):** replaced by a K50/7-day promotional Basic access offer surfaced at premium-feature gates instead of ad-watch unlocks. Rewarded-ad mechanics deferred until ad-network accounts exist and inventory is real.
* **Rejected by author — ads in paid tiers as banners/interstitials:** replaced with contextual partner-offer cards only; reviewers still flag this as reversing the ad-free-paid decision and recommend a separate `PartnerOffer` model or dropping it. **Author decision: deferred to a future phase** — implement only after advertisers are secured; paid tiers stay fully clean until then.
* **Author decision — K50/7-day pass kept and defined:** a promotional 7-day pass that keeps the 1-active-flock restriction but unlocks the other Basic-tier features (ledger, documents/OCR, GAAP statements, exports, etc.) and removes ads. It **replaces** the existing monthly `remove_ads_addon` (retired — migration/deprecation path needed for any existing add-on subscribers). Billing shape must be designed as non-recurring/expiring against the current monthly-recurring add-on machinery (`BillingCycle` has no weekly/duration option today).
* **Author decision — DPA export fix accepted:** personal-data export remains available to locked orgs; only premium financial-report exports are gated behind payment.
* **Author decision — live-flock protection accepted:** non-picked flocks retain minimal write access (mortality/feed/water) during read-only states; cap-vs-flock-completion precedence to be defined in design.
* **Author decision — ads are a sales milestone first:** house-ad campaigns require direct supplier sales before launch; the ad surfaces/infrastructure should be built and ready within weeks so campaigns can activate when advertisers sign on.
* **Proposed by reviewers — dual-clock trial (absolute signup cap + activation extension):** resolves the exploitable activation-gated clock; not yet accepted or rejected by author.
* **Proposed by author — "setup mode" flock gating (partial resolution, under evaluation):** before chicks are collected, a flock shows only its overview page — all record-keeping functions stay locked until collection marks it active and starts the trial clock. This makes pre-activation valueless rather than merely unbounded, converting the exploit into an honest state, and reuses the same per-flock write-gate needed for Free Cycle demotion. Residual gaps identified in review: (a) org-level non-flock features (disease DB, suppliers, documents, ledger, invites) need an explicit setup-tier allowlist — suggested: reference data browsable, durable record creation blocked; (b) never-activate orgs still need a hygiene expiry/archive policy for storage; (c) first activation must be once-per-org-ever via an `Organization.firstFlockActivatedAt` field — un-collect/re-collect must never reset the clock; (d) does NOT fix day-14 demotion of multiple collected flocks or cap-vs-completion precedence; (e) ambiguity whether "overview only" scopes to the flock module or the whole app — recommendation: reference data stays browsable pre-activation as a free product preview.
* **Proposed by reviewers — supplier outcome monetization (storefront/lead-gen/flat listing) over impression sales:** sellable at zero user volume; aligns with deferred marketplace; not yet accepted or rejected by author.
* **Proposed by reviewers — ads on read-only-locked orgs as deliberate reactivation inventory:** currently happens accidentally via the `basic` fallback; needs explicit policy.

## Key Decisions & Staging for Next Steps

Decisions the author still needs to make before `/egm:egm-draft` can produce an implementable design:

1. **Locked-decision reconciliation (mostly resolved):** paid-tiers-ad-free REAFFIRMED for launch (partner offers deferred); interstitials REAFFIRMED rejected; DPA export rights RESOLVED (personal-data export stays free for locked orgs); monthly add-on cadence REVERSED deliberately (K50/7-day pass replaces `remove_ads_addon`); no-permanent-free-tier REVERSED deliberately (time-boxed Free Cycle replaces instant read-only lock) — the two reversals need explicit sign-off recorded in `MONETIZATION_PLAN.md` before drafting.
2. **Free Cycle representation:** new `PlanCode` vs. subscription state vs. entitlement flags — must be decided with the per-flock write-enforcement design.
3. **Trial clock:** author proposes setup-mode flock gating (overview-only until chick collection starts the clock) — pending resolution of the five residual gaps listed in Alternatives; reviewers' dual-clock remains the fallback if gaps can't be closed.
4. ~~**Unlock mechanic**~~ **RESOLVED:** watch-ad-to-unlock replaced by the K50/7-day promotional Basic pass at premium-feature gates; rewarded ads deferred until ad-network accounts exist.
5. ~~**Ad-removal offer**~~ **RESOLVED:** K50/7-day pass is the only ad-removal path; monthly `remove_ads_addon` retired (needs deprecation/migration for existing subscribers); non-recurring billing shape must be designed.
6. ~~**Paid-tier partner offers**~~ **RESOLVED (deferred):** paid tiers stay fully ad-free for launch; contextual partner offers become a future phase gated on secured advertisers, as a separate `PartnerOffer` model with DPA ad-consent prerequisite.
7. **Free-state termination:** cap-vs-flock-completion precedence still undefined; minimal write access (mortality/feed/water) on live flocks accepted — design must specify the exact field set and which trigger wins when the ~6-week cap lands mid-cycle.
8. **DPA ad-consent purpose:** downgraded — house ads carry no tracking pixels by default and partner offers are deferred, so this is required before network-ad activation or paid-tier partner offers, not before launch.
9. **Setup-state abuse caps:** max draft flocks/uploads or inactivity timeout for never-activating orgs.
10. **Migration matrix:** existing `Subscription` states (trialing, past_due, suspended, grandfathered `priceOverride=0`, demo orgs) need explicit mapping.

## Reviewer Dispatch

All seven reviewers ran via plugin profiles (delegation leg 1), `Mode: BRAINSTORM`, read-only, findings returned as final messages; parent aggregated and deduplicated.

| Reviewer | Profile leg | Status |
|---|---|---|
| egm-design | `egm:egm-design` | completed — 12 findings (3 blockers) |
| egm-codebase-details | `egm:egm-codebase-details` | completed — verified against live code; 4 net-new subsystems identified |
| egm-zoom-out | `egm:egm-zoom-out` | completed — recommends cutting ~60% of concept; cut list in Analysis |
| egm-comprehension | `egm:egm-comprehension` | completed — 16 ambiguity/blocker findings |
| egm-implementation-readiness | `egm:egm-implementation-readiness` | completed — 6 blockers + test-plan gap |
| egm-structural | `egm:egm-structural` | completed — 8 consistency findings (1 blocker) |
| egm-inventive-catalyst | `egm:egm-inventive-catalyst` | completed — dual-clock fix; ad-system-has-no-audience discovery |
