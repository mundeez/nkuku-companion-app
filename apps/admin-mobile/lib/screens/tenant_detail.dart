import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../api.dart';
import '../reauth.dart';

/// Tenant dossier — org info, plan, members, subscription, flock summary.
/// Members rows offer "Impersonate" (tenants.impersonate + fresh reauth):
/// starts a session via the platform API, mints a single-use handoff
/// token, then opens the tenant app through nkuku://impersonate?handoff=
/// (Track D D-1 mobile parity with the admin-web handoff).
class TenantDetailScreen extends StatefulWidget {
  final String tenantId;
  final String? tenantName;
  const TenantDetailScreen({super.key, required this.tenantId, this.tenantName});

  @override
  State<TenantDetailScreen> createState() => _TenantDetailScreenState();
}

class _TenantDetailScreenState extends State<TenantDetailScreen> {
  Map<String, dynamic>? _data;
  String? _error;
  bool _canImpersonate = false;
  bool _impersonating = false;

  @override
  void initState() {
    super.initState();
    _load();
    Api.hasPermission('tenants.impersonate').then((v) {
      if (mounted) setState(() => _canImpersonate = v);
    });
  }

  Future<void> _load() async {
    try {
      final d = await Api.tenantDetail(widget.tenantId);
      if (mounted) setState(() { _data = d; _error = null; });
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    }
  }

