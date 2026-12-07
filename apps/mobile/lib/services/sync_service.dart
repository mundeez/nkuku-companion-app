import 'dart:async';
import 'dart:convert';
import 'dart:developer';
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'api_service.dart';
import 'connectivity_service.dart';
import 'offline_repository.dart';

/// Processes the sync queue when connectivity is restored.
///
/// Pending mutations (create/update/delete) are replayed in order.
/// Failed entries are retried up to 5 times before being auto-skipped.
/// 4xx validation errors are skipped immediately since they will never
/// succeed on retry. Skipped items can be cleared by the user.
///
/// Uses the Drift/SQLite sync queue (via OfflineRepository) for persistence.
///
/// Also runs a periodic background sync every 5 minutes while the app is
/// foregrounded, and on app resume / connectivity restoration.
class SyncService {
  static final SyncService _instance = SyncService._();
  static SyncService get instance => _instance;
  SyncService._();

  bool _initialized = false;
  bool _syncing = false;
  int _pendingCount = 0;
  int _skippedCount = 0;
  DateTime? _lastSyncAt;
  Timer? _periodicTimer;
  static const _syncInterval = Duration(minutes: 5);

  /// Live flag for UI (sync status banner) — true while a sync cycle runs.
  final ValueNotifier<bool> syncInProgress = ValueNotifier<bool>(false);

  /// The last time a sync cycle completed (null if never synced).
  DateTime? get lastSyncAt => _lastSyncAt;
  /// Whether a sync cycle is currently running.
  bool get isSyncing => _syncing;

  void init() {
    _initialized = true;
    ConnectivityService.instance.addListener(_onConnectivityChanged);
    // Try syncing on startup in case we have pending items.
    _trySync();
    // Start periodic foreground sync (every 5 minutes).
    _periodicTimer?.cancel();
    _periodicTimer = Timer.periodic(_syncInterval, (_) => _trySync());
  }

  /// Called when the app resumes (becomes foregrounded).
  void onAppResume() {
    _trySync();
  }

  void _onConnectivityChanged() {
    if (ConnectivityService.instance.isOnline) {
      _trySync();
    }
  }

  /// Attempts to process all pending sync queue entries.
  Future<void> _trySync() async {
    if (!_initialized || !ConnectivityService.instance.isOnline) return;
    if (_syncing) return; // prevent concurrent sync runs
    _syncing = true;
    syncInProgress.value = true;

    try {
      // Temp-ID → server-ID map accumulated from earlier create replays in
      // this and previous sync cycles (persisted in Drift).
      final idMappings = await OfflineRepository.instance.getIdMappings();
      await OfflineRepository.instance.refreshPendingSyncCount();
      final pending = await OfflineRepository.instance.getPendingSyncs();
      if (pending.isEmpty) {
        _pendingCount = 0;
        _lastSyncAt = DateTime.now();
        return;
      }

      _pendingCount = pending.length;
      log('Sync: processing ${pending.length} pending items', name: 'SyncService');

      for (final entry in pending) {
        if (entry.status != 'pending') {
          _skippedCount++;
          continue;
        }

        try {
          await _processEntry(entry, idMappings);
          await OfflineRepository.instance.markSyncDone(entry.id);
          _pendingCount--;
          log('Sync: completed ${entry.entityType}/${entry.operation}',
              name: 'SyncService');
        } catch (e) {
          log('Sync: failed ${entry.entityType}/${entry.operation}: $e',
              name: 'SyncService');

          // 4xx errors are validation failures — skip immediately
          if (e is _ApiException && e.statusCode >= 400 && e.statusCode < 500) {
            await OfflineRepository.instance.markSyncFailed(
                entry.id, 'Validation error: ${e.message}');
            _skippedCount++;
            log('Sync: skipped ${entry.entityType}/${entry.operation} '
                '(4xx validation error)', name: 'SyncService');
            continue;
          }

          // Increment retry count; auto-skips after 5 retries.
          await OfflineRepository.instance.markSyncFailed(entry.id, e.toString());

          // Stop processing on network errors.
          if (e is DioException && _isNetworkError(e)) {
            ConnectivityService.instance.markOffline();
            break;
          }
        }
      }

      // Clean up completed entries
      await OfflineRepository.instance.clearDoneSyncs();
      _lastSyncAt = DateTime.now();
    } finally {
      _syncing = false;
      syncInProgress.value = false;
      await OfflineRepository.instance.refreshPendingSyncCount();
    }
  }

  /// Recursively rewrites any string value that matches a known temp ID
  /// (e.g. a `pending_*` flock id or a client UUID whose server id differed)
  /// to the mapped server id. Applied to sync payloads before replay so
  /// child records created offline against a not-yet-synced parent resolve
  /// correctly.
  dynamic _remapIds(dynamic value, Map<String, String> idMappings) {
    if (value is String) return idMappings[value] ?? value;
    if (value is Map) {
      return value.map((k, v) => MapEntry(k.toString(), _remapIds(v, idMappings)));
    }
    if (value is List) {
      return value.map((e) => _remapIds(e, idMappings)).toList();
    }
    return value;
  }

