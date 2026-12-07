import '../utils/display.dart' as display_utils;

class BroilerFlock {
  final String id;
  final String name;
  final String breedId;
  final String? breedName;
  final String? supplierId;
  final String? supplierName;
  final String? startDate;
  final String? orderDate;
  final String? expectedCollectionStart;
  final String? expectedCollectionEnd;
  final int initialCount;
  final int currentCount;
  final int? totalMortality;
  final double? mortalityRate;
  final double? targetWeight;
  final int? targetAge;
  final int? feedTransitionDay;
  final int? finisherDay;
  final double? chickPriceZmw;
  final double? salePriceZmw;
  final String housingType;
  final String status;
  final int? ageDays;
  final bool? chicksCollected;
  final String? collectionDate;
  final String? chickQualityNotes;
  final String? soldDate;
  final String? vaccinationScheduleId;
  final String? vaccinationScheduleName;
  // Computed financial fields returned by GET /broiler-flocks/:id
  final double? totalCost;
  final double? totalRevenue;
  final double? totalOutstandingPayments;
  final double? actualRevenueCollected;
  final double? actualProfitLessOutstanding;
  final double? actualAverageSalesPrice;
  final double? unrealisedProfit;

  BroilerFlock({
    required this.id,
    required this.name,
    required this.breedId,
    this.breedName,
    this.supplierId,
    this.supplierName,
    this.startDate,
    this.orderDate,
    this.expectedCollectionStart,
    this.expectedCollectionEnd,
    required this.initialCount,
    required this.currentCount,
    this.totalMortality,
    this.mortalityRate,
    this.targetWeight,
    this.targetAge,
    this.feedTransitionDay,
    this.finisherDay,
    this.chickPriceZmw,
    this.salePriceZmw,
    this.housingType = 'whole_house',
    required this.status,
    this.ageDays,
    this.chicksCollected,
    this.collectionDate,
    this.chickQualityNotes,
    this.soldDate,
    this.vaccinationScheduleId,
    this.vaccinationScheduleName,
    this.totalCost,
    this.totalRevenue,
    this.totalOutstandingPayments,
    this.actualRevenueCollected,
    this.actualProfitLessOutstanding,
    this.actualAverageSalesPrice,
    this.unrealisedProfit,
  });

  static double? _d(dynamic v) =>
      v == null ? null : double.tryParse(v.toString());

