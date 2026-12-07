import 'dart:developer';
import 'package:dio/dio.dart';
import 'package:uuid/uuid.dart';
import '../models/breed.dart';
import '../models/chick_addition.dart';
import '../models/disease_ref.dart';
import '../models/document.dart';
import '../models/environmental_record.dart';
import '../models/financial_record.dart';
import '../models/feed_bag.dart';
import '../models/feed_record.dart';
import '../models/feed_purchase.dart';
import '../models/flock.dart';
import '../utils/display.dart';
import '../models/flock_task.dart';
import '../models/growth_record.dart';
import '../models/medication_record.dart';
import '../models/mortality_event.dart';
import '../models/sale_record.dart';
import '../models/sales_filter.dart';
import '../models/supplier.dart';
import '../models/vaccination_event.dart';
import '../models/water_record.dart';
import 'api_service.dart';
import 'connectivity_service.dart';
import 'offline_repository.dart';

class BroilerServiceException implements Exception {
  final String message;
  BroilerServiceException(this.message);
  @override
  String toString() => message;
}

class BroilerService {
  /// Client-supplied UUID for idempotent creates. The API accepts `id` on
  /// record creation, so a sync-queue replay after a timeout dedupes on the
  /// server instead of double-posting (financial records auto-create journal
  /// entries — duplicates there are expensive). Reuses a real existing id;
  /// generates a fresh uuid v4 for new records (and legacy `pending_*`
  /// placeholder ids, which are not valid UUIDs).
  static String _clientId(String existing) {
    if (existing.isNotEmpty && !existing.startsWith('pending_')) {
      return existing;
    }
    return const Uuid().v4();
  }

  // Flocks
  //
  // Uses stale-while-revalidate via OfflineRepository:
  // - Returns cached Drift data immediately if available
  // - Fetches fresh data from API in the background
  // - Falls back to Drift cache when offline
  static Future<List<BroilerFlock>> getFlocks({
    String? status,
    String? q,
    bool forceRefresh = false,
  }) async {
    try {
      // Server-side search bypasses the Drift SWR cache: the repository
      // always re-reads the full cached table after refreshing, which would
      // discard the API's filtered result set.
      if (q != null && q.isNotEmpty) {
        final res = await ApiService.dio.get(
          '/api/v1/broiler-flocks',
          queryParameters: {
            if (status != null) 'status': status,
            'q': q,
          },
        );
        _assertOk(res);
        ConnectivityService.instance.markOnline();
        return (res.data as List)
            .map((e) => BroilerFlock.fromJson(e as Map<String, dynamic>))
            .toList();
      }
      final cached = await OfflineRepository.instance.getFlocks(
        status: status,
        forceRefresh: forceRefresh,
      );
      return cached.map((f) => BroilerFlock.fromJson({
        'id': f.id,
        'name': f.name,
        'breedId': f.breedId,
        'breedName': f.breedName,
        'supplierId': f.supplierId,
        'supplierName': f.supplierName,
        'orderDate': f.orderDate,
        'startDate': f.startDate,
        'initialCount': f.initialCount,
        'currentCount': f.currentCount,
        'totalMortality': f.totalMortality,
        'mortalityRate': f.mortalityRate,
        'targetWeight': f.targetWeight,
        'targetAge': f.targetAge,
        'housingType': f.housingType,
        'status': f.status,
        'ageDays': f.ageDays,
        'chicksCollected': f.chicksCollected,
      })).toList();
    } catch (e) {
      log('BroilerService.getFlocks error: $e', name: 'BroilerService');
      rethrow;
    }
  }

  static Future<BroilerFlock> getFlock(String id) async {
    // Online-first with Drift-cache fallback (offline-safe).
    final data = await OfflineRepository.instance.getFlockDetail(id);
    if (data == null) throw BroilerServiceException('Flock not found');
    final payload = data['flock'] ?? data;
    return BroilerFlock.fromJson(Map<String, dynamic>.from(payload as Map));
  }

