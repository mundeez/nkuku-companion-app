"use client";

import { useEffect, useRef, useState } from "react";
import {
  getBillingPlans,
  getSubscription,
  subscribeToPlan,
  cancelSubscriptionApi,
  getInvoices,
  getAddons,
  subscribeToAddon,
  cancelAddonApi,
  purchaseTierPass,
  getPassStatus,
  verifyPayment,
  type PassPlanCode,
  type MomoOperator,
} from "@/lib/api/client";
import { useOrgAccess } from "@/lib/api/hooks";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CreditCard, Check, X, Zap, Crown, Loader2, ShieldOff, Sparkles, Building2, Ticket } from "lucide-react";

interface Plan {
  code: string;
  name: string;
  description: string;
  pricing: {
    monthly: Record<string, number>;
    cycle_3mo: Record<string, number>;
    annual: Record<string, number>;
    pass_7d?: Record<string, number>;
  };
  limits: {
    maxActiveFlocks: number;
    maxUsers: number;
    maxCyclesHistory: number;
    maxDocumentsPerRecord: number;
    features: string[];
  };
  isSelfServe: boolean;
}

interface SubscriptionInfo {
  planCode: string;
  planName: string;
  billingCycle: string;
  status: string;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  trialEndsAt: string | null;
  canceledAt: string | null;
  limits: any;
  usage: { activeFlocks: number; users: number };
  adsShown?: boolean;
  addons?: { remove_ads_addon: boolean };
}

interface Addon {
  code: string;
  name: string;
  description: string;
  pricing: { monthly: Record<string, number> };
  eligiblePlans: string[];
}

type BillingCycle = "monthly" | "cycle_3mo" | "annual";

const CYCLE_LABELS: Record<BillingCycle, string> = {
  monthly: "Monthly",
  cycle_3mo: "3-Month",
  annual: "Annual",
};

const PLAN_ICONS: Record<string, any> = {
  trial: Sparkles,
  basic: Check,
  grower: Zap,
  business: Crown,
  enterprise: Building2,
  // Legacy code kept so pre-P4 API responses still render sanely.
  free: Check,
};

// Display order for the tier cards — trial → basic → grower → business →
// enterprise. Unknown codes sort to the end alphabetically.
// `free_cycle` is excluded from the purchasable grid — it isn't self-serve;
// the Free Cycle / 7-day-pass section below covers it.
const PLAN_ORDER: Record<string, number> = {
  trial: 0,
  free: 0,
  basic: 1,
  grower: 2,
  business: 3,
  enterprise: 4,
};

const HIDDEN_PLAN_CODES = new Set(["free_cycle"]);

// Tiers eligible for the 7-day pass purchase endpoint.
const PASS_TIERS: PassPlanCode[] = ["basic", "grower", "business"];

// Retired add-on — replaced by 7-day tier passes (free-cycle monetization).
const RETIRED_ADDON_CODES = new Set(["remove_ads_addon"]);

function planSortValue(code: string): number {
  return PLAN_ORDER[code] ?? 99;
}

