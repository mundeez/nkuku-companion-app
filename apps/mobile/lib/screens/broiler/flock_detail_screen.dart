import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../models/breed.dart';
import '../../models/chick_addition.dart';
import '../../models/document.dart';
import '../../models/environmental_record.dart';
import '../../models/financial_record.dart';
import '../../models/feed_bag.dart';
import '../../models/feed_record.dart';
import '../../models/feed_purchase.dart';
import '../../models/flock.dart';
import '../../utils/display.dart';
import '../../models/growth_record.dart';
import '../../models/medication_record.dart';
import '../../models/mortality_event.dart';
import '../../models/sale_record.dart';
import '../../models/sales_filter.dart';
import '../../models/vaccination_event.dart';
import '../../models/water_record.dart';
import '../../services/api_service.dart';
import '../../services/auth_service.dart';
import '../../services/billing_service.dart';
import '../../services/billing_url.dart';
import '../../services/broiler_service.dart';
import '../../widgets/disease_insights_card.dart';
import '../../widgets/flock_charts.dart';
import '../../widgets/record_card.dart';
import '../../widgets/sale_detail_sheet.dart';
import '../../widgets/sales_filter_sheet.dart';
import '../../widgets/skeleton.dart';
import '../../widgets/stat_card.dart';
import '../../widgets/summary_card.dart';
import '../sales_dashboard_screen.dart';
import 'calendar_screen.dart';
import 'flock_form_screen.dart';
import 'medication_screen.dart';
import 'records/document_form.dart';
import 'records/environmental_record_form.dart';
import 'records/financial_record_form.dart';
import 'records/feed_record_form.dart';
import 'records/growth_record_form.dart';
import 'records/medication_record_form.dart';
import 'records/mortality_event_form.dart';
import 'records/sale_record_form.dart';
import 'records/vaccination_event_form.dart';
import 'records/water_record_form.dart';
import 'tasks_screen.dart';

/// Wraps a future so that errors are swallowed and null is returned instead.
Future<T?> _safeCall<T>(Future<T> future) async {
  try {
    return await future;
  } catch (_) {
    return null;
  }
}

class FlockDetailScreen extends StatefulWidget {
  final String flockId;
  final String flockName;

  const FlockDetailScreen(
      {super.key, required this.flockId, required this.flockName});

  @override
  State<FlockDetailScreen> createState() => _FlockDetailScreenState();
}

/// A single sub-section within a top-level tab group. `flatIndex` maps back
/// to the legacy per-record-type index used by [_FlockDetailScreenState._onAddRecord]
/// (`-1` means the section has no "add record" action, e.g. Overview/Tasks/Calendar).
class _TabDef {
  final String title;
  final IconData icon;
  final Widget Function() builder;
  final int flatIndex;
  const _TabDef(this.title, this.icon, this.builder, this.flatIndex);
}

/// A top-level tab group. Groups with a single [_TabDef] render that section
/// directly; groups with multiple render a `SegmentedButton` sub-nav above an
/// `IndexedStack` of the sections (kept flat/non-nested-TabBar per the
/// modernization plan, to avoid re-creating the original crowding problem).
class _GroupDef {
  final String title;
  final IconData icon;
  final List<_TabDef> tabs;
  const _GroupDef(this.title, this.icon, this.tabs);
}

