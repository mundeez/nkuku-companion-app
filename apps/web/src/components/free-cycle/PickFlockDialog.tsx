"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/components/toast-provider";
import { ApiRequestError, pickFreeCycleFlock } from "@/lib/api/client";
import { useFlocks } from "@/lib/api/hooks";
import { useOrgAccess } from "@/lib/api/hooks";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Loader2, Bird } from "lucide-react";

interface FlockItem {
  id: string;
  name: string;
  status?: string;
  chicksCollected?: boolean;
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiRequestError) {
    return err.body?.message || err.message || fallback;
  }
  return err instanceof Error ? err.message : fallback;
}

/**
 * Free Cycle flock picker: lists the org's active flocks and lets the owner
 * choose which one the free_cycle pick-gate treats as fully writable.
 * Re-pick is allowed until the current pick has non-welfare records — the
 * API enforces that (409 PICK_LOCKED) and its message is surfaced verbatim.
 */
export function PickFlockDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { addToast } = useToast();
  const queryClient = useQueryClient();
  const { data: flocksData, isLoading } = useFlocks({ status: "active" });
  const { data: access } = useOrgAccess();
  const [selected, setSelected] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const flocks = ((flocksData as FlockItem[] | undefined) ?? []).filter(
    (f) => f.status === "active"
  );
  const currentPickId = access?.freeCycleFlockId ?? null;
  const currentPick = flocks.find((f) => f.id === currentPickId);

  async function handlePick() {
    if (!selected) return;
    setSaving(true);
    try {
      await pickFreeCycleFlock(selected);
      addToast("Flock selected for your Free Cycle.", "success");
      onOpenChange(false);
      setSelected(null);
      await queryClient.invalidateQueries({
        predicate: (q) => {
          const key = q.queryKey?.[0];
          return (
            typeof key === "string" &&
            (key.startsWith("/api/v1/organizations/me/access") ||
              key.startsWith("/api/v1/broiler-flocks"))
          );
        },
      });
    } catch (err) {
      // 409 PICK_LOCKED / 400 NOT_FREE_CYCLE carry the backend message.
      addToast(errorMessage(err, "Could not select that flock."), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bird className="h-5 w-5" />
            Select your Free Cycle flock
          </DialogTitle>
          <DialogDescription>
            {currentPick
              ? `Currently selected: ${currentPick.name}. You can change the selection until the current flock has non-welfare records.`
              : "Choose which flock gets full write access on the Free Cycle. Other flocks stay read-only."}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-72 space-y-2 overflow-y-auto py-2">
          {isLoading ? (
            <div className="flex justify-center py-6">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : flocks.length === 0 ? (
            <p className="py-4 text-center text-sm text-muted-foreground">
              No active flocks yet. Create a flock first.
            </p>
          ) : (
            flocks.map((flock) => {
              const isCurrent = flock.id === currentPickId;
              return (
                <label
                  key={flock.id}
                  className={`flex cursor-pointer items-center gap-3 rounded-md border p-3 text-sm transition-colors ${
                    selected === flock.id
                      ? "border-primary bg-primary/5"
                      : "hover:bg-muted/50"
                  } ${isCurrent ? "opacity-70" : ""}`}
                >
                  <input
                    type="radio"
                    name="free-cycle-pick"
                    className="h-4 w-4 accent-primary"
                    checked={selected === flock.id}
                    onChange={() => setSelected(flock.id)}
                    disabled={saving}
                  />
                  <span className="font-medium">{flock.name}</span>
                  {!flock.chicksCollected && (
                    <span className="text-xs text-amber-600">pending collection</span>
                  )}
                  {isCurrent && (
                    <span className="ml-auto text-xs text-muted-foreground">
                      current pick
                    </span>
                  )}
                </label>
              );
            })
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={handlePick} disabled={saving || !selected}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
            Select flock
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Trigger button + dialog. Render when `access.state` is 'free_cycle' (or
 * lifecycleState starts with 'free_cycle'). Shows the current pick name when
 * one is set.
 */
export function PickFlockButton() {
  const [open, setOpen] = useState(false);
  const { data: access } = useOrgAccess();
  const { data: flocksData } = useFlocks({ status: "active" });

  const inFreeCycle =
    access?.state === "free_cycle" ||
    access?.state === "minimal_write" ||
    access?.lifecycleState === "free_cycle" ||
    access?.lifecycleState === "free_cycle_minimal_write";
  if (!inFreeCycle) return null;

  const flocks = ((flocksData as FlockItem[] | undefined) ?? []);
  const currentPick = flocks.find((f) => f.id === access?.freeCycleFlockId);

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Bird className="h-4 w-4 mr-1" />
        {currentPick ? `Flock: ${currentPick.name}` : "Select flock for Free Cycle"}
      </Button>
      <PickFlockDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
