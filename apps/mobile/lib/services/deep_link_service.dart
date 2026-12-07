import 'dart:async';

import 'package:app_links/app_links.dart';

import 'auth_service.dart';

/// Receives nkuku:// deep links into the tenant app.
///
/// Currently handles the staff-impersonation handoff (Track D D-1):
///   `nkuku://impersonate?handoff=TOKEN`
/// minted by POST /platform/impersonation/:sessionId/handoff and opened
/// by the admin-mobile staff app. The token is exchanged at
/// POST /api/v1/auth/impersonation-handoff for the 30-minute
/// impersonation tenant JWT.
class DeepLinkService {
  DeepLinkService._();

  static final AppLinks _appLinks = AppLinks();
  // Held for the app lifetime — cancelling would stop deep-link delivery.
  // ignore: unused_field
  static StreamSubscription<Uri>? _sub;
  static bool _started = false;

  /// Extract the handoff token from an impersonation deep link URI, or
  /// null for anything else. Pure — unit-tested without the plugin.
  static String? impersonationHandoffToken(Uri uri) {
    if (uri.scheme != 'nkuku') return null;
    if (uri.host != 'impersonate') return null;
    final token = uri.queryParameters['handoff'];
    if (token == null || token.isEmpty) return null;
    return token;
  }

  /// Start listening for deep links — call once from main() after
  /// AuthService.init(). Handles both warm links (stream) and the cold
  /// start link that launched the app.
  static Future<void> init() async {
    if (_started) return;
    _started = true;
    _sub = _appLinks.uriLinkStream.listen(_onUri, onError: (_) {});
    try {
      final initial = await _appLinks.getInitialLink();
      if (initial != null) _onUri(initial);
    } catch (_) {
      // No initial link / plugin unavailable — stream still works.
    }
  }

  static void _onUri(Uri uri) {
    final token = impersonationHandoffToken(uri);
    if (token == null) return;
    // Fire-and-forget: adoption stores the session and notifies auth
    // listeners, which flips the UI to the impersonated user. Failures
    // surface via AuthService.lastError.
    AuthService.adoptImpersonationHandoff(token);
  }
}
