import SwiftUI
import MapKit
import CoreLocation
import HealthKit
import AVFoundation
import UIKit

// Live GPS tracker for runs, rides, walks and hikes — opened by the web
// app's START button (`startLiveCardio`), handed back as JSON when saved.
// Heart rate is shown only while a fresh reading (≤ 20 s old) is arriving
// from a watch; nothing is estimated or shown late.

extension Notification.Name {
    /// A live session was saved or recovered into `LiveCardioStore`;
    /// `WebAppView.Coordinator` hands it to the page.
    static let jeevanLiveCardioFinished = Notification.Name("jeevanLiveCardioFinished")
}

typealias LiveActivity = BridgeMessageValidator.LiveCardioRequest.Activity

extension LiveActivity {
    var noun: String {
        switch self {
        case .running: return "Run"
        case .cycling: return "Ride"
        case .walking: return "Walk"
        case .hiking: return "Hike"
        }
    }
    var displayName: String {
        switch self {
        case .running: return "Outdoor Run"
        case .cycling: return "Outdoor Ride"
        case .walking: return "Outdoor Walk"
        case .hiking: return "Hike"
        }
    }
    var isRide: Bool { self == .cycling }
    /// Splits every mile/km on foot, every 5 on a bike.
    var splitUnits: Double { isRide ? 5 : 1 }
    /// Fastest believable speed between two fixes (m/s); faster is a GPS jump.
    var maxSpeed: Double {
        switch self {
        case .running: return 10
        case .cycling: return 25
        case .walking, .hiking: return 6
        }
    }
    /// Elevation gain matters (and is worth GPS altitude's noise) on hikes and rides.
    var tracksElevation: Bool { self == .hiking || self == .cycling }
    /// Same values as the web app's activity catalog (src/lib/cardio.ts).
    var met: Double {
        switch self {
        case .running: return 9.8
        case .cycling: return 7.5
        case .walking: return 3.5
        case .hiking: return 6.0
        }
    }
    var walkRun: Bool { self == .running || self == .walking }
}

struct LiveCardioConfig: Identifiable {
    let id = UUID()
    let request: BridgeMessageValidator.LiveCardioRequest
    let userId: String
}

/// What the web app stores (see src/lib/liveCardio.ts).
struct LiveCardioResult: Codable {
    struct Split: Codable { let distanceKm: Double; let durationSec: Double }
    let id: String
    let activity: String
    let title: String?
    let startTime: String
    let endTime: String
    let durationSec: Double
    let distanceM: Double
    let elevationGainM: Double?
    let route: [[Double]]
    let splits: [Split]
    let avgHeartRate: Double?
    let maxHeartRate: Double?
    var recovered: Bool?
}

// MARK: - Hand-off queue

/// Finished sessions wait here until the page confirms it saved them
/// (`liveCardioSaved`). A checkpoint of the session in progress is kept
/// too, so a crash or force-quit mid-run still saves what was recorded.
enum LiveCardioStore {
    private static let pendingKey = "jeevan.liveCardio.pending.v1"
    private static let draftKey = "jeevan.liveCardio.draft.v1"
    private struct Entry: Codable { let userId: String; let result: LiveCardioResult }
    /// True while a session is being recorded — never recover its own checkpoint.
    static var isRecording = false

    private static func load() -> [Entry] {
        guard let data = UserDefaults.standard.data(forKey: pendingKey),
              let list = try? JSONDecoder().decode([Entry].self, from: data) else { return [] }
        return list
    }
    private static func save(_ list: [Entry]) {
        if list.isEmpty { UserDefaults.standard.removeObject(forKey: pendingKey); return }
        if let data = try? JSONEncoder().encode(list) { UserDefaults.standard.set(data, forKey: pendingKey) }
    }

    static func add(_ result: LiveCardioResult, userId: String) {
        var list = load().filter { $0.result.id != result.id }
        list.append(Entry(userId: userId, result: result))
        save(Array(list.suffix(20)))
    }
    static func pending(for userId: String) -> [LiveCardioResult] {
        load().filter { $0.userId == userId }.map(\.result)
    }
    static func remove(ids: [String]) {
        let done = Set(ids)
        save(load().filter { !done.contains($0.result.id) })
    }

    static func saveDraft(_ result: LiveCardioResult, userId: String) {
        if let data = try? JSONEncoder().encode(Entry(userId: userId, result: result)) {
            UserDefaults.standard.set(data, forKey: draftKey)
        }
    }
    static func clearDraft() { UserDefaults.standard.removeObject(forKey: draftKey) }

    /// Turns a checkpoint left by a session the app was closed in the middle
    /// of into a finished one. Returns true when there was one worth keeping.
    @discardableResult
    static func recoverDraft() -> Bool {
        guard !isRecording, let data = UserDefaults.standard.data(forKey: draftKey) else { return false }
        clearDraft()
        guard var entry = try? JSONDecoder().decode(Entry.self, from: data),
              entry.result.durationSec >= 60 || entry.result.distanceM >= 200 else { return false }
        var result = entry.result
        result.recovered = true
        entry = Entry(userId: entry.userId, result: result)
        add(entry.result, userId: entry.userId)
        return true
    }
}

// MARK: - Formatting

enum LiveFormat {
    static func clock(_ seconds: TimeInterval) -> String {
        let s = max(0, Int(seconds.rounded(.down)))
        let h = s / 3600, m = (s % 3600) / 60, x = s % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, x) : String(format: "%d:%02d", m, x)
    }
    static func pace(_ secondsPerUnit: Double?) -> String {
        guard let p = secondsPerUnit, p.isFinite, p > 0, p < 60 * 60 else { return "--:--" }
        let s = Int(p.rounded())
        return String(format: "%d:%02d", s / 60, s % 60)
    }
    static func spoken(_ seconds: TimeInterval) -> String {
        let s = max(0, Int(seconds.rounded()))
        let h = s / 3600, m = (s % 3600) / 60, x = s % 60
        var parts: [String] = []
        if h > 0 { parts.append("\(h) \(h == 1 ? "hour" : "hours")") }
        if m > 0 { parts.append("\(m) \(m == 1 ? "minute" : "minutes")") }
        if x > 0 && h == 0 { parts.append("\(x) \(x == 1 ? "second" : "seconds")") }
        return parts.isEmpty ? "0 seconds" : parts.joined(separator: " ")
    }
    static func compass(_ degrees: Double) -> String {
        let names = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
        let i = Int(((degrees.truncatingRemainder(dividingBy: 360) + 360 + 22.5).truncatingRemainder(dividingBy: 360)) / 45)
        return names[min(max(i, 0), 7)]
    }
}

