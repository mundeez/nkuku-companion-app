"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/components/toast-provider";
import { collectFlock, uncollectFlock, ApiRequestError } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { CheckCircle, Undo2 } from "lucide-react";

interface Props {
  flockId: string;
  chicksCollected?: boolean;
  status?: string;
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiRequestError) {
    return err.body?.message || err.message || fallback;
  }
  return err instanceof Error ? err.message : fallback;
}

/**
 * "Mark as collected" action for pending flocks (chicksCollected === false).
 * The API is the authority — this renders for any pending flock; the
 * backend decides whether the org's plan/state allows the transition.
 * Collected flocks get a small "Un-collect" link (within the API's window).
 */
export function CollectFlockToggle({ flockId, chicksCollected, status }: Props) {
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uncollecting, setUncollecting] = useState(false);

  const pending = chicksCollected === false;
  const canUncollect = !!chicksCollected && status === "active";

  async function invalidate() {
    await queryClient.invalidateQueries({
      predicate: (q) => {
        const key = q.queryKey?.[0];
        return typeof key === "string" && key.startsWith("/api/v1/broiler-flocks");
      },
    });
    await queryClient.invalidateQueries({
      predicate: (q) => {
        const key = q.queryKey?.[0];
        return typeof key === "string" && key.startsWith("/api/v1/organizations/me/access");
      },
    });
  }

  async function handleCollect() {
    setBusy(true);
    try {
      await collectFlock(flockId);
      addToast("Flock marked as collected.", "success");
      setConfirmOpen(false);
      await invalidate();
    } catch (err) {
      addToast(errorMessage(err, "Failed to mark flock as collected."), "error");
    } finally {
      setBusy(false);
    }
  }

  async function handleUncollect() {
    if (!confirm("Un-collect this flock? This reverts it to pending.")) return;
    setUncollecting(true);
    try {
      await uncollectFlock(flockId);
      addToast("Flock un-collected.", "success");
      await invalidate();
    } catch (err) {
      // UNCOLLECT_WINDOW_CLOSED (402) and NOT_COLLECTED (409) carry a
      // human-readable message — surface it verbatim.
      addToast(errorMessage(err, "Failed to un-collect flock."), "error");
    } finally {
      setUncollecting(false);
    }
  }

  if (pending && status === "active") {
    return (
      <>
        <Button variant="default" size="sm" onClick={() => setConfirmOpen(true)}>
          <CheckCircle className="h-4 w-4 mr-1" />
          Mark as collected
        </Button>
        <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Mark flock as collected?</DialogTitle>
              <DialogDescription>
                This records that the chicks have been collected and starts
                day-0 tracking for this flock. You can un-collect within 24
                hours if this was a mistake.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={busy}>
                Cancel
              </Button>
              <Button onClick={handleCollect} disabled={busy}>
                {busy ? "Marking…" : "Mark as collected"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  if (canUncollect) {
    return (
      <button
        type="button"
        onClick={handleUncollect}
        disabled={uncollecting}
        className="text-xs text-muted-foreground underline-offset-2 hover:underline disabled:opacity-50"
      >
        <Undo2 className="inline h-3 w-3 mr-1" />
        {uncollecting ? "Un-collecting…" : "Un-collect"}
      </button>
    );
  }

  return null;
}
