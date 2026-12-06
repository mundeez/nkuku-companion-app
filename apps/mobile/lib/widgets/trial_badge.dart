import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../services/api_service.dart';
import '../services/billing_url.dart';
import '../services/billing_service.dart';

/// "Trial — X days left" banner shown on the home screen while
/// `OrgAccess.state == 'trialing'` (P4).
///
/// Tapping opens the web billing page in `link` store mode (there is no
/// in-app billing screen — same convention as UpgradeSheet and the
/// subscription tile in MoreScreen). In `strict` iOS-review mode the
/// banner is display-only.
class TrialBadge extends StatelessWidget {
  final OrgAccess access;

  const TrialBadge({super.key, required this.access});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final days = access.daysLeftInTrial;
    final label = days == null
        ? 'Free trial active'
        : days == 1
            ? 'Trial — 1 day left'
            : 'Trial — $days days left';

    return Card(
      color: Colors.green.withValues(alpha: 0.12),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: BorderSide(color: Colors.green.withValues(alpha: 0.4)),
      ),
      elevation: 0,
      margin: EdgeInsets.zero,
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: appStoreModeStrict
            ? null
            : () => launchUrl(
                  Uri.parse(ApiService.billingUrl),
                  mode: LaunchMode.externalApplication,
                ),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: Row(
            children: [
              const Icon(Icons.schedule, color: Colors.green, size: 20),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  label,
                  style: theme.textTheme.bodyMedium
                      ?.copyWith(fontWeight: FontWeight.w600),
                ),
              ),
              if (!appStoreModeStrict)
                Text(
                  'Choose a plan',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.primary,
                    fontWeight: FontWeight.w600,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// "Free Cycle" banner shown on the home screen while
/// `OrgAccess.state == 'free_cycle'` (Free-Cycle Monetization Phase 4).
///
/// Free-cycle orgs keep full app access — the API gates record mutations
/// per flock — so this is informational only. Tapping opens the web app
/// (flock/billing management lives there; there is no in-app picker or
/// billing screen). In `strict` iOS-review mode the banner is
/// display-only.
class FreeCycleBadge extends StatelessWidget {
  final OrgAccess access;

  const FreeCycleBadge({super.key, required this.access});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final pass = access.activePass;
    final label = pass != null && pass.daysRemaining != null
        ? 'Free Cycle — ${pass.daysRemaining} day'
            '${pass.daysRemaining == 1 ? '' : 's'} of ${pass.planCode.isNotEmpty ? pass.planCode : 'tier'} pass left'
        : 'Free Cycle — manage your flock on the web';

    return Card(
      color: Colors.blue.withValues(alpha: 0.12),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: BorderSide(color: Colors.blue.withValues(alpha: 0.4)),
      ),
      elevation: 0,
      margin: EdgeInsets.zero,
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: appStoreModeStrict
            ? null
            : () => launchUrl(
                  Uri.parse(ApiService.billingUrl),
                  mode: LaunchMode.externalApplication,
                ),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: Row(
            children: [
              const Icon(Icons.card_giftcard, color: Colors.blue, size: 20),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  label,
                  style: theme.textTheme.bodyMedium
                      ?.copyWith(fontWeight: FontWeight.w600),
                ),
              ),
              if (!appStoreModeStrict)
                Text(
                  'Manage on web',
                  style: theme.textTheme.bodySmall?.copyWith(
                    color: theme.colorScheme.primary,
                    fontWeight: FontWeight.w600,
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
