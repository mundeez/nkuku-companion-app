"use client";

import { useOrgAccess } from "@/lib/api/hooks";
import { ShieldAlert } from "lucide-react";

/**
 * Amber badge shown while the org is in Free Cycle minimal-write mode —
 * only welfare records (mortality/feed/water) are writable. Rendered on the
 * flock detail header (which covers the feed/water/mortality tabs) and can
 * be dropped into tab pages if needed.
 */
export function MinimalWriteBadge() {
  const { data: access } = useOrgAccess();

  const minimal = access?.minimalWrite === true || access?.state === "minimal_write";
  if (!minimal) return null;

  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
      <ShieldAlert className="h-3 w-3" />
      Minimal write mode — welfare records only
    </span>
  );
}
