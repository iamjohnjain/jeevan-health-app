import Foundation
import HealthKit
import Observation

// MARK: - TypeFetchResult

/// Metadata about one HealthKit type after a fetch attempt. Contains no HealthKit types
/// so it can be safely passed to SyncEngine without importing HealthKit there.
struct TypeFetchResult {
    let typeId: String
    let displayName: String
    let recordCount: Int
    let hasError: Bool
    let errorDescription: String?
    /// ISO date ("yyyy-MM-dd") of the most recent sample retrieved, or nil if none
    let latestDate: String?
}

// MARK: - HealthKitManager

@MainActor
@Observable
final class HealthKitManager {

    // MARK: - State

    /// True only on a real iPhone — always false on Simulator
    let isAvailable: Bool = HKHealthStore.isHealthDataAvailable()

    /// True after the user has tapped "Connect Apple Health" at least once.
    /// Stored in UserDefaults so it persists across launches.
    var hasRequestedAuth: Bool = UserDefaults.standard.bool(forKey: "healthKitAuthRequested")

    var isRequestingAuth = false
    var authError: String?

    // MARK: - Private

    private let store = HKHealthStore()

    /// Central descriptor list — single source of truth for which types we sync,
    /// their Shakthi typeId strings, and their display names.
    private static let typeDescriptors: [(hkType: HKSampleType, typeId: String, displayName: String)] = [
        (HKQuantityType(.bodyMass),                 "weight",            "Weight"),
        (HKQuantityType(.bodyFatPercentage),        "bodyFatPct",        "Body Fat %"),
        (HKQuantityType(.leanBodyMass),             "leanBodyMass",      "Lean Body Mass"),
        (HKQuantityType(.stepCount),                "steps",             "Steps"),
        (HKQuantityType(.activeEnergyBurned),       "activeCalories",    "Active Calories"),
        (HKQuantityType(.restingHeartRate),         "restingHeartRate",  "Resting Heart Rate"),
        (HKQuantityType(.heartRateVariabilitySDNN), "hrv",               "HRV"),
        (HKQuantityType(.oxygenSaturation),         "spO2",              "Blood Oxygen (SpO2)"),
        (HKQuantityType(.respiratoryRate),          "respiratoryRate",   "Respiratory Rate"),
        (HKCategoryType(.sleepAnalysis),            "sleepHours",        "Sleep"),
    ]

    /// Read only for workouts: the workouts themselves, plus the heart-rate
    /// and distance types their per-workout statistics come from.
    private static let workoutReadTypes: [HKObjectType] = [
        HKObjectType.workoutType(),
        HKQuantityType(.heartRate),
        HKQuantityType(.distanceWalkingRunning),
        HKQuantityType(.distanceCycling),
        HKQuantityType(.distanceSwimming),
    ]

    // Types we will READ (derived from typeDescriptors — always in sync)
    private var typesToRead: Set<HKObjectType> {
        var result = Set<HKObjectType>()
        for desc in Self.typeDescriptors { result.insert(desc.hkType) }
        for t in Self.workoutReadTypes { result.insert(t) }
        return result
    }

    /// Bumped whenever new read types are added. A user who connected Apple
    /// Health before that is asked once (only for the new types — HealthKit
    /// skips types they already answered) instead of never seeing them.
    static let authVersion = 2
    var needsAuthUpgrade: Bool {
        hasRequestedAuth && UserDefaults.standard.integer(forKey: "healthKitAuthVersion") < Self.authVersion
    }
    private func markAuthCurrent() {
        UserDefaults.standard.set(Self.authVersion, forKey: "healthKitAuthVersion")
    }

    // Read-only in v1 — no write/share request. Previously this requested
    // write authorization for bodyMass/bodyFatPercentage/workouts "for
    // future use," paired with an NSHealthUpdateUsageDescription that said
    // the same thing — Apple review guidance disfavors asking for a
    // permission the app doesn't actually use yet. When write support
    // ships, add both the usage-description key back and a real
    // typesToShare set at the same time, not ahead of it.
    private var typesToShare: Set<HKSampleType> { [] }