  /// POSTs a queued create and, when the server returns an id different
  /// from the client/temp id we sent, persists a tempId→serverId mapping so
  /// later queue entries (updates/deletes/children referencing the temp id)
  /// are rewritten before replay.
  Future<void> _createRecord(
    Dio dio,
    String url,
    Map<String, dynamic> payload,
    String? tempKey,
    Map<String, String> idMappings,
  ) async {
    final res = await dio.post(url, data: payload);
    _assertOk(res);
    final serverId = res.data is Map ? res.data['id'] : null;
    if (serverId is String && tempKey != null && serverId != tempKey) {
      await OfflineRepository.instance.putIdMapping(tempKey, serverId);
      idMappings[tempKey] = serverId;
      log('Sync: mapped temp id $tempKey → server id $serverId',
          name: 'SyncService');
    }
  }

  Future<void> _processEntry(dynamic entry, Map<String, String> idMappings) async {
    final entityType = entry.entityType as String;
    final operation = entry.operation as String;
    final rawPayload = jsonDecode(entry.payload as String);
    // The temp key is the client-supplied id captured BEFORE remapping —
    // for creates it is the entityId (or payload['id'] for legacy rows).
    final tempKey = (entry.entityId as String?) ??
        (rawPayload is Map ? rawPayload['id'] as String? : null);
    var entityId = entry.entityId as String?;
    final payload = (_remapIds(rawPayload, idMappings) as Map)
        .cast<String, dynamic>();
    if (entityId != null) entityId = idMappings[entityId] ?? entityId;
    final dio = ApiService.dio;

    switch (entityType) {
      case 'flock':
        switch (operation) {
          case 'create':
            await _createRecord(dio, '/api/v1/broiler-flocks', payload, tempKey, idMappings);
            break;
          case 'update':
            final res = await dio.patch('/api/v1/broiler-flocks/$entityId', data: payload);
            _assertOk(res);
            break;
          case 'delete':
            final res = await dio.delete('/api/v1/broiler-flocks/$entityId');
            _assertOk(res);
            break;
        }
        break;

      case 'growth_record':
        if (operation == 'create') {
          await _createRecord(dio, '/api/v1/growth-records', payload, tempKey, idMappings);
        } else if (operation == 'update') {
          final res = await dio.patch('/api/v1/growth-records/$entityId', data: payload);
          _assertOk(res);
        } else if (operation == 'delete') {
          final res = await dio.delete('/api/v1/growth-records/$entityId');
          _assertOk(res);
        }
        break;

      case 'feed_record':
        if (operation == 'create') {
          await _createRecord(dio, '/api/v1/feed-records', payload, tempKey, idMappings);
        } else if (operation == 'update') {
          final res = await dio.patch('/api/v1/feed-records/$entityId', data: payload);
          _assertOk(res);
        } else if (operation == 'delete') {
          final res = await dio.delete('/api/v1/feed-records/$entityId');
          _assertOk(res);
        }
        break;

      case 'water_record':
        if (operation == 'create') {
          await _createRecord(dio, '/api/v1/water-records', payload, tempKey, idMappings);
        } else if (operation == 'update') {
          final res = await dio.patch('/api/v1/water-records/$entityId', data: payload);
          _assertOk(res);
        } else if (operation == 'delete') {
          final res = await dio.delete('/api/v1/water-records/$entityId');
          _assertOk(res);
        }
        break;

      case 'mortality_event':
        if (operation == 'create') {
          await _createRecord(dio, '/api/v1/mortality-events', payload, tempKey, idMappings);
        } else if (operation == 'update') {
          final res = await dio.patch('/api/v1/mortality-events/$entityId', data: payload);
          _assertOk(res);
        } else if (operation == 'delete') {
          final res = await dio.delete('/api/v1/mortality-events/$entityId');
          _assertOk(res);
        }
        break;

      case 'vaccination_event':
        if (operation == 'create') {
          await _createRecord(dio, '/api/v1/vaccination-events', payload, tempKey, idMappings);
        } else if (operation == 'update') {
          final res = await dio.patch('/api/v1/vaccination-events/$entityId', data: payload);
          _assertOk(res);
        } else if (operation == 'delete') {
          final res = await dio.delete('/api/v1/vaccination-events/$entityId');
          _assertOk(res);
        }
        break;

      case 'financial_record':
        if (operation == 'create') {
          await _createRecord(dio, '/api/v1/financial-records', payload, tempKey, idMappings);
        } else if (operation == 'update') {
          final res = await dio.patch('/api/v1/financial-records/$entityId', data: payload);
          _assertOk(res);
        } else if (operation == 'delete') {
          final res = await dio.delete('/api/v1/financial-records/$entityId');
          _assertOk(res);
        }
        break;

      case 'sale_record':
        if (operation == 'create') {
          await _createRecord(dio, '/api/v1/sale-records', payload, tempKey, idMappings);
        } else if (operation == 'update') {
          final res = await dio.patch('/api/v1/sale-records/$entityId', data: payload);
          _assertOk(res);
        } else if (operation == 'delete') {
          final res = await dio.delete('/api/v1/sale-records/$entityId');
          _assertOk(res);
        }
        break;

      case 'feed_purchase':
        if (operation == 'create') {
          await _createRecord(dio, '/api/v1/feed-purchases', payload, tempKey, idMappings);
        } else if (operation == 'update') {
          final res = await dio.patch('/api/v1/feed-purchases/$entityId', data: payload);
          _assertOk(res);
        } else if (operation == 'delete') {
          final res = await dio.delete('/api/v1/feed-purchases/$entityId');
          _assertOk(res);
        }
        break;

      case 'medication_record':
        if (operation == 'create') {
          await _createRecord(dio, '/api/v1/medication-records', payload, tempKey, idMappings);
        } else if (operation == 'update') {
          final res = await dio.patch('/api/v1/medication-records/$entityId', data: payload);
          _assertOk(res);
        } else if (operation == 'delete') {
          final res = await dio.delete('/api/v1/medication-records/$entityId');
          _assertOk(res);
        }
        break;

      case 'environmental_record':
        if (operation == 'create') {
          await _createRecord(dio, '/api/v1/environmental-records', payload, tempKey, idMappings);
        } else if (operation == 'update') {
          final res = await dio.patch('/api/v1/environmental-records/$entityId', data: payload);
          _assertOk(res);
        } else if (operation == 'delete') {
          final res = await dio.delete('/api/v1/environmental-records/$entityId');
          _assertOk(res);
        }
        break;

      case 'flock_task':
        if (operation == 'create') {
          await _createRecord(dio, '/api/v1/flock-tasks', payload, tempKey, idMappings);
        } else if (operation == 'delete') {
          final res = await dio.delete('/api/v1/flock-tasks/$entityId');
          _assertOk(res);
        }
        break;

      default:
        log('Sync: unknown entityType $entityType', name: 'SyncService');
    }
  }