  static Future<BroilerFlock> createFlock(BroilerFlock flock) async {
    final clientId = _clientId(flock.id);
    final payload = {...flock.toJson(), 'id': clientId};
    try {
      final res = await ApiService.dio
          .post('/api/v1/broiler-flocks', data: payload);
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return BroilerFlock.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'flock',
          operation: 'create',
          entityId: clientId,
          payload: payload,
        );
        return flock.copyWith(id: clientId);
      }
      rethrow;
    }
  }

  static Future<BroilerFlock> updateFlock(
      String id, Map<String, dynamic> data) async {
    try {
      final res =
          await ApiService.dio.patch('/api/v1/broiler-flocks/$id', data: data);
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return BroilerFlock.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'flock',
          operation: 'update',
          entityId: id,
          payload: data,
        );
        return BroilerFlock.fromJson({'id': id, ...data});
      }
      rethrow;
    }
  }

  // ── Chick additions ────────────────────────────────────────────────

  static Future<List<ChickAddition>> getChickAdditions(String flockId) async {
    final res = await ApiService.dio
        .get('/api/v1/broiler-flocks/$flockId/chick-additions');
    _assertOk(res);
    final items = (res.data['items'] as List? ?? const []);
    return items
        .map((e) => ChickAddition.fromJson(e as Map<String, dynamic>))
        .toList();
  }

  static Future<ChickAddition> addChickAddition(
    String flockId, {
    required int count,
    required String reason,
    required String additionDate,
    double? unitPriceZmw,
    String? notes,
  }) async {
    final res = await ApiService.dio.post(
      '/api/v1/broiler-flocks/$flockId/chick-additions',
      data: {
        'count': count,
        'reason': reason,
        'additionDate': additionDate,
        if (unitPriceZmw != null) 'unitPriceZmw': unitPriceZmw,
        if (notes != null && notes.isNotEmpty) 'notes': notes,
      },
    );
    _assertOk(res);
    ConnectivityService.instance.markOnline();
    return ChickAddition.fromJson(res.data as Map<String, dynamic>);
  }

  static Future<void> deleteChickAddition(
      String flockId, String additionId) async {
    final res = await ApiService.dio.delete(
        '/api/v1/broiler-flocks/$flockId/chick-additions/$additionId');
    _assertOk(res);
    ConnectivityService.instance.markOnline();
  }

  /// Marks a flock as completed (POST /:id/complete). Returns the decoded
  /// response — `{...flock, warnings: {message?, outstandingPayments?, ...}}`
  /// — so the caller can surface the outstanding-payments warning.
  /// Owner/manager only; 409 when already completed.
  static Future<Map<String, dynamic>> completeFlock(String id) async {
    final res =
        await ApiService.dio.post('/api/v1/broiler-flocks/$id/complete');
    _assertOk(res);
    ConnectivityService.instance.markOnline();
    return res.data as Map<String, dynamic>;
  }

  /// Marks chicks as collected (POST /:id/collect — Free-Cycle
  /// Monetization Phase 4 flock activation). This is what starts the
  /// flock's clock and anchors the org's trial/free-cycle window.
  /// Owner/manager only; pending flocks get 402 PENDING_FLOCK on record
  /// mutations until this is called.
  static Future<BroilerFlock> collectFlock(String id,
      {String? collectionDate}) async {
    final res = await ApiService.dio.post('/api/v1/broiler-flocks/$id/collect',
        data: collectionDate != null
            ? {'collectionDate': collectionDate}
            : const {});
    _assertOk(res);
    ConnectivityService.instance.markOnline();
    final payload = res.data is Map ? (res.data['flock'] ?? res.data) : res.data;
    return BroilerFlock.fromJson(payload as Map<String, dynamic>);
  }

  /// Reverts chick collection (POST /:id/uncollect). Only permitted while
  /// this activation is still the org's sole activation anchor.
  static Future<BroilerFlock> uncollectFlock(String id) async {
    final res = await ApiService.dio
        .post('/api/v1/broiler-flocks/$id/uncollect', data: const {});
    _assertOk(res);
    ConnectivityService.instance.markOnline();
    final payload = res.data is Map ? (res.data['flock'] ?? res.data) : res.data;
    return BroilerFlock.fromJson(payload as Map<String, dynamic>);
  }

  static Future<void> deleteFlock(String id) async {
    try {
      final res = await ApiService.dio.delete('/api/v1/broiler-flocks/$id');
      _assertOk(res);
      ConnectivityService.instance.markOnline();
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'flock',
          operation: 'delete',
          entityId: id,
          payload: {},
        );
        return;
      }
      rethrow;
    }
  }

  // Breeds / Suppliers
  //
  // Breeds are close to static reference data (Ross 308, Cobb 500, etc.) —
  // safe to cache in memory for the whole session.
  static List<Breed>? _breedsCache;
  static Future<List<Breed>> getBreeds() async {
    if (_breedsCache != null) return _breedsCache!;
    final res = await ApiService.dio.get('/api/v1/breeds');
    _assertOk(res);
    _breedsCache = (res.data as List).map((e) => Breed.fromJson(e)).toList();
    return _breedsCache!;
  }

  static Future<List<Supplier>> getSuppliers() async {
    final res = await ApiService.dio.get('/api/v1/suppliers');
    _assertOk(res);
    return (res.data as List).map((e) => Supplier.fromJson(e)).toList();
  }

  // Growth records — online-first with Drift-cache fallback via
  // OfflineRepository (cache is populated on every successful fetch).
  static Future<List<GrowthRecord>> getGrowthRecords(String flockId) async {
    final rows = await OfflineRepository.instance.getGrowthRecords(flockId);
    final records = rows
        .map((r) => GrowthRecord(
              id: r.id,
              flockId: r.flockId,
              recordDate: DateTime.parse(r.recordDate),
              sampleSize: r.sampleSize ?? 0,
              avgWeight: r.avgWeight ?? 0,
              notes: r.notes,
            ))
        .toList();
    // API returns ascending; the cache query returns descending.
    records.sort((a, b) => a.recordDate.compareTo(b.recordDate));
    return records;
  }

  static Future<GrowthRecordAnalysis> getGrowthAnalysis(String flockId) async {
    final res = await ApiService.dio.get(
      '/api/v1/growth-records/analysis',
      queryParameters: {'flockId': flockId},
    );
    _assertOk(res);
    return GrowthRecordAnalysis.fromJson(res.data);
  }

  static Future<GrowthRecord> createGrowthRecord(GrowthRecord record) async {
    final clientId = _clientId(record.id);
    final payload = {...record.toJson(), 'id': clientId};
    try {
      final res = await ApiService.dio
          .post('/api/v1/growth-records', data: payload);
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return GrowthRecord.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'growth_record',
          operation: 'create',
          entityId: clientId,
          payload: payload,
        );
        return record.copyWith(id: clientId);
      }
      rethrow;
    }
  }

  static Future<GrowthRecord> updateGrowthRecord(
      String id, GrowthRecord record) async {
    try {
      final res = await ApiService.dio
          .patch('/api/v1/growth-records/$id', data: record.toJson());
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return GrowthRecord.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'growth_record',
          operation: 'update',
          entityId: id,
          payload: record.toJson(),
        );
        return record;
      }
      rethrow;
    }
  }

  static Future<void> deleteGrowthRecord(String id) async {
    try {
      final res = await ApiService.dio.delete('/api/v1/growth-records/$id');
      _assertOk(res);
      ConnectivityService.instance.markOnline();
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'growth_record',
          operation: 'delete',
          entityId: id,
          payload: {},
        );
        return;
      }
      rethrow;
    }
  }

  // Feed records — online-first with Drift-cache fallback.
  static Future<List<FeedRecord>> getFeedRecords(String flockId) async {
    final rows = await OfflineRepository.instance.getFeedRecords(flockId);
    final records = rows
        .map((r) => FeedRecord(
              id: r.id,
              flockId: r.flockId,
              recordDate: DateTime.parse(r.recordDate),
              feedType: r.feedType ?? '',
              feedBrand: r.feedBrand,
              quantityKg: r.quantityKg ?? 0,
              costZmw: r.costZmw,
              notes: r.notes,
            ))
        .toList();
    records.sort((a, b) => a.recordDate.compareTo(b.recordDate));
    return records;
  }

  static Future<FeedSummary> getFeedSummary(String flockId) async {
    final res = await ApiService.dio.get(
      '/api/v1/feed-records/summary',
      queryParameters: {'flockId': flockId},
    );
    _assertOk(res);
    return FeedSummary.fromJson(res.data);
  }

  static Future<FeedRecord> createFeedRecord(FeedRecord record) async {
    final clientId = _clientId(record.id);
    final payload = {...record.toJson(), 'id': clientId};
    try {
      final res = await ApiService.dio
          .post('/api/v1/feed-records', data: payload);
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return FeedRecord.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'feed_record',
          operation: 'create',
          entityId: clientId,
          payload: payload,
        );
        return record.copyWith(id: clientId);
      }
      rethrow;
    }
  }

  static Future<FeedRecord> updateFeedRecord(
      String id, FeedRecord record) async {
    try {
      final res = await ApiService.dio
          .patch('/api/v1/feed-records/$id', data: record.toJson());
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return FeedRecord.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'feed_record',
          operation: 'update',
          entityId: id,
          payload: record.toJson(),
        );
        return record;
      }
      rethrow;
    }
  }

  static Future<void> deleteFeedRecord(String id) async {
    try {
      final res = await ApiService.dio.delete('/api/v1/feed-records/$id');
      _assertOk(res);
      ConnectivityService.instance.markOnline();
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'feed_record',
          operation: 'delete',
          entityId: id,
          payload: {},
        );
        return;
      }
      rethrow;
    }
  }

  // Feed purchases (procurement — matches web app flow)
  static Future<List<FeedPurchase>> getFeedPurchases(String flockId) async {
    final res = await ApiService.dio.get(
      '/api/v1/feed-purchases',
      queryParameters: {'flockId': flockId},
    );
    _assertOk(res);
    if (res.data is Map && res.data['error'] != null)
      throw BroilerServiceException(res.data['error']);
    return (res.data as List).map((e) => FeedPurchase.fromJson(e)).toList();
  }

  static Future<FeedProjection> getFeedProjection(String flockId) async {
    final res = await ApiService.dio.get(
      '/api/v1/broiler-flocks/$flockId/feed-projection',
    );
    _assertOk(res);
    return FeedProjection.fromJson(res.data);
  }

  static Future<FeedPurchase> createFeedPurchase(FeedPurchase purchase) async {
    final clientId = _clientId(purchase.id);
    final payload = {...purchase.toJson(), 'id': clientId};
    try {
      final res = await ApiService.dio
          .post('/api/v1/feed-purchases', data: payload);
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return FeedPurchase.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'feed_purchase',
          operation: 'create',
          entityId: clientId,
          payload: payload,
        );
        return purchase.copyWith(id: clientId);
      }
      rethrow;
    }
  }

  static Future<FeedPurchase> updateFeedPurchase(
      String id, FeedPurchase purchase) async {
    try {
      final res = await ApiService.dio
          .patch('/api/v1/feed-purchases/$id', data: purchase.toJson());
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return FeedPurchase.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'feed_purchase',
          operation: 'update',
          entityId: id,
          payload: purchase.toJson(),
        );
        return purchase;
      }
      rethrow;
    }
  }

  // Feed bags — individual sealed/open/finished bags materialized from purchases
  static Future<List<FeedBag>> getFeedBags(String flockId) async {
    final res = await ApiService.dio.get(
      '/api/v1/feed-bags',
      queryParameters: {'flockId': flockId},
    );
    _assertOk(res);
    if (res.data is Map && res.data['error'] != null) {
      throw BroilerServiceException(res.data['error']);
    }
    return (res.data as List).map((e) => FeedBag.fromJson(e)).toList();
  }

  static Future<List<FeedBagStageSummary>> getFeedBagSummary(
      String flockId) async {
    final res = await ApiService.dio.get(
      '/api/v1/feed-bags/summary',
      queryParameters: {'flockId': flockId},
    );
    _assertOk(res);
    final stages = res.data['stages'] as List? ?? [];
    return stages.map((e) => FeedBagStageSummary.fromJson(e)).toList();
  }

  static Future<FeedBag> _transitionFeedBag(String id, String action,
      {DateTime? date, double? kgFed}) async {
    final res = await ApiService.dio.post('/api/v1/feed-bags/$id/$action', data: {
      if (date != null) 'date': date.toIso8601String().split('T').first,
      if (kgFed != null) 'kgFed': kgFed,
    });
    _assertOk(res);
    ConnectivityService.instance.markOnline();
    return FeedBag.fromJson(res.data);
  }

  static Future<FeedBag> openFeedBag(String id, {DateTime? date}) =>
      _transitionFeedBag(id, 'open', date: date);
  static Future<FeedBag> finishFeedBag(String id,
          {DateTime? date, double? kgFed}) =>
      _transitionFeedBag(id, 'finish', date: date, kgFed: kgFed);
  static Future<FeedBag> resealFeedBag(String id) =>
      _transitionFeedBag(id, 'reseal');

  /// Owner/manager correction: set status and/or dates directly.
  static Future<FeedBag> patchFeedBag(
    String id, {
    String? status,
    DateTime? openedAt,
    DateTime? finishedAt,
    double? kgFed,
    bool? removeFeedRecords,
  }) async {
    final res = await ApiService.dio.patch('/api/v1/feed-bags/$id', data: {
      if (status != null) 'status': status,
      if (openedAt != null)
        'openedAt': openedAt.toIso8601String().split('T').first,
      if (finishedAt != null)
        'finishedAt': finishedAt.toIso8601String().split('T').first,
      if (kgFed != null) 'kgFed': kgFed,
      if (removeFeedRecords != null) 'removeFeedRecords': removeFeedRecords,
    });
    _assertOk(res);
    ConnectivityService.instance.markOnline();
    return FeedBag.fromJson(res.data);
  }

  static Future<void> deleteFeedPurchase(String id) async {
    try {
      final res = await ApiService.dio.delete('/api/v1/feed-purchases/$id');
      _assertOk(res);
      ConnectivityService.instance.markOnline();
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'feed_purchase',
          operation: 'delete',
          entityId: id,
          payload: {},
        );
        return;
      }
      rethrow;
    }
  }

  // Water records — online-first with Drift-cache fallback.
  static Future<List<WaterRecord>> getWaterRecords(String flockId) async {
    final rows = await OfflineRepository.instance.getWaterRecords(flockId);
    final records = rows
        .map((r) => WaterRecord(
              id: r.id,
              flockId: r.flockId,
              recordDate: DateTime.parse(r.recordDate),
              quantityLiters: r.quantityLiters ?? 0,
              ph: r.ph,
              temperature: r.temperature,
              costZmw: r.costZmw,
              notes: r.notes,
            ))
        .toList();
    records.sort((a, b) => a.recordDate.compareTo(b.recordDate));
    return records;
  }

  static Future<WaterRatio> getWaterRatio(String flockId) async {
    final res = await ApiService.dio.get(
      '/api/v1/water-records/ratio',
      queryParameters: {'flockId': flockId},
    );
    _assertOk(res);
    return WaterRatio.fromJson(res.data);
  }

  static Future<WaterRecord> createWaterRecord(WaterRecord record) async {
    final clientId = _clientId(record.id);
    final payload = {...record.toJson(), 'id': clientId};
    try {
      final res = await ApiService.dio
          .post('/api/v1/water-records', data: payload);
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return WaterRecord.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'water_record',
          operation: 'create',
          entityId: clientId,
          payload: payload,
        );
        return record.copyWith(id: clientId);
      }
      rethrow;
    }
  }

  static Future<WaterRecord> updateWaterRecord(
      String id, WaterRecord record) async {
    try {
      final res = await ApiService.dio
          .patch('/api/v1/water-records/$id', data: record.toJson());
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return WaterRecord.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'water_record',
          operation: 'update',
          entityId: id,
          payload: record.toJson(),
        );
        return record;
      }
      rethrow;
    }
  }

  static Future<void> deleteWaterRecord(String id) async {
    try {
      final res = await ApiService.dio.delete('/api/v1/water-records/$id');
      _assertOk(res);
      ConnectivityService.instance.markOnline();
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'water_record',
          operation: 'delete',
          entityId: id,
          payload: {},
        );
        return;
      }
      rethrow;
    }
  }

  // Mortality events — online-first with Drift-cache fallback.
  static Future<List<MortalityEvent>> getMortalityEvents(String flockId) async {
    final rows = await OfflineRepository.instance.getMortalityEvents(flockId);
    final records = rows
        .map((r) => MortalityEvent(
              id: r.id,
              flockId: r.flockId,
              eventDate: DateTime.parse(r.eventDate),
              count: r.count,
              cause: r.cause,
              ageDays: r.ageDays,
              costZmw: r.costZmw,
              notes: r.notes,
              diseaseId: r.diseaseId,
              disease: r.diseaseId != null && r.diseaseName != null
                  ? DiseaseRef(id: r.diseaseId!, name: r.diseaseName!)
                  : null,
            ))
        .toList();
    records.sort((a, b) => a.eventDate.compareTo(b.eventDate));
    return records;
  }

  static Future<MortalitySummary> getMortalitySummary(String flockId) async {
    final res = await ApiService.dio.get(
      '/api/v1/mortality-events/summary',
      queryParameters: {'flockId': flockId},
    );
    _assertOk(res);
    return MortalitySummary.fromJson(res.data);
  }

  /// Disease↔flock insights (Phase F): per-mortality-event disease
  /// suggestions plus a watchlist of diseases relevant to this flock.
  static Future<DiseaseInsights> getDiseaseInsights(String flockId) async {
    final res = await ApiService.dio.get(
      '/api/v1/broiler-flocks/$flockId/disease-insights',
    );
    _assertOk(res);
    return DiseaseInsights.fromJson(res.data);
  }

  static Future<MortalityEvent> createMortalityEvent(
      MortalityEvent event) async {
    final clientId = _clientId(event.id);
    final payload = {...event.toJson(), 'id': clientId};
    try {
      final res = await ApiService.dio
          .post('/api/v1/mortality-events', data: payload);
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return MortalityEvent.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'mortality_event',
          operation: 'create',
          entityId: clientId,
          payload: payload,
        );
        return event.copyWith(id: clientId);
      }
      rethrow;
    }
  }

  static Future<MortalityEvent> updateMortalityEvent(
      String id, MortalityEvent event) async {
    try {
      final res = await ApiService.dio
          .patch('/api/v1/mortality-events/$id', data: event.toJson());
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return MortalityEvent.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'mortality_event',
          operation: 'update',
          entityId: id,
          payload: event.toJson(),
        );
        return event;
      }
      rethrow;
    }
  }

  static Future<void> deleteMortalityEvent(String id) async {
    try {
      final res = await ApiService.dio.delete('/api/v1/mortality-events/$id');
      _assertOk(res);
      ConnectivityService.instance.markOnline();
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'mortality_event',
          operation: 'delete',
          entityId: id,
          payload: {},
        );
        return;
      }
      rethrow;
    }
  }

  // Vaccination events — online-first with Drift-cache fallback.
  // NOTE: the cache stores adminDate in the eventDate column; rows cached
  // before schema v6 may have a null eventDate and are skipped.
  static Future<List<VaccinationEvent>> getVaccinationEvents(
      String flockId) async {
    final rows = await OfflineRepository.instance.getVaccinationEvents(flockId);
    final records = rows
        .where((r) => r.eventDate != null)
        .map((r) => VaccinationEvent(
              id: r.id,
              flockId: r.flockId,
              vaccineName: r.vaccineName,
              vaccineType: r.vaccineType,
              adminDate: DateTime.parse(r.eventDate!),
              adminMethod: r.adminMethod ?? '',
              ageDays: r.ageDays ?? 0,
              costZmw: r.costZmw,
              nextDueDate: r.nextDueDate != null
                  ? DateTime.tryParse(r.nextDueDate!)
                  : null,
              notes: r.notes,
            ))
        .toList();
    records.sort((a, b) => a.adminDate.compareTo(b.adminDate));
    return records;
  }

  static Future<VaccinationScheduleStatus> getVaccinationScheduleStatus(
      String flockId) async {
    final res = await ApiService.dio.get(
      '/api/v1/vaccination-events/schedule',
      queryParameters: {'flockId': flockId},
    );
    _assertOk(res);
    return VaccinationScheduleStatus.fromJson(res.data);
  }

  static Future<List<VaccinationSchedule>> getVaccinationSchedules() async {
    final res =
        await ApiService.dio.get('/api/v1/vaccination-events/schedules');
    _assertOk(res);
    return (res.data as List)
        .map((e) => VaccinationSchedule.fromJson(e))
        .toList();
  }

  /// Current organization settings (includes defaultVaccinationScheduleId,
  /// ambientTempC and hatchDayConvention). Also refreshes the global
  /// DayConvention used by the displayDay() helper.
  static Future<Map<String, dynamic>> getOrganization() async {
    final res = await ApiService.dio.get('/api/v1/organizations/me');
    _assertOk(res);
    final org = Map<String, dynamic>.from(res.data as Map);
    final conv = org['hatchDayConvention']?.toString();
    if (conv == 'day0' || conv == 'day1') DayConvention.current = conv!;
    return org;
  }

  static Future<Map<String, dynamic>> updateOrganization(
      Map<String, dynamic> body) async {
    final res =
        await ApiService.dio.patch('/api/v1/organizations/me', data: body);
    _assertOk(res);
    return Map<String, dynamic>.from(res.data as Map);
  }

  static Future<VaccinationEvent> createVaccinationEvent(
      VaccinationEvent event) async {
    final clientId = _clientId(event.id);
    final payload = {...event.toJson(), 'id': clientId};
    try {
      final res = await ApiService.dio
          .post('/api/v1/vaccination-events', data: payload);
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return VaccinationEvent.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'vaccination_event',
          operation: 'create',
          entityId: clientId,
          payload: payload,
        );
        return event.copyWith(id: clientId);
      }
      rethrow;
    }
  }

  static Future<VaccinationEvent> updateVaccinationEvent(
      String id, VaccinationEvent event) async {
    try {
      final res = await ApiService.dio
          .patch('/api/v1/vaccination-events/$id', data: event.toJson());
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return VaccinationEvent.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'vaccination_event',
          operation: 'update',
          entityId: id,
          payload: event.toJson(),
        );
        return event;
      }
      rethrow;
    }
  }

  static Future<void> deleteVaccinationEvent(String id) async {
    try {
      final res = await ApiService.dio.delete('/api/v1/vaccination-events/$id');
      _assertOk(res);
      ConnectivityService.instance.markOnline();
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'vaccination_event',
          operation: 'delete',
          entityId: id,
          payload: {},
        );
        return;
      }
      rethrow;
    }
  }

  // Financial records — online-first with Drift-cache fallback.
  static Future<List<FinancialRecord>> getFinancialRecords(
      String flockId) async {
    final rows = await OfflineRepository.instance.getFinancialRecords(flockId);
    final records = rows
        .map((r) => FinancialRecord(
              id: r.id,
              flockId: r.flockId,
              recordDate: DateTime.parse(r.recordDate),
              category: r.category,
              description: r.description ?? '',
              amountZmw: r.amountZmw,
              isIncome: r.isIncome,
              notes: r.notes,
            ))
        .toList();
    // API returns descending; the cache query also returns descending.
    return records;
  }

  static Future<FinancialSummary> getFinancialSummary(String flockId) async {
    final res = await ApiService.dio.get(
      '/api/v1/financial-records/summary',
      queryParameters: {'flockId': flockId},
    );
    _assertOk(res);
    return FinancialSummary.fromJson(res.data);
  }

  static Future<FinancialRecord> createFinancialRecord(
      FinancialRecord record) async {
    final clientId = _clientId(record.id);
    final payload = {...record.toJson(), 'id': clientId};
    try {
      final res = await ApiService.dio
          .post('/api/v1/financial-records', data: payload);
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return FinancialRecord.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'financial_record',
          operation: 'create',
          entityId: clientId,
          payload: payload,
        );
        return record.copyWith(id: clientId);
      }
      rethrow;
    }
  }

  static Future<FinancialRecord> updateFinancialRecord(
      String id, FinancialRecord record) async {
    try {
      final res = await ApiService.dio
          .patch('/api/v1/financial-records/$id', data: record.toJson());
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return FinancialRecord.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'financial_record',
          operation: 'update',
          entityId: id,
          payload: record.toJson(),
        );
        return record;
      }
      rethrow;
    }
  }

  static Future<void> deleteFinancialRecord(String id) async {
    try {
      final res = await ApiService.dio.delete('/api/v1/financial-records/$id');
      _assertOk(res);
      ConnectivityService.instance.markOnline();
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'financial_record',
          operation: 'delete',
          entityId: id,
          payload: {},
        );
        return;
      }
      rethrow;
    }
  }

  // Bulk delete records
  static Future<Map<String, dynamic>> bulkDeleteRecords(
      String type, List<String> ids) async {
    // Feed purchases don't have a bulk endpoint — delete individually.
    if (type == 'feed') {
      int deleted = 0;
      for (final id in ids) {
        try {
          await ApiService.dio.delete('/api/v1/feed-purchases/$id');
          deleted++;
        } catch (_) {}
      }
      return {'deleted': deleted, 'requested': ids.length};
    }
    final endpoints = {
      'growth': '/api/v1/growth-records/bulk',
      'water': '/api/v1/water-records/bulk',
      'mortality': '/api/v1/mortality-events/bulk',
      'vaccination': '/api/v1/vaccination-events/bulk',
      'financial': '/api/v1/financial-records/bulk',
    };
    final endpoint = endpoints[type];
    if (endpoint == null)
      throw BroilerServiceException('Unknown record type: $type');
    final res = await ApiService.dio
        .post(endpoint, data: {'action': 'delete', 'ids': ids});
    _assertOk(res);
    return res.data as Map<String, dynamic>;
  }

  // Bulk create records (accepts JSON list since each type has different fields)
  static Future<Map<String, dynamic>> bulkCreateRecords(
      String type, List<Map<String, dynamic>> records) async {
    final endpoints = {
      'growth': '/api/v1/growth-records/bulk',
      'water': '/api/v1/water-records/bulk',
      'mortality': '/api/v1/mortality-events/bulk',
      'vaccination': '/api/v1/vaccination-events/bulk',
      'financial': '/api/v1/financial-records/bulk',
    };
    final endpoint = endpoints[type];
    if (endpoint == null)
      throw BroilerServiceException('Unknown record type: $type');
    final res = await ApiService.dio
        .post(endpoint, data: {'action': 'create', 'records': records});
    _assertOk(res);
    return res.data as Map<String, dynamic>;
  }

  // Medication records
  static Future<List<MedicationRecord>> getMedicationRecords(
      String flockId) async {
    final res = await ApiService.dio.get(
      '/api/v1/medication-records',
      queryParameters: {'flockId': flockId},
    );
    _assertOk(res);
    if (res.data is Map && res.data['error'] != null)
      throw BroilerServiceException(res.data['error']);
    return (res.data as List).map((e) => MedicationRecord.fromJson(e)).toList();
  }

  static Future<MedicationRecord> createMedicationRecord(
      MedicationRecord record) async {
    final res = await ApiService.dio
        .post('/api/v1/medication-records', data: record.toJson());
    _assertOk(res);
    return MedicationRecord.fromJson(res.data);
  }

  static Future<MedicationRecord> updateMedicationRecord(
      String id, MedicationRecord record) async {
    try {
      final res = await ApiService.dio
          .patch('/api/v1/medication-records/$id', data: record.toJson());
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return MedicationRecord.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'medication_record',
          operation: 'update',
          entityId: id,
          payload: record.toJson(),
        );
        return record;
      }
      rethrow;
    }
  }

  static Future<void> deleteMedicationRecord(String id) async {
    try {
      final res = await ApiService.dio.delete('/api/v1/medication-records/$id');
      _assertOk(res);
      ConnectivityService.instance.markOnline();
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'medication_record',
          operation: 'delete',
          entityId: id,
          payload: {},
        );
        return;
      }
      rethrow;
    }
  }

  // Environmental records — online-first with Drift-cache fallback.
  static Future<List<EnvironmentalRecord>> getEnvironmentalRecords(
      String flockId) async {
    final rows =
        await OfflineRepository.instance.getEnvironmentalRecords(flockId);
    final records = rows
        .map((r) => EnvironmentalRecord(
              id: r.id,
              flockId: r.flockId,
              recordDate: DateTime.parse(r.recordDate),
              timeOfDay: r.timeOfDay,
              temperatureC: r.temperatureC,
              humidityPct: r.humidityPct,
              ammoniaPpm: r.ammoniaPpm,
              lightHours: r.lightHours,
              litterScore: r.litterScore,
              ventilationNote: r.ventilationNote,
              notes: r.notes,
            ))
        .toList();
    return records;
  }

  static Future<EnvironmentalRecord> createEnvironmentalRecord(
      EnvironmentalRecord record) async {
    final res = await ApiService.dio
        .post('/api/v1/environmental-records', data: record.toJson());
    _assertOk(res);
    return EnvironmentalRecord.fromJson(res.data);
  }

  static Future<EnvironmentalRecord> updateEnvironmentalRecord(
      String id, EnvironmentalRecord record) async {
    try {
      final res = await ApiService.dio
          .patch('/api/v1/environmental-records/$id', data: record.toJson());
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return EnvironmentalRecord.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'environmental_record',
          operation: 'update',
          entityId: id,
          payload: record.toJson(),
        );
        return record;
      }
      rethrow;
    }
  }

  static Future<void> deleteEnvironmentalRecord(String id) async {
    try {
      final res =
          await ApiService.dio.delete('/api/v1/environmental-records/$id');
      _assertOk(res);
      ConnectivityService.instance.markOnline();
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'environmental_record',
          operation: 'delete',
          entityId: id,
          payload: {},
        );
        return;
      }
      rethrow;
    }
  }

  // Flock tasks
  static Future<List<FlockTask>> getFlockTasks(String flockId,
      {String? status}) async {
    final res = await ApiService.dio.get(
      '/api/v1/flock-tasks',
      queryParameters: {
        'flockId': flockId,
        if (status != null) 'status': status
      },
    );
    _assertOk(res);
    if (res.data is Map && res.data['error'] != null)
      throw BroilerServiceException(res.data['error']);
    return (res.data as List).map((e) => FlockTask.fromJson(e)).toList();
  }

  static Future<FlockTaskGenerateResult> generateFlockTasks(
      String flockId) async {
    final res = await ApiService.dio
        .post('/api/v1/flock-tasks/generate', data: {'flockId': flockId});
    _assertOk(res);
    return FlockTaskGenerateResult.fromJson(res.data);
  }

  static Future<FlockTask> createFlockTask(FlockTask task) async {
    final res =
        await ApiService.dio.post('/api/v1/flock-tasks', data: task.toJson());
    _assertOk(res);
    return FlockTask.fromJson(res.data);
  }

  static Future<FlockTask> updateFlockTask(String id,
      {bool? isCompleted, bool? isSkipped, String? notes}) async {
    final res = await ApiService.dio.patch('/api/v1/flock-tasks/$id', data: {
      if (isCompleted != null) 'isCompleted': isCompleted,
      if (isSkipped != null) 'isSkipped': isSkipped,
      if (notes != null) 'notes': notes,
    });
    _assertOk(res);
    return FlockTask.fromJson(res.data);
  }

  static Future<void> deleteFlockTask(String id) async {
    final res = await ApiService.dio.delete('/api/v1/flock-tasks/$id');
    _assertOk(res);
  }

  // Calendar (flock summary)
  static Future<FlockCalendarSummary> getFlockCalendarSummary(
      String flockId) async {
    final res =
        await ApiService.dio.get('/api/v1/broiler-flocks/$flockId/summary');
    _assertOk(res);
    return FlockCalendarSummary.fromJson(res.data);
  }

  // Sale records — online-first with Drift-cache fallback. Filtered
  // queries must hit the API (the cache is unfiltered); on a network
  // failure they degrade to the unfiltered cache rather than nothing.
  static Future<({List<SaleRecord> items, int total})> _saleRecordsFromCache(
      String flockId) async {
    final rows = await OfflineRepository.instance.getSaleRecords(flockId);
    final items = rows.map((r) {
      final paid = r.amountPaidZmw ?? 0;
      final total = r.totalAmountZmw;
      return SaleRecord(
        id: r.id,
        flockId: r.flockId,
        saleDate: DateTime.parse(r.saleDate),
        customerName: r.customerName,
        customerPhone: r.customerPhone,
        birdCount: r.birdCount,
        avgWeightKg: r.avgWeightKg,
        pricePerBirdZmw: r.pricePerBirdZmw,
        totalAmountZmw: total,
        paymentStatus: r.paymentStatus,
        amountPaidZmw: r.amountPaidZmw,
        remainingDueZmw: (total - paid) > 0 ? total - paid : 0,
        paidPct: total > 0 ? ((paid / total) * 1000).round() / 10 : 0,
        notes: r.notes,
      );
    }).toList();
    return (items: items, total: items.length);
  }

  static Future<({List<SaleRecord> items, int total})> getSaleRecords(
      String flockId, {SalesFilter? filter}) async {
    if (filter == null) return _saleRecordsFromCache(flockId);
    try {
      return await _getSaleRecordsFromApi(flockId, filter: filter);
    } on DioException catch (e) {
      if (_isNetworkError(e)) return _saleRecordsFromCache(flockId);
      rethrow;
    }
  }

  static Future<({List<SaleRecord> items, int total})> _getSaleRecordsFromApi(
      String flockId, {SalesFilter? filter}) async {
    final params = <String, dynamic>{'flockId': flockId};
    if (filter != null) params.addAll(filter.toQueryParams());
    final res = await ApiService.dio.get(
      '/api/v1/sale-records',
      queryParameters: params,
    );
    _assertOk(res);
    // Handle paginated response shape { data, total, limit, offset }
    if (res.data is Map && res.data['data'] is List) {
      final items = (res.data['data'] as List)
          .map((e) => SaleRecord.fromJson(e as Map<String, dynamic>))
          .toList();
      final total = (res.data['total'] as num?)?.toInt() ?? items.length;
      return (items: items, total: total);
    }
    // Backward compat: bare array
    if (res.data is List) {
      final items = (res.data as List)
          .map((e) => SaleRecord.fromJson(e as Map<String, dynamic>))
          .toList();
      return (items: items, total: items.length);
    }
    if (res.data is Map && res.data['error'] != null)
      throw BroilerServiceException(res.data['error']);
    throw BroilerServiceException('Unexpected sale-records response');
  }

  static Future<List<SalePayment>> getSalePayments(String saleId) async {
    final res = await ApiService.dio.get('/api/v1/sale-records/$saleId/payments');
    _assertOk(res);
    return (res.data as List)
        .map((e) => SalePayment.fromJson(e as Map<String, dynamic>))
        .toList();
  }

  static Future<Map<String, dynamic>> recordSalePayment(
      String saleId, Map<String, dynamic> body) async {
    try {
      final res = await ApiService.dio
          .post('/api/v1/sale-records/$saleId/payments', data: body);
      _assertOk(res);
      return res.data as Map<String, dynamic>;
    } on DioException catch (e) {
      final code = e.response?.data is Map ? e.response?.data['error'] : null;
      throw BroilerServiceException(code ?? 'Failed to record payment');
    }
  }

  static Future<void> deleteSalePayment(String saleId, String paymentId) async {
    final res = await ApiService.dio
        .delete('/api/v1/sale-records/$saleId/payments/$paymentId');
    _assertOk(res);
  }

  static Future<Map<String, dynamic>> getSaleRecordSummary(
      String flockId, {SalesFilter? filter}) async {
    final params = <String, dynamic>{'flockId': flockId};
    if (filter != null) params.addAll(filter.toFilterParams());
    final res = await ApiService.dio.get(
      '/api/v1/sale-records/summary',
      queryParameters: params,
    );
    _assertOk(res);
    return res.data as Map<String, dynamic>;
  }

  /// Global sales dashboard — accepts optional filter.
  static Future<Map<String, dynamic>> getSalesDashboard(
      {SalesFilter? filter, String? q}) async {
    final params = <String, dynamic>{};
    if (filter != null) params.addAll(filter.toFilterParams());
    if (q != null && q.isNotEmpty) params['q'] = q;
    final res = await ApiService.dio.get(
      '/api/v1/sale-records/dashboard',
      queryParameters: params,
    );
    _assertOk(res);
    return res.data as Map<String, dynamic>;
  }

  /// All sales (paginated) — accepts optional filter.
  static Future<({List<SaleRecord> items, int total})> getAllSales(
      {SalesFilter? filter, String? q}) async {
    final params = <String, dynamic>{};
    if (filter != null) params.addAll(filter.toQueryParams());
    if (q != null && q.isNotEmpty) params['q'] = q;
    final res = await ApiService.dio.get(
      '/api/v1/sale-records/all',
      queryParameters: params,
    );
    _assertOk(res);
    if (res.data is Map && res.data['data'] is List) {
      final items = (res.data['data'] as List)
          .map((e) => SaleRecord.fromJson(e as Map<String, dynamic>))
          .toList();
      final total = (res.data['total'] as num?)?.toInt() ?? items.length;
      return (items: items, total: total);
    }
    if (res.data is List) {
      final items = (res.data as List)
          .map((e) => SaleRecord.fromJson(e as Map<String, dynamic>))
          .toList();
      return (items: items, total: items.length);
    }
    throw BroilerServiceException('Unexpected sale-records/all response');
  }

  static Future<SaleRecord> createSaleRecord(SaleRecord record) async {
    final clientId = _clientId(record.id);
    final payload = {...record.toJson(), 'id': clientId};
    try {
      final res = await ApiService.dio
          .post('/api/v1/sale-records', data: payload);
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return SaleRecord.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'sale_record',
          operation: 'create',
          entityId: clientId,
          payload: payload,
        );
        return record.copyWith(id: clientId);
      }
      rethrow;
    }
  }

  static Future<SaleRecord> updateSaleRecord(
      String id, SaleRecord record) async {
    try {
      final res = await ApiService.dio
          .patch('/api/v1/sale-records/$id', data: record.toJson());
      _assertOk(res);
      ConnectivityService.instance.markOnline();
      return SaleRecord.fromJson(res.data);
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'sale_record',
          operation: 'update',
          entityId: id,
          payload: record.toJson(),
        );
        return record;
      }
      rethrow;
    }
  }

  static Future<void> deleteSaleRecord(String id) async {
    try {
      final res = await ApiService.dio.delete('/api/v1/sale-records/$id');
      _assertOk(res);
      ConnectivityService.instance.markOnline();
    } on DioException catch (e) {
      if (e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.sendTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.connectionError) {
        ConnectivityService.instance.markOffline();
        await OfflineRepository.instance.enqueueSync(
          entityType: 'sale_record',
          operation: 'delete',
          entityId: id,
          payload: {},
        );
        return;
      }
      rethrow;
    }
  }

  // Documents
  static Future<List<DocumentRecord>> getDocuments(String flockId) async {
    final res = await ApiService.dio.get(
      '/api/v1/documents',
      queryParameters: {'flockId': flockId},
    );
    _assertOk(res);
    if (res.data is Map && res.data['error'] != null)
      throw BroilerServiceException(res.data['error']);
    return (res.data as List).map((e) => DocumentRecord.fromJson(e)).toList();
  }

  /// Get documents for a specific financial transaction.
  /// Pass one of: financialRecordId, journalEntryId, saleRecordId, or flockId.
  static Future<List<DocumentRecord>> getDocumentsFor({
    String? flockId,
    String? financialRecordId,
    String? journalEntryId,
    String? saleRecordId,
  }) async {
    final params = <String, dynamic>{};
    if (financialRecordId != null)
      params['financialRecordId'] = financialRecordId;
    if (journalEntryId != null) params['journalEntryId'] = journalEntryId;
    if (saleRecordId != null) params['saleRecordId'] = saleRecordId;
    if (flockId != null && financialRecordId == null && saleRecordId == null) {
      params['flockId'] = flockId;
    }
    final res =
        await ApiService.dio.get('/api/v1/documents', queryParameters: params);
    _assertOk(res);
    if (res.data is Map && res.data['error'] != null)
      throw BroilerServiceException(res.data['error']);
    return (res.data as List).map((e) => DocumentRecord.fromJson(e)).toList();
  }

  static Future<DocumentRecord> uploadDocument({
    required String flockId,
    required String filePath,
    required String category,
    String recordType = 'flock',
  }) async {
    final formData = FormData.fromMap({
      'flockId': flockId,
      'category': category,
      'recordType': recordType,
      'file': await MultipartFile.fromFile(filePath),
    });
    final res = await ApiService.dio.post('/api/v1/documents', data: formData);
    _assertOk(res);
    return DocumentRecord.fromJson(res.data);
  }

  /// Upload a document for a specific financial transaction.
  /// Pass one of: flockId, financialRecordId, journalEntryId, or saleRecordId.
  static Future<DocumentRecord> uploadDocumentFor({
    String? flockId,
    String? financialRecordId,
    String? journalEntryId,
    String? saleRecordId,
    required String filePath,
    required String category,
  }) async {
    final fields = <String, dynamic>{
      'category': category,
    };
    if (financialRecordId != null)
      fields['financialRecordId'] = financialRecordId;
    if (journalEntryId != null) fields['journalEntryId'] = journalEntryId;
    if (saleRecordId != null) fields['saleRecordId'] = saleRecordId;
    if (flockId != null &&
        financialRecordId == null &&
        saleRecordId == null &&
        journalEntryId == null) {
      fields['flockId'] = flockId;
    }
    fields['file'] = await MultipartFile.fromFile(filePath);
    final formData = FormData.fromMap(fields);
    final res = await ApiService.dio.post('/api/v1/documents', data: formData);
    _assertOk(res);
    return DocumentRecord.fromJson(res.data);
  }

  static Future<void> deleteDocument(String id) async {
    final res = await ApiService.dio.delete('/api/v1/documents/$id');
    _assertOk(res);
  }

  static Future<DocumentRecord> updateDocument(String id,
      {String? category, String? recordType}) async {
    final data = <String, dynamic>{};
    if (category != null) data['category'] = category;
    if (recordType != null) data['recordType'] = recordType;
    final res = await ApiService.dio.patch('/api/v1/documents/$id', data: data);
    _assertOk(res);
    return DocumentRecord.fromJson(res.data);
  }

  static void _assertOk(Response<dynamic> res) {
    // Some endpoints return errors (e.g. NOT_FOUND) as HTTP 200 with a
    // JSON body like {"error": "NOT_FOUND"} — treat a truthy `error`
    // field as failure. Falsy values (null, false, '', 0) are fine.
    final statusOk = res.statusCode != null && res.statusCode! < 400;
    final bodyError = res.data is Map ? res.data['error'] : null;
    final hasErrorBody = bodyError != null &&
        bodyError != false &&
        bodyError != '' &&
        bodyError != 0;
    if (!statusOk || hasErrorBody) {
      final message = res.data is Map
          ? (res.data['error'] ?? res.data['message'] ?? 'Request failed')
          : 'Request failed';
      log('BroilerService error: $message', name: 'BroilerService');
      throw BroilerServiceException(message.toString());
    }
  }

  static bool _isNetworkError(DioException e) {
    return e.type == DioExceptionType.connectionTimeout ||
        e.type == DioExceptionType.sendTimeout ||
        e.type == DioExceptionType.receiveTimeout ||
        e.type == DioExceptionType.connectionError;
  }
}