    private let dayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = .current
        return f
    }()

    // MARK: - Permission request
    // Called when the user explicitly taps "Connect Apple Health". Never called on app launch.

    func requestAuthorization() async {
        guard isAvailable else {
            authError = "Apple Health is not available on this device. Use a real iPhone."
            return
        }
        isRequestingAuth = true
        authError = nil
        do {
            try await store.requestAuthorization(toShare: typesToShare, read: typesToRead)
            UserDefaults.standard.set(true, forKey: "healthKitAuthRequested")
            hasRequestedAuth = true
            markAuthCurrent()
        } catch {
            authError = error.localizedDescription
        }
        isRequestingAuth = false
    }

    /// Re-requests authorization for any types the user hasn't been asked about yet.
    /// HealthKit only shows the permission sheet for types still in `.notDetermined` state;
    /// already-decided types (approved or denied) are silently skipped.
    func requestMissingAuthorizations() async {
        guard isAvailable else { return }
        isRequestingAuth = true
        authError = nil
        do {
            try await store.requestAuthorization(toShare: typesToShare, read: typesToRead)
            UserDefaults.standard.set(true, forKey: "healthKitAuthRequested")
            hasRequestedAuth = true
            markAuthCurrent()
        } catch {
            authError = error.localizedDescription
        }
        isRequestingAuth = false
    }

    // MARK: - Data queries

    /// Fetches all supported types since `startDate`, maps them to HealthMetric records,
    /// and returns per-type fetch metadata alongside the mapped metrics. `startDate` of
    /// `nil` means no lower bound — pull everything Apple Health has stored.
    ///
    /// Never throws — each type is wrapped in its own do-catch so one unauthorized type
    /// never blocks the others.
    func fetchSamplesWithStatus(since startDate: Date?) async -> (metrics: [HealthMetric], typeResults: [TypeFetchResult]) {
        let end = Date()

        let sincePredicate = HKQuery.predicateForSamples(
            withStart: startDate,
            end: end,
            options: .strictStartDate
        )
        // Composition types use at least a 90-day lookback so RENPHO measurements from
        // past days are always included in the sync batch regardless of lastSuccessfulSync —
        // but never narrower than the overall window, so a first-ever sync (startDate nil)
        // still pulls full history instead of being clipped to the last 90 days.
        let ninetyDaysAgo = Calendar.current.date(byAdding: .day, value: -90, to: end) ?? end
        let compositionStart: Date? = startDate.map { min($0, ninetyDaysAgo) }
        let compositionPredicate = HKQuery.predicateForSamples(
            withStart: compositionStart,
            end: end,
            options: .strictStartDate
        )
        let compositionTypeIds: Set<String> = ["weight", "bodyFatPct", "leanBodyMass"]

        // Sleep uses at least a 7-day lookback to avoid missing sessions whose startDate
        // falls just before lastSuccessfulSync (e.g. sleep starting at 11 PM, synced at
        // 10 PM) — same "never narrower than the overall window" rule as composition above.
        let sevenDaysAgo = Calendar.current.date(byAdding: .day, value: -7, to: end) ?? end
        let sleepStart: Date? = startDate.map { min($0, sevenDaysAgo) }
        let sleepPredicate = HKQuery.predicateForSamples(
            withStart: sleepStart,
            end: end,
            options: .strictStartDate
        )
        let sleepTypeIds: Set<String> = ["sleepHours"]

        // Steps and active calories are summed per calendar day (sumPerDay below),
        // and that sum only covers whatever samples THIS query happened to return —
        // it doesn't add to a previously-stored total. With a bare `since` lower
        // bound, every sync after the first one on a given day only fetches the
        // samples recorded since the last sync (a few minutes' worth), summed that
        // partial slice, and overwrote the day's real total with it — so the
        // stored step count kept getting smaller/staler instead of growing toward
        // the real daily total, exactly contradicting the actual Health app. At
        // least a 2-day lookback (today + yesterday, to cover timezone boundaries)
        // guarantees every sync re-sums the FULL day's worth of samples, same
        // "never narrower than the overall window" rule as composition/sleep above.
        let twoDaysAgo = Calendar.current.date(byAdding: .day, value: -2, to: end) ?? end
        let cumulativeStart: Date? = startDate.map { min($0, twoDaysAgo) }
        let cumulativePredicate = HKQuery.predicateForSamples(
            withStart: cumulativeStart,
            end: end,
            options: .strictStartDate
        )
        let cumulativeTypeIds: Set<String> = ["steps", "activeCalories"]

        var samplesDict: [HKSampleType: [HKSample]] = [:]
        var typeResults: [TypeFetchResult] = []

        for desc in Self.typeDescriptors {
            let predicate = compositionTypeIds.contains(desc.typeId) ? compositionPredicate
                          : sleepTypeIds.contains(desc.typeId)      ? sleepPredicate
                          : cumulativeTypeIds.contains(desc.typeId) ? cumulativePredicate
                          : sincePredicate
            do {
                let samples = try await querySamples(type: desc.hkType, predicate: predicate)
                if !samples.isEmpty { samplesDict[desc.hkType] = samples }
                typeResults.append(TypeFetchResult(
                    typeId: desc.typeId,
                    displayName: desc.displayName,
                    recordCount: samples.count,
                    hasError: false,
                    errorDescription: nil,
                    latestDate: latestDateFrom(samples: samples)
                ))
            } catch {
                print("[HealthKitManager] skipping \(desc.typeId): \(error.localizedDescription)")
                typeResults.append(TypeFetchResult(
                    typeId: desc.typeId,
                    displayName: desc.displayName,
                    recordCount: 0,
                    hasError: true,
                    errorDescription: error.localizedDescription,
                    latestDate: nil
                ))
            }
        }

        let metrics = HealthKitMapper.map(samples: samplesDict)
        return (metrics, typeResults)
    }

    // MARK: - Workouts

    /// Every workout in Apple Health that started on or after `startDate` —
    /// Apple Watch workouts and anything other apps (Strava, Peloton…) wrote.
    /// Never throws: no permission or no data both come back as [].
    func fetchWorkouts(since startDate: Date) async -> [WorkoutRecord] {
        guard isAvailable else { return [] }
        let predicate = HKQuery.predicateForSamples(withStart: startDate, end: Date(), options: .strictStartDate)
        do {
            let samples = try await querySamples(type: HKObjectType.workoutType(), predicate: predicate)
            return samples.compactMap { $0 as? HKWorkout }.map(Self.record(for:))
        } catch {
            print("[HealthKitManager] workouts unavailable: \(error.localizedDescription)")
            return []
        }
    }

    private static let isoFormatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        return f
    }()

    private static func record(for w: HKWorkout) -> WorkoutRecord {
        let bpm = HKUnit.count().unitDivided(by: .minute())
        let hr = w.statistics(for: HKQuantityType(.heartRate))
        var kcal = w.statistics(for: HKQuantityType(.activeEnergyBurned))?.sumQuantity()?.doubleValue(for: .kilocalorie())
        if kcal == nil { kcal = legacyEnergy(w) }
        let distanceTypes: [HKQuantityTypeIdentifier] = [.distanceWalkingRunning, .distanceCycling, .distanceSwimming]
        var meters = distanceTypes.lazy
            .compactMap { w.statistics(for: HKQuantityType($0))?.sumQuantity()?.doubleValue(for: .meter()) }
            .first(where: { $0 > 0 })
        if meters == nil { meters = legacyDistance(w) }
        let product = w.sourceRevision.productType ?? ""
        return WorkoutRecord(
            id: w.uuid.uuidString,
            activityType: w.workoutActivityType.rawValue,
            start: isoFormatter.string(from: w.startDate),
            end: isoFormatter.string(from: w.endDate),
            durationSec: w.duration,
            kcal: kcal,
            distanceM: meters,
            avgHr: hr?.averageQuantity()?.doubleValue(for: bpm),
            maxHr: hr?.maximumQuantity()?.doubleValue(for: bpm),
            indoor: w.metadata?[HKMetadataKeyIndoorWorkout] as? Bool,
            sourceName: product.hasPrefix("Watch") ? "Apple Watch" : w.sourceRevision.source.name
        )
    }

    /// Workouts other apps saved with the older API carry totals instead of
    /// per-type statistics.
    @available(iOS, deprecated: 18.0)
    private static func legacyEnergy(_ w: HKWorkout) -> Double? {
        w.totalEnergyBurned?.doubleValue(for: .kilocalorie())
    }
    @available(iOS, deprecated: 18.0)
    private static func legacyDistance(_ w: HKWorkout) -> Double? {
        w.totalDistance?.doubleValue(for: .meter())
    }

    // MARK: - Private helpers

    private func querySamples(type: HKSampleType, predicate: NSPredicate) async throws -> [HKSample] {
        try await withCheckedThrowingContinuation { continuation in
            let query = HKSampleQuery(
                sampleType: type,
                predicate: predicate,
                limit: HKObjectQueryNoLimit,
                sortDescriptors: [
                    NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true),
                ]
            ) { _, samples, error in
                if let error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume(returning: samples ?? [])
                }
            }
            store.execute(query)
        }
    }

    private func latestDateFrom(samples: [HKSample]) -> String? {
        let date = samples.compactMap { ($0 as? HKQuantitySample)?.startDate }
            .max()
            ?? samples.compactMap { ($0 as? HKCategorySample)?.endDate }.max()
        return date.map { dayFormatter.string(from: $0) }
    }
}