  factory BroilerFlock.fromJson(Map<String, dynamic> json) {
    return BroilerFlock(
      id: json['id'],
      name: json['name'],
      breedId: json['breedId'] ?? json['breed_id'] ?? '',
      breedName: json['breed']?['name'],
      supplierId: json['supplierId'] ?? json['supplier_id'],
      supplierName: json['supplier']?['name'],
      orderDate: json['orderDate'] ?? json['order_date'],
      startDate: json['startDate'] ?? json['start_date'],
      expectedCollectionStart:
          json['expectedCollectionStart'] ?? json['expected_collection_start'],
      expectedCollectionEnd:
          json['expectedCollectionEnd'] ?? json['expected_collection_end'],
      initialCount: json['initialCount'] ?? json['initial_count'] ?? 0,
      currentCount: json['currentCount'] ?? json['current_count'] ?? 0,
      totalMortality: json['totalMortality'] ?? json['total_mortality'],
      mortalityRate: json['mortalityRate'] != null
          ? double.tryParse(json['mortalityRate'].toString())
          : (json['mortality_rate'] != null
              ? double.tryParse(json['mortality_rate'].toString())
              : null),
      targetWeight: json['targetWeight'] != null
          ? double.tryParse(json['targetWeight'].toString())
          : (json['target_weight'] != null
              ? double.tryParse(json['target_weight'].toString())
              : null),
      targetAge: json['targetAge'] ?? json['target_age'],
      feedTransitionDay:
          json['feedTransitionDay'] ?? json['feed_transition_day'],
      finisherDay: json['finisherDay'] ?? json['finisher_day'],
      chickPriceZmw: json['chickPriceZmw'] != null
          ? double.tryParse(json['chickPriceZmw'].toString())
          : (json['chick_price_zmw'] != null
              ? double.tryParse(json['chick_price_zmw'].toString())
              : null),
      salePriceZmw: json['salePriceZmw'] != null
          ? double.tryParse(json['salePriceZmw'].toString())
          : (json['sale_price_zmw'] != null
              ? double.tryParse(json['sale_price_zmw'].toString())
              : null),
      housingType: json['housingType'] ?? json['housing_type'] ?? 'whole_house',
      status: json['status'] ?? 'active',
      ageDays: json['ageDays'] ?? json['age_days'],
      chicksCollected: json['chicksCollected'] ?? json['chicks_collected'],
      collectionDate: json['collectionDate'] ?? json['collection_date'],
      chickQualityNotes:
          json['chickQualityNotes'] ?? json['chick_quality_notes'],
      soldDate: json['soldDate'] ?? json['sold_date'],
      vaccinationScheduleId:
          json['vaccinationScheduleId'] ?? json['vaccination_schedule_id'],
      vaccinationScheduleName: json['vaccinationSchedule']?['name'],
      totalCost: _d(json['totalCost']),
      totalRevenue: _d(json['totalRevenue']),
      totalOutstandingPayments: _d(json['totalOutstandingPayments']),
      actualRevenueCollected: _d(json['actualRevenueCollected']),
      actualProfitLessOutstanding: _d(json['actualProfitLessOutstanding']),
      actualAverageSalesPrice: _d(json['actualAverageSalesPrice']),
      unrealisedProfit: _d(json['unrealisedProfit']),
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'name': name,
      'breedId': breedId,
      if (startDate != null) 'startDate': startDate!.split('T').first,
      if (orderDate != null) 'orderDate': orderDate!.split('T').first,
      if (expectedCollectionStart != null)
        'expectedCollectionStart': expectedCollectionStart!.split('T').first,
      if (expectedCollectionEnd != null)
        'expectedCollectionEnd': expectedCollectionEnd!.split('T').first,
      'initialCount': initialCount,
      if (supplierId != null) 'supplierId': supplierId,
      if (targetWeight != null) 'targetWeight': targetWeight,
      if (targetAge != null) 'targetAge': targetAge,
      'feedTransitionDay': feedTransitionDay ?? 18,
      'finisherDay': finisherDay ?? 29,
      if (chickPriceZmw != null) 'chickPriceZmw': chickPriceZmw,
      if (housingType.isNotEmpty) 'housingType': housingType,
      // chicksCollected is read-only — collection is a dedicated
      // POST /:id/collect transition (Free-Cycle monetization).
      if (collectionDate != null) 'collectionDate': collectionDate,
      if (chickQualityNotes != null && chickQualityNotes!.isNotEmpty)
        'chickQualityNotes': chickQualityNotes,
      if (vaccinationScheduleId != null)
        'vaccinationScheduleId': vaccinationScheduleId,
    };
  }