class _FlockDetailScreenState extends State<FlockDetailScreen>
    with SingleTickerProviderStateMixin {
  late TabController _groupController;
  final List<int> _subIndex = [0, 0, 0, 0, 0, 0];
  BroilerFlock? _flock;
  List<CalendarDay> _calendarDays = [];
  bool _loading = true;
  String? _error;

  List<GrowthRecord> _growthRecords = [];
  GrowthRecordAnalysis? _growthAnalysis;
  List<FeedRecord> _feedRecords = [];
  List<FeedPurchase> _feedPurchases = [];
  List<FeedBag> _feedBags = [];
  FeedSummary? _feedSummary;
  FeedProjection? _feedProjection;
  List<WaterRecord> _waterRecords = [];
  WaterRatio? _waterRatio;
  List<MortalityEvent> _mortalityEvents = [];
  MortalitySummary? _mortalitySummary;
  List<VaccinationEvent> _vaccinationEvents = [];
  VaccinationScheduleStatus? _vaccinationStatus;
  List<FinancialRecord> _financialRecords = [];
  FinancialSummary? _financialSummary;
  List<MedicationRecord> _medicationRecords = [];
  List<EnvironmentalRecord> _environmentalRecords = [];
  List<SaleRecord> _saleRecords = [];
  Map<String, dynamic>? _saleSummary;
  // M-2: per-flock sales filtering/sorting — SalesFilterSheet with the
  // flock picker hidden (flockId is pinned by getSaleRecords).
  SalesFilter _salesFilter = const SalesFilter(limit: 100);
  bool _salesLoading = false;
  List<DocumentRecord> _documents = [];
  List<PerformanceTarget> _breedTargets = [];
  List<ChickAddition> _chickAdditions = [];

  /// Org access state (P4 + Phase 4 free-cycle) — drives the pending /
  /// free-cycle / minimal-write notices and record-entry gating. Null
  /// until loaded (or when the access endpoint is unreachable) — all
  /// gates below fail open in that case.
  OrgAccess? _access;

  // Bulk selection for records
  bool _recordSelectMode = false;
  String?
      _currentRecordType; // 'growth', 'feed', 'water', 'mortality', 'vaccination', 'financial'
  final Set<String> _selectedRecordIds = {};
  bool _bulkSaving = false;

  /// Top-level tab groups (13 legacy flat tabs consolidated into 6 groups —
  /// see the mobile modernization plan). Declared `late` since the builder
  /// tear-offs (`_buildOverviewTab` etc.) reference instance methods.
  late final List<_GroupDef> _groups = [
    _GroupDef('Overview', Icons.info_outline, [
      _TabDef('Overview', Icons.info_outline, _buildOverviewTab, -1),
    ]),
    _GroupDef('Growth', Icons.trending_up, [
      _TabDef('Growth', Icons.trending_up, _buildGrowthTab, 1),
      _TabDef('Feed', Icons.grass, _buildFeedTab, 2),
      _TabDef('Water', Icons.water_drop, _buildWaterTab, 3),
      _TabDef('Environment', Icons.thermostat, _buildEnvironmentTab, 7),
    ]),
    _GroupDef('Health', Icons.health_and_safety_outlined, [
      _TabDef('Mortality', Icons.warning_amber_outlined, _buildMortalityTab, 4),
      _TabDef('Vaccination', Icons.vaccines_outlined, _buildVaccinationTab, 5),
      _TabDef('Medication', Icons.medication_outlined, _buildMedicationTab, 8),
    ]),
    _GroupDef('Finance', Icons.attach_money, [
      _TabDef('Financial', Icons.attach_money, _buildFinancialTab, 6),
      _TabDef('Sales', Icons.point_of_sale_outlined, _buildSalesTab, 11),
    ]),
    _GroupDef('Planning', Icons.event_note_outlined, [
      _TabDef('Tasks', Icons.task_alt, _buildTasksTab, -1),
      _TabDef('Calendar', Icons.calendar_month_outlined, _buildCalendarTab, -1),
    ]),
    _GroupDef('Docs', Icons.attach_file, [
      _TabDef('Docs', Icons.attach_file, _buildDocumentsTab, 12),
    ]),
  ];

  @override
  void initState() {
    super.initState();
    _groupController = TabController(length: _groups.length, vsync: this);
    // The FAB depends on the selected group; TabController changes don't
    // otherwise trigger a Scaffold rebuild on their own.
    _groupController.addListener(() {
      if (mounted) setState(() {});
    });
    _loadData();
  }

  @override
  void dispose() {
    _groupController.dispose();
    super.dispose();
  }

  Future<void> _loadData() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      // Kick off every request that doesn't depend on another response
      // immediately, instead of awaiting them one at a time. Only the breed
      // performance targets genuinely depend on the flock (its breedId), so
      // that's the sole sequential step; everything else — including the
      // flock fetch itself — now runs concurrently, cutting the critical
      // path from ~17 sequential/partially-parallel round-trips down to a
      // handful of concurrent batches.
      final flockFuture = BroilerService.getFlock(widget.flockId);
      // Refresh the org day-counting convention for displayDay() labels.
      final orgFuture = BroilerService.getOrganization()
          .then((_) {})
          .catchError((_) {});
      // Phase 4: org access state for free-cycle / minimal-write gating.
      final accessFuture = _safeCall(BillingService.getAccess());

      final calendarFuture = ApiService.dio
          .get('/api/v1/broiler-flocks/${widget.flockId}/summary')
          .then((res) => (res.data['days'] as List)
              .map((e) => CalendarDay.fromJson(e))
              .toList())
          .catchError((_) => <CalendarDay>[]);

      final recordsFuture = Future.wait([
        BroilerService.getGrowthRecords(widget.flockId)
            .catchError((_) => <GrowthRecord>[]),
        BroilerService.getFeedRecords(widget.flockId)
            .catchError((_) => <FeedRecord>[]),
        BroilerService.getFeedPurchases(widget.flockId)
            .catchError((_) => <FeedPurchase>[]),
        BroilerService.getFeedBags(widget.flockId)
            .catchError((_) => <FeedBag>[]),
        BroilerService.getWaterRecords(widget.flockId)
            .catchError((_) => <WaterRecord>[]),
        BroilerService.getMortalityEvents(widget.flockId)
            .catchError((_) => <MortalityEvent>[]),
        BroilerService.getVaccinationEvents(widget.flockId)
            .catchError((_) => <VaccinationEvent>[]),
        BroilerService.getFinancialRecords(widget.flockId)
            .catchError((_) => <FinancialRecord>[]),
        BroilerService.getMedicationRecords(widget.flockId)
            .catchError((_) => <MedicationRecord>[]),
        BroilerService.getEnvironmentalRecords(widget.flockId)
            .catchError((_) => <EnvironmentalRecord>[]),
        BroilerService.getSaleRecords(widget.flockId, filter: _salesFilter)
            .then((r) => r.items)
            .catchError((_) => <SaleRecord>[]),
        BroilerService.getDocuments(widget.flockId)
            .catchError((_) => <DocumentRecord>[]),
        BroilerService.getChickAdditions(widget.flockId)
            .catchError((_) => <ChickAddition>[]),
      ]);

      final summariesFuture = Future.wait([
        _safeCall(BroilerService.getGrowthAnalysis(widget.flockId)),
        _safeCall(BroilerService.getFeedSummary(widget.flockId)),
        _safeCall(BroilerService.getWaterRatio(widget.flockId)),
        _safeCall(BroilerService.getMortalitySummary(widget.flockId)),
        _safeCall(BroilerService.getVaccinationScheduleStatus(widget.flockId)),
        _safeCall(BroilerService.getFinancialSummary(widget.flockId)),
        _safeCall(BroilerService.getFeedProjection(widget.flockId)),
      ]);

      final saleSummaryFuture =
          _safeCall(BroilerService.getSaleRecordSummary(widget.flockId,
              filter: _salesFilter));

      final flock = await flockFuture;
      await orgFuture;
      final access = await accessFuture;

      // Fetch breed performance targets for growth chart — the only truly
      // sequential dependency (needs flock.breedId) — while everything else
      // above continues resolving concurrently in the background.
      List<PerformanceTarget> breedTargets = [];
      try {
        final breedRes =
            await ApiService.dio.get('/api/v1/breeds/${flock.breedId}');
        final breed = Breed.fromJson(breedRes.data);
        breedTargets = breed.performanceTargets;
      } catch (_) {}

      final days = await calendarFuture;
      final results = await recordsFuture;
      final summaries = await summariesFuture;
      final saleSummary = await saleSummaryFuture;

      final growth = results[0] as List<GrowthRecord>;
      final feed = results[1] as List<FeedRecord>;
      final feedPurchases = results[2] as List<FeedPurchase>;
      final feedBags = results[3] as List<FeedBag>;
      final water = results[4] as List<WaterRecord>;
      final mortality = results[5] as List<MortalityEvent>;
      final vaccination = results[6] as List<VaccinationEvent>;
      final financial = results[7] as List<FinancialRecord>;
      final medication = results[8] as List<MedicationRecord>;
      final environment = results[9] as List<EnvironmentalRecord>;
      final sales = results[10] as List<SaleRecord>;
      final documents = results[11] as List<DocumentRecord>;
      final chickAdditions = results[12] as List<ChickAddition>;

      final analysis = summaries[0] as GrowthRecordAnalysis?;
      final feedSummary = summaries[1] as FeedSummary?;
      final waterRatio = summaries[2] as WaterRatio?;
      final mortalitySummary = summaries[3] as MortalitySummary?;
      final vaccinationStatus = summaries[4] as VaccinationScheduleStatus?;
      final financialSummary = summaries[5] as FinancialSummary?;
      final feedProjection = summaries[6] as FeedProjection?;

      setState(() {
        _flock = flock;
        _access = access;
        _calendarDays = days;
        _growthRecords = growth;
        _growthAnalysis = analysis;
        _feedRecords = feed;
        _feedPurchases = feedPurchases;
        _feedBags = feedBags;
        _feedSummary = feedSummary;
        _feedProjection = feedProjection;
        _waterRecords = water;
        _waterRatio = waterRatio;
        _mortalityEvents = mortality;
        _mortalitySummary = mortalitySummary;
        _vaccinationEvents = vaccination;
        _vaccinationStatus = vaccinationStatus;
        _financialRecords = financial;
        _financialSummary = financialSummary;
        _medicationRecords = medication;
        _environmentalRecords = environment;
        _saleRecords = sales;
        _saleSummary = saleSummary;
        _documents = documents;
        _breedTargets = breedTargets;
        _chickAdditions = chickAdditions;
        _loading = false;
      });
    } catch (e) {
      setState(() {
        _error = 'Failed to load flock details: $e';
        _loading = false;
      });
    }
  }

  void _navigateToForm(Widget form) async {
    final result = await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => form),
    );
    if (result == true && mounted) _loadData();
  }

  // ── Flock actions (edit / complete / status) ──────────────────────────

  /// True when this flock is completed and the current user is not the
  /// owner — record mutations are locked server-side (FLOCK_COMPLETED).
  bool get _completedLocked =>
      _flock?.status == 'completed' && !AuthService.isOwner;

  // ── Phase 4 access-state gates (free cycle / minimal write / pending) ──

  /// Welfare record types that stay writable in restricted modes —
  /// non-picked free-cycle flocks and minimal-write orgs — matching the
  /// server gates (402 FLOCK_NOT_PICKED / MINIMAL_WRITE): feed (2),
  /// water (3), mortality (4) by legacy flat tab index.
  static const Set<int> _welfareFlatIndexes = {2, 3, 4};

  /// Pending flock: chicks ordered but not yet collected
  /// (`chicksCollected == false`). The API returns 402 PENDING_FLOCK on
  /// all record mutations until POST /:id/collect is called.
  bool get _pendingFlock =>
      _flock != null && _flock!.chicksCollected == false;

  bool get _freeCycleOrg => _access?.state == 'free_cycle';

  /// This flock is the org's picked Free Cycle flock.
  bool get _isFreeCycleFlock =>
      _freeCycleOrg &&
      _access?.freeCycleFlockId != null &&
      _access!.freeCycleFlockId == _flock?.id;

  /// Collected flock in a free_cycle org that isn't the picked one —
  /// non-welfare mutations return 402 FLOCK_NOT_PICKED.
  bool get _nonPickedFreeCycleFlock =>
      _freeCycleOrg &&
      !_isFreeCycleFlock &&
      _flock?.chicksCollected == true;

  /// Minimal-write org (state 'minimal_write' or the minimalWrite flag):
  /// only mortality, feed and water records can be updated.
  bool get _minimalWriteOrg => _access?.isMinimalWrite == true;

  /// True when "add record" is blocked for the given legacy flat tab
  /// index by the org/flock access state (Phase 4). The API enforces the
  /// same gates server-side; this is the UX layer on top.
  bool _recordEntryBlocked(int flatIndex) {
    if (_pendingFlock) return true;
    if (_nonPickedFreeCycleFlock || _minimalWriteOrg) {
      return !_welfareFlatIndexes.contains(flatIndex);
    }
    return false;
  }

  /// Slim notice strip shown above a tab body when the org/flock access
  /// state restricts it (Phase 4). Returns an empty list when unrestricted.
  List<Widget> _accessBanners(int flatIndex) {
    final banners = <Widget>[];
    if (_pendingFlock) {
      banners.add(_noticeBanner(
        icon: Icons.hourglass_top_rounded,
        color: Colors.amber.shade800,
        text: 'Pending flock — records are locked until the chicks are '
            'marked as collected.',
      ));
    }
    if (_minimalWriteOrg) {
      final readOnly =
          flatIndex != -1 && !_welfareFlatIndexes.contains(flatIndex);
      banners.add(_noticeBanner(
        icon: Icons.edit_note,
        color: Colors.orange.shade800,
        text: readOnly
            ? 'Minimal write mode — this section is read-only. Only '
                'mortality, feed and water records can be updated.'
            : 'Minimal write mode — only mortality, feed and water '
                'records can be updated.',
      ));
    } else if (_nonPickedFreeCycleFlock &&
        flatIndex != -1 &&
        !_welfareFlatIndexes.contains(flatIndex)) {
      banners.add(_noticeBanner(
        icon: Icons.lock_outline,
        color: Colors.blueGrey.shade700,
        text: 'Not selected for Free Cycle — this section is read-only. '
            'Manage your Free Cycle flock on the web.',
        action: _webFlockAction(),
      ));
    }
    return banners;
  }

  /// "Manage on the web" affordance for free-cycle states — deep-links to
  /// the web flock page (same convention as the billing deep-links).
  /// In strict store mode it renders as plain text (no tappable link).
  Widget? _webFlockAction() {
    if (appStoreModeStrict) return null;
    return TextButton(
      onPressed: () => launchUrl(
        Uri.parse('${ApiService.webBaseUrl}/broiler-flocks/${widget.flockId}'),
        mode: LaunchMode.externalApplication,
      ),
      style: TextButton.styleFrom(
        padding: const EdgeInsets.symmetric(horizontal: 8),
        minimumSize: Size.zero,
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
      ),
      child: const Text('Manage on web',
          style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
    );
  }

  /// Slim full-width notice strip used by [_accessBanners].
  Widget _noticeBanner({
    required IconData icon,
    required Color color,
    required String text,
    Widget? action,
  }) {
    return Container(
      width: double.infinity,
      color: color.withValues(alpha: 0.08),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
      child: Row(
        children: [
          Icon(icon, size: 18, color: color),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              text,
              style: TextStyle(fontSize: 12, color: color),
            ),
          ),
          if (action != null) action,
        ],
      ),
    );
  }

  void _onFlockAction(String action) {
    switch (action) {
      case 'edit':
        _editFlock();
        break;
      case 'complete':
        _confirmCompleteFlock();
        break;
      case 'status':
        _showStatusSheet();
        break;
    }
  }

  Future<void> _editFlock() async {
    final result = await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => FlockFormScreen(flock: _flock)),
    );
    if (result != null && mounted) _loadData();
  }

  Future<void> _confirmCompleteFlock() async {
    final flock = _flock!;
    final outstanding = flock.totalOutstandingPayments ?? 0;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Complete flock'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
                'Mark "${flock.name}" as completed? Records will be locked for non-owners.'),
            if (outstanding > 0) ...[
              const SizedBox(height: 12),
              Text(
                'This flock has outstanding payments totaling '
                'ZMW ${outstanding.toStringAsFixed(2)}. Payments can still be '
                'recorded after completion.',
                style: const TextStyle(color: Colors.orange),
              ),
            ],
          ],
        ),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel')),
          FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Complete')),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    try {
      final res = await BroilerService.completeFlock(widget.flockId);
      if (!mounted) return;
      final warning = res['warnings']?['message'] as String?;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(warning ?? 'Flock marked as completed'),
        duration: const Duration(seconds: 4),
      ));
      _loadData();
    } on DioException catch (e) {
      if (!mounted) return;
      final msg = e.response?.data is Map
          ? (e.response!.data['message'] ?? e.response!.data['error'] ?? '$e')
          : '$e';
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('$msg')));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('Complete failed: $e')));
    }
  }

  Future<void> _showAddChicksDialog() async {
    final flock = _flock!;
    final countCtrl = TextEditingController();
    final priceCtrl = TextEditingController(
        text: flock.chickPriceZmw?.toStringAsFixed(2) ?? '');
    final notesCtrl = TextEditingController();
    String reason = 'hatchery_extra';
    DateTime additionDate = DateTime.now();
    bool saving = false;

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: const Text('Add chicks'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: reason,
                  decoration: const InputDecoration(labelText: 'Reason'),
                  items: ChickAddition.reasonLabels.entries
                      .map((e) => DropdownMenuItem(
                          value: e.key, child: Text(e.value)))
                      .toList(),
                  onChanged: (v) => setDlg(() => reason = v ?? reason),
                ),
                const SizedBox(height: 4),
                Text(
                  reason == 'hatchery_extra'
                      ? 'Free bonus chicks — no cost is added.'
                      : reason == 'purchase'
                          ? 'Bought after the initial order — adds to chick cost.'
                          : 'Fix a miscount — use a negative number to reduce.',
                  style: TextStyle(fontSize: 12, color: Colors.grey[600]),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: countCtrl,
                  keyboardType: TextInputType.number,
                  decoration: InputDecoration(
                    labelText: 'Number of chicks',
                    hintText: reason == 'correction' ? 'e.g. 16 or -5' : 'e.g. 16',
                  ),
                ),
                const SizedBox(height: 8),
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text(
                      'Date: ${additionDate.toIso8601String().split('T').first}'),
                  trailing: const Icon(Icons.calendar_today),
                  onTap: () async {
                    final picked = await showDatePicker(
                      context: ctx,
                      initialDate: additionDate,
                      firstDate: DateTime(2020),
                      lastDate: DateTime.now().add(const Duration(days: 365)),
                    );
                    if (picked != null) setDlg(() => additionDate = picked);
                  },
                ),
                if (reason == 'purchase') ...[
                  TextField(
                    controller: priceCtrl,
                    keyboardType:
                        const TextInputType.numberWithOptions(decimal: true),
                    decoration:
                        const InputDecoration(labelText: 'Price per chick (ZMW)'),
                  ),
                  const SizedBox(height: 8),
                ],
                TextField(
                  controller: notesCtrl,
                  decoration:
                      const InputDecoration(labelText: 'Notes (optional)'),
                  maxLength: 500,
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
                onPressed: saving ? null : () => Navigator.pop(ctx, false),
                child: const Text('Cancel')),
            FilledButton(
              onPressed: saving
                  ? null
                  : () async {
                      final count = int.tryParse(countCtrl.text.trim());
                      if (count == null || count == 0) return;
                      final price = double.tryParse(priceCtrl.text.trim());
                      if (reason == 'purchase' &&
                          (price == null || price <= 0)) {
                        return;
                      }
                      setDlg(() => saving = true);
                      try {
                        await BroilerService.addChickAddition(
                          widget.flockId,
                          count: count,
                          reason: reason,
                          additionDate:
                              additionDate.toIso8601String().split('T').first,
                          unitPriceZmw:
                              reason == 'purchase' ? price : null,
                          notes: notesCtrl.text.trim(),
                        );
                        if (ctx.mounted) Navigator.pop(ctx, true);
                      } catch (e) {
                        setDlg(() => saving = false);
                        if (ctx.mounted) {
                          ScaffoldMessenger.of(ctx).showSnackBar(
                              SnackBar(content: Text('Failed: $e')));
                        }
                      }
                    },
              child: Text(saving ? 'Saving…' : 'Add'),
            ),
          ],
        ),
      ),
    );
    if (saved == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Chick addition recorded')));
      _loadData();
    }
  }

  Future<void> _showStatusSheet() async {
    final flock = _flock!;
    const statuses = ['active', 'sold', 'completed', 'cancelled'];
    final picked = await showModalBottomSheet<String>(
      context: context,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Padding(
              padding: EdgeInsets.all(16),
              child: Text('Change flock status',
                  style:
                      TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
            ),
            for (final s in statuses)
              ListTile(
                title: Text(s[0].toUpperCase() + s.substring(1)),
                trailing: s == flock.status
                    ? const Icon(Icons.check, color: Colors.green)
                    : null,
                onTap: () => Navigator.pop(ctx, s),
              ),
          ],
        ),
      ),
    );
    if (picked == null || picked == flock.status || !mounted) return;
    try {
      await BroilerService.updateFlock(widget.flockId, {'status': picked});
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Status updated to $picked')));
      _loadData();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('Status change failed: $e')));
    }
  }

  /// The legacy flat tab index (0-12) for whichever group/sub-tab is
  /// currently selected, or `-1` if that section has no "add record" action.
  int get _currentFlatIndex {
    final group = _groups[_groupController.index];
    final sub = group.tabs.length == 1 ? 0 : _subIndex[_groupController.index];
    return group.tabs[sub].flatIndex;
  }

  void _onAddRecord() {
    if (_flock == null) return;
    if (_recordEntryBlocked(_currentFlatIndex)) return;
    final flock = _flock!;
    switch (_currentFlatIndex) {
      case 1:
        if (!AuthService.canEdit) return;
        _navigateToForm(GrowthRecordForm(flockId: flock.id));
        break;
      case 2:
        if (!AuthService.canEdit) return;
        _navigateToForm(FeedRecordForm(flockId: flock.id));
        break;
      case 3:
        if (!AuthService.canEdit) return;
        _navigateToForm(WaterRecordForm(flockId: flock.id));
        break;
      case 4:
        if (!AuthService.canEdit) return;
        _navigateToForm(MortalityEventForm(
            flockId: flock.id, currentCount: flock.currentCount));
        break;
      case 5:
        if (!AuthService.canEdit) return;
        _navigateToForm(VaccinationEventForm(
            flockId: flock.id, flockAgeDays: flock.ageDays ?? 0));
        break;
      case 6:
        if (!AuthService.canEdit) return;
        _navigateToForm(FinancialRecordForm(flockId: flock.id));
        break;
      case 7:
        if (!AuthService.canEdit) return;
        _navigateToForm(EnvironmentalRecordForm(flockId: flock.id));
        break;
      case 8:
        if (!AuthService.canEdit) return;
        _navigateToForm(MedicationRecordForm(flockId: flock.id));
        break;
      case 11:
        if (!AuthService.canManageSales) return;
        _navigateToForm(SaleRecordForm(flockId: flock.id));
        break;
      case 12:
        if (!AuthService.canManageDocuments) return;
        _navigateToForm(DocumentForm(flockId: flock.id));
        break;
    }
  }

  Widget? get _floatingActionButton {
    // Completed flocks are read-only for non-owners (FLOCK_COMPLETED on API)
    if (_completedLocked) return null;
    final flatIndex = _currentFlatIndex;
    // -1 = no "add record" action for this section (Overview, Tasks, Calendar)
    if (flatIndex == -1) return null;
    // Phase 4: pending flocks block all record entry; non-picked
    // free-cycle flocks and minimal-write orgs keep only the welfare
    // record types (feed/water/mortality) writable.
    if (_recordEntryBlocked(flatIndex)) return null;
    if (flatIndex == 11) {
      if (!AuthService.canManageSales) return null;
    } else if (flatIndex == 12) {
      if (!AuthService.canManageDocuments) return null;
    } else {
      if (!AuthService.canEdit) return null;
    }
    return FloatingActionButton(
      onPressed: _onAddRecord,
      child: const Icon(Icons.add),
    );
  }

  Future<void> _deleteRecord<T>({
    required String label,
    required T record,
    required String Function(T) name,
    required Future<void> Function() onDelete,
  }) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Delete $label?'),
        content: Text('Delete ${name(record)}?'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel')),
          TextButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Delete', style: TextStyle(color: Colors.red))),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    try {
      await onDelete();
      if (mounted) _loadData();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('Delete failed: $e')));
      }
    }
  }

  // Bulk record selection
  void _enterRecordSelectMode(String type) {
    setState(() {
      _recordSelectMode = true;
      _currentRecordType = type;
      _selectedRecordIds.clear();
    });
  }

  void _exitRecordSelectMode() {
    setState(() {
      _recordSelectMode = false;
      _currentRecordType = null;
      _selectedRecordIds.clear();
    });
  }

  void _toggleRecordSelect(String id) {
    setState(() {
      if (_selectedRecordIds.contains(id)) {
        _selectedRecordIds.remove(id);
      } else {
        _selectedRecordIds.add(id);
      }
    });
  }

  List<String> _currentRecordIds() {
    switch (_currentRecordType) {
      case 'growth':
        return _growthRecords.map((r) => r.id).toList();
      case 'feed':
        return _feedPurchases.map((r) => r.id).toList();
      case 'water':
        return _waterRecords.map((r) => r.id).toList();
      case 'mortality':
        return _mortalityEvents.map((r) => r.id).toList();
      case 'vaccination':
        return _vaccinationEvents.map((r) => r.id).toList();
      case 'financial':
        return _financialRecords.map((r) => r.id).toList();
      default:
        return [];
    }
  }

  void _toggleSelectAllRecords() {
    final allIds = _currentRecordIds();
    setState(() {
      if (_selectedRecordIds.length == allIds.length) {
        _selectedRecordIds.clear();
      } else {
        _selectedRecordIds.addAll(allIds);
      }
    });
  }

  Future<void> _bulkDeleteRecords() async {
    if (_selectedRecordIds.isEmpty || _currentRecordType == null) return;
    if (!AuthService.canDelete) return;
    final count = _selectedRecordIds.length;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text('Delete $count record${count == 1 ? '' : 's'}?'),
        content: Text(
            'This will permanently delete $count ${_currentRecordType} record${count == 1 ? '' : 's'}. '
            'Linked financial records and flock counts will be updated. This cannot be undone.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: const Text('Cancel')),
          TextButton(
              onPressed: () => Navigator.pop(context, true),
              child: const Text('Delete', style: TextStyle(color: Colors.red))),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _bulkSaving = true);
    try {
      await BroilerService.bulkDeleteRecords(
          _currentRecordType!, _selectedRecordIds.toList());
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text('Deleted $count record${count == 1 ? '' : 's'}')),
        );
      }
      _exitRecordSelectMode();
      _loadData();
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
              content: Text('Bulk delete failed: $e'),
              backgroundColor: Colors.red),
        );
      }
    } finally {
      if (mounted) setState(() => _bulkSaving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    // Selection mode app bar
    final selectAppBar = AppBar(
      leading: IconButton(
        icon: const Icon(Icons.close),
        onPressed: _exitRecordSelectMode,
      ),
      title: Text('${_selectedRecordIds.length} selected'),
      actions: [
        IconButton(
          icon: Icon(
            _selectedRecordIds.length == _currentRecordIds().length &&
                    _currentRecordIds().isNotEmpty
                ? Icons.deselect
                : Icons.select_all,
          ),
          tooltip: 'Select all',
          onPressed: _toggleSelectAllRecords,
        ),
      ],
    );

    final normalAppBar = AppBar(
      title: Text(widget.flockName),
      actions: [
        IconButton(icon: const Icon(Icons.refresh), onPressed: _loadData),
        if (_flock != null)
          PopupMenuButton<String>(
            tooltip: 'Flock actions',
            onSelected: _onFlockAction,
            itemBuilder: (context) => [
              if (AuthService.canEdit &&
                  (_flock!.status != 'completed' || AuthService.isOwner))
                const PopupMenuItem(
                  value: 'edit',
                  child: ListTile(
                    leading: Icon(Icons.edit_outlined),
                    title: Text('Edit flock'),
                    contentPadding: EdgeInsets.zero,
                    dense: true,
                  ),
                ),
              if (AuthService.canEdit && _flock!.status == 'active')
                const PopupMenuItem(
                  value: 'complete',
                  child: ListTile(
                    leading: Icon(Icons.check_circle_outline,
                        color: Colors.green),
                    title: Text('Complete flock'),
                    contentPadding: EdgeInsets.zero,
                    dense: true,
                  ),
                ),
              if (AuthService.isOwner)
                const PopupMenuItem(
                  value: 'status',
                  child: ListTile(
                    leading: Icon(Icons.swap_horiz),
                    title: Text('Change status'),
                    contentPadding: EdgeInsets.zero,
                    dense: true,
                  ),
                ),
            ],
          ),
      ],
      bottom: TabBar(
        controller: _groupController,
        isScrollable: true,
        tabs: [
          for (final group in _groups)
            Tab(icon: Icon(group.icon), text: group.title),
        ],
      ),
    );

    // Bulk action bar
    final bulkActionBar = _recordSelectMode && _selectedRecordIds.isNotEmpty
        ? Container(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            decoration: BoxDecoration(
              color: Theme.of(context).colorScheme.surface,
              boxShadow: [
                BoxShadow(
                  color: Colors.black.withAlpha(20),
                  blurRadius: 4,
                  offset: const Offset(0, -2),
                ),
              ],
            ),
            child: Row(
              children: [
                Expanded(
                  child: ElevatedButton.icon(
                    icon: const Icon(Icons.delete),
                    label: const Text('Delete Selected'),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: Colors.red,
                      foregroundColor: Colors.white,
                    ),
                    onPressed: _bulkSaving ? null : _bulkDeleteRecords,
                  ),
                ),
              ],
            ),
          )
        : const SizedBox.shrink();

    return Scaffold(
      appBar: _recordSelectMode ? selectAppBar : normalAppBar,
      floatingActionButton: _recordSelectMode ? null : _floatingActionButton,
      body: _loading
          ? ListView(
              padding: const EdgeInsets.all(16),
              children: const [
                Skeleton(height: 160),
                SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(child: Skeleton(height: 70)),
                    SizedBox(width: 8),
                    Expanded(child: Skeleton(height: 70)),
                    SizedBox(width: 8),
                    Expanded(child: Skeleton(height: 70)),
                  ],
                ),
                SizedBox(height: 12),
                Skeleton(height: 120),
              ],
            )
          : _error != null
              ? Center(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Text(_error!, style: const TextStyle(color: Colors.red)),
                      const SizedBox(height: 16),
                      ElevatedButton(
                          onPressed: _loadData, child: const Text('Retry')),
                    ],
                  ),
                )
              : _bulkSaving
                  ? const Center(child: CircularProgressIndicator())
                  : TabBarView(
                      controller: _groupController,
                      children: [
                        for (var gi = 0; gi < _groups.length; gi++)
                          _buildGroupBody(_groups[gi], gi),
                      ],
                    ),
      bottomNavigationBar: _completedLocked
          ? Container(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
              color: Colors.grey.shade100,
              child: SafeArea(
                child: Row(children: [
                  Icon(Icons.lock_outline,
                      size: 16, color: Colors.grey.shade600),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Flock completed — records are read-only (the owner can still edit).',
                      style:
                          TextStyle(fontSize: 12, color: Colors.grey.shade700),
                    ),
                  ),
                ]),
              ),
            )
          : bulkActionBar,
    );
  }

  /// Wraps a tab section body with any Phase 4 access-state notice
  /// banners (pending flock / minimal write / non-picked free cycle)
  /// above the content. Banners are per-tab: welfare record tabs stay
  /// clean in restricted modes, gated tabs get the read-only notice.
  Widget _buildTabBody(_TabDef tab) {
    final banners = _accessBanners(tab.flatIndex);
    if (banners.isEmpty) return tab.builder();
    return Column(
      children: [
        for (final banner in banners) banner,
        Expanded(child: tab.builder()),
      ],
    );
  }

  /// Renders a single tab group. Groups with one section render it directly;
  /// groups with multiple sections show a horizontally-scrollable
  /// `SegmentedButton` sub-nav above an `IndexedStack` of the sections (all
  /// sections stay built/alive, matching the previous `TabBarView` behavior).
  Widget _buildGroupBody(_GroupDef group, int groupIndex) {
    if (group.tabs.length == 1) return _buildTabBody(group.tabs.first);

    final selected = _subIndex[groupIndex];
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 6),
          child: SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: SegmentedButton<int>(
              showSelectedIcon: false,
              segments: [
                for (var i = 0; i < group.tabs.length; i++)
                  ButtonSegment(
                    value: i,
                    label: Text(group.tabs[i].title),
                    icon: Icon(group.tabs[i].icon, size: 18),
                  ),
              ],
              selected: {selected},
              onSelectionChanged: (s) =>
                  setState(() => _subIndex[groupIndex] = s.first),
            ),
          ),
        ),
        Expanded(
          child: IndexedStack(
            index: selected,
            children: [for (final tab in group.tabs) _buildTabBody(tab)],
          ),
        ),
      ],
    );
  }

  Widget _buildOverviewTab() {
    final flock = _flock!;
    final mortalityRate = _mortalitySummary?.mortalityRate != null
        ? (double.tryParse(_mortalitySummary!.mortalityRate)
                ?.toStringAsFixed(1) ??
            '0.0')
        : (flock.initialCount > 0
            ? (((flock.totalMortality ?? 0) / flock.initialCount) * 100)
                .toStringAsFixed(1)
            : '0.0');
    final feedTransition = flock.feedTransitionDay ?? 18;
    final finisherDay = flock.finisherDay ?? 29;

    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        // Phase 4 access-state cards (pending / free-cycle pick state).
        if (_pendingFlock) ...[
          _pendingFlockCard(),
          const SizedBox(height: 12),
        ],
        if (_isFreeCycleFlock) ...[
          _freeCycleBadge(),
          const SizedBox(height: 12),
        ],
        if (_nonPickedFreeCycleFlock) ...[
          _nonPickedFlockCard(),
          const SizedBox(height: 12),
        ],
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(flock.name,
                    style: const TextStyle(
                        fontSize: 20, fontWeight: FontWeight.bold)),
                const SizedBox(height: 8),
                Text('Breed: ${flock.breedName ?? "Unknown"}'),
                Text('Supplier: ${flock.supplierName ?? "None"}'),
                Text('Housing: ${flock.housingType.replaceAll('_', ' ')}'),
                Text(
                    'Ordered: ${flock.orderDate != null ? flock.orderDate!.split('T').first : '-'}'),
                Text(
                    'Started: ${flock.startDate != null ? flock.startDate!.split('T').first : 'Pending collection'}'),
                if (flock.expectedCollectionStart != null &&
                    flock.expectedCollectionEnd != null)
                  Text(
                      'Est. Collection: ${flock.expectedCollectionStart!.split('T').first} – ${flock.expectedCollectionEnd!.split('T').first}'),
                Text(
                    'Age: ${flock.startDate == null ? 'Pending collection' : 'Day ${displayDay(flock.ageDays ?? 0)}'}'),
                Text(
                    'Harvest Date: ${flock.harvestDateStr ?? 'Pending collection'}'),
                Text(
                  'Days to Harvest: ${flock.daysToHarvest == null ? 'Pending collection' : (flock.daysToHarvest! <= 0 ? 'Due now' : '${flock.daysToHarvest} day${flock.daysToHarvest == 1 ? '' : 's'}')}',
                  style: TextStyle(
                    color: flock.daysToHarvest == null
                        ? Colors.amber[800]
                        : flock.daysToHarvest! <= 0
                            ? Colors.red
                            : flock.daysToHarvest! <= 7
                                ? Colors.orange[800]
                                : null,
                  ),
                ),
                if (flock.soldDate != null)
                  Text('Sold: ${flock.soldDate!.split('T').first}'),
                if (_chickAdditions.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  const Divider(height: 1),
                  const SizedBox(height: 6),
                  ..._chickAdditions.map((a) => Text(
                        '${a.additionDate.split('T').first}: ${a.count > 0 ? '+' : ''}${a.count} ${ChickAddition.reasonLabels[a.reason] ?? a.reason}'
                        '${a.reason == 'purchase' && a.unitPriceZmw != null ? ' · ZMW ${(a.count * a.unitPriceZmw!).toStringAsFixed(2)}' : ''}'
                        '${a.notes != null && a.notes!.isNotEmpty ? ' (${a.notes})' : ''}',
                        style: const TextStyle(fontSize: 12),
                      )),
                ],
                const SizedBox(height: 6),
                Row(children: [
                  const Text('Status: '),
                  _statusBadge(flock),
                ]),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        Row(
          children: [
            Expanded(
                child: StatCard(
                    label: 'Birds',
                    value: '${flock.currentCount}',
                    color: Colors.green)),
            const SizedBox(width: 8),
            Expanded(
                child: StatCard(
                    label: 'Initial',
                    value: '${flock.initialCount}',
                    color: Colors.blue)),
            const SizedBox(width: 8),
            Expanded(
                child: StatCard(
                    label: 'Mortality',
                    value: '$mortalityRate%',
                    color: Colors.red)),
          ],
        ),
        if (AuthService.canEdit && flock.status == 'active') ...[
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton.icon(
              icon: const Icon(Icons.add),
              label: const Text('Add Chicks'),
              onPressed: _showAddChicksDialog,
            ),
          ),
          const SizedBox(height: 8),
          SizedBox(
            width: double.infinity,
            child: FilledButton.icon(
              style: FilledButton.styleFrom(backgroundColor: Colors.green),
              icon: const Icon(Icons.check_circle_outline),
              label: const Text('Complete Flock'),
              onPressed: _confirmCompleteFlock,
            ),
          ),
        ],
        const SizedBox(height: 12),
        _buildSalesOutstandingCard(flock),
        const SizedBox(height: 12),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Feed Programme',
                    style:
                        TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                const SizedBox(height: 8),
                FeedPhaseRow(
                    phase: 'Starter',
                    dayRange: 'Day ${displayDay(0)} - ${displayDay(feedTransition - 1)}',
                    color: Colors.orange),
                FeedPhaseRow(
                    phase: 'Grower',
                    dayRange: 'Day ${displayDay(feedTransition)} - ${displayDay(finisherDay - 1)}',
                    color: Colors.teal),
                FeedPhaseRow(
                    phase: 'Finisher',
                    dayRange: 'Day ${displayDay(finisherDay)}+',
                    color: Colors.brown),
                const SizedBox(height: 8),
                Text('Transition day: Day ${displayDay(feedTransition)} (configurable)',
                    style: const TextStyle(fontSize: 12, color: Colors.grey)),
                Text('Finisher start: Day ${displayDay(finisherDay)} (configurable)',
                    style: const TextStyle(fontSize: 12, color: Colors.grey)),
              ],
            ),
          ),
        ),
        const SizedBox(height: 12),
        if (flock.targetWeight != null || flock.targetAge != null)
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('Targets',
                      style:
                          TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                  const SizedBox(height: 8),
                  if (flock.targetWeight != null)
                    Text('Target weight: ${flock.targetWeight} kg'),
                  if (flock.targetAge != null)
                    Text('Target age: Day ${displayDay(flock.targetAge ?? 42)}'),
                ],
              ),
            ),
          ),
      ],
    );
  }

  /// Status chip mirroring the web badge (Pending / Active / Completed /
  /// Sold / Cancelled).
  Widget _statusBadge(BroilerFlock flock) {
    final pending = flock.status == 'active' && !(flock.chicksCollected ?? false);
    final label = pending
        ? 'Pending'
        : flock.status[0].toUpperCase() + flock.status.substring(1);
    final color = pending
        ? Colors.amber.shade800
        : flock.status == 'active'
            ? Colors.green
            : flock.status == 'sold'
                ? Colors.blue
                : flock.status == 'completed'
                    ? Colors.purple
                    : Colors.red;
    return Chip(
      label: Text(label,
          style: TextStyle(fontSize: 12, color: color)),
      backgroundColor: color.withAlpha(25),
      visualDensity: VisualDensity.compact,
      padding: EdgeInsets.zero,
    );
  }

  // ── Phase 4 access-state cards (overview tab) ────────────────────────

  /// Pending flock (chicks not yet collected): explains the lock and
  /// offers the single "Mark as collected" action (POST /:id/collect).
  Widget _pendingFlockCard() {
    final color = Colors.amber.shade800;
    return Card(
      color: color.withValues(alpha: 0.10),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: BorderSide(color: color.withValues(alpha: 0.4)),
      ),
      elevation: 0,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(Icons.hourglass_top_rounded, color: color, size: 20),
                const SizedBox(width: 8),
                const Expanded(
                  child: Text('Pending flock',
                      style: TextStyle(
                          fontSize: 16, fontWeight: FontWeight.bold)),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              'The chicks for this flock haven\'t been marked as collected '
              'yet. Record keeping is locked until collection — mark them '
              'as collected to start the flock and unlock records.',
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            const SizedBox(height: 12),
            if (AuthService.canEdit)
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  style:
                      FilledButton.styleFrom(backgroundColor: Colors.green),
                  icon: const Icon(Icons.check_circle_outline),
                  label: const Text('Mark as collected'),
                  onPressed: _confirmCollect,
                ),
              )
            else
              Text('Ask an owner or manager to mark the chicks as collected.',
                  style: Theme.of(context).textTheme.bodySmall),
          ],
        ),
      ),
    );
  }

  /// Confirms then POSTs /broiler-flocks/:id/collect and reloads.
  Future<void> _confirmCollect() async {
    final flock = _flock;
    if (flock == null) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Mark chicks as collected'),
        content: Text(
            'Confirm that the chicks for "${flock.name}" have been '
            'collected? This starts the flock clock and unlocks record '
            'keeping.'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx, false),
              child: const Text('Cancel')),
          FilledButton(
              onPressed: () => Navigator.pop(ctx, true),
              child: const Text('Mark as collected')),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    try {
      await BroilerService.collectFlock(widget.flockId);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Chicks marked as collected')));
      _loadData();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Collect failed: $e')));
    }
  }

  /// Badge shown on the overview of the org's picked Free Cycle flock.
  Widget _freeCycleBadge() {
    final color = Colors.green.shade700;
    return Card(
      color: color.withValues(alpha: 0.10),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: BorderSide(color: color.withValues(alpha: 0.4)),
      ),
      elevation: 0,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        child: Row(
          children: [
            Icon(Icons.card_giftcard, color: color, size: 20),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                'Free Cycle flock — this is the flock selected for your '
                'free cycle.',
                style: TextStyle(fontSize: 13, color: color),
              ),
            ),
          ],
        ),
      ),
    );
  }

  /// Notice on collected flocks in a free_cycle org that aren't the
  /// picked flock: non-welfare sections are read-only; picking happens
  /// on the web (no mobile picker UI per the Phase 4 design).
  Widget _nonPickedFlockCard() {
    final color = Colors.blueGrey.shade700;
    return Card(
      color: color.withValues(alpha: 0.08),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: BorderSide(color: color.withValues(alpha: 0.4)),
      ),
      elevation: 0,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(Icons.lock_outline, color: color, size: 20),
                const SizedBox(width: 8),
                const Expanded(
                  child: Text('Not selected for Free Cycle',
                      style: TextStyle(
                          fontSize: 16, fontWeight: FontWeight.bold)),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              'Your Free Cycle covers one flock. Mortality, feed and '
              'water records stay editable here for flock welfare; other '
              'sections are read-only.',
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            const SizedBox(height: 8),
            if (appStoreModeStrict)
              Text('Manage your Free Cycle flock on the web',
                  style: Theme.of(context).textTheme.bodySmall)
            else
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(
                  onPressed: () => launchUrl(
                    Uri.parse(
                        '${ApiService.webBaseUrl}/broiler-flocks/${widget.flockId}'),
                    mode: LaunchMode.externalApplication,
                  ),
                  icon: const Icon(Icons.open_in_new, size: 16),
                  label: const Text('Manage on the web'),
                  style: TextButton.styleFrom(
                    padding: EdgeInsets.zero,
                    minimumSize: Size.zero,
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  /// Sales & Outstanding summary — mirrors the web overview card. Hidden
  /// when the API didn't return the computed fields (e.g. list-level data).
  Widget _buildSalesOutstandingCard(BroilerFlock flock) {
    if (flock.actualRevenueCollected == null &&
        flock.totalOutstandingPayments == null) {
      return const SizedBox.shrink();
    }
    final collected = flock.actualRevenueCollected ?? 0;
    final outstanding = flock.totalOutstandingPayments ?? 0;
    final profitNet = flock.actualProfitLessOutstanding ?? 0;
    final avgPrice = flock.actualAverageSalesPrice ?? 0;
    final unrealised = flock.unrealisedProfit ?? 0;

    void openSales(String? paymentStatus) {
      Navigator.of(context).push(MaterialPageRoute(
        builder: (_) => SalesDashboardScreen(
          initialFlockId: flock.id,
          initialPaymentStatus: paymentStatus,
        ),
      ));
    }

    Widget row(String label, String value, {Color? color, VoidCallback? onTap}) =>
        InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 3),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(label,
                    style: TextStyle(fontSize: 14, color: Colors.grey.shade600)),
                Text(value,
                    style: TextStyle(
                        fontSize: 14, fontWeight: FontWeight.w500, color: color)),
              ],
            ),
          ),
        );

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('Sales & Outstanding',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
            const SizedBox(height: 8),
            row('Revenue collected', 'ZMW ${collected.toStringAsFixed(2)}',
                color: collected > 0 ? Colors.green.shade700 : null,
                onTap: () => openSales(null)),
            row('Outstanding payments', 'ZMW ${outstanding.toStringAsFixed(2)}',
                color: outstanding > 0
                    ? Colors.red.shade700
                    : Colors.green.shade700,
                onTap: () => openSales('pending,partial')),
            row('Profit less outstanding', 'ZMW ${profitNet.toStringAsFixed(2)}',
                color: profitNet > 0
                    ? Colors.green.shade700
                    : profitNet < 0
                        ? Colors.red.shade700
                        : null),
            row('Avg sale price/bird',
                avgPrice > 0 ? 'ZMW ${avgPrice.toStringAsFixed(2)}' : '—'),
            row('Unrealised profit',
                unrealised != 0 ? 'ZMW ${unrealised.toStringAsFixed(2)}' : '—',
                color: unrealised < 0 ? Colors.red.shade700 : Colors.blue.shade700),
          ],
        ),
      ),
    );
  }

  Widget _buildGrowthTab() {
    final analysis = _growthAnalysis;
    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (analysis != null)
            SummaryCard(children: [
              SummaryRow('Current age', 'Day ${displayDay(analysis.ageDays)}'),
              SummaryRow('Records', '${analysis.records.length}'),
              SummaryRow(
                  'FCR',
                  analysis.fcr != null
                      ? '${analysis.fcr!.toStringAsFixed(2)}${analysis.fcrEstimated ? ' (est)' : ''}'
                      : switch (analysis.fcrHint) {
                          'no_feed' => '— no feed logged',
                          'no_weight' => '— add a weight record',
                          _ => '—',
                        }),
            ]),
          const SizedBox(height: 12),
          if (_growthRecords.isNotEmpty) ...[
            GrowthChart(
                records: _growthRecords,
                targets: _breedTargets,
                startDate: _flock?.startDate),
            FcrChart(
                records: _growthRecords,
                targets: _breedTargets,
                currentFcr: analysis?.fcr,
                startDate: _flock?.startDate),
          ],
          if (_growthRecords.isEmpty)
            const Center(
                child: Padding(
                    padding: EdgeInsets.all(24),
                    child: Text('No growth records yet.')))
          else ...[
            if (AuthService.canDelete && !_recordSelectMode)
              Align(
                alignment: Alignment.centerRight,
                child: TextButton.icon(
                  icon: const Icon(Icons.checklist),
                  label: const Text('Select'),
                  onPressed: () => _enterRecordSelectMode('growth'),
                ),
              ),
            ..._growthRecords.reversed.map((r) => RecordCard(
                  title:
                      'Day ${displayDay(r.recordDate.difference(DateTime.parse(_flock!.startDate ?? r.recordDate.toIso8601String())).inDays)}',
                  subtitle: '${r.avgWeight}g avg · ${r.sampleSize} sampled',
                  trailing:
                      Text(r.recordDate.toIso8601String().split('T').first),
                  onEdit: AuthService.canEdit
                      ? () => _navigateToForm(
                          GrowthRecordForm(flockId: widget.flockId, record: r))
                      : null,
                  onDelete: AuthService.canDelete
                      ? () => _deleteRecord<GrowthRecord>(
                            label: 'growth record',
                            record: r,
                            name: (r) =>
                                '${r.avgWeight}g on ${r.recordDate.toIso8601String().split('T').first}',
                            onDelete: () =>
                                BroilerService.deleteGrowthRecord(r.id),
                          )
                      : null,
                  selectable:
                      _recordSelectMode && _currentRecordType == 'growth',
                  selected: _selectedRecordIds.contains(r.id),
                  onSelectChanged: (v) {
                    if (!_recordSelectMode) {
                      _enterRecordSelectMode('growth');
                    }
                    _toggleRecordSelect(r.id);
                  },
                )),
          ],
        ],
      ),
    );
  }

  // ── Feed projection helpers ─────────────────

  Widget _projectionHeader() {
    const style = TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: Colors.grey);
    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: Row(
        children: [
          const Expanded(flex: 3, child: Text('Stage', style: style)),
          const Expanded(flex: 2, child: Text('Day', style: style, textAlign: TextAlign.center)),
          const Expanded(flex: 2, child: Text('Req', style: style, textAlign: TextAlign.end)),
          const Expanded(flex: 2, child: Text('Bought', style: style, textAlign: TextAlign.end)),
          const Expanded(flex: 2, child: Text('Stock', style: style, textAlign: TextAlign.end)),
        ],
      ),
    );
  }

  Widget _projectionStageRow(FeedProjectionStage s) {
    final remainingColor = s.bagsRemaining > 0 ? Colors.orange : Colors.green;
    final dayRange = s.dayRangeStart != null
        ? 'Day ${displayDay(s.dayRangeStart!)}${s.dayRangeEnd != null ? '-${displayDay(s.dayRangeEnd!)}' : '+'}'
        : '-';
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        children: [
          Expanded(flex: 3, child: Text(s.stageName, style: const TextStyle(fontSize: 13))),
          Expanded(flex: 2, child: Text(dayRange, style: TextStyle(fontSize: 11, color: Colors.grey[600]), textAlign: TextAlign.center)),
          Expanded(flex: 2, child: Text('${s.bagsRequired}', style: const TextStyle(fontSize: 13), textAlign: TextAlign.end)),
          Expanded(flex: 2, child: Text('${s.bagsPurchased}', style: const TextStyle(fontSize: 13), textAlign: TextAlign.end)),
          Expanded(flex: 2, child: Column(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                '${s.bagsRemaining}',
                style: TextStyle(fontSize: 13, fontWeight: FontWeight.bold, color: remainingColor),
                textAlign: TextAlign.end,
              ),
              if (s.bagsToPurchase > 0)
                Text('need ${s.bagsToPurchase}',
                    style: TextStyle(fontSize: 10, color: Colors.grey[600]),
                    textAlign: TextAlign.end),
            ],
          )),
        ],
      ),
    );
  }

  Widget _projectionTotalRow(FeedProjection p) {
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Row(
        children: [
          const Expanded(flex: 3, child: Text('Total', style: TextStyle(fontSize: 13, fontWeight: FontWeight.bold))),
          const Expanded(flex: 2, child: SizedBox()),
          Expanded(flex: 2, child: Text('${p.totals.bagsRequired}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.bold), textAlign: TextAlign.end)),
          Expanded(flex: 2, child: Text('${p.totals.bagsPurchased}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.bold), textAlign: TextAlign.end)),
          Expanded(flex: 2, child: Text(
            '${p.totals.bagsRemaining}',
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.bold,
              color: p.totals.bagsRemaining > 0 ? Colors.orange : Colors.green,
            ),
            textAlign: TextAlign.end,
          )),
        ],
      ),
    );
  }

  /// Grouped per-type card row: coverage bar + per-size breakdown + money.
  Widget _projectionTypeBlock(FeedProjectionType t) {
    final pct = t.coveragePct.clamp(0, 100) / 100;
    final over = t.overPurchasedKg > 0;
    final barColor = over || t.status == 'complete'
        ? Colors.green
        : t.status == 'partial'
            ? Colors.orange
            : Colors.grey[400];
    final dayRange = t.dayRangeStart != null
        ? 'Day ${displayDay(t.dayRangeStart!)}${t.dayRangeEnd != null ? '–${displayDay(t.dayRangeEnd!)}' : '+'}'
        : null;
    String fmt(num v) => v.toStringAsFixed(0).replaceAllMapped(
        RegExp(r'(\d)(?=(\d{3})+(?!\d))'), (m) => '${m[1]},');

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(children: [
            Expanded(
                child: Text(t.typeName,
                    style: const TextStyle(
                        fontSize: 14, fontWeight: FontWeight.bold))),
            if (dayRange != null)
              Text(dayRange,
                  style: TextStyle(fontSize: 11, color: Colors.grey[600])),
          ]),
          const SizedBox(height: 6),
          // Coverage bar with % inside
          SizedBox(
            height: 18,
            child: Stack(children: [
              ClipRRect(
                borderRadius: BorderRadius.circular(4),
                child: LinearProgressIndicator(
                  value: pct,
                  minHeight: 18,
                  backgroundColor: Colors.grey[200],
                  valueColor: AlwaysStoppedAnimation<Color>(barColor!),
                ),
              ),
              Center(
                  child: Text('${t.coveragePct.round()}%',
                      style: const TextStyle(
                          fontSize: 11, fontWeight: FontWeight.bold))),
            ]),
          ),
          const SizedBox(height: 6),
          // Per-size breakdown
          ...t.sizes.map((s) => Padding(
                padding: const EdgeInsets.symmetric(vertical: 1),
                child: Row(children: [
                  SizedBox(
                      width: 48,
                      child: Text('${s.unitKg % 1 == 0 ? s.unitKg.toInt() : s.unitKg}kg',
                          style: const TextStyle(
                              fontSize: 12, fontWeight: FontWeight.w600))),
                  Expanded(
                      child: Text(
                    'Req ${s.requiredBags} · Bought ${s.purchasedBags} · Stock ${s.remainingBags} · Need ${s.bagsToPurchase}',
                    style: TextStyle(fontSize: 12, color: Colors.grey[800]),
                  )),
                ]),
              )),
          const SizedBox(height: 4),
          Text(
            'Spent ZMW ${fmt(t.spentZmw)} · To go ZMW ${fmt(t.remainingCostZmw)}',
            style: TextStyle(fontSize: 11, color: Colors.grey[600]),
          ),
          if (over)
            Container(
              margin: const EdgeInsets.only(top: 4),
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
              decoration: BoxDecoration(
                color: Colors.green[50],
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: Colors.green.shade200),
              ),
              child: Text(
                'over-purchased +${t.overPurchasedKg.toStringAsFixed(0)}kg',
                style: TextStyle(fontSize: 10, color: Colors.green[800]),
              ),
            ),
          const Divider(height: 16),
        ],
      ),
    );
  }

  Widget _buildFeedTab() {
    final summary = _feedSummary;
    final projection = _feedProjection;
    final totalPurchaseCost = _feedPurchases.fold<double>(
        0, (sum, p) => sum + p.totalCostZmw);
    final totalBags = _feedPurchases.fold<int>(0, (sum, p) => sum + p.bagsPurchased);
    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          // ── Feed Projection (required vs purchased) ──
          if (projection != null &&
              (projection.types.isNotEmpty || projection.stages.isNotEmpty)) ...[
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        const Icon(Icons.inventory_2, size: 20),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            'Feed Projection & Procurement',
                            style: Theme.of(context).textTheme.titleSmall,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'Based on ${projection.initialCount} initial birds'
                      '${projection.supplierName != null ? ' · ${projection.supplierName}' : ''}',
                      style: TextStyle(
                          fontSize: 12, color: Colors.grey[600]),
                    ),
                    const SizedBox(height: 12),
                    // Grouped per-type view (falls back to stage rows if the
                    // API hasn't sent types yet)
                    if (projection.types.isNotEmpty)
                      ...projection.types
                          .map((t) => _projectionTypeBlock(t))
                    else ...[
                      _projectionHeader(),
                      ...projection.stages.map((s) => _projectionStageRow(s)),
                      const Divider(height: 1),
                      _projectionTotalRow(projection),
                    ],
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),
          ],
          if (summary != null)
            SummaryCard(children: [
              SummaryRow(
                  'Total feed', '${summary.totalFeedKg.toStringAsFixed(1)} kg'),
              SummaryRow('Total cost',
                  'ZMW ${summary.totalCostZmw.toStringAsFixed(2)}'),
              SummaryRow(
                  'Cost/bird', 'ZMW ${summary.costPerBird.toStringAsFixed(2)}'),
            ]),
          const SizedBox(height: 12),
          if (_feedPurchases.isNotEmpty)
            SummaryCard(children: [
              SummaryRow('Purchases', '$totalBags bags'),
              SummaryRow('Purchase cost',
                  'ZMW ${totalPurchaseCost.toStringAsFixed(2)}'),
            ]),
          if (_feedPurchases.isNotEmpty) const SizedBox(height: 12),
          if (_feedBags.isNotEmpty) ...[
            _buildFeedStockCard(),
            const SizedBox(height: 12),
          ],
          if (_feedRecords.isNotEmpty) FeedChart(records: _feedRecords),
          if (_feedPurchases.isEmpty && _feedRecords.isEmpty)
            const Center(
                child: Padding(
                    padding: EdgeInsets.all(24),
                    child: Text('No feed purchases yet. Tap + to record one.')))
          else ...[
            if (AuthService.canDelete && !_recordSelectMode && _feedPurchases.isNotEmpty)
              Align(
                alignment: Alignment.centerRight,
                child: TextButton.icon(
                  icon: const Icon(Icons.checklist),
                  label: const Text('Select'),
                  onPressed: () => _enterRecordSelectMode('feed'),
                ),
              ),
            ..._feedPurchases.map((p) => RecordCard(
                  title:
                      '${p.stageName ?? 'Unknown'} · ${p.bagsPurchased} × ${p.bagSizeKg}kg',
                  subtitle: _purchaseSubtitle(p),
                  trailing: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.end,
                    children: [
                      Text(p.purchaseDate.toIso8601String().split('T').first),
                      Text(
                          'ZMW ${p.totalCostZmw.toStringAsFixed(2)}',
                          style:
                              const TextStyle(fontWeight: FontWeight.bold)),
                    ],
                  ),
                  onEdit: AuthService.canEdit
                      ? () => _navigateToForm(
                          FeedRecordForm(flockId: widget.flockId, record: p))
                      : null,
                  onDelete: AuthService.canDelete
                      ? () => _deleteRecord<FeedPurchase>(
                            label: 'feed purchase',
                            record: p,
                            name: (p) =>
                                '${p.bagsPurchased} × ${p.bagSizeKg}kg ${p.stageName ?? ''}',
                            onDelete: () =>
                                BroilerService.deleteFeedPurchase(p.id),
                          )
                      : null,
                  selectable: _recordSelectMode && _currentRecordType == 'feed',
                  selected: _selectedRecordIds.contains(p.id),
                  onSelectChanged: (v) {
                    if (!_recordSelectMode) _enterRecordSelectMode('feed');
                    _toggleRecordSelect(p.id);
                  },
                )),
            if (_feedRecords.isNotEmpty) ...[
              const SizedBox(height: 8),
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Text('Feed records',
                    style: Theme.of(context).textTheme.titleSmall),
              ),
              Text(
                'Consumption log — manual entries plus auto-records from finished bags.',
                style: TextStyle(fontSize: 12, color: Colors.grey[600]),
              ),
              const SizedBox(height: 4),
              ..._feedRecords.map((r) => RecordCard(
                    title:
                        '${r.feedType} · ${r.quantityKg.toStringAsFixed(1)}kg',
                    subtitle: _feedRecordSubtitle(r),
                    trailing: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        Text(r.recordDate.toIso8601String().split('T').first),
                        if (r.costZmw != null)
                          Text('ZMW ${r.costZmw!.toStringAsFixed(2)}',
                              style:
                                  const TextStyle(fontWeight: FontWeight.bold)),
                      ],
                    ),
                  )),
            ],
          ],
        ],
      ),
    );
  }

  String? _feedRecordSubtitle(FeedRecord r) {
    final parts = [
      if (r.feedBagIndex != null) 'bag #${r.feedBagIndex}',
      if (r.feedBrand != null && r.feedBrand!.isNotEmpty) r.feedBrand!,
      if (r.supplierName != null) 'Supplier: ${r.supplierName}',
    ];
    return parts.isEmpty ? null : parts.join(' · ');
  }

  String? _purchaseSubtitle(FeedPurchase p) {
    final parts = [
      if (p.supplierName != null) 'Supplier: ${p.supplierName}',
      if (p.fulfillsFeedType != null && p.fulfillsFeedType != p.stageName)
        'counts as ${p.fulfillsFeedType}',
    ];
    return parts.isEmpty ? null : parts.join(' · ');
  }

  Future<void> _bagAction(FeedBag bag, String action) async {
    if (action == 'open' || action == 'finish') {
      return _bagActionDialog(bag, action);
    }
    try {
      await BroilerService.resealFeedBag(bag.id);
      await _loadData();
    } on DioException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
            content: Text(e.response?.data?['message'] ??
                e.response?.data?['error'] ??
                'Bag update failed')));
      }
    }
  }

  /// Open/finish dialog — optional backdate, kg-fed prompt on finish.
  /// Finishing auto-creates a feed record linked to the bag.
  Future<void> _bagActionDialog(FeedBag bag, String action) async {
    DateTime date = DateTime.now();
    final kgCtrl = TextEditingController(text: bag.bagSizeKg.toStringAsFixed(0));
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: Text(
              '${action == 'open' ? 'Open' : 'Finish'} bag #${bag.bagIndex} — ${bag.stageName} ${bag.bagSizeKg}kg'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              ListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                title: Text(action == 'open' ? 'Opened on' : 'Finished on'),
                subtitle: Text(date.toIso8601String().split('T').first),
                trailing: const Icon(Icons.calendar_today, size: 18),
                onTap: () async {
                  final picked = await showDatePicker(
                    context: ctx,
                    initialDate: date,
                    firstDate: DateTime(2020),
                    lastDate: DateTime.now(),
                  );
                  if (picked != null) setDlg(() => date = picked);
                },
              ),
              if (action == 'finish') ...[
                const SizedBox(height: 8),
                TextField(
                  controller: kgCtrl,
                  keyboardType:
                      const TextInputType.numberWithOptions(decimal: true),
                  decoration: InputDecoration(
                    labelText: 'Kg actually fed',
                    helperText:
                        'Defaults to the full ${bag.bagSizeKg}kg — lower it for spillage.',
                  ),
                ),
                const SizedBox(height: 8),
                Text('A feed record will be created automatically.',
                    style: TextStyle(fontSize: 12, color: Colors.grey[600])),
              ],
            ],
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: const Text('Cancel')),
            FilledButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: Text(action == 'open' ? 'Open Bag' : 'Finish Bag')),
          ],
        ),
      ),
    );
    if (confirmed != true) return;

    try {
      final kgFed = action == 'finish' ? double.tryParse(kgCtrl.text) : null;
      if (action == 'open') {
        await BroilerService.openFeedBag(bag.id, date: date);
      } else {
        await BroilerService.finishFeedBag(bag.id, date: date, kgFed: kgFed);
      }
      await _loadData();
    } on DioException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
            content: Text(e.response?.data?['message'] ??
                e.response?.data?['error'] ??
                'Bag update failed')));
      }
    }
  }

  /// Owner/manager correction dialog: change bag status/dates directly.
  /// Leaving 'finished' with linked records asks whether to delete them.
  Future<void> _bagEditDialog(FeedBag bag) async {
    String status = bag.status;
    DateTime? openedAt = bag.openedAt;
    DateTime? finishedAt = bag.finishedAt;
    final kgCtl = TextEditingController();
    bool removeRecords = false;
    String fmt(DateTime d) => d.toIso8601String().split('T').first;

    Future<void> pick(bool opened) async {
      final picked = await showDatePicker(
        context: context,
        initialDate: (opened ? openedAt : finishedAt) ?? DateTime.now(),
        firstDate: DateTime(2020),
        lastDate: DateTime.now().add(const Duration(days: 365)),
      );
      if (picked != null) {
        if (opened) {
          openedAt = picked;
        } else {
          finishedAt = picked;
        }
      }
    }

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDlg) => AlertDialog(
          title: Text(
              'Edit bag #${bag.bagIndex} — ${bag.stageName} ${bag.bagSizeKg}kg'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: status,
                  decoration: const InputDecoration(labelText: 'Status'),
                  items: const [
                    DropdownMenuItem(value: 'sealed', child: Text('Sealed')),
                    DropdownMenuItem(value: 'open', child: Text('Open')),
                    DropdownMenuItem(value: 'finished', child: Text('Finished')),
                  ],
                  onChanged: (v) => setDlg(() => status = v ?? status),
                ),
                if (status != 'sealed')
                  ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Opened on'),
                    subtitle: Text(
                        openedAt != null ? fmt(openedAt!) : 'set on finish'),
                    trailing: const Icon(Icons.calendar_today, size: 18),
                    onTap: () async {
                      await pick(true);
                      setDlg(() {});
                    },
                  ),
                if (status == 'finished') ...[
                  ListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    title: const Text('Finished on'),
                    subtitle:
                        Text(finishedAt != null ? fmt(finishedAt!) : 'today'),
                    trailing: const Icon(Icons.calendar_today, size: 18),
                    onTap: () async {
                      await pick(false);
                      setDlg(() {});
                    },
                  ),
                  TextField(
                    controller: kgCtl,
                    keyboardType:
                        const TextInputType.numberWithOptions(decimal: true),
                    decoration: InputDecoration(
                      labelText: 'Kg fed (blank keeps existing)',
                      helperText: '${bag.bagSizeKg}kg bag — records regenerate if dates change',
                    ),
                  ),
                ],
                if (status != 'finished' && bag.feedRecordCount > 0)
                  CheckboxListTile(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    value: removeRecords,
                    onChanged: (v) => setDlg(() => removeRecords = v ?? false),
                    title: Text(
                        'Delete ${bag.feedRecordCount} linked feed record(s)?'),
                    subtitle:
                        const Text('Unchecked keeps them as consumption'),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: const Text('Cancel')),
            FilledButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: const Text('Save')),
          ],
        ),
      ),
    );
    if (confirmed != true) return;

    try {
      await BroilerService.patchFeedBag(
        bag.id,
        status: status != bag.status ? status : null,
        openedAt: openedAt?.toIso8601String() !=
                bag.openedAt?.toIso8601String()
            ? openedAt
            : null,
        finishedAt: finishedAt?.toIso8601String() !=
                bag.finishedAt?.toIso8601String()
            ? finishedAt
            : null,
        kgFed: kgCtl.text.trim().isNotEmpty
            ? double.tryParse(kgCtl.text.trim())
            : null,
        removeFeedRecords: status != 'finished' && bag.feedRecordCount > 0
            ? removeRecords
            : null,
      );
      await _loadData();
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('Bag updated')));
      }
    } on DioException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
            content: Text(e.response?.data?['message'] ??
                e.response?.data?['error'] ??
                'Bag update failed')));
      }
    }
  }

  Color _bagStatusColor(String status) {
    switch (status) {
      case 'open':
        return Colors.amber.shade700;
      case 'finished':
        return Colors.grey;
      default:
        return Colors.blue.shade700;
    }
  }

  Widget _buildFeedStockCard() {
    final inStock = _feedBags.where((b) => b.status != 'finished').length;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              const Icon(Icons.shopping_bag, size: 20),
              const SizedBox(width: 8),
              Expanded(
                child: Text('Feed Stock — $inStock bags in stock',
                    style: Theme.of(context).textTheme.titleSmall),
              ),
            ]),
            const SizedBox(height: 12),
            ..._feedBags.map((b) {
              final dimmed = b.status == 'finished';
              return Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Row(children: [
                  Expanded(
                    child: Opacity(
                      opacity: dimmed ? 0.5 : 1,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('#${b.bagIndex} ${b.stageName} · ${b.bagSizeKg}kg',
                              style:
                                  const TextStyle(fontWeight: FontWeight.w500)),
                          if (b.supplierName != null)
                            Text(b.supplierName!,
                                style: TextStyle(
                                    fontSize: 12, color: Colors.grey[600])),
                          if (b.openedAt != null || b.finishedAt != null)
                            Text(
                              [
                                if (b.openedAt != null)
                                  'opened ${b.openedAt!.toIso8601String().split('T').first}',
                                if (b.finishedAt != null)
                                  'finished ${b.finishedAt!.toIso8601String().split('T').first}',
                              ].join(' · '),
                              style: TextStyle(
                                  fontSize: 11, color: Colors.grey[500]),
                            ),
                        ],
                      ),
                    ),
                  ),
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    decoration: BoxDecoration(
                      color: _bagStatusColor(b.status).withValues(alpha: 0.15),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(b.status,
                        style: TextStyle(
                            fontSize: 11, color: _bagStatusColor(b.status))),
                  ),
                  if (AuthService.canEdit) ...[
                    const SizedBox(width: 8),
                    if (b.status == 'sealed')
                      TextButton(
                        onPressed: () => _bagAction(b, 'open'),
                        child: const Text('Open'),
                      )
                    else if (b.status == 'open')
                      PopupMenuButton<String>(
                        onSelected: (v) => _bagAction(b, v),
                        itemBuilder: (_) => const [
                          PopupMenuItem(value: 'finish', child: Text('Finish')),
                          PopupMenuItem(value: 'reseal', child: Text('Reseal')),
                        ],
                        child: const Padding(
                          padding: EdgeInsets.all(8),
                          child: Icon(Icons.more_vert, size: 18),
                        ),
                      ),
                    InkWell(
                      onTap: () => _bagEditDialog(b),
                      child: const Padding(
                        padding: EdgeInsets.all(6),
                        child: Icon(Icons.edit_outlined, size: 18),
                      ),
                    ),
                  ],
                ]),
              );
            }),
          ],
        ),
      ),
    );
  }

  Widget _buildWaterTab() {
    final ratio = _waterRatio;
    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (ratio != null)
            SummaryCard(children: [
              SummaryRow('Total water',
                  '${ratio.totalWaterLiters.toStringAsFixed(1)} L'),
              SummaryRow(
                  'Total feed', '${ratio.totalFeedKg.toStringAsFixed(1)} kg'),
              SummaryRow('Water:feed', ratio.waterToFeedRatio ?? '-'),
            ]),
          const SizedBox(height: 12),
          if (_waterRecords.isNotEmpty) WaterChart(records: _waterRecords),
          if (_waterRecords.isEmpty)
            const Center(
                child: Padding(
                    padding: EdgeInsets.all(24),
                    child: Text('No water records yet.')))
          else ...[
            if (AuthService.canDelete && !_recordSelectMode)
              Align(
                alignment: Alignment.centerRight,
                child: TextButton.icon(
                  icon: const Icon(Icons.checklist),
                  label: const Text('Select'),
                  onPressed: () => _enterRecordSelectMode('water'),
                ),
              ),
            ..._waterRecords.reversed.map((r) => RecordCard(
                  title: '${r.quantityLiters.toStringAsFixed(1)} L',
                  subtitle:
                      'pH ${r.ph?.toStringAsFixed(1) ?? '-'} · ${r.temperature?.toStringAsFixed(1) ?? '-'}°C',
                  trailing:
                      Text(r.recordDate.toIso8601String().split('T').first),
                  onEdit: AuthService.canEdit
                      ? () => _navigateToForm(
                          WaterRecordForm(flockId: widget.flockId, record: r))
                      : null,
                  onDelete: AuthService.canDelete
                      ? () => _deleteRecord<WaterRecord>(
                            label: 'water record',
                            record: r,
                            name: (r) =>
                                '${r.quantityLiters.toStringAsFixed(1)} L',
                            onDelete: () =>
                                BroilerService.deleteWaterRecord(r.id),
                          )
                      : null,
                  selectable:
                      _recordSelectMode && _currentRecordType == 'water',
                  selected: _selectedRecordIds.contains(r.id),
                  onSelectChanged: (v) {
                    if (!_recordSelectMode) _enterRecordSelectMode('water');
                    _toggleRecordSelect(r.id);
                  },
                )),
          ],
        ],
      ),
    );
  }

  String? _mortalitySubtitle(MortalityEvent r) {
    final parts = <String>[
      if (r.ageDays != null) 'Age day ${r.ageDays}',
      if (r.disease != null) 'Disease: ${r.disease!.name}',
    ];
    return parts.isEmpty ? null : parts.join(' · ');
  }

  Widget _buildMortalityTab() {
    final summary = _mortalitySummary;
    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (summary != null)
            SummaryCard(children: [
              SummaryRow('Total deaths', '${summary.totalDeaths}'),
              SummaryRow('Mortality rate', '${summary.mortalityRate}%'),
              SummaryRow('Current count', '${summary.currentCount}'),
            ]),
          if (summary != null && summary.diseaseBreakdown.isNotEmpty) ...[
            const SizedBox(height: 12),
            SummaryCard(children: [
              const Padding(
                padding: EdgeInsets.only(bottom: 8),
                child: Text('Mortality by disease',
                    style: TextStyle(fontWeight: FontWeight.bold)),
              ),
              ...summary.diseaseBreakdown.map((d) =>
                  SummaryRow(d.diseaseName, '${d.count}')),
            ]),
          ],
          const SizedBox(height: 12),
          DiseaseInsightsCard(flockId: widget.flockId),
          const SizedBox(height: 12),
          if (_mortalityEvents.isNotEmpty)
            MortalityChart(records: _mortalityEvents),
          if (_mortalityEvents.isEmpty)
            const Center(
                child: Padding(
                    padding: EdgeInsets.all(24),
                    child: Text('No mortality events yet.')))
          else ...[
            if (AuthService.canDelete && !_recordSelectMode)
              Align(
                alignment: Alignment.centerRight,
                child: TextButton.icon(
                  icon: const Icon(Icons.checklist),
                  label: const Text('Select'),
                  onPressed: () => _enterRecordSelectMode('mortality'),
                ),
              ),
            ..._mortalityEvents.reversed.map((r) => RecordCard(
                  title: '${r.count} birds · ${r.cause ?? 'Unknown cause'}',
                  subtitle: _mortalitySubtitle(r),
                  trailing:
                      Text(r.eventDate.toIso8601String().split('T').first),
                  onEdit: AuthService.canEdit
                      ? () => _navigateToForm(MortalityEventForm(
                          flockId: widget.flockId, record: r))
                      : null,
                  onDelete: AuthService.canDelete
                      ? () => _deleteRecord<MortalityEvent>(
                            label: 'mortality event',
                            record: r,
                            name: (r) =>
                                '${r.count} birds on ${r.eventDate.toIso8601String().split('T').first}',
                            onDelete: () =>
                                BroilerService.deleteMortalityEvent(r.id),
                          )
                      : null,
                  selectable:
                      _recordSelectMode && _currentRecordType == 'mortality',
                  selected: _selectedRecordIds.contains(r.id),
                  onSelectChanged: (v) {
                    if (!_recordSelectMode) _enterRecordSelectMode('mortality');
                    _toggleRecordSelect(r.id);
                  },
                )),
          ],
        ],
      ),
    );
  }

  Widget _buildVaccinationTab() {
    final status = _vaccinationStatus;
    final completed = status?.completed ?? _vaccinationEvents;
    final overdue = status?.overdue ?? <VaccinationScheduleItem>[];
    final upcoming = status?.upcoming ?? <VaccinationScheduleItem>[];

    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          // ── Vaccination schedule (resolved per flock) ──
          if (status?.schedule != null) ...[
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        const Icon(Icons.vaccines, size: 20),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            'Vaccination Schedule — ${status!.schedule!.name}',
                            style: Theme.of(context).textTheme.titleSmall,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    ...status.schedule!.items.map((item) {
                      final done = completed.any((c) =>
                          c.vaccineName == item.vaccineName &&
                          (c.ageDays - item.ageDays).abs() <= 2);
                      final od = overdue.any((o) => o.id == item.id);
                      final chipLabel = done
                          ? 'Done'
                          : od
                              ? 'Overdue'
                              : 'Upcoming';
                      final chipColor = done
                          ? Colors.green
                          : od
                              ? Colors.red
                              : Colors.grey;
                      return Padding(
                        padding: const EdgeInsets.symmetric(vertical: 4),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            SizedBox(
                              width: 40,
                              child: Text('D${item.displayDay}',
                                  style: const TextStyle(
                                      fontWeight: FontWeight.bold,
                                      fontSize: 13)),
                            ),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(item.vaccineName,
                                      style: const TextStyle(fontSize: 13)),
                                  Text(
                                    '${item.vaccineType} · ${item.adminMethod.replaceAll('_', ' ')}',
                                    style: TextStyle(
                                        fontSize: 11, color: Colors.grey[600]),
                                  ),
                                  if (item.diseaseName != null &&
                                      item.diseaseName!.isNotEmpty)
                                    Text('Protects against: ${item.diseaseName}',
                                        style: TextStyle(
                                            fontSize: 11,
                                            color: Colors.green[700])),
                                ],
                              ),
                            ),
                            Text(chipLabel,
                                style: TextStyle(
                                    fontSize: 11,
                                    color: chipColor,
                                    fontWeight: FontWeight.bold)),
                          ],
                        ),
                      );
                    }),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),
          ] else if (overdue.isNotEmpty || upcoming.isNotEmpty) ...[
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Vaccination Schedule',
                      style: Theme.of(context).textTheme.titleSmall,
                    ),
                    const SizedBox(height: 12),
                    if (overdue.isNotEmpty) ...[
                      const Text('Overdue',
                          style: TextStyle(
                              color: Colors.red,
                              fontWeight: FontWeight.bold,
                              fontSize: 13)),
                      const SizedBox(height: 4),
                      ...overdue.map((i) => _scheduleItemRow(i, Colors.red)),
                      if (upcoming.isNotEmpty) const SizedBox(height: 12),
                    ],
                    if (upcoming.isNotEmpty) ...[
                      const Text('Upcoming',
                          style: TextStyle(
                              color: Colors.green,
                              fontWeight: FontWeight.bold,
                              fontSize: 13)),
                      const SizedBox(height: 4),
                      ...upcoming.map((i) => _scheduleItemRow(i, Colors.green)),
                    ],
                  ],
                ),
              ),
            ),
            const SizedBox(height: 12),
          ],
          if (completed.isNotEmpty) VaccinationChart(records: completed),
          if (completed.isEmpty)
            const Center(
                child: Padding(
                    padding: EdgeInsets.all(24),
                    child: Text('No vaccination records yet.')))
          else ...[
            if (AuthService.canDelete && !_recordSelectMode)
              Align(
                alignment: Alignment.centerRight,
                child: TextButton.icon(
                  icon: const Icon(Icons.checklist),
                  label: const Text('Select'),
                  onPressed: () => _enterRecordSelectMode('vaccination'),
                ),
              ),
            ...completed.reversed.map((r) => RecordCard(
                  title: r.vaccineName,
                  subtitle:
                      '${r.adminMethod} · Day ${displayDay(r.ageDays)}${r.batchNumber != null ? ' · Batch ${r.batchNumber}' : ''}',
                  trailing:
                      Text(r.adminDate.toIso8601String().split('T').first),
                  onEdit: AuthService.canEdit
                      ? () => _navigateToForm(VaccinationEventForm(
                          flockId: widget.flockId, record: r))
                      : null,
                  onDelete: AuthService.canDelete
                      ? () => _deleteRecord<VaccinationEvent>(
                            label: 'vaccination event',
                            record: r,
                            name: (r) => r.vaccineName,
                            onDelete: () =>
                                BroilerService.deleteVaccinationEvent(r.id),
                          )
                      : null,
                  selectable:
                      _recordSelectMode && _currentRecordType == 'vaccination',
                  selected: _selectedRecordIds.contains(r.id),
                  onSelectChanged: (v) {
                    if (!_recordSelectMode)
                      _enterRecordSelectMode('vaccination');
                    _toggleRecordSelect(r.id);
                  },
                )),
          ],
        ],
      ),
    );
  }

  Widget _scheduleItemRow(VaccinationScheduleItem item, Color accent) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            margin: const EdgeInsets.only(top: 4),
            width: 8,
            height: 8,
            decoration: BoxDecoration(color: accent, shape: BoxShape.circle),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(item.vaccineName,
                    style: const TextStyle(fontWeight: FontWeight.w500, fontSize: 14)),
                Text(
                  'Day ${item.displayDay} · ${item.adminMethod.replaceAll('_', ' ')}'
                  '${item.vaccineType.isNotEmpty ? ' · ${item.vaccineType}' : ''}',
                  style: TextStyle(fontSize: 12, color: Colors.grey[600]),
                ),
                if (item.diseaseName != null && item.diseaseName!.isNotEmpty)
                  Text('Protects against: ${item.diseaseName}',
                      style: TextStyle(fontSize: 11, color: Colors.green[700])),
                if (item.notes != null && item.notes!.isNotEmpty)
                  Text(item.notes!,
                      style: TextStyle(fontSize: 11, color: Colors.grey[500])),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildFinancialTab() {
    final summary = _financialSummary;
    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (summary != null)
            SummaryCard(children: [
              SummaryRow(
                  'Revenue', 'ZMW ${summary.totalRevenue.toStringAsFixed(2)}'),
              SummaryRow(
                  'Costs', 'ZMW ${summary.totalCost.toStringAsFixed(2)}'),
              SummaryRow('Profit', 'ZMW ${summary.profit.toStringAsFixed(2)}'),
              SummaryRow('Profit/bird',
                  'ZMW ${summary.profitPerBird.toStringAsFixed(2)}'),
            ]),
          const SizedBox(height: 12),
          if (_financialRecords.isNotEmpty)
            FinancialChart(records: _financialRecords),
          if (_financialRecords.isEmpty)
            const Center(
                child: Padding(
                    padding: EdgeInsets.all(24),
                    child: Text('No financial records yet.')))
          else ...[
            if (AuthService.canDelete &&
                _financialRecords.any((r) => !r.isSystemGenerated) &&
                !_recordSelectMode)
              Align(
                alignment: Alignment.centerRight,
                child: TextButton.icon(
                  icon: const Icon(Icons.checklist),
                  label: const Text('Select'),
                  onPressed: () => _enterRecordSelectMode('financial'),
                ),
              ),
            ..._financialRecords.map((r) => RecordCard(
                  title: '${r.category} · ${r.description}',
                  subtitle: r.isSystemGenerated ? 'System-generated' : null,
                  trailing: Text(
                    '${r.isIncome ? '+' : '-'} ZMW ${r.amountZmw.toStringAsFixed(2)}',
                    style: TextStyle(
                        color: r.isIncome ? Colors.green : Colors.red,
                        fontWeight: FontWeight.bold),
                  ),
                  onEdit: AuthService.canEdit && !r.isSystemGenerated
                      ? () => _navigateToForm(FinancialRecordForm(
                          flockId: widget.flockId, record: r))
                      : null,
                  onDelete: AuthService.canDelete && !r.isSystemGenerated
                      ? () => _deleteRecord<FinancialRecord>(
                            label: 'financial record',
                            record: r,
                            name: (r) => r.description,
                            onDelete: () =>
                                BroilerService.deleteFinancialRecord(r.id),
                          )
                      : null,
                  selectable: _recordSelectMode &&
                      _currentRecordType == 'financial' &&
                      !r.isSystemGenerated,
                  selected: _selectedRecordIds.contains(r.id),
                  onSelectChanged: r.isSystemGenerated
                      ? null
                      : (v) {
                          if (!_recordSelectMode)
                            _enterRecordSelectMode('financial');
                          _toggleRecordSelect(r.id);
                        },
                )),
          ],
        ],
      ),
    );
  }

  Widget _buildEnvironmentTab() {
    final envDays =
        _calendarDays.where((d) => d.lightingTemperature != null).toList();
    final docsUrl =
        '${ApiService.baseUrl}/docs/environment/Ross308_Zambia_Lighting_Temperature_Guide.md';

    // Combine header + chart + logged records section + target schedule items
    // Sections: [0] chart (if records exist), [1] docs link, [2] "Logged Records" header,
    //           [3..n+2] logged records, [n+3] "Targets" header, [n+4..] target days
    final hasChart = _environmentalRecords.any((r) => r.temperatureC != null);
    final loggedCount = _environmentalRecords.length;
    final targetCount = envDays.length;
    final chartOffset = hasChart ? 1 : 0;
    // indices: 0=chart(if hasChart), 0+chartOffset=docs, 1+chartOffset=loggedHeader,
    //          2+chartOffset..loggedCount+1+chartOffset=logged,
    //          loggedCount+2+chartOffset=targetsHeader, loggedCount+3+chartOffset..end=targets
    final totalItems = chartOffset + 1 + 1 + loggedCount + 1 + targetCount;

    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView.builder(
        padding: const EdgeInsets.all(16),
        itemCount: totalItems,
        itemBuilder: (context, index) {
          if (hasChart && index == 0) {
            return EnvironmentChart(records: _environmentalRecords);
          }
          final adjustedIndex = index - chartOffset;
          if (adjustedIndex == 0) {
            return Card(
              margin: const EdgeInsets.only(bottom: 12),
              child: ListTile(
                leading: const Icon(Icons.book),
                title: const Text('Reference Guide'),
                subtitle: const Text('Ross 308 Lighting & Temperature Guide'),
                trailing: const Icon(Icons.open_in_new),
                onTap: () async {
                  final uri = Uri.parse(docsUrl);
                  if (await canLaunchUrl(uri)) {
                    await launchUrl(uri, mode: LaunchMode.externalApplication);
                  }
                },
              ),
            );
          }

          // Logged records section header
          if (adjustedIndex == 1) {
            final today = DateTime.now();
            final todaysRecords = _environmentalRecords.where((r) {
              final d = r.recordDate;
              return d.year == today.year && d.month == today.month && d.day == today.day;
            }).toList();
            return Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Expanded(
                        child: Text('Logged Readings',
                            style: TextStyle(
                                fontSize: 16, fontWeight: FontWeight.bold)),
                      ),
                      if (_environmentalRecords.isEmpty)
                        const Text('None yet',
                            style: TextStyle(color: Colors.grey)),
                    ],
                  ),
                  if (todaysRecords.isEmpty)
                    Card(
                      color: Colors.orange.shade50,
                      margin: const EdgeInsets.only(top: 8),
                      child: const Padding(
                        padding: EdgeInsets.all(12),
                        child: Row(
                          children: [
                            Icon(Icons.notifications_active, color: Colors.orange),
                            SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                'Reminder: log environmental readings twice daily (morning & evening).',
                                style: TextStyle(color: Colors.orange, fontWeight: FontWeight.w500),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                ],
              ),
            );
          }

          // Logged records
          if (adjustedIndex >= 2 && adjustedIndex <= loggedCount + 1) {
            final r = _environmentalRecords[adjustedIndex - 2];
            return Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                leading: const Icon(Icons.thermostat, color: Colors.teal),
                title: Text(r.recordDate.toIso8601String().split('T').first +
                    (r.timeOfDay != null ? ' · ${r.timeOfDay}' : '')),
                subtitle: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (r.temperatureC != null)
                      Text('Temp: ${r.temperatureC}°C'),
                    if (r.humidityPct != null)
                      Text('Humidity: ${r.humidityPct}%'),
                    if (r.ammoniaPpm != null)
                      Text('Ammonia: ${r.ammoniaPpm} ppm'),
                    if (r.lightHours != null) Text('Light: ${r.lightHours}h'),
                    if (r.litterScore != null)
                      Text('Litter: ${r.litterScore}/5'),
                    if (r.notes != null && r.notes!.isNotEmpty) Text(r.notes!),
                  ],
                ),
                isThreeLine: true,
                trailing: AuthService.canEdit
                    ? Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          IconButton(
                            icon: const Icon(Icons.edit),
                            onPressed: () => _navigateToForm(
                              EnvironmentalRecordForm(
                                  flockId: widget.flockId, record: r),
                            ),
                          ),
                          if (AuthService.canDelete)
                            IconButton(
                              icon: const Icon(Icons.delete, color: Colors.red),
                              onPressed: () =>
                                  _deleteRecord<EnvironmentalRecord>(
                                label: 'environmental record',
                                record: r,
                                name: (r) => r.recordDate
                                    .toIso8601String()
                                    .split('T')
                                    .first,
                                onDelete: () =>
                                    BroilerService.deleteEnvironmentalRecord(
                                        r.id),
                              ),
                            ),
                        ],
                      )
                    : null,
              ),
            );
          }

          // Target schedule header
          if (adjustedIndex == loggedCount + 2) {
            return Padding(
              padding: const EdgeInsets.symmetric(vertical: 8),
              child: Text(
                'Target Schedule (Ross 308)',
                style:
                    const TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
              ),
            );
          }

          // Target schedule days
          if (envDays.isEmpty) {
            return const Center(
                child: Padding(
                    padding: EdgeInsets.all(16),
                    child: Text('No environment targets scheduled')));
          }
          final dayIndex = adjustedIndex - (loggedCount + 3);
          if (dayIndex < 0 || dayIndex >= envDays.length) {
            return const SizedBox.shrink();
          }
          final day = envDays[dayIndex];
          final env = day.lightingTemperature!;
          final isCurrent =
              _flock?.ageDays != null && day.day == _flock!.ageDays;
          final primary = Theme.of(context).colorScheme.primary;
          return Card(
            margin: const EdgeInsets.only(bottom: 12),
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
              side: isCurrent
                  ? BorderSide(color: primary, width: 2)
                  : BorderSide.none,
            ),
            color: isCurrent ? primary.withAlpha(15) : null,
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      CircleAvatar(
                        backgroundColor: isCurrent
                            ? primary.withAlpha(60)
                            : Colors.orange.withAlpha(30),
                        child: Text('${day.displayDay}'),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Text('Day ${day.displayDay}',
                            style: const TextStyle(
                                fontSize: 18, fontWeight: FontWeight.bold)),
                      ),
                      if (isCurrent)
                        Container(
                          margin: const EdgeInsets.only(right: 8),
                          padding: const EdgeInsets.symmetric(
                              horizontal: 8, vertical: 3),
                          decoration: BoxDecoration(
                            color: primary,
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: const Text('Today',
                              style: TextStyle(
                                  color: Colors.white,
                                  fontSize: 11,
                                  fontWeight: FontWeight.bold)),
                        ),
                      Text(day.date.split('T').first,
                          style: const TextStyle(color: Colors.grey)),
                    ],
                  ),
                  const Divider(),
                  Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('Light: ${env.lightHours ?? "-"}h'),
                            Text('Dark: ${env.darkHours ?? "-"}h'),
                          ],
                        ),
                      ),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('Temp: ${env.targetTempC ?? "-"}°C'),
                            Text(
                                'Range: ${env.targetTempMinC ?? "-"}-${env.targetTempMaxC ?? "-"}°C'),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text(
                      'Humidity: ${env.targetRhMinPct ?? "-"}-${env.targetRhMaxPct ?? "-"}%'),
                  if (env.notes != null && env.notes!.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    Text(env.notes!,
                        style:
                            const TextStyle(fontSize: 12, color: Colors.grey)),
                  ],
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  /// Re-fetch this flock's sale records + summary with the active filter.
  Future<void> _reloadSales() async {
    setState(() => _salesLoading = true);
    try {
      final result = await BroilerService.getSaleRecords(widget.flockId,
          filter: _salesFilter);
      final summary = await BroilerService.getSaleRecordSummary(widget.flockId,
          filter: _salesFilter);
      if (!mounted) return;
      setState(() {
        _saleRecords = result.items;
        _saleSummary = summary;
      });
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to filter sales: $e')),
        );
      }
    } finally {
      if (mounted) setState(() => _salesLoading = false);
    }
  }

  Future<void> _openSalesFilter() async {
    final result = await SalesFilterSheet.show(
      context,
      currentFilter: _salesFilter,
      showFlockFilter: false, // flock is pinned by this screen
    );
    if (result != null && mounted) {
      setState(() => _salesFilter = result.copyWith(offset: 0));
      await _reloadSales();
    }
  }

  Widget _buildSalesFilterRow() {
    final f = _salesFilter;
    final chips = <Widget>[
      if (f.fromDate != null)
        _filterChip('From ${f.fromDate!.toIso8601String().split('T').first}',
            () => _applySalesFilter(f.copyWith(clearFromDate: true))),
      if (f.toDate != null)
        _filterChip('To ${f.toDate!.toIso8601String().split('T').first}',
            () => _applySalesFilter(f.copyWith(clearToDate: true))),
      if (f.paymentStatus != null && f.paymentStatus!.isNotEmpty)
        _filterChip('Status: ${f.paymentStatus}',
            () => _applySalesFilter(f.copyWith(clearPaymentStatus: true))),
      if (f.customerQuery != null && f.customerQuery!.isNotEmpty)
        _filterChip('Customer: ${f.customerQuery}',
            () => _applySalesFilter(f.copyWith(clearCustomerQuery: true))),
      if (f.sortBy != null)
        _filterChip('Sort: ${f.sortBy} ${f.sortDir ?? 'desc'}',
            () => _applySalesFilter(f.copyWith(sortBy: '', sortDir: ''))),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Badge(
              isLabelVisible: f.activeCount > 0,
              label: Text('${f.activeCount}'),
              child: IconButton(
                icon: const Icon(Icons.filter_list),
                tooltip: 'Filter sales',
                onPressed: _openSalesFilter,
              ),
            ),
            if (_salesLoading)
              const Padding(
                padding: EdgeInsets.only(left: 8),
                child: SizedBox(
                    width: 16,
                    height: 16,
                    child: CircularProgressIndicator(strokeWidth: 2)),
              ),
            const Spacer(),
            if (f.activeCount > 0)
              TextButton(
                onPressed: () =>
                    _applySalesFilter(const SalesFilter(limit: 100)),
                child: const Text('Clear'),
              ),
          ],
        ),
        if (chips.isNotEmpty)
          Wrap(spacing: 8, runSpacing: 4, children: chips),
      ],
    );
  }

  Widget _filterChip(String label, VoidCallback onDeleted) {
    return Chip(
      label: Text(label, style: const TextStyle(fontSize: 12)),
      deleteIcon: const Icon(Icons.close, size: 16),
      onDeleted: onDeleted,
      visualDensity: VisualDensity.compact,
    );
  }

  void _applySalesFilter(SalesFilter f) {
    setState(() => _salesFilter = f.copyWith(
        sortBy: f.sortBy?.isEmpty == true ? null : f.sortBy,
        sortDir: f.sortDir?.isEmpty == true ? null : f.sortDir));
    _reloadSales();
  }

  Widget _buildSalesTab() {
    final summary = _saleSummary;
    double sumKey(String key) =>
        double.tryParse((summary?[key] ?? 0).toString()) ?? 0;
    final totalBirdsSold = summary != null
        ? (summary['totalBirdsSold'] ?? summary['total_birds_sold'] ?? 0)
        : _saleRecords.fold(0, (sum, r) => sum + r.birdCount);
    final totalRevenue = summary != null
        ? sumKey('totalRevenue')
        : _saleRecords.fold(0.0, (sum, r) => sum + r.totalAmountZmw);
    final totalPaid = sumKey('totalPaid');
    final outstanding = sumKey('outstanding');
    final totalCosts = sumKey('totalCosts');
    final totalProfit = sumKey('totalProfit');
    final profitLessOutstanding = sumKey('profitLessOutstanding');
    final cashProfit = sumKey('cashProfit');
    final avgProfitPerBird = sumKey('avgProfitPerBird');
    final avgCostsPerBird = sumKey('avgCostsPerBird');
    Color profitColor(double v) => v >= 0 ? Colors.green : Colors.red;

    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          StatCardPager(cards: [
            StatCard(
                label: 'Birds sold',
                value: '$totalBirdsSold',
                color: Colors.green),
            StatCard(
              label: 'Revenue',
              value: 'ZMW ${totalRevenue.toStringAsFixed(2)}',
              color: Colors.teal,
            ),
            StatCard(
                label: 'Paid',
                value: 'ZMW ${totalPaid.toStringAsFixed(2)}',
                color: Colors.blue),
            StatCard(
              label: 'Outstanding',
              value: 'ZMW ${outstanding.toStringAsFixed(2)}',
              color: Colors.orange,
            ),
            StatCard(
              label: 'Total Costs',
              value: 'ZMW ${totalCosts.toStringAsFixed(2)}',
              color: Colors.grey[700],
            ),
            StatCard(
              label: 'Total Profit',
              value: 'ZMW ${totalProfit.toStringAsFixed(2)}',
              color: profitColor(totalProfit),
            ),
            StatCard(
              label: 'Profit less Outstanding',
              value: 'ZMW ${profitLessOutstanding.toStringAsFixed(2)}',
              color: profitColor(profitLessOutstanding),
            ),
            StatCard(
              label: 'Cash Profit',
              value: 'ZMW ${cashProfit.toStringAsFixed(2)}',
              color: profitColor(cashProfit),
            ),
            StatCard(
              label: 'Avg Costs/Bird',
              value: 'ZMW ${avgCostsPerBird.toStringAsFixed(2)}',
              color: Colors.grey[700],
            ),
            StatCard(
              label: 'Avg Profit/Bird',
              value: 'ZMW ${avgProfitPerBird.toStringAsFixed(2)}',
              color: profitColor(avgProfitPerBird),
            ),
          ]),
          const SizedBox(height: 12),
          _buildSalesFilterRow(),
          const SizedBox(height: 8),
          if (_saleRecords.isEmpty)
            Center(
                child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Text(_salesFilter.hasActiveFilters
                        ? 'No sale records match the active filters.'
                        : 'No sale records yet.')))
          else
            ..._saleRecords.reversed.map((r) {
              final statusColor = r.paymentStatus == 'paid'
                  ? Colors.green
                  : r.paymentStatus == 'partial'
                      ? Colors.orange
                      : Colors.grey;
              final paid = r.amountPaidZmw ?? 0;
              final total = r.totalAmountZmw;
              final pct =
                  total > 0 ? (paid / total).clamp(0.0, 1.0) : 0.0;
              return Card(
                margin: const EdgeInsets.only(bottom: 12),
                child: ListTile(
                  title: Text(r.saleDate.toIso8601String().split('T').first),
                  subtitle: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (r.customerName != null && r.customerName!.isNotEmpty)
                        Text('Customer: ${r.customerName}'),
                      Text(
                          '${r.birdCount} birds · ZMW ${r.totalAmountZmw.toStringAsFixed(2)}'),
                      if (r.avgWeightKg != null)
                        Text('Avg weight: ${r.avgWeightKg} kg'),
                      const SizedBox(height: 6),
                      ClipRRect(
                        borderRadius: BorderRadius.circular(3),
                        child: Stack(
                          alignment: Alignment.center,
                          children: [
                            LinearProgressIndicator(
                              value: pct,
                              minHeight: 14,
                              backgroundColor: Colors.grey.shade200,
                              valueColor:
                                  AlwaysStoppedAnimation<Color>(statusColor),
                            ),
                            Text('${(pct * 100).round()}%',
                                style: const TextStyle(
                                    fontSize: 9, fontWeight: FontWeight.bold)),
                          ],
                        ),
                      ),
                      Text(
                        'Paid ZMW ${paid.toStringAsFixed(2)} · Due ZMW ${(total - paid).toStringAsFixed(2)}',
                        style: TextStyle(
                          fontSize: 11,
                          color: (total - paid) > 0 ? Colors.orange.shade700 : Colors.grey.shade600,
                        ),
                      ),
                    ],
                  ),
                  trailing: Chip(
                    label: Text(
                      r.paymentStatus,
                      style: TextStyle(fontSize: 10, color: statusColor),
                    ),
                    backgroundColor: statusColor.withAlpha(30),
                  ),
                  onTap: () => SaleDetailSheet.show(
                    context,
                    sale: r,
                    onEdit: AuthService.canManageSales
                        ? () => _navigateToForm(
                            SaleRecordForm(flockId: widget.flockId, record: r))
                        : null,
                    onDelete: AuthService.isOwner
                        ? () => _deleteRecord<SaleRecord>(
                              label: 'sale record',
                              record: r,
                              name: (r) =>
                                  'sale on ${r.saleDate.toIso8601String().split('T').first} (${r.birdCount} birds)',
                              onDelete: () =>
                                  BroilerService.deleteSaleRecord(r.id),
                            )
                        : null,
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }

  Widget _buildDocumentsTab() {
    return RefreshIndicator(
      onRefresh: _loadData,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_documents.isEmpty)
            const Center(
                child: Padding(
                    padding: EdgeInsets.all(24),
                    child: Text('No documents yet.')))
          else
            ..._documents.map((doc) {
              final icon = _documentIcon(doc.mimeType);
              return Card(
                margin: const EdgeInsets.only(bottom: 12),
                child: ListTile(
                  leading: Icon(icon, size: 36),
                  title: Text(doc.fileName),
                  subtitle: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('${doc.fileSizeKb} KB · ${doc.category}'),
                      Text(
                          'Uploaded: ${doc.createdAt.toIso8601String().split('T').first}'),
                    ],
                  ),
                  trailing: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      IconButton(
                        icon: const Icon(Icons.download),
                        onPressed: () => _downloadDocument(doc),
                      ),
                      if (AuthService.canManageDocuments)
                        IconButton(
                          icon: const Icon(Icons.edit, size: 20),
                          onPressed: () async {
                            final result = await Navigator.push<bool>(
                              context,
                              MaterialPageRoute(
                                builder: (_) => DocumentForm(
                                    flockId: widget.flockId, record: doc),
                              ),
                            );
                            if (result == true) _loadData();
                          },
                        ),
                      if (AuthService.canManageDocuments)
                        IconButton(
                          icon: const Icon(Icons.delete, color: Colors.red),
                          onPressed: () => _deleteRecord<DocumentRecord>(
                            label: 'document',
                            record: doc,
                            name: (d) => d.fileName,
                            onDelete: () =>
                                BroilerService.deleteDocument(doc.id),
                          ),
                        ),
                    ],
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }

  IconData _documentIcon(String mimeType) {
    if (mimeType.contains('pdf')) return Icons.picture_as_pdf;
    if (mimeType.contains('image')) return Icons.image;
    if (mimeType.contains('word') || mimeType.contains('document')) {
      return Icons.description;
    }
    if (mimeType.contains('csv') || mimeType.contains('sheet')) {
      return Icons.table_chart;
    }
    return Icons.attach_file;
  }

  Future<void> _downloadDocument(DocumentRecord doc) async {
    final url = '${ApiService.baseUrl}/api/v1/documents/${doc.id}/download';
    final uri = Uri.parse(url);
    if (await canLaunchUrl(uri)) {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    } else if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not open document: $url')),
      );
    }
  }

  Widget _buildMedicationTab() {
    return MedicationScreen(
      flockId: widget.flockId,
      records: _medicationRecords,
      onRefresh: _loadData,
    );
  }

  Widget _buildTasksTab() {
    return TasksScreen(flockId: widget.flockId);
  }

  Widget _buildCalendarTab() {
    if (_flock == null) return const Center(child: CircularProgressIndicator());
    return CalendarScreen(flock: _flock!, days: _calendarDays);
  }
}