class GrowthRecordAnalysis {
  final List<GrowthRecord> records;
  final int ageDays;
  final List<PerformanceTarget> targets;
  final double? fcr;
  final bool fcrEstimated;
  final String? fcrHint;
  final int currentCount;

  GrowthRecordAnalysis({
    required this.records,
    required this.ageDays,
    required this.targets,
    this.fcr,
    this.fcrEstimated = false,
    this.fcrHint,
    required this.currentCount,
  });

  factory GrowthRecordAnalysis.fromJson(Map<String, dynamic> json) {
    return GrowthRecordAnalysis(
      records: (json['records'] as List? ?? [])
          .map((e) => GrowthRecord.fromJson(e))
          .toList(),
      ageDays: json['ageDays'] ?? 0,
      targets: (json['targets'] as List? ?? [])
          .map((e) => PerformanceTarget.fromJson(e))
          .toList(),
      fcr: json['fcr'] != null ? double.tryParse(json['fcr'].toString()) : null,
      fcrEstimated: json['fcrEstimated'] == true,
      fcrHint: json['fcrHint'] as String?,
      currentCount: json['currentCount'] ?? 0,
    );
  }
}

class FeedSummary {
  final double totalFeedKg;
  final double totalCostZmw;
  final double costPerBird;
  final int currentCount;

