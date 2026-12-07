# Runbook — Staff Onboarding (Platform Console)

Quick card for adding a new staff member to the Nkuku platform console.
Full details: `docs/PLATFORM_CONSOLE.md`.

## Steps

1. **Create the staff account** — Platform console → Staff → Invite
   (or `POST /api/v1/platform/staff` with `staff.invite` permission).
   Requires `reauthAt` ≤ 5 min for dangerous permissions.
2. **Deliver the invite** — the invite email contains a one-time
   `/set-password?token=…` link. `PLATFORM_CONSOLE_BASE_URL` controls the
   base URL embedded in the email; verify it points at
   `https://admin.nkuku.deeztechnology.solutions` in prod `.env`.
3. **Recipient sets password** — `POST /auth/bootstrap` consumes the
   one-time token. If TOTP is enforced for their role, enrollment is
   prompted at first login.
4. **Assign role** — roles/permissions matrix lives in
   `apps/api/src/core/staff-auth/permissions.ts`. Default new staff to
   the least-privileged role that covers their job.
5. **Verify** — staff signs in at the admin-web console; confirm their
   role's surfaces load and `audit.read` shows the invite event in the
   audit log.

## Offboarding

- Disable (not delete) the staff account — audit history must survive.
- Rotate any shared secrets they had access to if policy requires.

## Quarterly access review

- Audit page → **Access review (CSV)** button exports
  `GET /api/v1/platform/staff/access-review.csv` (requires `audit.read`).
