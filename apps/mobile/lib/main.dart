import 'package:flutter/material.dart';
import 'screens/locked_screen.dart';
import 'screens/login_screen.dart';
import 'screens/maintenance_screen.dart';
import 'screens/suspended_screen.dart';
import 'widgets/bottom_nav.dart';
import 'widgets/upgrade_sheet.dart';
import 'services/auth_service.dart';
import 'services/deep_link_service.dart';
import 'services/api_service.dart';
import 'services/notification_service.dart';
import 'services/connectivity_service.dart';
import 'services/flags_service.dart';
import 'services/offline_repository.dart';
import 'services/sync_service.dart';
import 'database/app_database.dart';
import 'providers/theme_provider.dart';
import 'theme/app_theme.dart';
import 'package:sentry_flutter/sentry_flutter.dart';

// Sentry is a no-op when APP_SENTRY_DSN is empty (dev/debug builds).
const _sentryDsn = String.fromEnvironment('APP_SENTRY_DSN', defaultValue: '');

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await AuthService.init();
  // nkuku:// deep links — currently the staff-impersonation handoff.
  await DeepLinkService.init();
  await NotificationService.init();
  // Initialize Drift database and offline repository
  final db = AppDatabase();
  OfflineRepository.instance.init(db);
  // Start proactive connectivity monitoring
  ConnectivityService.instance.init();
  ApiService.setupInterceptors();
  SyncService.instance.init();
  if (_sentryDsn.isEmpty) {
    runApp(const NkukuApp());
  } else {
    await SentryFlutter.init(
      (options) => options
        ..dsn = _sentryDsn
        ..tracesSampleRate = 0.0,
      appRunner: () => runApp(const NkukuApp()),
    );
  }
}

class NkukuApp extends StatefulWidget {
  const NkukuApp({super.key});

  @override
  State<NkukuApp> createState() => _NkukuAppState();
}

class _NkukuAppState extends State<NkukuApp> {
  final _themeProvider = ThemeProvider();
  bool _isLoggedIn = AuthService.isLoggedIn;

  @override
  void initState() {
    super.initState();
    _themeProvider.addListener(_onThemeChanged);
    AuthService.addAuthStateListener(_onAuthChanged);
    ApiService.onAuthFailure = _onAuthFailure;
    ApiService.onPlanLimitReached = _onPlanLimitReached;
    ApiService.onSubscriptionRequired = _onSubscriptionRequired;
    ApiService.onOrgSuspended = _onOrgSuspended;
    ApiService.onMaintenanceMode = _onMaintenanceMode;
    if (AuthService.isLoggedIn) {
      NotificationService.startListening();
    }
  }

  void _onThemeChanged() {
    if (mounted) setState(() {});
  }

  void _onAuthChanged() {
    if (mounted) {
      setState(() => _isLoggedIn = AuthService.isLoggedIn);
      if (AuthService.isLoggedIn) {
        NotificationService.startListening();
      } else {
        NotificationService.stop();
        FlagsService.clear();
      }
    }
  }

  void _onAuthFailure() {
    if (mounted) {
      Navigator.of(context).pushAndRemoveUntil(
        MaterialPageRoute(builder: (_) => const LoginScreen()),
        (route) => false,
      );
    }
  }

  /// HTTP 402 (plan limit reached) from any API call — show the upgrade
  /// bottom sheet over whatever screen issued the request.
  void _onPlanLimitReached(PlanLimitInfo info) {
    final ctx = ApiService.navigatorKey.currentContext;
    if (ctx != null) {
      UpgradeSheet.show(ctx, info);
    }
  }

  /// HTTP 402 {code:'SUBSCRIPTION_REQUIRED'} (P4) — the org's subscription
  /// ended and mutations are blocked. Route to the lock screen; the
  /// session itself stays valid for billing/auth routes.
  void _onSubscriptionRequired() {
    final ctx = ApiService.navigatorKey.currentContext;
    if (ctx != null) {
      Navigator.of(ctx).pushAndRemoveUntil(
        MaterialPageRoute(builder: (_) => const LockedScreen()),
        (route) => false,
      );
    }
  }

  /// HTTP 423 ORG_SUSPENDED — staff suspended this org at the platform
  /// level (P2 super-admin console). Route to the suspended screen; the
  /// session itself stays alive for billing/auth routes.
  void _onOrgSuspended(String message) {
    final ctx = ApiService.navigatorKey.currentContext;
    if (ctx != null) {
      Navigator.of(ctx).pushAndRemoveUntil(
        MaterialPageRoute(builder: (_) => SuspendedScreen(message: message)),
        (route) => false,
      );
    }
  }

  /// HTTP 503 MAINTENANCE_MODE — staff put the org in maintenance (P3).
  /// Route to the maintenance screen; the session stays alive and
  /// "Try again" re-enters the app once maintenance lifts.
  void _onMaintenanceMode(String message) {
    final ctx = ApiService.navigatorKey.currentContext;
    if (ctx != null) {
      Navigator.of(ctx).pushAndRemoveUntil(
        MaterialPageRoute(builder: (_) => MaintenanceScreen(message: message)),
        (route) => false,
      );
    }
  }

  @override
  void dispose() {
    _themeProvider.removeListener(_onThemeChanged);
    AuthService.removeAuthStateListener(_onAuthChanged);
    ApiService.onAuthFailure = null;
    ApiService.onPlanLimitReached = null;
    ApiService.onSubscriptionRequired = null;
    ApiService.onOrgSuspended = null;
    ApiService.onMaintenanceMode = null;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return ThemeProviderScope(
      provider: _themeProvider,
      child: MaterialApp(
        title: 'Nkuku Companion',
        navigatorKey: ApiService.navigatorKey,
        debugShowCheckedModeBanner: false,
        themeMode: _themeProvider.flutterThemeMode,
        theme: AppTheme.light,
        darkTheme: AppTheme.dark,
        builder: (context, child) => SafeArea(
          top: false,
          child: child ?? const SizedBox.shrink(),
        ),
        home: _isLoggedIn ? const BottomNavShell() : const LoginScreen(),
      ),
    );
  }
}

