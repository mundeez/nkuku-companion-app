"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Archive, X } from "lucide-react";
import { useOrgAccess } from "@/lib/api/hooks";
import { useAuth } from "@/components/auth-provider";

const DISMISS_KEY = "nkuku_setup_archive_dismissed";

/**
 * Warning banner for orgs flagged by the setup-archive sweep: the org has
 * been inactive long enough that the platform warned it (setupWarnedAt set)
 * but it hasn't been archived yet (archivedAt null). Dismissible for the
 * session via sessionStorage.
 */
export function SetupArchiveBanner() {
  const { user } = useAuth();
  const pathname = usePathname();
  const { data: access } = useOrgAccess({ enabled: !!user });
  const [dismissed, setDismissed] = useState(false);

  if (!user || !access) return null;
  if (access.setupWarnedAt == null || access.archivedAt != null) return null;
  if (dismissed || (typeof sessionStorage !== "undefined" && sessionStorage.getItem(DISMISS_KEY))) {
    return null;
  }
  if (pathname?.startsWith("/billing") || pathname?.startsWith("/suspended") || pathname?.startsWith("/maintenance")) {
    return null;
  }

  function dismiss() {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // sessionStorage unavailable — in-memory dismiss still applies
    }
  }

  return (
    <div className="flex items-center justify-center gap-3 bg-amber-500 px-4 py-1.5 text-sm font-medium text-amber-950">
      <Archive className="h-4 w-4" aria-hidden />
      <span>
        Your farm has been inactive for a while — finish setup or your
        workspace will be archived.
      </span>
      <Link
        href="/broiler-flocks"
        className="rounded bg-amber-950/10 px-2 py-0.5 text-xs font-semibold hover:bg-amber-950/20"
      >
        Go to flocks
      </Link>
      <button
        type="button"
        onClick={dismiss}
        className="rounded p-0.5 hover:bg-amber-950/10"
        aria-label="Dismiss"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