/// Thins a GPS path (Ramer–Douglas–Peucker in local metres) so a long run
/// still hands over a light route.
enum LiveRoute {
    static func thin(_ points: [CLLocationCoordinate2D], maxPoints: Int) -> [CLLocationCoordinate2D] {
        guard points.count > maxPoints else { return points }
        var epsilon = 2.0
        var out = points
        while out.count > maxPoints && epsilon < 500 {
            out = simplify(points, epsilon)
            epsilon *= 1.6
        }
        if out.count > maxPoints {
            let step = Double(out.count) / Double(maxPoints)
            out = (0..<maxPoints).map { out[min(out.count - 1, Int(Double($0) * step))] }
        }
        return out
    }

    private static func simplify(_ p: [CLLocationCoordinate2D], _ epsilon: Double) -> [CLLocationCoordinate2D] {
        guard p.count > 2 else { return p }
        let mx = 111_320 * cos(p[0].latitude * .pi / 180), my = 110_540.0
        let xs = p.map { $0.longitude * mx }, ys = p.map { $0.latitude * my }
        var keep = [Bool](repeating: false, count: p.count)
        keep[0] = true
        keep[p.count - 1] = true
        var stack: [(Int, Int)] = [(0, p.count - 1)]
        while let pair = stack.popLast() {
            let (a, b) = pair
            guard b > a + 1 else { continue }
            let dx = xs[b] - xs[a], dy = ys[b] - ys[a]
            let length = max(1e-9, (dx * dx + dy * dy).squareRoot())
            var farthest = 0.0, index = a
            for i in (a + 1)..<b {
                let d = abs(dy * xs[i] - dx * ys[i] + xs[b] * ys[a] - ys[b] * xs[a]) / length
                if d > farthest { farthest = d; index = i }
            }
            if farthest > epsilon {
                keep[index] = true
                stack.append((a, index))
                stack.append((index, b))
            }
        }
        return p.indices.filter { keep[$0] }.map { p[$0] }
    }
}

// MARK: - Model

@Observable
final class LiveCardioModel: NSObject, CLLocationManagerDelegate, AVSpeechSynthesizerDelegate {
    enum Phase: Equatable { case ready, countdown(Int), running, paused, finished }

    struct Pin: Identifiable { let id: Int; let coordinate: CLLocationCoordinate2D }

    /// Heart rate older than this is never shown live.
    static let heartRateFreshness: TimeInterval = 20

    let config: LiveCardioConfig
    let sessionId = UUID().uuidString

    private(set) var phase: Phase = .ready
    private(set) var authorization: CLAuthorizationStatus = .notDetermined
    private(set) var reducedAccuracy = false
    private(set) var now = Date()
    private(set) var distanceM: Double = 0
    private(set) var segments: [[CLLocationCoordinate2D]] = []
    private(set) var accuracy: Double = -1
    private(set) var directionDeg: Double?
    private(set) var elevationGainM: Double = 0
    private(set) var splits: [LiveCardioResult.Split] = []
    private(set) var heartRate: Double?
    private(set) var heartRateAt: Date?
    /// A live heart-rate reading has arrived at some point this session.
    private(set) var heartRateSeen = false
    private(set) var goalReached = false
    var voiceOn: Bool

    @ObservationIgnored private let manager = CLLocationManager()
    @ObservationIgnored private let health = HKHealthStore()
    @ObservationIgnored private let speech = AVSpeechSynthesizer()
    @ObservationIgnored private var prepared = false
    @ObservationIgnored private var startDate: Date?
    @ObservationIgnored private var accumulated: TimeInterval = 0
    @ObservationIgnored private var segmentStart: Date?
    @ObservationIgnored private var lastFix: CLLocation?
    @ObservationIgnored private var recent: [(time: Date, distance: Double)] = []
    @ObservationIgnored private var smoothedAltitude: Double?
    @ObservationIgnored private var altitudeBase: Double?
    @ObservationIgnored private var nextSplitM: Double = 0
    @ObservationIgnored private var heartRates: [Double] = []
    @ObservationIgnored private var heartRateMax: Double?
    @ObservationIgnored private var heartRateQuery: HKAnchoredObjectQuery?
    @ObservationIgnored private var ticker: Timer?
    @ObservationIgnored private var countdownTimer: Timer?
    @ObservationIgnored private var lastCheckpoint = Date.distantPast
    @ObservationIgnored private var savedAudio: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?
    @ObservationIgnored private var tornDown = false
    /// Debug preview only — never saved.
    @ObservationIgnored private(set) var isDemo = false

    init(config: LiveCardioConfig) {
        self.config = config
        self.voiceOn = config.request.voice
        super.init()
        manager.delegate = self
        manager.activityType = .fitness
        manager.desiredAccuracy = kCLLocationAccuracyBestForNavigation
        manager.distanceFilter = kCLDistanceFilterNone
        manager.pausesLocationUpdatesAutomatically = false
        manager.headingFilter = 5
        speech.delegate = self
        authorization = manager.authorizationStatus
    }

    deinit {
        LiveCardioStore.isRecording = false
        manager.stopUpdatingLocation()
        manager.stopUpdatingHeading()
        if let q = heartRateQuery { health.stop(q) }
        ticker?.invalidate()
        countdownTimer?.invalidate()
    }

    // MARK: Derived values

    var activity: LiveActivity { config.request.activity }
    var metric: Bool { config.request.metric }
    var unitM: Double { metric ? 1000 : 1609.344 }
    var unitLabel: String { metric ? "km" : "mi" }
    var speedLabel: String { metric ? "km/h" : "mph" }
    var canStart: Bool { authorization == .authorizedWhenInUse || authorization == .authorizedAlways }
    var locationDenied: Bool { authorization == .denied || authorization == .restricted }

    var activeElapsed: TimeInterval { elapsed(at: now) }
    private func elapsed(at date: Date) -> TimeInterval {
        accumulated + (segmentStart.map { max(0, date.timeIntervalSince($0)) } ?? 0)
    }
    var distanceUnits: Double { distanceM / unitM }

