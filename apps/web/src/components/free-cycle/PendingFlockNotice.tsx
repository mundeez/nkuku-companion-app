"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/components/toast-provider";
import { collectFlock, ApiRequestError } from "@/lib/api/client";
import { AlertTriangle } from "lucide-react";

/**
 * Inline notice shown on flock detail/sub-pages while the flock is still
 * pending (chicksCollected === false). The API blocks mutations on pending
 * flocks with 402 PENDING_FLOCK — this surfaces the same message proactively
 * with a one-click collect action.
 */
export function PendingFlockNotice({
  flockId,
  chicksCollected,
}: {
  flockId: string;
  chicksCollected?: boolean;
}) {
  const { addToast } = useToast();
  const queryClient = useQueryClient();

  if (chicksCollected !== false) return null;

  async function handleCollect() {
    try {
      await collectFlock(flockId);
      addToast("Flock marked as collected.", "success");
      await queryClient.invalidateQueries({
        predicate: (q) => {
          const key = q.queryKey?.[0];
          return (
            typeof key === "string" &&
            (key.startsWith("/api/v1/broiler-flocks") ||
              key.startsWith("/api/v1/organizations/me/access"))
          );
        },
      });
    } catch (err) {
      const message =
        err instanceof ApiRequestError
          ? err.body?.message || err.message
          : "Failed to mark flock as collected.";
      addToast(message, "error");
    }
  }

  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
      <AlertTriangle className="h-4 w-4 shrink-0" />
      <span className="flex-1">
        This flock needs to be changed from pending to collected before it can
        be accessed.
      </span>
      <button
        type="button"
        onClick={handleCollect}
        className="rounded-md bg-amber-600 px-3 py-1 text-xs font-medium text-white hover:bg-amber-700"
      >
        Mark as collected
      </button>
    </div>
  );
}