  BroilerFlock copyWith({
    String? id,
    String? name,
    String? breedId,
    String? breedName,
    String? supplierId,
    String? supplierName,
    String? startDate,
    String? orderDate,
    String? expectedCollectionStart,
    String? expectedCollectionEnd,
    int? initialCount,
    int? currentCount,
    int? totalMortality,
    double? mortalityRate,
    double? targetWeight,
    int? targetAge,
    int? feedTransitionDay,
    int? finisherDay,
    double? chickPriceZmw,
    double? salePriceZmw,
    String? housingType,
    String? status,
    int? ageDays,
    bool? chicksCollected,
    String? collectionDate,
    String? chickQualityNotes,
    String? soldDate,
    String? vaccinationScheduleId,
    String? vaccinationScheduleName,
    double? totalCost,
    double? totalRevenue,
    double? totalOutstandingPayments,
    double? actualRevenueCollected,
    double? actualProfitLessOutstanding,
    double? actualAverageSalesPrice,
    double? unrealisedProfit,
  }) {
    return BroilerFlock(
      id: id ?? this.id,
      name: name ?? this.name,
      breedId: breedId ?? this.breedId,
      breedName: breedName ?? this.breedName,
      supplierId: supplierId ?? this.supplierId,
      supplierName: supplierName ?? this.supplierName,
      startDate: startDate ?? this.startDate,
      orderDate: orderDate ?? this.orderDate,
      expectedCollectionStart:
          expectedCollectionStart ?? this.expectedCollectionStart,
      expectedCollectionEnd:
          expectedCollectionEnd ?? this.expectedCollectionEnd,
      initialCount: initialCount ?? this.initialCount,
      currentCount: currentCount ?? this.currentCount,
      totalMortality: totalMortality ?? this.totalMortality,
      mortalityRate: mortalityRate ?? this.mortalityRate,
      targetWeight: targetWeight ?? this.targetWeight,
      targetAge: targetAge ?? this.targetAge,
      feedTransitionDay: feedTransitionDay ?? this.feedTransitionDay,
      finisherDay: finisherDay ?? this.finisherDay,
      chickPriceZmw: chickPriceZmw ?? this.chickPriceZmw,
      salePriceZmw: salePriceZmw ?? this.salePriceZmw,
      housingType: housingType ?? this.housingType,
      status: status ?? this.status,
      ageDays: ageDays ?? this.ageDays,
      chicksCollected: chicksCollected ?? this.chicksCollected,
      collectionDate: collectionDate ?? this.collectionDate,
      chickQualityNotes: chickQualityNotes ?? this.chickQualityNotes,
      soldDate: soldDate ?? this.soldDate,
      vaccinationScheduleId:
          vaccinationScheduleId ?? this.vaccinationScheduleId,
      vaccinationScheduleName:
          vaccinationScheduleName ?? this.vaccinationScheduleName,
      totalCost: totalCost ?? this.totalCost,
      totalRevenue: totalRevenue ?? this.totalRevenue,
      totalOutstandingPayments:
          totalOutstandingPayments ?? this.totalOutstandingPayments,
      actualRevenueCollected:
          actualRevenueCollected ?? this.actualRevenueCollected,
      actualProfitLessOutstanding:
          actualProfitLessOutstanding ?? this.actualProfitLessOutstanding,
      actualAverageSalesPrice:
          actualAverageSalesPrice ?? this.actualAverageSalesPrice,
      unrealisedProfit: unrealisedProfit ?? this.unrealisedProfit,
    );
  }

  /// The date when the flock reaches [targetAge] (default 42) days of age.
  /// Returns null if chicks haven't been collected yet (no startDate).
  DateTime? get harvestDate {
    if (startDate == null) return null;
    final target = targetAge ?? 42;
    return DateTime.parse(startDate!).add(Duration(days: target));
  }

  /// Days remaining until harvest. Returns null if no startDate.
  /// <= 0 means the flock is due/overdue for harvest.
  int? get daysToHarvest {
    if (startDate == null) return null;
    final target = targetAge ?? 42;
    return target - (ageDays ?? 0);
  }

  /// Formatted harvest date string (yyyy-MM-dd), or null if pending.
  String? get harvestDateStr {
    final d = harvestDate;
    if (d == null) return null;
    return '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
  }
}

class VaccinationSchedule {
  final String id;
  final String name;
  final bool isDefault;
  final String description;
  final List<VaccinationScheduleItem> items;

  VaccinationSchedule({
    required this.id,
    required this.name,
    required this.isDefault,
    required this.description,
    required this.items,
  });

