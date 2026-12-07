import 'package:flutter/material.dart';

import '../services/auth_service.dart';

/// Amber "support session" banner shown while the app runs under a
/// staff-impersonation token (Track D D-1 — mobile parity with the web
/// console's acting-as banner). Reads [AuthService.impersonation];
/// renders nothing for normal sessions.
class ImpersonationBanner extends StatelessWidget {
  const ImpersonationBanner({super.key});

  @override
  Widget build(BuildContext context) {
    final imp = AuthService.impersonation;
    if (imp == null) return const SizedBox.shrink();

    final actingAs = '${imp['actingAs'] ?? 'tenant user'}';
    final expiresAt = DateTime.tryParse('${imp['expiresAt'] ?? ''}')?.toLocal();
    final ends = expiresAt == null
        ? ''
        : ' · ends ${expiresAt.hour.toString().padLeft(2, '0')}:'
            '${expiresAt.minute.toString().padLeft(2, '0')}';

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: Colors.amber.shade100,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: Colors.amber.shade300),
      ),
      child: Row(
        children: [
          Icon(Icons.support_agent, size: 18, color: Colors.amber.shade900),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              'Support session — acting as $actingAs$ends',
              style: TextStyle(fontSize: 12, color: Colors.amber.shade900),
            ),
          ),
        ],
      ),
    );
  }
}