  FeedSummary({
    required this.totalFeedKg,
    required this.totalCostZmw,
    required this.costPerBird,
    required this.currentCount,
  });

  factory FeedSummary.fromJson(Map<String, dynamic> json) {
    return FeedSummary(
      totalFeedKg: (json['totalFeedKg'] ?? 0).toDouble(),
      totalCostZmw: (json['totalCostZmw'] ?? 0).toDouble(),
      costPerBird: (json['costPerBird'] ?? 0).toDouble(),
      currentCount: json['currentCount'] ?? 0,
    );
  }
}

class WaterRatio {
  final double totalWaterLiters;
  final double totalFeedKg;
  final String? waterToFeedRatio;

  WaterRatio({
    required this.totalWaterLiters,
    required this.totalFeedKg,
    this.waterToFeedRatio,
  });

  factory WaterRatio.fromJson(Map<String, dynamic> json) {
    return WaterRatio(
      totalWaterLiters: (json['totalWaterLiters'] ?? 0).toDouble(),
      totalFeedKg: (json['totalFeedKg'] ?? 0).toDouble(),
      waterToFeedRatio: json['waterToFeedRatio'],
    );
  }
}

/// Response of GET /api/v1/broiler-flocks/:id/disease-insights.
class DiseaseInsights {
  final List<DiseaseInsightMatch> matches;
  final List<DiseaseWatchItem> watchlist;