  void _snack(String msg, {bool isError = false}) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(
      content: Text(msg),
      backgroundColor: isError ? Colors.red.shade700 : null,
    ));
  }

  /// Reason prompt → fresh reauth → impersonate → handoff → open app.
  Future<void> _startImpersonation(Map<String, dynamic> member) async {
    final user = member['user'] as Map<String, dynamic>?;
    final userId = user?['id']?.toString();
    final targetLabel =
        (user?['email'] ?? user?['name'] ?? 'user').toString();
    if (userId == null) return;

    final reason = await showDialog<String>(
      context: context,
      builder: (_) => _ImpersonateReasonDialog(targetLabel: targetLabel),
    );
    if (reason == null || reason.trim().isEmpty || !mounted) return;

    // Dangerous write — same fresh-reauth gate as the web console.
    if (!await ensureReauth(context)) return;
    if (!mounted) return;

    setState(() => _impersonating = true);
    try {
      final session = await Api.impersonateTenant(
        widget.tenantId,
        targetUserId: userId,
        reason: reason.trim(),
      );
      final sessionId = session['sessionId']?.toString();
      if (sessionId == null) throw Exception('No session id returned');

      final handoff = await Api.impersonationHandoff(sessionId);
      final token = handoff['handoff']?.toString();
      if (token == null || token.isEmpty) {
        throw Exception('No handoff token returned');
      }

      final uri = Uri.parse(
          'nkuku://impersonate?handoff=${Uri.encodeComponent(token)}');
      final opened = await launchUrl(uri,
          mode: LaunchMode.externalApplication);
      if (!opened) throw Exception('Could not open the Nkuku app');
      _snack('Impersonation started — switch to the Nkuku app. '
          'Session ends ${session['expiresAt'] ?? ''}');
    } catch (e) {
      _snack('Impersonation failed: $e', isError: true);
    } finally {
      if (mounted) setState(() => _impersonating = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final org = _data?['organization'] as Map<String, dynamic>?;
    final members = (_data?['members'] as List?) ?? [];
    final subs = (_data?['subscriptions'] as List?) ?? [];
    final flocks = _data?['flocks'] as Map<String, dynamic>?;
    final support = _data?['supportTickets'] as Map<String, dynamic>?;
    final suspended = org?['suspendedAt'] != null;

    return Scaffold(
      appBar: AppBar(
        title: Text(widget.tenantName ?? org?['name'] ?? 'Tenant',
            maxLines: 1, overflow: TextOverflow.ellipsis),
      ),
      body: RefreshIndicator(
        onRefresh: _load,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Text('Load failed: $_error',
                    style: const TextStyle(color: Colors.red)),
              ),
            if (org == null && _error == null)
              const Padding(
                padding: EdgeInsets.all(48),
                child: Center(child: CircularProgressIndicator()),
              ),
            if (suspended)
              Card(
                color: Colors.red.shade50,
                child: ListTile(
                  leading: const Icon(Icons.pause_circle, color: Colors.red),
                  title: const Text('SUSPENDED',
                      style: TextStyle(
                          color: Colors.red, fontWeight: FontWeight.bold)),
                  subtitle: Text('${org?['suspendedReason'] ?? ''}'),
                ),
              ),
            if (org != null) ...[
              _section('Organization', [
                _row('Name', '${org['name']}'),
                _row('Plan', '${org['effectivePlanCode'] ?? org['planCode'] ?? '-'}'),
                _row('Country', '${org['country'] ?? '-'}'),
                _row('Currency', '${org['currency'] ?? '-'}'),
                _row('Created', '${org['createdAt'] ?? '-'}'.substring(0, 10)),
                if (org['isDemo'] == true) _row('Demo org', 'yes'),
              ]),
              if (flocks != null)
                _section('Flocks', [
                  _row('Total birds', '${flocks['totalBirds'] ?? 0}'),
                  for (final e
                      in (flocks['byStatus'] as Map? ?? {}).entries)
                    _row('${e.key}', '${e.value}'),
                ]),
              _section('Members (${members.length})', [
                for (final m in members)
                  _memberRow(m as Map<String, dynamic>),
              ]),
              if (subs.isNotEmpty)
                _section('Subscription', [
                  for (final s in subs.take(3))
                    _row(
                      '${s['planCode']} · ${s['billingCycle'] ?? ''}',
                      '${s['status']}${s['currentPeriodEnd'] != null ? ' → ${'${s['currentPeriodEnd']}'.substring(0, 10)}' : ''}',
                    ),
                ]),
              if (support != null)
                _section('Support', [
                  _row('Open tickets', '${support['open'] ?? 0}'),
                  _row('Total tickets', '${support['total'] ?? 0}'),
                ]),
            ],
          ],
        ),
      ),
    );
  }

  Widget _memberRow(Map<String, dynamic> m) {
    final user = m['user'] as Map<String, dynamic>?;
    final userId = user?['id']?.toString();
    final inactive = user?['isActive'] == false;
    final org = _data?['organization'] as Map<String, dynamic>?;
    final suspended = org?['suspendedAt'] != null;
    final canImpersonate = _canImpersonate &&
        !_impersonating &&
        userId != null &&
        !inactive &&
        !suspended;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        children: [
          Expanded(
            child: Text(
              '${user?['name'] ?? user?['email'] ?? '?'}',
              style: const TextStyle(fontSize: 13),
              overflow: TextOverflow.ellipsis,
            ),
          ),
          Text(
            '${m['role']}${inactive ? ' · inactive' : ''}',
            style: const TextStyle(fontSize: 13, color: Colors.grey),
          ),
          if (canImpersonate)
            IconButton(
              icon: _impersonating
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2))
                  : const Icon(Icons.person_search_outlined, size: 20),
              tooltip: 'Impersonate in tenant app',
              visualDensity: VisualDensity.compact,
              onPressed: () => _startImpersonation(m),
            ),
        ],
      ),
    );
  }

  Widget _section(String title, List<Widget> rows) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(title,
            style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15)),
        const SizedBox(height: 6),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(children: rows),
          ),
        ),
      ]),
    );
  }

  Widget _row(String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Expanded(
              child: Text(label,
                  style: const TextStyle(fontSize: 13),
                  overflow: TextOverflow.ellipsis)),
          Text(value,
              style: const TextStyle(fontSize: 13, color: Colors.grey)),
        ],
      ),
    );
  }
}

/// Reason prompt for the impersonation session — mirrors the admin-web
/// impersonate dialog (reason is required, min 3 chars server-side).
class _ImpersonateReasonDialog extends StatefulWidget {
  final String targetLabel;
  const _ImpersonateReasonDialog({required this.targetLabel});

  @override
  State<_ImpersonateReasonDialog> createState() =>
      _ImpersonateReasonDialogState();
}

class _ImpersonateReasonDialogState extends State<_ImpersonateReasonDialog> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text('Impersonate ${widget.targetLabel}'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Text(
            'Mints a 30-minute, non-refreshable tenant session and opens '
            'the Nkuku app signed in as this user. Every mutation lands in '
            'the tenant audit log.',
            style: TextStyle(fontSize: 13),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _controller,
            maxLines: 3,
            decoration: const InputDecoration(
              labelText: 'Reason (required)',
              hintText: 'e.g. Reproducing reported bug in growth chart',
              border: OutlineInputBorder(),
            ),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: () {
            final reason = _controller.text.trim();
            if (reason.length < 3) return;
            Navigator.of(context).pop(reason);
          },
          child: const Text('Start impersonation'),
        ),
      ],
    );
  }
}