    /// Over the last ~30 s of movement; nil when standing still.
    var currentSpeed: Double? {
        guard phase == .running, let last = recent.last, now.timeIntervalSince(last.time) < 10 else { return nil }
        guard let first = recent.first(where: { last.time.timeIntervalSince($0.time) <= 30 }) else { return nil }
        let dt = last.time.timeIntervalSince(first.time)
        guard dt >= 8 else { return nil }
        let v = (last.distance - first.distance) / dt
        return v > 0.3 ? v : nil
    }
    var currentPace: Double? { currentSpeed.map { unitM / $0 } }
    var averagePace: Double? { distanceM >= 20 ? activeElapsed / distanceUnits : nil }
    var averageSpeed: Double? { activeElapsed >= 5 ? distanceUnits / (activeElapsed / 3600) : nil }

    /// The latest reading, only while it's fresh.
    var heartRateNow: Double? {
        guard let at = heartRateAt, let bpm = heartRate, now.timeIntervalSince(at) <= Self.heartRateFreshness else { return nil }
        return bpm
    }
    /// Session average — only when the watch measured densely (≥ 1 a minute).
    var heartRateAverage: Double? {
        guard heartRates.count >= max(5, Int(activeElapsed / 60)) else { return nil }
        return heartRates.reduce(0, +) / Double(heartRates.count)
    }

    /// Active calories (resting burn excluded) — same formulas as the web app,
    /// so the number here matches the saved session.
    var activeCalories: Double {
        let minutes = activeElapsed / 60
        let weight = config.request.weightKg
        guard minutes > 0, weight > 0 else { return 0 }
        let restPerMin = 3.5 * weight / 200
        if let hr = heartRateAverage, hr >= 90, config.request.ageYears > 0 {
            let age = config.request.ageYears
            let perMin = config.request.female
                ? (-20.4022 + 0.4472 * hr - 0.1263 * weight + 0.074 * age) / 4.184
                : (-55.0969 + 0.6309 * hr + 0.1988 * weight + 0.2017 * age) / 4.184
            return max(0, max(0, perMin) * minutes - restPerMin * minutes)
        }
        if activity.walkRun, distanceM > 0 {
            let speed = distanceM / minutes
            let vo2 = speed >= 134 ? 0.2 * speed + 3.5 : 0.1 * speed + 3.5
            return max(0, vo2 * weight / 200 * minutes - restPerMin * minutes)
        }
        return max(0, (activity.met - 1) * 3.5 * weight / 200 * minutes)
    }

    var goalProgress: Double? {
        let r = config.request
        if let d = r.targetDistanceM { return min(1, distanceM / d) }
        if let s = r.targetDurationSec { return min(1, activeElapsed / s) }
        if let c = r.targetCalories { return min(1, activeCalories / c) }
        return nil
    }
    var goalLabel: String? {
        let r = config.request
        if let d = r.targetDistanceM { return String(format: "%.1f %@", d / unitM, unitLabel) }
        if let s = r.targetDurationSec { return "\(Int((s / 60).rounded())) min" }
        if let c = r.targetCalories { return "\(Int(c)) cal" }
        return nil
    }

    var gpsBars: Int {
        if accuracy < 0 { return 0 }
        if accuracy <= 10 { return 3 }
        if accuracy <= 25 { return 2 }
        return 1
    }
    var direction: String? { directionDeg.map(LiveFormat.compass) }

    struct RouteChunk: Identifiable { let id: Int; let points: [CLLocationCoordinate2D]; let progress: Double }

    /// The route in short pieces, each coloured by how far along it is
    /// (orange at the start → purple → blue now). Pauses stay as gaps.
    var routeChunks: [RouteChunk] {
        let total = segments.reduce(0) { $0 + $1.count }
        guard total > 1 else { return [] }
        let size = max(6, total / 30)
        var out: [RouteChunk] = []
        var offset = 0
        for segment in segments {
            var i = 0
            while i < segment.count - 1 {
                let end = min(segment.count - 1, i + size)
                let middle = Double(offset + (i + end) / 2) / Double(max(1, total - 1))
                out.append(RouteChunk(id: out.count, points: Array(segment[i...end]), progress: middle))
                i = end
            }
            offset += segment.count
        }
        return out
    }
    var startPins: [Pin] {
        guard let first = segments.first?.first else { return [] }
        return [Pin(id: 0, coordinate: first)]
    }

    // MARK: Lifecycle

    func prepare() {
        prepared = true
        tornDown = false
        authorization = manager.authorizationStatus
        if authorization == .notDetermined {
            manager.requestWhenInUseAuthorization()
        } else if canStart {
            startUpdates()
        }
        ensureTicker()
    }

    private func startUpdates() {
        guard prepared, !tornDown else { return }
        reducedAccuracy = manager.accuracyAuthorization == .reducedAccuracy
        if reducedAccuracy {
            manager.requestTemporaryFullAccuracyAuthorization(withPurposeKey: "LiveTracking")
        }
        manager.startUpdatingLocation()
        if CLLocationManager.headingAvailable() { manager.startUpdatingHeading() }
    }