  factory VaccinationSchedule.fromJson(Map<String, dynamic> json) {
    return VaccinationSchedule(
      id: json['id'],
      name: json['name'],
      isDefault: json['isDefault'] ?? false,
      description: json['description'] ?? '',
      items: (json['items'] as List?)
              ?.map((e) => VaccinationScheduleItem.fromJson(e))
              .toList() ??
          [],
    );
  }
}

class VaccineMixVolume {
  final double minLitres;
  final double maxLitres;
  final double fieldRuleLitres;

  VaccineMixVolume({
    required this.minLitres,
    required this.maxLitres,
    required this.fieldRuleLitres,
  });

  factory VaccineMixVolume.fromJson(Map<String, dynamic> json) {
    double d(dynamic v) => double.tryParse(v?.toString() ?? '') ?? 0;
    return VaccineMixVolume(
      minLitres: d(json['minLitres']),
      maxLitres: d(json['maxLitres']),
      fieldRuleLitres: d(json['fieldRuleLitres']),
    );
  }
}

class DailyWaterRequirement {
  final double minLitres;
  final double maxLitres;
  final double perBirdMinLitres;
  final double perBirdMaxLitres;
  final double ambientTempC;

  DailyWaterRequirement({
    required this.minLitres,
    required this.maxLitres,
    required this.perBirdMinLitres,
    required this.perBirdMaxLitres,
    required this.ambientTempC,
  });

  factory DailyWaterRequirement.fromJson(Map<String, dynamic> json) {
    double d(dynamic v) => double.tryParse(v?.toString() ?? '') ?? 0;
    return DailyWaterRequirement(
      minLitres: d(json['minLitres']),
      maxLitres: d(json['maxLitres']),
      perBirdMinLitres: d(json['perBirdMinLitres']),
      perBirdMaxLitres: d(json['perBirdMaxLitres']),
      ambientTempC: d(json['ambientTempC']),
    );
  }
}

class VaccinationScheduleItem {
  final String id;
  final String vaccineName;
  final String vaccineType;
  final int ageDays;
  final int displayDay;
  final String adminMethod;
  final bool isWaterRoute;
  final VaccineMixVolume? vaccineWater;
  final String? notes;
  final String? diseaseName;

  VaccinationScheduleItem({
    required this.id,
    required this.vaccineName,
    required this.vaccineType,
    required this.ageDays,
    int? displayDay,
    required this.adminMethod,
    this.isWaterRoute = false,
    this.vaccineWater,
    this.notes,
    this.diseaseName,
  }) : displayDay = displayDay ?? display_utils.displayDay(ageDays);

  factory VaccinationScheduleItem.fromJson(Map<String, dynamic> json) {
    final age = json['ageDays'] ?? json['age_days'] ?? 0;
    return VaccinationScheduleItem(
      id: json['id'] ?? '',
      vaccineName: json['vaccineName'] ?? json['vaccine_name'] ?? '',
      vaccineType: json['vaccineType'] ?? json['vaccine_type'] ?? '',
      ageDays: age,
      displayDay: json['displayDay'] ?? (age is int ? display_utils.displayDay(age) : null),
      adminMethod: json['adminMethod'] ?? json['admin_method'] ?? '',
      isWaterRoute: json['isWaterRoute'] ?? false,
      vaccineWater: json['vaccineWater'] != null
          ? VaccineMixVolume.fromJson(json['vaccineWater'])
          : null,
      notes: json['notes'],
      diseaseName: _diseaseName(json),
    );
  }

  /// Phase F: schedule items may link to a disease via `diseaseId` +
  /// embedded `disease: {id, name}`.
  static String? _diseaseName(Map<String, dynamic> json) {
    final disease = json['disease'];
    if (disease is Map && disease['name'] != null) {
      return disease['name'].toString();
    }
    return (json['diseaseName'] ?? json['disease_name'])?.toString();
  }
}

class DiseaseSource {
  final String title;
  final String url;
  final String publisher;
  final String type;

  DiseaseSource({
    required this.title,
    required this.url,
    required this.publisher,
    required this.type,
  });

