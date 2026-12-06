"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Crown, Ticket } from "lucide-react";
import { getOrgAccess, type OrgAccess } from "@/lib/api/client";

interface PlanLimitDetail {
  message?: string;
  feature?: string;
  limit?: string;
  currentPlan?: string;
  current?: number;
  max?: number;
}

interface OrgGateDetail {
  error?: string;
  code?: string;
  message?: string;
}

const PASS_ELIGIBLE_CODES = new Set(["MINIMAL_WRITE", "FLOCK_NOT_PICKED"]);

/**
 * Listens for `nkuku:plan-limit` events (dispatched by lib/api/client.ts
 * whenever the API returns a 402 PLAN_LIMIT_REACHED) and shows a consistent
 * in-app "Upgrade your plan" prompt, instead of every call site needing its
 * own ad-hoc error handling. See docs/ADVERTISING_PLAN.md / MONETIZATION_PLAN.md Phase 4.
 *
 * Also listens for `nkuku:org-gate` (402 flock/lifecycle gates from the
 * free-cycle monetization phase) and `nkuku:subscription-required` (P4).
 */
export function UpgradePromptProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [detail, setDetail] = useState<PlanLimitDetail | null>(null);
  const [subscriptionRequired, setSubscriptionRequired] = useState(false);
  const [orgGate, setOrgGate] = useState<OrgGateDetail | null>(null);
  const [access, setAccess] = useState<OrgAccess | null>(null);

  useEffect(() => {
    function handler(e: Event) {
      const custom = e as CustomEvent<PlanLimitDetail>;
      setDetail(custom.detail || {});
    }
    // P4: a mutation on a locked org returns 402 {code:'SUBSCRIPTION_REQUIRED'}
    // — surface a friendly dialog that points at the billing page.
    function subscriptionHandler() {
      setSubscriptionRequired(true);
    }
    // Free-cycle Phase 4: flock/lifecycle gates (PENDING_FLOCK,
    // FLOCK_NOT_PICKED, MINIMAL_WRITE, ORG_ARCHIVED, SETUP_INCOMPLETE,
    // PICK_LOCKED, UNCOLLECT_WINDOW_CLOSED) — surface the API's message.
    function orgGateHandler(e: Event) {
      const custom = e as CustomEvent<OrgGateDetail>;
      setOrgGate(custom.detail || {});
    }
    window.addEventListener("nkuku:plan-limit", handler);
    window.addEventListener("nkuku:subscription-required", subscriptionHandler);
    window.addEventListener("nkuku:org-gate", orgGateHandler);
    return () => {
      window.removeEventListener("nkuku:plan-limit", handler);
      window.removeEventListener("nkuku:subscription-required", subscriptionHandler);
      window.removeEventListener("nkuku:org-gate", orgGateHandler);
    };
  }, []);

  // This provider sits outside QueryProvider, so fetch access lazily when
  // the org-gate dialog opens (drives the pass CTA visibility).
  useEffect(() => {
    if (!orgGate) return;
    let cancelled = false;
    getOrgAccess()
      .then((a) => {
        if (!cancelled) setAccess(a);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [orgGate]);

  const orgGateCode = orgGate?.error || orgGate?.code || "";
  const inFreeCycle =
    access?.state === "free_cycle" ||
    access?.state === "minimal_write" ||
    access?.lifecycleState === "free_cycle" ||
    access?.lifecycleState === "free_cycle_minimal_write";
  const showPassCta = PASS_ELIGIBLE_CODES.has(orgGateCode) && inFreeCycle;

  return (
    <>
      {children}
      <Dialog open={!!detail} onOpenChange={(open) => !open && setDetail(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Crown className="h-5 w-5 text-amber-500" />
              Upgrade your plan
            </DialogTitle>
            <DialogDescription>
              {detail?.message || "This feature isn't available on your current plan."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDetail(null)}>
              Not now
            </Button>
            <Button
              onClick={() => {
                setDetail(null);
                router.push("/billing");
              }}
            >
              View plans
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Locked org (P4): mutation returned 402 SUBSCRIPTION_REQUIRED */}
      <Dialog
        open={subscriptionRequired}
        onOpenChange={(open) => !open && setSubscriptionRequired(false)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Crown className="h-5 w-5 text-amber-500" />
              Your subscription has ended
            </DialogTitle>
            <DialogDescription>
              That change couldn&apos;t be saved because your subscription is no
              longer active. Choose a plan to restore full access — your data is
              safe.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSubscriptionRequired(false)}>
              Not now
            </Button>
            <Button
              onClick={() => {
                setSubscriptionRequired(false);
                router.push("/billing");
              }}
            >
              Choose a plan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Free-cycle Phase 4: flock/lifecycle gate (402 org-gate codes) */}
      <Dialog open={!!orgGate} onOpenChange={(open) => !open && setOrgGate(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Crown className="h-5 w-5 text-amber-500" />
              {orgGateCode === "MINIMAL_WRITE"
                ? "Minimal write mode"
                : orgGateCode === "PENDING_FLOCK"
                ? "Flock not collected yet"
                : orgGateCode === "FLOCK_NOT_PICKED"
                ? "Pick your Free Cycle flock"
                : orgGateCode === "SETUP_INCOMPLETE"
                ? "Finish setup first"
                : "Action unavailable"}
            </DialogTitle>
            <DialogDescription>
              {orgGate?.message ||
                "That action isn't available in your organization's current state."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-wrap gap-2">
            <Button variant="outline" onClick={() => setOrgGate(null)}>
              Not now
            </Button>
            {showPassCta && (
              <Button
                variant="outline"
                onClick={() => {
                  setOrgGate(null);
                  router.push("/billing?pass=1");
                }}
              >
                <Ticket className="h-4 w-4 mr-1" />
                Get a 7-day pass
              </Button>
            )}
            <Button
              onClick={() => {
                setOrgGate(null);
                router.push("/billing");
              }}
            >
              View plans
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