    func beginCountdown() {
        guard phase == .ready, canStart else { return }
        phase = .countdown(3)
        impact()
        countdownTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] timer in
            guard let self else { timer.invalidate(); return }
            if case .countdown(let n) = self.phase, n > 1 {
                self.phase = .countdown(n - 1)
                self.impact()
            } else {
                timer.invalidate()
                self.start()
            }
        }
    }

    func skipCountdown() {
        countdownTimer?.invalidate()
        countdownTimer = nil
        if case .countdown = phase { start() }
    }

    private func start() {
        guard phase != .running, phase != .finished else { return }
        let t = Date()
        startDate = t
        segmentStart = t
        accumulated = 0
        now = t
        distanceM = 0
        segments = [[]]
        splits = []
        elevationGainM = 0
        lastFix = nil
        recent = []
        nextSplitM = unitM * activity.splitUnits
        phase = .running
        LiveCardioStore.isRecording = true
        // Keeps recording with the screen locked (blue location pill shows).
        if let modes = Bundle.main.object(forInfoDictionaryKey: "UIBackgroundModes") as? [String], modes.contains("location") {
            manager.allowsBackgroundLocationUpdates = true
            manager.showsBackgroundLocationIndicator = true
        }
        startHeartRate(from: t)
        ensureTicker()
        notify(.success)
        speak("\(activity.noun) started.")
    }

    func pause() {
        guard phase == .running else { return }
        let t = Date()
        if let s = segmentStart { accumulated += t.timeIntervalSince(s) }
        segmentStart = nil
        now = t
        lastFix = nil
        recent = []
        phase = .paused
        impact()
        speak("Paused.")
        checkpoint()
    }

    func resume() {
        guard phase == .paused else { return }
        segmentStart = Date()
        segments.append([])
        phase = .running
        impact()
        speak("Resumed.")
    }

    /// Ends the session and returns what gets saved.
    func finish() -> LiveCardioResult {
        let end = Date()
        if let s = segmentStart { accumulated += end.timeIntervalSince(s) }
        segmentStart = nil
        now = end
        let splitM = splits.reduce(0) { $0 + $1.distanceKm * 1000 }
        let splitSec = splits.reduce(0) { $0 + $1.durationSec }
        if distanceM - splitM >= 50 {
            splits.append(.init(distanceKm: (distanceM - splitM) / 1000, durationSec: max(1, accumulated - splitSec)))
        }
        phase = .finished
        let result = makeResult(end: end, recovered: false)
        teardown()
        LiveCardioStore.clearDraft()
        return result
    }

    func discard() {
        phase = .finished
        teardown()
        LiveCardioStore.clearDraft()
    }

    func teardown() {
        guard !tornDown else { return }
        tornDown = true
        prepared = false
        LiveCardioStore.isRecording = false
        ticker?.invalidate()
        ticker = nil
        countdownTimer?.invalidate()
        countdownTimer = nil
        manager.stopUpdatingLocation()
        manager.stopUpdatingHeading()
        manager.allowsBackgroundLocationUpdates = false
        if let q = heartRateQuery { health.stop(q) }
        heartRateQuery = nil
        speech.stopSpeaking(at: .immediate)
        let session = AVAudioSession.sharedInstance()
        try? session.setActive(false, options: .notifyOthersOnDeactivation)
        if let saved = savedAudio { try? session.setCategory(saved.0, mode: saved.1, options: saved.2) }
        savedAudio = nil
    }

    private func ensureTicker() {
        guard ticker == nil else { return }
        let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.tick() }
        timer.tolerance = 0.1
        RunLoop.main.add(timer, forMode: .common)
        ticker = timer
    }

    private func tick() {
        now = Date()
        guard phase == .running || phase == .paused else { return }
        if phase == .running { checkGoal() }
        if now.timeIntervalSince(lastCheckpoint) >= 20 { checkpoint() }
    }

    private func checkpoint() {
        guard startDate != nil, phase == .running || phase == .paused else { return }
        lastCheckpoint = Date()
        LiveCardioStore.saveDraft(makeResult(end: lastCheckpoint, recovered: true), userId: config.userId)
    }

    private func makeResult(end: Date, recovered: Bool) -> LiveCardioResult {
        let iso = ISO8601DateFormatter()
        let route = LiveRoute.thin(segments.flatMap { $0 }, maxPoints: 800)
        let average = heartRateAverage
        return LiveCardioResult(
            id: sessionId,
            activity: activity.rawValue,
            title: config.request.title,
            startTime: iso.string(from: startDate ?? end),
            endTime: iso.string(from: end),
            durationSec: (elapsed(at: end) * 10).rounded() / 10,
            distanceM: (distanceM * 10).rounded() / 10,
            elevationGainM: activity.tracksElevation && elevationGainM >= 1 ? elevationGainM.rounded() : nil,
            route: route.map { [($0.latitude * 1e6).rounded() / 1e6, ($0.longitude * 1e6).rounded() / 1e6] },
            splits: splits,
            avgHeartRate: average.map { ($0 * 10).rounded() / 10 },
            maxHeartRate: average != nil ? heartRateMax : nil,
            recovered: recovered ? true : nil
        )
    }

    // MARK: Location

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        authorization = manager.authorizationStatus
        reducedAccuracy = manager.accuracyAuthorization == .reducedAccuracy
        if canStart { startUpdates() }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateHeading newHeading: CLHeading) {
        // Direction of travel wins while moving; the compass otherwise.
        if currentSpeed == nil, newHeading.headingAccuracy >= 0 {
            directionDeg = newHeading.trueHeading >= 0 ? newHeading.trueHeading : newHeading.magneticHeading
        }
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {}

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        for loc in locations {
            accuracy = loc.horizontalAccuracy
            if loc.course >= 0, loc.speed > 0.8 { directionDeg = loc.course }
            guard phase == .running, let segStart = segmentStart else { continue }
            // Only good, current fixes taken after this stretch started.
            guard loc.horizontalAccuracy >= 0, loc.horizontalAccuracy <= 25,
                  abs(loc.timestamp.timeIntervalSinceNow) < 10,
                  loc.timestamp >= segStart.addingTimeInterval(-2) else { continue }
            guard let last = lastFix else {
                lastFix = loc
                appendPoint(loc.coordinate)
                recent.append((loc.timestamp, distanceM))
                trackElevation(loc)
                continue
            }
            let d = loc.distance(from: last)
            let dt = loc.timestamp.timeIntervalSince(last.timestamp)
            guard dt > 0 else { continue }
            if d / dt > activity.maxSpeed { continue }                  // GPS jump
            if d < max(3, loc.horizontalAccuracy * 0.5) { continue }   // standing-still jitter
            distanceM += d
            lastFix = loc
            appendPoint(loc.coordinate)
            recent.append((loc.timestamp, distanceM))
            if recent.count > 120 { recent.removeFirst(recent.count - 120) }
            trackElevation(loc)
            checkSplits()
            checkGoal()
        }
    }

    private func appendPoint(_ c: CLLocationCoordinate2D) {
        if segments.isEmpty { segments = [[]] }
        segments[segments.count - 1].append(c)
    }

    /// Smoothed GPS altitude with a 4 m dead band, so noise doesn't count as climbing.
    private func trackElevation(_ loc: CLLocation) {
        guard activity.tracksElevation, loc.verticalAccuracy > 0, loc.verticalAccuracy <= 15 else { return }
        let smoothed = smoothedAltitude.map { $0 + 0.25 * (loc.altitude - $0) } ?? loc.altitude
        smoothedAltitude = smoothed
        guard let base = altitudeBase else { altitudeBase = smoothed; return }
        let change = smoothed - base
        if change >= 4 {
            elevationGainM += change
            altitudeBase = smoothed
        } else if change <= -4 {
            altitudeBase = smoothed
        }
    }

    private func checkSplits() {
        let splitM = unitM * activity.splitUnits
        while distanceM >= nextSplitM {
            let total = elapsed(at: Date())
            let before = splits.reduce(0) { $0 + $1.durationSec }
            let seconds = max(1, total - before)
            splits.append(.init(distanceKm: splitM / 1000, durationSec: (seconds * 10).rounded() / 10))
            nextSplitM += splitM
            announceSplit(count: Double(splits.count) * activity.splitUnits, seconds: seconds, total: total)
        }
    }

    private func announceSplit(count: Double, seconds: TimeInterval, total: TimeInterval) {
        notify(.success)
        let word = metric ? (count == 1 ? "kilometer" : "kilometers") : (count == 1 ? "mile" : "miles")
        let n = count == count.rounded() ? String(Int(count)) : String(format: "%.1f", count)
        var text = "\(n) \(word). Time, \(LiveFormat.spoken(total))."
        if activity.isRide {
            if let avg = averageSpeed {
                text += String(format: " Average speed, %.1f ", avg) + (metric ? "kilometers per hour." : "miles per hour.")
            }
        } else {
            text += " Split pace, \(LiveFormat.spoken(seconds / activity.splitUnits)) per \(metric ? "kilometer" : "mile")."
        }
        if let hr = heartRateNow { text += " Heart rate, \(Int(hr.rounded()))." }
        speak(text)
    }

    private func checkGoal() {
        guard !goalReached else { return }
        let r = config.request
        let hit = (r.targetDistanceM.map { distanceM >= $0 } ?? false)
            || (r.targetDurationSec.map { activeElapsed >= $0 } ?? false)
            || (r.targetCalories.map { activeCalories >= $0 } ?? false)
        guard hit else { return }
        goalReached = true
        notify(.success)
        speak("Goal reached. Nice work! Keep going, or end your \(activity.noun.lowercased()) when you're ready.")
    }

    // MARK: Heart rate (watch → HealthKit)

    private func startHeartRate(from start: Date) {
        guard HKHealthStore.isHealthDataAvailable(), heartRateQuery == nil else { return }
        let predicate = HKQuery.predicateForSamples(withStart: start.addingTimeInterval(-30), end: nil, options: [])
        let query = HKAnchoredObjectQuery(type: HKQuantityType(.heartRate), predicate: predicate, anchor: nil, limit: HKObjectQueryNoLimit) { [weak self] _, samples, _, _, _ in
            self?.ingestHeartRate(samples)
        }
        query.updateHandler = { [weak self] _, samples, _, _, _ in
            self?.ingestHeartRate(samples)
        }
        heartRateQuery = query
        health.execute(query)
    }

    private func ingestHeartRate(_ samples: [HKSample]?) {
        let unit = HKUnit.count().unitDivided(by: .minute())
        let readings = (samples as? [HKQuantitySample] ?? [])
            .map { (date: $0.endDate, bpm: $0.quantity.doubleValue(for: unit)) }
            .filter { $0.bpm >= 30 && $0.bpm <= 230 }
            .sorted { $0.date < $1.date }
        guard !readings.isEmpty else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, let start = self.startDate else { return }
            for r in readings {
                // Shown live only if it's genuinely current.
                if Date().timeIntervalSince(r.date) <= Self.heartRateFreshness, r.date > (self.heartRateAt ?? .distantPast) {
                    self.heartRate = r.bpm
                    self.heartRateAt = r.date
                    self.heartRateSeen = true
                }
                if r.date >= start {
                    self.heartRates.append(r.bpm)
                    self.heartRateMax = max(self.heartRateMax ?? 0, r.bpm)
                }
            }
        }
    }

    #if DEBUG
    /// Visual QA only (launch argument -jeevanLiveCardioDemo): a paused,
    /// recorded-looking session with no GPS or permission prompts.
    func loadDemo() {
        isDemo = true
        let c = CLLocationCoordinate2D(latitude: 37.3349, longitude: -122.0090)
        segments = [(0...140).map { i in
            let t = Double(i) / 140 * 2 * .pi
            return CLLocationCoordinate2D(latitude: c.latitude + 0.0042 * sin(t) + 0.0008 * sin(3 * t),
                                          longitude: c.longitude + 0.0068 * cos(t))
        }]
        let t = Date()
        startDate = t.addingTimeInterval(-1300)
        accumulated = 1265
        now = t
        distanceM = 3920
        accuracy = 6
        directionDeg = 48
        splits = [.init(distanceKm: 1.609344, durationSec: 521), .init(distanceKm: 1.609344, durationSec: 508)]
        phase = .paused
    }
    #endif

    // MARK: Voice + haptics

    func toggleVoice() {
        voiceOn.toggle()
        if !voiceOn { speech.stopSpeaking(at: .word) }
    }

    private func speak(_ text: String) {
        guard voiceOn else { return }
        let session = AVAudioSession.sharedInstance()
        if savedAudio == nil { savedAudio = (session.category, session.mode, session.categoryOptions) }
        try? session.setCategory(.playback, mode: .voicePrompt, options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
        try? session.setActive(true)
        let utterance = AVSpeechUtterance(string: text)
        utterance.prefersAssistiveTechnologySettings = true
        speech.speak(utterance)
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        guard !synthesizer.isSpeaking else { return }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func notify(_ type: UINotificationFeedbackGenerator.FeedbackType) {
        DispatchQueue.main.async { UINotificationFeedbackGenerator().notificationOccurred(type) }
    }
    private func impact() {
        DispatchQueue.main.async { UIImpactFeedbackGenerator(style: .medium).impactOccurred() }
    }
}

// MARK: - Views

private enum LiveBrand {
    static let orange = Color(red: 251 / 255, green: 138 / 255, blue: 76 / 255)
    static let purple = Color(red: 166 / 255, green: 107 / 255, blue: 245 / 255)
    static let blue = Color(red: 91 / 255, green: 127 / 255, blue: 255 / 255)
    static let background = Color(red: 14 / 255, green: 12 / 255, blue: 18 / 255)
    static let surface = Color(red: 21 / 255, green: 18 / 255, blue: 26 / 255)
    static let tile = Color(red: 30 / 255, green: 26 / 255, blue: 37 / 255)
    static var gradient: LinearGradient {
        LinearGradient(colors: [orange, purple, blue], startPoint: .topLeading, endPoint: .bottomTrailing)
    }
    static var route: LinearGradient {
        LinearGradient(colors: [orange, purple, blue], startPoint: .leading, endPoint: .trailing)
    }
    /// Brand gradient sampled at 0…1 (orange → purple at 0.55 → blue).
    static func along(_ t: Double) -> Color {
        let stops: [(at: Double, rgb: (Double, Double, Double))] = [
            (0, (251, 138, 76)), (0.55, (166, 107, 245)), (1, (91, 127, 255)),
        ]
        let x = min(1, max(0, t))
        let (a, b) = x <= 0.55 ? (stops[0], stops[1]) : (stops[1], stops[2])
        let f = (x - a.at) / (b.at - a.at)
        return Color(red: (a.rgb.0 + (b.rgb.0 - a.rgb.0) * f) / 255,
                     green: (a.rgb.1 + (b.rgb.1 - a.rgb.1) * f) / 255,
                     blue: (a.rgb.2 + (b.rgb.2 - a.rgb.2) * f) / 255)
    }
}

struct LiveCardioView: View {
    @State private var model: LiveCardioModel
    @State private var camera: MapCameraPosition = .userLocation(fallback: .automatic)
    @State private var showEnd = false
    @State private var confirmDiscard = false
    @State private var holding = false
    private let onSave: (LiveCardioResult) -> Void
    private let onClose: () -> Void

    init(config: LiveCardioConfig, onSave: @escaping (LiveCardioResult) -> Void, onClose: @escaping () -> Void) {
        _model = State(initialValue: LiveCardioModel(config: config))
        self.onSave = onSave
        self.onClose = onClose
    }

    private var recording: Bool { model.phase == .running || model.phase == .paused }

    var body: some View {
        ZStack {
            LiveBrand.background.ignoresSafeArea()
            VStack(spacing: 0) {
                LiveRouteMap(model: model, camera: $camera)
                    .overlay(alignment: .top) { topBar }
                    .overlay(alignment: .bottomTrailing) { recenterButton }
                panel
            }
            if case .countdown(let n) = model.phase {
                CountdownOverlay(number: n) { model.skipCountdown() }
                    .transition(.opacity)
            }
        }
        .preferredColorScheme(.dark)
        .onAppear {
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("-jeevanLiveCardioDemo") { model.loadDemo(); return }
            #endif
            model.prepare()
        }
        .onDisappear { if !recording { model.teardown() } }
        .sheet(isPresented: $showEnd) { endSheet }
        .alert("Discard This \(model.activity.noun)?", isPresented: $confirmDiscard) {
            Button("Discard", role: .destructive) { model.discard(); onClose() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It won't be saved.")
        }
    }

    // MARK: Map overlays

    private var topBar: some View {
        HStack(spacing: 10) {
            if !recording {
                circleButton(systemName: "xmark", label: "Close") { model.teardown(); onClose() }
            }
            Spacer(minLength: 0)
            HStack(spacing: 8) {
                HStack(spacing: 2) {
                    ForEach(0..<3, id: \.self) { i in
                        Capsule()
                            .fill(i < model.gpsBars ? (model.gpsBars == 1 ? LiveBrand.orange : Color.green) : Color.white.opacity(0.25))
                            .frame(width: 4, height: CGFloat(6 + i * 3))
                    }
                }
                Text("GPS").font(.system(size: 13, weight: .bold))
                if let dir = model.direction, let deg = model.directionDeg {
                    Divider().frame(height: 14).overlay(Color.white.opacity(0.3))
                    Image(systemName: "location.north.fill")
                        .font(.system(size: 11, weight: .bold))
                        .rotationEffect(.degrees(deg))
                    Text(dir).font(.system(size: 13, weight: .bold)).monospacedDigit()
                }
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 12)
            .frame(height: 36)
            .background(Color.black.opacity(0.6), in: Capsule())
            .accessibilityElement(children: .combine)
            .accessibilityLabel("GPS signal \(model.gpsBars) of 3\(model.direction.map { ", heading \($0)" } ?? "")")
            Spacer(minLength: 0)
            circleButton(systemName: model.voiceOn ? "speaker.wave.2.fill" : "speaker.slash.fill",
                         label: model.voiceOn ? "Mute voice updates" : "Turn on voice updates") { model.toggleVoice() }
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
    }

    private func circleButton(systemName: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: 44, height: 44)
                .background(Color.black.opacity(0.6), in: Circle())
        }
        .accessibilityLabel(label)
    }

    @ViewBuilder private var recenterButton: some View {
        if !camera.followsUserLocation {
            Button {
                withAnimation { camera = .userLocation(fallback: .automatic) }
            } label: {
                Image(systemName: "location.fill")
                    .font(.system(size: 16, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 44, height: 44)
                    .background(Color.black.opacity(0.6), in: Circle())
            }
            .accessibilityLabel("Center on me")
            .padding(16)
        }
    }

    // MARK: Bottom panel

    private var panel: some View {
        VStack(spacing: 16) {
            if recording {
                recordingPanel
            } else {
                readyPanel
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 20)
        .padding(.bottom, 8)
        .frame(maxWidth: .infinity)
        .background(
            UnevenRoundedRectangle(topLeadingRadius: 28, topTrailingRadius: 28)
                .fill(LiveBrand.surface)
                .ignoresSafeArea(edges: .bottom)
        )
        .offset(y: -20)
        .padding(.bottom, -20)
    }

    private var readyPanel: some View {
        VStack(spacing: 14) {
            VStack(spacing: 6) {
                Text(model.config.request.title ?? model.activity.displayName)
                    .font(.system(size: 24, weight: .heavy))
                    .foregroundStyle(.white)
                if let goal = model.goalLabel {
                    Label("Goal \(goal)", systemImage: "scope")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.7))
                }
            }
            if model.locationDenied {
                VStack(spacing: 10) {
                    Text("Location is off for Jeevan. Turn it on to map your route and measure distance.")
                        .font(.system(size: 15))
                        .foregroundStyle(.white.opacity(0.7))
                        .multilineTextAlignment(.center)
                    Button {
                        if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                    } label: {
                        Text("Open Settings")
                            .font(.system(size: 17, weight: .bold))
                            .foregroundStyle(.white)
                            .frame(maxWidth: .infinity, minHeight: 54)
                            .background(LiveBrand.gradient, in: RoundedRectangle(cornerRadius: 16))
                    }
                }
            } else {
                Button { model.beginCountdown() } label: {
                    Text("START")
                        .font(.system(size: 26, weight: .heavy))
                        .tracking(3)
                        .foregroundStyle(.white)
                        .frame(width: 132, height: 132)
                        .background(LiveBrand.gradient, in: Circle())
                        .shadow(color: LiveBrand.purple.opacity(0.55), radius: 22, y: 10)
                        .opacity(model.canStart ? 1 : 0.45)
                }
                .disabled(!model.canStart)
                .accessibilityLabel("Start \(model.activity.noun)")
                Text(statusLine)
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(.white.opacity(0.6))
                    .multilineTextAlignment(.center)
            }
        }
        .padding(.bottom, 12)
    }

    private var statusLine: String {
        if !model.canStart { return "Allow location to start." }
        if model.reducedAccuracy { return "Precise location is off — distance may be less accurate." }
        switch model.gpsBars {
        case 0: return "Finding GPS…"
        case 1: return "Weak GPS — open sky helps."
        default: return "GPS ready"
        }
    }

    private var recordingPanel: some View {
        VStack(spacing: 14) {
            HStack {
                Text(model.config.request.title ?? model.activity.displayName)
                    .font(.system(size: 13, weight: .bold))
                    .textCase(.uppercase)
                    .tracking(0.8)
                    .foregroundStyle(.white.opacity(0.5))
                Spacer()
                if model.phase == .paused {
                    Text("PAUSED")
                        .font(.system(size: 12, weight: .heavy))
                        .tracking(1)
                        .foregroundStyle(LiveBrand.orange)
                }
            }
            VStack(spacing: 0) {
                Text(String(format: "%.2f", model.distanceUnits))
                    .font(.system(size: 76, weight: .heavy, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(.white)
                    .contentTransition(.numericText())
                Text(model.metric ? "Kilometers" : "Miles")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(.white.opacity(0.55))
            }
            .accessibilityElement(children: .combine)

            let tiles = self.tiles
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: tiles.count == 4 ? 2 : 3), spacing: 10) {
                ForEach(tiles) { tile in
                    LiveTileView(tile: tile)
                }
            }

            if let progress = model.goalProgress, let goal = model.goalLabel {
                VStack(spacing: 6) {
                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Capsule().fill(Color.white.opacity(0.1))
                            Capsule().fill(LiveBrand.route).frame(width: max(8, geo.size.width * progress))
                        }
                    }
                    .frame(height: 6)
                    HStack {
                        Text(model.goalReached ? "Goal reached" : "Goal \(goal)")
                        Spacer()
                        Text("\(Int((progress * 100).rounded()))%").monospacedDigit()
                    }
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(model.goalReached ? LiveBrand.orange : .white.opacity(0.55))
                }
            }

            controls
        }
    }

    private var tiles: [LiveTile] {
        let unit = model.unitLabel
        var list = [LiveTile(id: "time", value: LiveFormat.clock(model.activeElapsed), label: "Time")]
        let elevation = LiveTile(
            id: "elev",
            value: "+\(Int((model.metric ? model.elevationGainM : model.elevationGainM * 3.28084).rounded()))",
            label: model.metric ? "Climb m" : "Climb ft")
        switch model.activity {
        case .cycling:
            list.append(LiveTile(id: "speed", value: model.currentSpeed.map { String(format: "%.1f", $0 * 3600 / model.unitM) } ?? "0.0", label: model.speedLabel))
            list.append(LiveTile(id: "avg", value: model.averageSpeed.map { String(format: "%.1f", $0) } ?? "0.0", label: "Avg \(model.speedLabel)"))
            list.append(elevation)
        case .hiking:
            list.append(LiveTile(id: "avg", value: LiveFormat.pace(model.averagePace), label: "Avg /\(unit)"))
            list.append(elevation)
        case .running, .walking:
            list.append(LiveTile(id: "pace", value: LiveFormat.pace(model.currentPace), label: "Pace /\(unit)"))
            list.append(LiveTile(id: "avg", value: LiveFormat.pace(model.averagePace), label: "Avg /\(unit)"))
        }
        list.append(LiveTile(id: "cal", value: "\(Int(model.activeCalories.rounded()))", label: "Cal · Est."))
        if model.heartRateSeen {
            list.append(LiveTile(id: "hr", value: model.heartRateNow.map { "\(Int($0.rounded()))" } ?? "--", label: "BPM", heart: true))
        }
        return list
    }

    private var controls: some View {
        HStack(spacing: 28) {
            if model.phase == .running {
                Button { model.pause() } label: {
                    Image(systemName: "pause.fill")
                        .font(.system(size: 30, weight: .bold))
                        .foregroundStyle(.black)
                        .frame(width: 88, height: 88)
                        .background(Color.white, in: Circle())
                }
                .accessibilityLabel("Pause")
            } else {
                VStack(spacing: 6) {
                    ZStack {
                        Circle().fill(LiveBrand.tile)
                        Circle()
                            .trim(from: 0, to: holding ? 1 : 0)
                            .stroke(LiveBrand.gradient, style: StrokeStyle(lineWidth: 5, lineCap: .round))
                            .rotationEffect(.degrees(-90))
                            .padding(3)
                        Image(systemName: "stop.fill")
                            .font(.system(size: 26, weight: .bold))
                            .foregroundStyle(.white)
                    }
                    .frame(width: 88, height: 88)
                    .contentShape(Circle())
                    .onLongPressGesture(minimumDuration: 1.0, maximumDistance: 40) {
                        holding = false
                        UINotificationFeedbackGenerator().notificationOccurred(.warning)
                        showEnd = true
                    } onPressingChanged: { pressing in
                        withAnimation(pressing ? .linear(duration: 1.0) : .easeOut(duration: 0.2)) { holding = pressing }
                    }
                    .accessibilityElement()
                    .accessibilityLabel("End \(model.activity.noun)")
                    .accessibilityAddTraits(.isButton)
                    .accessibilityAction { showEnd = true }
                    Text("Hold to End")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.55))
                }
                VStack(spacing: 6) {
                    Button { model.resume() } label: {
                        Image(systemName: "play.fill")
                            .font(.system(size: 30, weight: .bold))
                            .foregroundStyle(.white)
                            .frame(width: 88, height: 88)
                            .background(LiveBrand.gradient, in: Circle())
                    }
                    .accessibilityLabel("Resume")
                    Text("Resume")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.55))
                }
            }
        }
        .padding(.top, 2)
        .padding(.bottom, 6)
    }

    // MARK: End sheet

    private var tooShort: Bool { model.activeElapsed < 30 && model.distanceM < 50 }

    private var endSheet: some View {
        VStack(spacing: 16) {
            Text("End \(model.activity.noun)?")
                .font(.system(size: 22, weight: .heavy))
                .foregroundStyle(.white)
            HStack(spacing: 0) {
                summary(String(format: "%.2f", model.distanceUnits), model.unitLabel)
                summary(LiveFormat.clock(model.activeElapsed), "time")
                if model.activity.isRide {
                    summary(model.averageSpeed.map { String(format: "%.1f", $0) } ?? "0.0", model.speedLabel)
                } else {
                    summary(LiveFormat.pace(model.averagePace), "/\(model.unitLabel)")
                }
            }
            Button {
                let result = model.finish()
                showEnd = false
                let demo = model.isDemo
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { if demo { onClose() } else { onSave(result) } }
            } label: {
                Text("Save \(model.activity.noun)")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(maxWidth: .infinity, minHeight: 54)
                    .background(LiveBrand.gradient, in: RoundedRectangle(cornerRadius: 16))
                    .opacity(tooShort ? 0.45 : 1)
            }
            .disabled(tooShort)
            if tooShort {
                Text("Too short to save.")
                    .font(.system(size: 13))
                    .foregroundStyle(.white.opacity(0.55))
            }
            HStack(spacing: 12) {
                Button {
                    showEnd = false
                    model.resume()
                } label: {
                    Text("Keep Going")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .background(LiveBrand.tile, in: RoundedRectangle(cornerRadius: 14))
                }
                Button {
                    showEnd = false
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { confirmDiscard = true }
                } label: {
                    Text("Discard")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(Color(red: 1, green: 0.42, blue: 0.42))
                        .frame(maxWidth: .infinity, minHeight: 50)
                        .background(LiveBrand.tile, in: RoundedRectangle(cornerRadius: 14))
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.top, 18)
        .frame(maxHeight: .infinity, alignment: .top)
        .presentationDetents([.height(tooShort ? 290 : 266)])
        .presentationDragIndicator(.visible)
        .presentationBackground(LiveBrand.surface)
        .preferredColorScheme(.dark)
    }

    private func summary(_ value: String, _ label: String) -> some View {
        VStack(spacing: 2) {
            Text(value)
                .font(.system(size: 22, weight: .bold, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(.white)
            Text(label)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(.white.opacity(0.5))
        }
        .frame(maxWidth: .infinity)
    }
}

struct LiveTile: Identifiable {
    let id: String
    let value: String
    let label: String
    var heart = false
}

private struct LiveTileView: View {
    let tile: LiveTile
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 4) {
                if tile.heart {
                    Image(systemName: "heart.fill")
                        .font(.system(size: 13, weight: .bold))
                        .foregroundStyle(Color(red: 1, green: 0.42, blue: 0.48))
                }
                Text(tile.value)
                    .font(.system(size: 24, weight: .bold, design: .rounded))
                    .monospacedDigit()
                    .foregroundStyle(.white)
                    .lineLimit(1)
                    .minimumScaleFactor(0.6)
            }
            Text(tile.label)
                .font(.system(size: 11, weight: .semibold))
                .textCase(.uppercase)
                .foregroundStyle(.white.opacity(0.5))
                .lineLimit(1)
                .minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(12)
        .background(LiveBrand.tile, in: RoundedRectangle(cornerRadius: 14))
        .accessibilityElement(children: .combine)
    }
}

/// Only reads the route, so the map isn't redrawn on every clock tick.
private struct LiveRouteMap: View {
    let model: LiveCardioModel
    @Binding var camera: MapCameraPosition

    var body: some View {
        Map(position: $camera, interactionModes: [.pan, .zoom, .rotate]) {
            UserAnnotation()
            ForEach(model.routeChunks) { chunk in
                MapPolyline(coordinates: chunk.points)
                    .stroke(LiveBrand.along(chunk.progress), style: StrokeStyle(lineWidth: 6, lineCap: .round, lineJoin: .round))
            }
            ForEach(model.startPins) { pin in
                Annotation("Start", coordinate: pin.coordinate, anchor: .center) {
                    Circle()
                        .fill(LiveBrand.orange)
                        .frame(width: 14, height: 14)
                        .overlay(Circle().stroke(Color.white, lineWidth: 2.5))
                }
                .annotationTitles(.hidden)
            }
        }
        .mapStyle(.standard(elevation: .flat, emphasis: .muted, pointsOfInterest: .excludingAll, showsTraffic: false))
    }
}

private struct CountdownOverlay: View {
    let number: Int
    let onSkip: () -> Void

    var body: some View {
        ZStack {
            Color.black.opacity(0.85).ignoresSafeArea()
            VStack(spacing: 18) {
                Text("\(number)")
                    .font(.system(size: 180, weight: .heavy, design: .rounded))
                    .foregroundStyle(LiveBrand.gradient)
                    .contentTransition(.numericText(countsDown: true))
                    .animation(.spring(response: 0.35, dampingFraction: 0.7), value: number)
                Text("Tap to skip")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(.white.opacity(0.55))
            }
        }
        .contentShape(Rectangle())
        .onTapGesture(perform: onSkip)
        .accessibilityLabel("Starting in \(number)")
        .accessibilityAddTraits(.isButton)
        .accessibilityHint("Double tap to start now")
    }
}