  DiseaseInsights({required this.matches, required this.watchlist});

  bool get isEmpty => matches.isEmpty && watchlist.isEmpty;

  factory DiseaseInsights.fromJson(Map<String, dynamic> json) {
    return DiseaseInsights(
      matches: (json['matches'] as List? ?? [])
          .whereType<Map>()
          .map((e) => DiseaseInsightMatch.fromJson(
              Map<String, dynamic>.from(e)))
          .toList(),
      watchlist: (json['watchlist'] as List? ?? [])
          .whereType<Map>()
          .map((e) =>
              DiseaseWatchItem.fromJson(Map<String, dynamic>.from(e)))
          .toList(),
    );
  }
}

/// Suggested diseases for a single mortality event.
class DiseaseInsightMatch {
  final String mortalityEventId;
  final String? cause;
  final List<DiseaseSuggestion> suggestions;

  DiseaseInsightMatch({
    required this.mortalityEventId,
    this.cause,
    required this.suggestions,
  });

  factory DiseaseInsightMatch.fromJson(Map<String, dynamic> json) {
    return DiseaseInsightMatch(
      mortalityEventId: json['mortalityEventId']?.toString() ?? '',
      cause: json['cause']?.toString(),
      suggestions: (json['suggestions'] as List? ?? [])
          .whereType<Map>()
          .map((e) => DiseaseSuggestion.fromJson(
              Map<String, dynamic>.from(e)))
          .toList(),
    );
  }
}