export function BillingSettings() {
  const { data: access } = useOrgAccess();
  const [plans, setPlans] = useState<Plan[]>([]);
  const [subscription, setSubscription] = useState<SubscriptionInfo | null>(null);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [addons, setAddons] = useState<Addon[]>([]);
  const [activePass, setActivePass] = useState<{ planCode: string; expiresAt: string; daysRemaining: number } | null>(null);
  const [passMessage, setPassMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [selectedCycle, setSelectedCycle] = useState<BillingCycle>("monthly");
  const [error, setError] = useState<string | null>(null);
  const [momoOperator, setMomoOperator] = useState<MomoOperator>("mtn");
  // Push-collection checkout (Lenco mobile money) has no redirect — the
  // customer approves a phone prompt, then we poll verify-payment.
  const [pendingPayment, setPendingPayment] = useState<{ txRef: string; message: string } | null>(null);
  const [checkingPayment, setCheckingPayment] = useState(false);
  const passSectionRef = useRef<HTMLDivElement | null>(null);

  const isZmw = access?.currency === "ZMW";
  const priceCurrency =
    access?.currency === "BWP" ? "BWP" : access?.currency === "USD" ? "USD" : "ZMW";

  useEffect(() => {
    loadData();
    // ?pass=1 deep-link (from the org-gate dialog's "Get a 7-day pass" CTA)
    // scrolls to the pass section once data has rendered.
    if (typeof window !== "undefined" && window.location.search.includes("pass=1")) {
      const t = setTimeout(() => {
        passSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 400);
      return () => clearTimeout(t);
    }
  }, []);

  async function loadData() {
    try {
      const [plansData, subData, invoicesData, addonsData, passData] = await Promise.all([
        getBillingPlans(),
        getSubscription().catch(() => null),
        getInvoices().catch(() => []),
        getAddons().catch(() => ({ addons: [] })),
        getPassStatus().catch(() => null),
      ]);
      setPlans(
        [...plansData.plans]
          .filter((p) => !HIDDEN_PLAN_CODES.has(p.code))
          .sort(
            (a, b) => planSortValue(a.code) - planSortValue(b.code)
          )
      );
      setSubscription(subData);
      setInvoices(invoicesData);
      // remove_ads_addon is retired — replaced by 7-day tier passes.
      setAddons(addonsData.addons.filter((a) => !RETIRED_ADDON_CODES.has(a.code)));
      setActivePass(passData?.activePass ?? access?.activePass ?? null);
    } catch (err: any) {
      setError(err.message || "Failed to load billing data");
    } finally {
      setLoading(false);
    }
  }

  async function handleAddonSubscribe(code: string) {
    setActionLoading(code);
    setError(null);
    try {
      const result = await subscribeToAddon(code);
      if (result.checkout?.paymentLink) {
        window.location.href = result.checkout.paymentLink;
      } else {
        await loadData();
      }
    } catch (err: any) {
      setError(err.message || "Failed to subscribe to add-on");
    } finally {
      setActionLoading(null);
    }
  }

  async function handleAddonCancel(code: string) {
    if (!confirm("Remove this add-on? Ads will resume on your current plan.")) return;
    setActionLoading(`cancel-${code}`);
    setError(null);
    try {
      await cancelAddonApi(code);
      await loadData();
    } catch (err: any) {
      setError(err.message || "Failed to cancel add-on");
    } finally {
      setActionLoading(null);
    }
  }

  function handleCheckoutResult(checkout: { paymentLink?: string; txRef: string; message?: string } | null) {
    if (checkout?.paymentLink) {
      window.location.href = checkout.paymentLink;
      return true;
    }
    if (checkout?.message) {
      setPendingPayment({ txRef: checkout.txRef, message: checkout.message });
    }
    return false;
  }

  async function handleCheckPayment() {
    if (!pendingPayment) return;
    setCheckingPayment(true);
    try {
      const result = await verifyPayment(pendingPayment.txRef);
      if (result.success) {
        setPendingPayment(null);
        await loadData();
      }
    } catch {
      // 400 with body.pending === true means still in flight — keep the panel.
    } finally {
      setCheckingPayment(false);
    }
  }

  async function handleSubscribe(planCode: string) {
    setActionLoading(planCode);
    setError(null);
    setPendingPayment(null);
    try {
      const result = await subscribeToPlan(planCode, selectedCycle, {
        momoOperator: isZmw ? momoOperator : undefined,
        redirectUrl: `${window.location.origin}/billing/callback`,
      });
      if (!handleCheckoutResult(result.checkout)) {
        // Zero-priced plan — no checkout needed
        await loadData();
      }
    } catch (err: any) {
      setError(err.message || "Failed to subscribe");
    } finally {
      setActionLoading(null);
    }
  }

  async function handlePassPurchase(planCode: PassPlanCode) {
    setActionLoading(`pass-${planCode}`);
    setError(null);
    setPassMessage(null);
    setPendingPayment(null);
    try {
      const result = await purchaseTierPass(
        planCode,
        isZmw ? momoOperator : undefined,
        `${window.location.origin}/billing/callback`
      );
      if (result.checkout?.paymentLink) {
        window.location.href = result.checkout.paymentLink;
        return;
      }
      if (result.checkout?.message) {
        setPendingPayment({ txRef: result.checkout.txRef, message: result.checkout.message });
        return;
      }
      // No checkout link (e.g. zero-priced or invoice-only flow) — refresh
      // pass/subscription state and show the checkout message if any.
      setPassMessage(
        result.checkout?.message ||
          "Pass purchase recorded — it will activate once payment is confirmed."
      );
      await loadData();
    } catch (err: any) {
      // 400 NOT_FREE_CYCLE / PASS_ACTIVE / INVALID_PLAN etc. carry a message.
      setError(err.body?.message || err.message || "Failed to purchase pass");
    } finally {
      setActionLoading(null);
    }
  }

  async function handleCancel() {
    if (!confirm("Are you sure you want to cancel your subscription? Your access will end at the end of the current period.")) return;
    setActionLoading("cancel");
    setError(null);
    try {
      await cancelSubscriptionApi();
      await loadData();
    } catch (err: any) {
      setError(err.message || "Failed to cancel subscription");
    } finally {
      setActionLoading(null);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const currentPlanCode = subscription?.planCode || "trial";
  const inFreeCycle =
    access?.state === "free_cycle" || access?.state === "minimal_write";
  const passPlans = plans.filter(
    (p) => PASS_TIERS.includes(p.code as PassPlanCode) && (p.pricing.pass_7d?.ZMW ?? 0) > 0
  );

  return (
    <div className="space-y-8">
      {/* Current Subscription */}
      {subscription && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CreditCard className="h-5 w-5" />
              Current Subscription
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-lg font-semibold">{subscription.planName}</span>
                  <Badge variant={subscription.status === "active" ? "default" : "secondary"}>
                    {subscription.status}
                  </Badge>
                </div>
                <p className="text-sm text-muted-foreground mt-1">
                  Billing cycle: {CYCLE_LABELS[subscription.billingCycle as BillingCycle] || subscription.billingCycle}
                </p>
                {subscription.currentPeriodEnd && (
                  <p className="text-sm text-muted-foreground">
                    Current period ends: {new Date(subscription.currentPeriodEnd).toLocaleDateString()}
                  </p>
                )}
                {subscription.trialEndsAt && new Date(subscription.trialEndsAt) > new Date() && (
                  <p className="text-sm text-amber-600 dark:text-amber-400 mt-1">
                    Trial ends: {new Date(subscription.trialEndsAt).toLocaleDateString()}
                  </p>
                )}
              </div>
              <div className="ml-auto flex gap-4 text-sm">
                <div className="text-center">
                  <p className="font-semibold text-lg">{subscription.usage.activeFlocks}</p>
                  <p className="text-muted-foreground">Active Flocks</p>
                  <p className="text-xs text-muted-foreground">
                    {subscription.limits.maxActiveFlocks === -1
                      ? "Unlimited"
                      : `of ${subscription.limits.maxActiveFlocks}`}
                  </p>
                </div>
                <div className="text-center">
                  <p className="font-semibold text-lg">{subscription.usage.users}</p>
                  <p className="text-muted-foreground">Users</p>
                  <p className="text-xs text-muted-foreground">
                    {subscription.limits.maxUsers === -1 ? "Unlimited" : `of ${subscription.limits.maxUsers}`}
                  </p>
                </div>
              </div>
            </div>
            {!["free", "trial", "enterprise"].includes(currentPlanCode) && (
              <Button
                variant="outline"
                size="sm"
                className="mt-4"
                onClick={handleCancel}
                disabled={actionLoading === "cancel"}
              >
                {actionLoading === "cancel" ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
                Cancel Subscription
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      {/* Free Cycle status banner */}
      {access?.state === "free_cycle" && (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          You&apos;re on the <strong>Free Cycle</strong> — pick your flock and
          keep welfare records; upgrade anytime. House ads keep it free, and a
          7-day pass below unlocks a paid tier temporarily.
        </div>
      )}
      {access?.state === "minimal_write" && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          Your Free Cycle has reached its outer bound — you&apos;re in{" "}
          <strong>minimal write mode</strong> (welfare records only). Buy a
          7-day pass or choose a plan below to restore full access.
        </div>
      )}

      {/* 7-day tier passes — free_cycle / minimal_write orgs */}
      {inFreeCycle && (
        <div ref={passSectionRef} className="scroll-mt-24">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Ticket className="h-5 w-5" />
                7-day tier pass
              </CardTitle>
              <p className="text-sm text-muted-foreground">
                A short pass unlocks a paid tier for 7 days — full records,
                financials, and no ads. One active pass at a time.
              </p>
            </CardHeader>
            <CardContent>
              {activePass ? (
                <div className="mb-4 flex items-center gap-2 rounded-md border bg-muted/40 p-3 text-sm">
                  <Badge>Active</Badge>
                  <span>
                    Pass active — <strong>{activePass.daysRemaining}</strong>{" "}
                    day{activePass.daysRemaining === 1 ? "" : "s"} remaining (
                    {activePass.planCode} tier)
                  </span>
                </div>
              ) : (
                <div className="grid gap-4 sm:grid-cols-3">
                  {passPlans.map((plan) => {
                    const Icon = PLAN_ICONS[plan.code] || CreditCard;
                    const price = plan.pricing.pass_7d?.[priceCurrency] ?? 0;
                    return (
                      <div
                        key={plan.code}
                        className="rounded-lg border p-4 flex flex-col"
                      >
                        <div className="flex items-center gap-2 font-medium">
                          <Icon className="h-4 w-4" />
                          {plan.name}
                        </div>
                        <p className="mt-1 text-2xl font-bold">
                          {priceCurrency} {price.toLocaleString()}
                          <span className="text-sm font-normal text-muted-foreground">
                            {" "}
                            / 7 days
                          </span>
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground flex-1">
                          {[
                            plan.pricing.pass_7d?.BWP
                              ? `BWP ${plan.pricing.pass_7d.BWP.toLocaleString()}`
                              : null,
                            plan.pricing.pass_7d?.USD
                              ? `USD ${plan.pricing.pass_7d.USD.toLocaleString()}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        <Button
                          size="sm"
                          className="mt-3 w-full"
                          disabled={actionLoading === `pass-${plan.code}`}
                          onClick={() => handlePassPurchase(plan.code as PassPlanCode)}
                        >
                          {actionLoading === `pass-${plan.code}` ? (
                            <Loader2 className="h-4 w-4 animate-spin mr-1" />
                          ) : null}
                          Buy 7-day pass
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
              {passMessage && (
                <p className="mt-3 text-sm text-emerald-700 dark:text-emerald-400">
                  {passMessage}
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Mobile-money operator — ZMW orgs pay via Lenco push collection */}
      {isZmw && (
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium text-muted-foreground">Mobile money:</span>
          <div className="flex gap-1">
            {(["mtn", "airtel", "zamtel"] as MomoOperator[]).map((op) => (
              <Button
                key={op}
                variant={momoOperator === op ? "default" : "outline"}
                size="sm"
                onClick={() => setMomoOperator(op)}
              >
                {op === "mtn" ? "MTN" : op === "airtel" ? "Airtel" : "Zamtel"}
              </Button>
            ))}
          </div>
          <span className="text-xs text-muted-foreground">
            Pay by mobile money — approve the prompt on your phone
          </span>
        </div>
      )}

      {/* Pending push payment — no redirect; customer approves on phone */}
      {pendingPayment && (
        <Card className="border-amber-500/50">
          <CardContent className="pt-6">
            <div className="flex items-start gap-3">
              <Loader2 className="h-5 w-5 text-amber-600 mt-0.5 shrink-0" />
              <div className="flex-1">
                <p className="font-medium">Waiting for mobile-money approval</p>
                <p className="text-sm text-muted-foreground mt-1">{pendingPayment.message}</p>
                <p className="text-xs text-muted-foreground mt-1 font-mono">
                  Ref: {pendingPayment.txRef}
                </p>
                <div className="flex gap-2 mt-3">
                  <Button size="sm" onClick={handleCheckPayment} disabled={checkingPayment}>
                    {checkingPayment ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
                    I've approved — check status
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setPendingPayment(null)}>
                    Dismiss
                  </Button>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Billing Cycle Selector */}
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium text-muted-foreground">Billing cycle:</span>
        {(Object.keys(CYCLE_LABELS) as BillingCycle[]).map((cycle) => (
          <Button
            key={cycle}
            variant={selectedCycle === cycle ? "default" : "outline"}
            size="sm"
            onClick={() => setSelectedCycle(cycle)}
          >
            {CYCLE_LABELS[cycle]}
            {cycle === "annual" && <Badge variant="secondary" className="ml-2 text-xs">Save 20%</Badge>}
          </Button>
        ))}
      </div>

      {/* Plan Cards */}
      <div className="grid gap-6 md:grid-cols-3 xl:grid-cols-5">
        {plans.map((plan) => {
          const Icon = PLAN_ICONS[plan.code] || CreditCard;
          const isCurrent = plan.code === currentPlanCode;
          const cyclePricing = plan.pricing[selectedCycle] ?? {};
          const price = cyclePricing[priceCurrency] ?? 0;
          const isZeroPriced = price === 0;
          const isTrial = plan.code === "trial" || plan.code === "free";

          return (
            <Card
              key={plan.code}
              className={`relative ${plan.code === "grower" ? "border-primary" : ""} ${
                isCurrent ? "ring-2 ring-primary" : ""
              }`}
            >
              {plan.code === "grower" && (
                <div className="absolute -top-3 left-1/2 -translate-x-1/2">
                  <Badge>Most Popular</Badge>
                </div>
              )}
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Icon className="h-5 w-5" />
                  {plan.name}
                </CardTitle>
                <p className="text-sm text-muted-foreground">{plan.description}</p>
              </CardHeader>
              <CardContent>
                <div className="mb-4">
                  <span className="text-3xl font-bold">
                    {isTrial
                      ? "Free"
                      : plan.code === "enterprise" && isZeroPriced
                      ? "Custom"
                      : `${priceCurrency} ${price.toLocaleString()}`}
                  </span>
                  {isTrial ? (
                    <span className="text-sm text-muted-foreground ml-1">14-day trial</span>
                  ) : (
                    !isZeroPriced && (
                      <span className="text-sm text-muted-foreground ml-1">
                        / {CYCLE_LABELS[selectedCycle].toLowerCase()}
                      </span>
                    )
                  )}
                  {!isTrial && !isZeroPriced && (cyclePricing.BWP || cyclePricing.USD) && (
                    <p className="text-xs text-muted-foreground mt-1">
                      ≈{" "}
                      {[
                        cyclePricing.BWP ? `BWP ${cyclePricing.BWP.toLocaleString()}` : null,
                        cyclePricing.USD ? `USD ${cyclePricing.USD.toLocaleString()}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                </div>

                <ul className="space-y-2 text-sm mb-6">
                  <FeatureRow
                    included={plan.limits.maxActiveFlocks === -1}
                    text={
                      plan.limits.maxActiveFlocks === -1
                        ? "Unlimited active flocks"
                        : `${plan.limits.maxActiveFlocks} active flock${plan.limits.maxActiveFlocks !== 1 ? "s" : ""}`
                    }
                  />
                  <FeatureRow
                    included={plan.limits.maxUsers > 1 || plan.limits.maxUsers === -1}
                    text={
                      plan.limits.maxUsers === -1
                        ? "Unlimited users"
                        : `${plan.limits.maxUsers} user${plan.limits.maxUsers !== 1 ? "s" : ""}`
                    }
                  />
                  <FeatureRow
                    included={plan.limits.maxDocumentsPerRecord > 0 || plan.limits.maxDocumentsPerRecord === -1}
                    text={
                      plan.limits.maxDocumentsPerRecord === 0
                        ? "No document attachments"
                        : plan.limits.maxDocumentsPerRecord === -1
                        ? "Unlimited document attachments"
                        : `${plan.limits.maxDocumentsPerRecord} documents per record`
                    }
                  />
                  {plan.limits.features
                    .filter((f) => !["core_tracking", "disease_db", "basic_alerts"].includes(f))
                    .map((feature) => (
                      <FeatureRow key={feature} included={true} text={formatFeatureName(feature)} />
                    ))}
                </ul>

                {isCurrent ? (
                  <Button variant="outline" className="w-full" disabled>
                    Current Plan
                  </Button>
                ) : !plan.isSelfServe ? (
                  <Button
                    className="w-full"
                    variant="outline"
                    onClick={() => {
                      window.location.href =
                        "mailto:nkuku@deeztechnology.solutions?subject=Enterprise%20plan%20enquiry";
                    }}
                  >
                    Contact sales
                  </Button>
                ) : (
                  <Button
                    className="w-full"
                    variant={plan.code === "grower" ? "default" : "outline"}
                    onClick={() => handleSubscribe(plan.code)}
                    disabled={actionLoading === plan.code}
                  >
                    {actionLoading === plan.code ? (
                      <Loader2 className="h-4 w-4 animate-spin mr-1" />
                    ) : null}
                    {isTrial ? "Start trial" : `Upgrade to ${plan.name}`}
                  </Button>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Add-ons — relevant on tiers where ads are shown (trial/basic) */}
      {(subscription?.adsShown ?? ["free", "trial", "basic"].includes(currentPlanCode)) &&
        addons.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {addons.map((addon) => {
            const isActive = addon.code === "remove_ads_addon" && subscription?.addons?.remove_ads_addon;
            const price = addon.pricing.monthly?.ZMW ?? 0;
            return (
              <Card key={addon.code}>
                <CardContent className="pt-6 flex items-start gap-3">
                  <ShieldOff className="h-5 w-5 text-primary mt-0.5" />
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{addon.name}</span>
                      {isActive && <Badge>Active</Badge>}
                    </div>
                    <p className="text-sm text-muted-foreground">{addon.description}</p>
                    <p className="text-sm font-semibold mt-1">ZMW {price.toLocaleString()} / month</p>
                    <Button
                      size="sm"
                      variant={isActive ? "outline" : "default"}
                      className="mt-2"
                      disabled={actionLoading === addon.code || actionLoading === `cancel-${addon.code}`}
                      onClick={() => (isActive ? handleAddonCancel(addon.code) : handleAddonSubscribe(addon.code))}
                    >
                      {actionLoading === addon.code || actionLoading === `cancel-${addon.code}` ? (
                        <Loader2 className="h-4 w-4 animate-spin mr-1" />
                      ) : null}
                      {isActive ? "Remove add-on" : "Add to plan"}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Invoices */}
      {invoices.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Invoice History</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="pb-2 font-medium">Invoice #</th>
                    <th className="pb-2 font-medium">Plan</th>
                    <th className="pb-2 font-medium">Amount</th>
                    <th className="pb-2 font-medium">Status</th>
                    <th className="pb-2 font-medium">Date</th>
                    <th className="pb-2 font-medium"></th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv: any) => (
                    <tr key={inv.id} className="border-b last:border-0">
                      <td className="py-2 font-mono text-xs">{inv.invoiceNumber}</td>
                      <td className="py-2 capitalize">{inv.planCode}</td>
                      <td className="py-2">
                        {inv.currency} {Number(inv.amountDue).toLocaleString()}
                      </td>
                      <td className="py-2">
                        <Badge
                          variant={
                            inv.status === "paid"
                              ? "default"
                              : inv.status === "open"
                              ? "secondary"
                              : "destructive"
                          }
                        >
                          {inv.status}
                        </Badge>
                      </td>
                      <td className="py-2 text-muted-foreground">
                        {new Date(inv.createdAt).toLocaleDateString()}
                      </td>
                      <td className="py-2">
                        {inv.paymentLink && inv.status === "open" && (
                          <a href={inv.paymentLink} target="_blank" rel="noopener noreferrer">
                            <Button size="sm" variant="outline">Pay Now</Button>
                          </a>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {error && (
        <div className="text-sm text-destructive bg-destructive/10 p-3 rounded-md">{error}</div>
      )}
    </div>
  );
}

function FeatureRow({ included, text }: { included: boolean; text: string }) {
  return (
    <li className="flex items-start gap-2">
      {included ? (
        <Check className="h-4 w-4 text-green-600 dark:text-green-400 mt-0.5 shrink-0" />
      ) : (
        <X className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
      )}
      <span className={included ? "" : "text-muted-foreground"}>{text}</span>
    </li>
  );
}

function formatFeatureName(feature: string): string {
  const names: Record<string, string> = {
    financial_dashboard: "Financial dashboard",
    double_entry_ledger: "Double-entry ledger",
    document_attachments: "Document attachments",
    full_alerts: "Advanced alert system",
    multi_site: "Multi-site management",
    gaap_statements: "GAAP financial statements",
    csv_pdf_export: "CSV/PDF export",
    api_access: "API access",
    priority_support: "Priority support",
    white_label: "White-label branding",
    dedicated_onboarding: "Dedicated onboarding",
    sla: "SLA guarantee",
    self_hosted: "Self-hosted option",
  };
  return names[feature] || feature.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
