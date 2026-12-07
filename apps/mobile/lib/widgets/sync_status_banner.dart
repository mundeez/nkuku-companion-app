import 'package:flutter/material.dart';
import '../services/connectivity_service.dart';
import '../services/offline_repository.dart';
import '../services/sync_service.dart';

/// A compact banner showing sync status:
/// - Offline indicator when no connectivity
/// - Pending sync count when there are queued mutations (live, via
///   [pendingSyncQueueCount])
/// - "Syncing..." when actively processing the queue
/// - Last successful sync time
/// - "Sync now" affordance when online with a non-empty queue
///
/// Mounted once in the app shell (BottomNavShell) so every tab gets it.
class SyncStatusBanner extends StatefulWidget {
  const SyncStatusBanner({super.key});

  @override
  State<SyncStatusBanner> createState() => _SyncStatusBannerState();
}

class _SyncStatusBannerState extends State<SyncStatusBanner> {
  bool _isOnline = true;
  bool _isSyncing = false;
  DateTime? _lastSyncAt;

  @override
  void initState() {
    super.initState();
    _isOnline = ConnectivityService.instance.isOnline;
    _isSyncing = SyncService.instance.syncInProgress.value;
    _lastSyncAt = SyncService.instance.lastSyncAt;
    ConnectivityService.instance.addListener(_onChanged);
    SyncService.instance.syncInProgress.addListener(_onSyncingChanged);
  }

  @override
  void dispose() {
    ConnectivityService.instance.removeListener(_onChanged);
    SyncService.instance.syncInProgress.removeListener(_onSyncingChanged);
    super.dispose();
  }

  void _onSyncingChanged() {
    if (mounted) setState(() => _isSyncing = SyncService.instance.syncInProgress.value);
  }

  void _onChanged() {
    if (mounted) {
      setState(() {
        _isOnline = ConnectivityService.instance.isOnline;
        _isSyncing = SyncService.instance.syncInProgress.value;
        _lastSyncAt = SyncService.instance.lastSyncAt;
      });
    }
  }

  String _formatLastSync(DateTime? time) {
    if (time == null) return '';
    final diff = DateTime.now().difference(time);
    if (diff.inSeconds < 60) return 'just now';
    if (diff.inMinutes < 60) return '${diff.inMinutes}m ago';
    if (diff.inHours < 24) return '${diff.inHours}h ago';
    return '${diff.inDays}d ago';
  }

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<int>(
      valueListenable: pendingSyncQueueCount,
      builder: (context, pendingCount, _) {
        // Show nothing when online, no pending, and not syncing
        if (_isOnline && pendingCount == 0 && !_isSyncing) {
          return const SizedBox.shrink();
        }
        return _buildBanner(context, pendingCount);
      },
    );
  }

  Widget _buildBanner(BuildContext context, int pendingCount) {
    final theme = Theme.of(context);
    final colorScheme = theme.colorScheme;

    if (!_isOnline) {
      return Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
        color: colorScheme.errorContainer,
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(Icons.cloud_off, size: 16, color: colorScheme.onErrorContainer),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                pendingCount > 0
                    ? 'Offline — $pendingCount pending change${pendingCount == 1 ? '' : 's'}'
                    : 'Offline — changes will sync when reconnected',
                style: theme.textTheme.bodySmall?.copyWith(
                  color: colorScheme.onErrorContainer,
                ),
              ),
            ),
          ],
        ),
      );
    }

    // Online with pending syncs
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
      color: colorScheme.tertiaryContainer,
      child: Row(
        children: [
          if (_isSyncing)
            const SizedBox(
              width: 14,
              height: 14,
              child: CircularProgressIndicator(strokeWidth: 2),
            )
          else
            Icon(Icons.sync, size: 16, color: colorScheme.onTertiaryContainer),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              _isSyncing
                  ? 'Syncing $pendingCount change${pendingCount == 1 ? '' : 's'}...'
                  : '$pendingCount change${pendingCount == 1 ? '' : 's'} queued'
                      '${_lastSyncAt != null ? ' · last synced ${_formatLastSync(_lastSyncAt)}' : ''}',
              style: theme.textTheme.bodySmall?.copyWith(
                color: colorScheme.onTertiaryContainer,
              ),
              overflow: TextOverflow.ellipsis,
            ),
          ),
          if (!_isSyncing && pendingCount > 0)
            TextButton(
              onPressed: () => SyncService.instance.syncNow(),
              style: TextButton.styleFrom(
                padding: const EdgeInsets.symmetric(horizontal: 8),
                minimumSize: Size.zero,
                tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              ),
              child: Text(
                'Sync now',
                style: theme.textTheme.labelSmall?.copyWith(
                  color: colorScheme.onTertiaryContainer,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// A small badge for the bottom nav bar showing pending sync count.
/// Listens to [pendingSyncQueueCount] so it stays live as the queue
/// changes (enqueue, sync completion, manual retry/clear).
class SyncBadge extends StatelessWidget {
  const SyncBadge({super.key});

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<int>(
      valueListenable: pendingSyncQueueCount,
      builder: (context, count, _) {
        if (count == 0) return const SizedBox.shrink();
        return Container(
          padding: const EdgeInsets.all(2),
          decoration: BoxDecoration(
            color: Theme.of(context).colorScheme.error,
            borderRadius: BorderRadius.circular(10),
          ),
          constraints: const BoxConstraints(
            minWidth: 18,
            minHeight: 18,
          ),
          child: Text(
            count > 9 ? '9+' : '$count',
            style: TextStyle(
              color: Theme.of(context).colorScheme.onError,
              fontSize: 10,
              fontWeight: FontWeight.bold,
            ),
            textAlign: TextAlign.center,
            textScaler: const TextScaler.linear(0.9),
          ),
        );
      },
    );
  }
}