class DiseaseSuggestion {
  final DiseaseRef disease;
  final double score;
  final String? regionalNote;

  DiseaseSuggestion({
    required this.disease,
    required this.score,
    this.regionalNote,
  });

  factory DiseaseSuggestion.fromJson(Map<String, dynamic> json) {
    return DiseaseSuggestion(
      disease: DiseaseRef.maybeFromJson(json['disease']) ??
          DiseaseRef(id: '', name: ''),
      score: double.tryParse(json['score']?.toString() ?? '') ?? 0,
      regionalNote: json['regionalNote']?.toString(),
    );
  }
}

class DiseaseWatchItem {
  final DiseaseRef disease;
  final String reason;
  final String? regionalNote;

  DiseaseWatchItem({
    required this.disease,
    required this.reason,
    this.regionalNote,
  });

  factory DiseaseWatchItem.fromJson(Map<String, dynamic> json) {
    return DiseaseWatchItem(
      disease: DiseaseRef.maybeFromJson(json['disease']) ??
          DiseaseRef(id: '', name: ''),
      reason: json['reason']?.toString() ?? '',
      regionalNote: json['regionalNote']?.toString(),
    );
  }
}

/// One row of the mortality-by-disease breakdown returned by
/// GET /api/v1/mortality-events/summary (sorted by count desc).
class DiseaseBreakdownItem {
  final String diseaseId;
  final String diseaseName;
  final int count;