  factory DiseaseSource.fromJson(Map<String, dynamic> json) {
    return DiseaseSource(
      title: json['title'] ?? '',
      url: json['url'] ?? '',
      publisher: json['publisher'] ?? '',
      type: json['type'] ?? '',
    );
  }
}

class Disease {
  final String id;
  final String name;
  final String category;
  final String incubation;
  final String mortalityRate;
  final String symptoms;
  final String prevention;
  final String treatment;
  final String supportiveTreatments;
  final String imageUrl;
  final String videoUrl;
  final String videoProvider;
  final List<DiseaseSource> sources;
  final Map<String, String> regionalNotes;
  final Map<String, String> evidence;

  Disease({
    required this.id,
    required this.name,
    required this.category,
    required this.incubation,
    required this.mortalityRate,
    required this.symptoms,
    required this.prevention,
    required this.treatment,
    required this.supportiveTreatments,
    required this.imageUrl,
    required this.videoUrl,
    required this.videoProvider,
    required this.sources,
    required this.regionalNotes,
    required this.evidence,
  });

  factory Disease.fromJson(Map<String, dynamic> json) {
    Map<String, String> stringMap(dynamic v) =>
        v is Map
            ? v.map((k, val) => MapEntry('$k', '$val'))
            : <String, String>{};

    return Disease(
      id: json['id'] ?? '',
      name: json['name'] ?? '',
      category: json['category'] ?? '',
      incubation: json['incubation'] ?? '',
      mortalityRate: json['mortalityRate'] ?? json['mortality_rate'] ?? '',
      symptoms: json['symptoms'] ?? '',
      prevention: json['prevention'] ?? '',
      treatment: json['treatment'] ?? '',
      supportiveTreatments: json['supportiveTreatments'] ??
          json['supportive_treatments'] ??
          // Deprecated API alias for pre-rename clients — remove once
          // the mobile min-version ships.
          json['organicTreatments'] ??
          json['organic_treatments'] ??
          '',
      imageUrl: json['imageUrl'] ?? json['image_url'] ?? '',
      videoUrl: json['videoUrl'] ?? json['video_url'] ?? '',
      videoProvider: json['videoProvider'] ?? json['video_provider'] ?? '',
      sources: json['sources'] is List
          ? (json['sources'] as List)
              .whereType<Map<String, dynamic>>()
              .map(DiseaseSource.fromJson)
              .toList()
          : <DiseaseSource>[],
      regionalNotes: stringMap(json['regionalNotes'] ?? json['regional_notes']),
      evidence: stringMap(json['evidence']),
    );
  }

  /// Best available regional note: explicit override → org country → general.
  String getRegionalNote(String? orgCountry, [String? override]) {
    final key = override ?? orgCountry?.toUpperCase();
    if (key != null && regionalNotes.containsKey(key)) return regionalNotes[key]!;
    if (regionalNotes.containsKey('general')) return regionalNotes['general']!;
    if (regionalNotes.isNotEmpty) return regionalNotes.values.first;
    return '';
  }

  String? evidenceBadge(String section) => evidence[section];
}

class LightingTemperatureSchedule {
  final String id;
  final String name;
  final String description;
  final String housingType;
  final bool isDefault;
  final List<LightingTemperatureScheduleItem> items;

  LightingTemperatureSchedule({
    required this.id,
    required this.name,
    required this.description,
    required this.housingType,
    required this.isDefault,
    required this.items,
  });

  factory LightingTemperatureSchedule.fromJson(Map<String, dynamic> json) {
    return LightingTemperatureSchedule(
      id: json['id'] ?? '',
      name: json['name'] ?? '',
      description: json['description'] ?? '',
      housingType: json['housingType'] ?? json['housing_type'] ?? 'whole_house',
      isDefault: json['isDefault'] ?? json['is_default'] ?? false,
      items: (json['items'] as List?)
              ?.map((e) => LightingTemperatureScheduleItem.fromJson(e))
              .toList() ??
          [],
    );
  }
}