  void _assertOk(Response res) {
    // The API returns some errors (e.g. NOT_FOUND) as HTTP 200 with a JSON
    // body like {"error": "NOT_FOUND"} — treat a truthy `error` field as a
    // failure so the entry goes through the normal failure/retry path.
    // Falsy values (null, false, '', 0) are legitimate success bodies.
    final statusOk = res.statusCode != null && res.statusCode! < 400;
    final bodyError = res.data is Map ? res.data['error'] : null;
    final hasErrorBody = bodyError != null &&
        bodyError != false &&
        bodyError != '' &&
        bodyError != 0;
    if (!statusOk || hasErrorBody) {
      throw _ApiException(
        res.statusCode ?? 0,
        'API error ${res.statusCode}: ${res.data}',
      );
    }
  }

  bool _isNetworkError(DioException e) {
    return e.type == DioExceptionType.connectionTimeout ||
        e.type == DioExceptionType.sendTimeout ||
        e.type == DioExceptionType.receiveTimeout ||
        e.type == DioExceptionType.connectionError;
  }

  /// Returns the number of pending sync items.
  int get pendingCount => _pendingCount;

  /// Returns the number of skipped sync items (validation failures / max retries).
  int get skippedCount => _skippedCount;

  /// Manually trigger a sync attempt (e.g. from a UI button).
  Future<void> syncNow() async {
    await _trySync();
  }

  /// Resets a single failed/skipped queue entry back to 'pending' and
  /// immediately attempts a sync (per-item Retry on the Sync Issues screen).
  Future<void> retrySyncItem(int id) async {
    await OfflineRepository.instance.markSyncPending(id);
    await _trySync();
  }

  /// Resets ALL failed/skipped queue entries back to 'pending' and
  /// immediately attempts a sync ("Retry all" on the Sync Issues screen).
  Future<void> retryFailed() async {
    await OfflineRepository.instance.retryFailedSyncs();
    await _trySync();
  }

  /// Clear skipped items from the queue. 'failed' entries are kept —
  /// they remain retryable via retryFailed()/retrySyncItem().
  Future<void> clearSkipped() async {
    await OfflineRepository.instance.clearSkippedSyncs();
    _skippedCount = 0;
  }

  void dispose() {
    _periodicTimer?.cancel();
    _periodicTimer = null;
    ConnectivityService.instance.removeListener(_onConnectivityChanged);
  }
}

/// Custom exception carrying the HTTP status code for retry/skip logic.
class _ApiException implements Exception {
  final int statusCode;
  final String message;
  _ApiException(this.statusCode, this.message);
  @override
  String toString() => message;
}