  DiseaseBreakdownItem({
    required this.diseaseId,
    required this.diseaseName,
    required this.count,
  });

  factory DiseaseBreakdownItem.fromJson(Map<String, dynamic> json) {
    return DiseaseBreakdownItem(
      diseaseId: json['diseaseId']?.toString() ?? '',
      diseaseName: json['diseaseName']?.toString() ?? '',
      count: json['count'] ?? 0,
    );
  }
}

class MortalitySummary {
  final int totalDeaths;
  final String mortalityRate;
  final int initialCount;
  final int currentCount;
  final List<DiseaseBreakdownItem> diseaseBreakdown;

  MortalitySummary({
    required this.totalDeaths,
    required this.mortalityRate,
    required this.initialCount,
    required this.currentCount,
    this.diseaseBreakdown = const [],
  });

  factory MortalitySummary.fromJson(Map<String, dynamic> json) {
    return MortalitySummary(
      totalDeaths: json['totalDeaths'] ?? 0,
      mortalityRate: json['mortalityRate']?.toString() ?? '0.00',
      initialCount: json['initialCount'] ?? 0,
      currentCount: json['currentCount'] ?? 0,
      diseaseBreakdown: (json['diseaseBreakdown'] as List? ?? [])
          .map((e) => DiseaseBreakdownItem.fromJson(e))
          .toList(),
    );
  }
}