class LightingTemperatureScheduleItem {
  final String id;
  final String scheduleId;
  final int ageDays;
  final double? lightHours;
  final double? darkHours;
  final int? lightIntensityLux;
  final int? darkIntensityLux;
  final double? targetTempC;
  final double? targetTempMinC;
  final double? targetTempMaxC;
  final int? targetRhMinPct;
  final int? targetRhMaxPct;
  final String? notes;

  LightingTemperatureScheduleItem({
    required this.id,
    required this.scheduleId,
    required this.ageDays,
    this.lightHours,
    this.darkHours,
    this.lightIntensityLux,
    this.darkIntensityLux,
    this.targetTempC,
    this.targetTempMinC,
    this.targetTempMaxC,
    this.targetRhMinPct,
    this.targetRhMaxPct,
    this.notes,
  });

  factory LightingTemperatureScheduleItem.fromJson(Map<String, dynamic> json) {
    return LightingTemperatureScheduleItem(
      id: json['id'] ?? '',
      scheduleId: json['scheduleId'] ?? json['schedule_id'] ?? '',
      ageDays: json['ageDays'] ?? json['age_days'] ?? 0,
      lightHours: json['lightHours'] != null
          ? double.tryParse(json['lightHours'].toString())
          : null,
      darkHours: json['darkHours'] != null
          ? double.tryParse(json['darkHours'].toString())
          : null,
      lightIntensityLux:
          json['lightIntensityLux'] ?? json['light_intensity_lux'],
      darkIntensityLux: json['darkIntensityLux'] ?? json['dark_intensity_lux'],
      targetTempC: json['targetTempC'] != null
          ? double.tryParse(json['targetTempC'].toString())
          : null,
      targetTempMinC: json['targetTempMinC'] != null
          ? double.tryParse(json['targetTempMinC'].toString())
          : null,
      targetTempMaxC: json['targetTempMaxC'] != null
          ? double.tryParse(json['targetTempMaxC'].toString())
          : null,
      targetRhMinPct: json['targetRhMinPct'] ?? json['target_rh_min_pct'],
      targetRhMaxPct: json['targetRhMaxPct'] ?? json['target_rh_max_pct'],
      notes: json['notes'],
    );
  }
}

class CalendarDay {
  final int day;
  final int displayDay;
  final String date;
  final int? birdsAlive;
  final DailyWaterRequirement? water;
  final String feedPhase;
  final List<VaccinationScheduleItem> vaccines;
  final LightingTemperatureScheduleItem? lightingTemperature;
  final List<String> managementTasks;
  final String healthSupport;

  CalendarDay({
    required this.day,
    int? displayDay,
    required this.date,
    this.birdsAlive,
    this.water,
    required this.feedPhase,
    required this.vaccines,
    this.lightingTemperature,
    required this.managementTasks,
    required this.healthSupport,
  }) : displayDay = displayDay ?? display_utils.displayDay(day);

  factory CalendarDay.fromJson(Map<String, dynamic> json) {
    return CalendarDay(
      day: json['day'] ?? 0,
      displayDay: json['displayDay'],
      birdsAlive: json['birdsAlive'],
      water: json['water'] != null
          ? DailyWaterRequirement.fromJson(json['water'])
          : null,
      date: json['date'] ?? '',
      feedPhase: json['feedPhase'] ?? json['feed_phase'] ?? '',
      vaccines: (json['vaccines'] as List?)
              ?.map((e) => VaccinationScheduleItem.fromJson(e))
              .toList() ??
          [],
      lightingTemperature: json['lightingTemperature'] != null
          ? LightingTemperatureScheduleItem.fromJson(
              json['lightingTemperature'])
          : null,
      managementTasks: List<String>.from(
          json['managementTasks'] ?? json['management_tasks'] ?? []),
      healthSupport: json['healthSupport'] ?? json['health_support'] ?? '',
    );
  }
}