class VaccinationScheduleStatus {
  final VaccinationSchedule? schedule;
  final List<VaccinationEvent> completed;
  final List<VaccinationScheduleItem> upcoming;
  final List<VaccinationScheduleItem> overdue;
  final int ageDays;

  VaccinationScheduleStatus({
    this.schedule,
    required this.completed,
    required this.upcoming,
    required this.overdue,
    required this.ageDays,
  });

  factory VaccinationScheduleStatus.fromJson(Map<String, dynamic> json) {
    return VaccinationScheduleStatus(
      schedule: json['schedule'] != null
          ? VaccinationSchedule.fromJson(json['schedule'])
          : null,
      completed: (json['completed'] as List? ?? [])
          .map((e) => VaccinationEvent.fromJson(e))
          .toList(),
      upcoming: (json['upcoming'] as List? ?? [])
          .map((e) => VaccinationScheduleItem.fromJson(e))
          .toList(),
      overdue: (json['overdue'] as List? ?? [])
          .map((e) => VaccinationScheduleItem.fromJson(e))
          .toList(),
      ageDays: json['ageDays'] ?? 0,
    );
  }
}

class FinancialSummary {
  final double totalCost;
  final double totalRevenue;
  final double profit;
  final double profitPerBird;
  final int currentCount;

  FinancialSummary({
    required this.totalCost,
    required this.totalRevenue,
    required this.profit,
    required this.profitPerBird,
    required this.currentCount,
  });

  factory FinancialSummary.fromJson(Map<String, dynamic> json) {
    return FinancialSummary(
      totalCost: (json['totalCost'] ?? 0).toDouble(),
      totalRevenue: (json['totalRevenue'] ?? 0).toDouble(),
      profit: (json['profit'] ?? 0).toDouble(),
      profitPerBird: (json['profitPerBird'] ?? 0).toDouble(),
      currentCount: json['currentCount'] ?? 0,
    );
  }
}

class FlockTaskGenerateResult {
  final int generated;
  final List<FlockTask> tasks;

  FlockTaskGenerateResult({required this.generated, required this.tasks});

  factory FlockTaskGenerateResult.fromJson(Map<String, dynamic> json) {
    return FlockTaskGenerateResult(
      generated: json['generated'] ?? 0,
      tasks: (json['tasks'] as List? ?? [])
          .map((e) => FlockTask.fromJson(e))
          .toList(),
    );
  }
}

class FlockCalendarSummary {
  final BroilerFlock flock;
  final int ageDays;
  final int targetAge;
  final List<CalendarDay> days;

  FlockCalendarSummary(
      {required this.flock,
      required this.ageDays,
      required this.targetAge,
      required this.days});

  factory FlockCalendarSummary.fromJson(Map<String, dynamic> json) {
    return FlockCalendarSummary(
      flock: BroilerFlock.fromJson(json['flock'] as Map<String, dynamic>),
      ageDays: json['ageDays'] ?? 0,
      targetAge: json['targetAge'] ?? 0,
      days: (json['days'] as List? ?? [])
          .map((e) => CalendarDay.fromJson(e))
          .toList(),
    );
  }
}
