import Foundation

/// Gates every JS → native `jeevanNative` message before it's allowed to
/// reach `MainTabView`. Previously `WebAppView.Coordinator` accepted any
/// message with the right handler name and a dictionary body — no frame
/// check, no origin check, no check that the message `type` was one this
/// app actually understands, no validation of the fields inside. A page
/// running in a subframe (or, if the trust boundary above this were ever
/// bypassed, an untrusted page) could post an identity-changing
/// `sessionRefreshed` message and have it accepted at face value.
///
/// Deliberately takes plain Foundation values (not `WKScriptMessage`/
/// `WKFrameInfo`/`WKSecurityOrigin` directly) so this can be unit-tested
/// without a live WKWebView — the caller is responsible for extracting
/// these fields from the real WebKit types first.
enum BridgeMessageValidator {

    struct FrameContext {
        let isMainFrame: Bool
        let originScheme: String
        let originHost: String
        let originPort: Int
    }

    enum ValidatedMessage: Equatable {
        case openHealthSync
        /// Same underlying HealthKit sync as `openHealthSync`, but never
        /// presents the native sync/dashboard sheet — used when the web
        /// app just wants fresh data (e.g. opening the Weight Goal card)
        /// without putting a native screen in front of the user for it.
        case silentHealthSync
        case sessionRefreshed(accessToken: String, refreshToken: String, userId: String, email: String)
        case signOut
        /// Taptic feedback: "selection", "light", "medium", "success", "warning".
        case haptic(style: String)
        /// A rendered image (e.g. the Weekly Wrap card) to hand to the iOS
        /// share sheet — the web view can't save or share files itself.
        case shareImage(data: Data, filename: String)
        /// Exported data files (CSV) for the share sheet — Files, AirDrop, Mail.
        case shareFiles([SharedFile])
        /// Replace all pending Jeevan reminders with this schedule (may be empty = cancel all).
        case scheduleReminders([Reminder])
        /// Face ID / Touch ID (biometricOnly) or biometrics-then-iPhone-passcode.
        case authenticate(requestId: String, biometricOnly: Bool, reason: String)
        case biometryInfo(requestId: String)
        /// The Cardio tab's START button: open the live GPS tracker.
        case startLiveCardio(LiveCardioRequest)
        /// The web app stored these finished live sessions — drop them from
        /// the native hand-off queue.
        case liveCardioSaved(ids: [String])
    }

    /// What START asks the live tracker for — every number range-checked.
    struct LiveCardioRequest: Equatable {
        enum Activity: String { case running, cycling, walking, hiking }
        let activity: Activity
        let metric: Bool
        let voice: Bool
        /// The suggested session's name when it's being run as a goal.
        let title: String?
        let targetDistanceM: Double?
        let targetDurationSec: Double?
        let targetCalories: Double?
        let weightKg: Double
        let ageYears: Double
        let female: Bool
    }

    /// Request ids round-trip back into JS, so keep them to a safe charset.
    static func safeRequestId(_ v: Any?) -> String? {
        guard let s = v as? String, (1...40).contains(s.count),
              s.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "_" || $0 == "-") }) else { return nil }
        return s
    }

    struct Reminder: Equatable {
        let id: String
        let fireAt: DateComponents   // local calendar date + time
        let title: String
        let body: String
    }
    static let maxReminders = 64

    /// 'YYYY-MM-DDTHH:MM' (local) → components, or nil if malformed.
    static func parseLocalDateTime(_ s: String) -> DateComponents? {
        let parts = s.split(separator: "T")
        guard parts.count == 2 else { return nil }
        let d = parts[0].split(separator: "-").compactMap { Int($0) }
        let t = parts[1].split(separator: ":").compactMap { Int($0) }
        guard d.count == 3, t.count == 2,
              (2000...2100).contains(d[0]), (1...12).contains(d[1]), (1...31).contains(d[2]),
              (0...23).contains(t[0]), (0...59).contains(t[1]) else { return nil }
        return DateComponents(year: d[0], month: d[1], day: d[2], hour: t[0], minute: t[1])
    }

    struct SharedFile: Equatable {
        let data: Data
        let filename: String
    }

    static let maxShareFiles = 10
    static let maxShareFilesTotalBytes = 20 * 1024 * 1024
    private static let allowedFileTypes: [String: String] = [
        "text/csv": "csv", "application/json": "json", "text/plain": "txt",
    ]

    /// Letters, digits, space, - _ . only; no path components; forced extension.
    static func safeFilename(_ raw: String?, ext: String) -> String {
        let base = (raw ?? "Jeevan").filter { $0.isLetter || $0.isNumber || " -_.".contains($0) }
        var name = String(base.prefix(80)).trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        if name.isEmpty { name = "Jeevan" }
        if !name.lowercased().hasSuffix("." + ext) { name += "." + ext }
        return name
    }

    /// Ceiling for a shared image, decoded. A 2x Weekly Wrap PNG is well
    /// under 1 MB; anything near this is not a legitimate card.
    static let maxShareImageBytes = 10 * 1024 * 1024

    /// Field-length ceiling applied to every string field below — generous
    /// enough for a real JWT/UUID/email, small enough that a malformed or
    /// hostile payload can't smuggle megabytes through the bridge.
    private static let maxFieldLength = 8192

    static func validate(
        handlerName: String,
        frame: FrameContext,
        body: Any
    ) -> ValidatedMessage? {
        guard handlerName == "jeevanNative" else { return nil }
        guard frame.isMainFrame else { return nil }
        guard let origin = TrustedWebOrigin.Origin(scheme: frame.originScheme, host: frame.originHost, port: frame.originPort),
              isTrusted(origin)
        else { return nil }
        guard let dict = body as? [String: Any] else { return nil }
        guard let type = dict["type"] as? String else { return nil }

        switch type {
        case "openHealthSync":
            // No payload fields — any extra keys are simply ignored, not
            // treated as an error, so this stays forward-compatible.
            return .openHealthSync

        case "silentHealthSync":
            return .silentHealthSync

        case "sessionRefreshed":
            guard
                let accessToken  = string(dict["accessToken"]),
                let refreshToken = string(dict["refreshToken"]),
                let userId       = string(dict["userId"]),
                let email        = string(dict["email"])
            else { return nil }
            return .sessionRefreshed(accessToken: accessToken, refreshToken: refreshToken, userId: userId, email: email)

        case "signOut":
            return .signOut

        case "haptic":
            let allowed = ["selection", "light", "medium", "success", "warning"]
            let style = (dict["style"] as? String) ?? "light"
            return .haptic(style: allowed.contains(style) ? style : "light")

        case "authenticate":
            guard let id = safeRequestId(dict["requestId"]) else { return nil }
            let reason = String(((dict["reason"] as? String) ?? "Unlock your progress photos").prefix(120))
            return .authenticate(requestId: id, biometricOnly: (dict["biometricOnly"] as? Bool) ?? false, reason: reason)

        case "biometryInfo":
            guard let id = safeRequestId(dict["requestId"]) else { return nil }
            return .biometryInfo(requestId: id)

        case "startLiveCardio":
            guard let raw = dict["activity"] as? String,
                  let activity = LiveCardioRequest.Activity(rawValue: raw) else { return nil }
            func number(_ key: String, _ range: ClosedRange<Double>) -> Double? {
                guard let n = dict[key] as? NSNumber, !(dict[key] is Bool) else { return nil }
                let v = n.doubleValue
                return v.isFinite && range.contains(v) ? v : nil
            }
            let title = (dict["title"] as? String)
                .map { String($0.trimmingCharacters(in: .whitespacesAndNewlines).prefix(60)) }
                .flatMap { $0.isEmpty ? nil : $0 }
            return .startLiveCardio(LiveCardioRequest(
                activity: activity,
                metric: (dict["unit"] as? String) == "km",
                voice: (dict["voice"] as? Bool) ?? true,
                title: title,
                targetDistanceM: number("targetDistanceM", 100...500_000),
                targetDurationSec: number("targetDurationSec", 60...86_400),
                targetCalories: number("targetCalories", 10...5_000),
                weightKg: number("weightKg", 25...350) ?? 80,
                ageYears: number("ageYears", 10...120) ?? 0,
                female: (dict["sex"] as? String) == "female"
            ))

        case "liveCardioSaved":
            guard let list = dict["ids"] as? [Any], !list.isEmpty, list.count <= 50 else { return nil }
            let ids = list.compactMap { safeRequestId($0) }
            guard ids.count == list.count else { return nil }
            return .liveCardioSaved(ids: ids)

        case "shareImage":
            // Only an inline PNG/JPEG data URL — never a remote URL the
            // native side would go fetch.
            guard let dataUrl = dict["dataUrl"] as? String,
                  dataUrl.utf8.count <= maxShareImageBytes * 4 / 3 + 64,
                  let comma = dataUrl.firstIndex(of: ",")
            else { return nil }
            let header = dataUrl[..<comma]
            guard header == "data:image/png;base64" || header == "data:image/jpeg;base64",
                  let data = Data(base64Encoded: String(dataUrl[dataUrl.index(after: comma)...])),
                  !data.isEmpty, data.count <= maxShareImageBytes
            else { return nil }
            let raw = (dict["filename"] as? String) ?? "Jeevan.png"
            let safe = String(raw.filter { $0.isLetter || $0.isNumber || " -_.".contains($0) }.prefix(80))
            return .shareImage(data: data, filename: safe.isEmpty ? "Jeevan.png" : safe)

        case "scheduleReminders":
            guard let list = dict["items"] as? [[String: Any]], list.count <= maxReminders else { return nil }
            var out: [Reminder] = []
            for item in list {
                guard let id = item["id"] as? String, !id.isEmpty, id.count <= 64,
                      id.allSatisfy({ $0.isLetter || $0.isNumber || "-_.".contains($0) }),
                      let at = item["fireAt"] as? String, let comps = parseLocalDateTime(at),
                      let title = item["title"] as? String, !title.isEmpty, title.count <= 80,
                      let body = item["body"] as? String, body.count <= 240
                else { return nil }
                out.append(Reminder(id: id, fireAt: comps, title: title, body: body))
            }
            return .scheduleReminders(out)

        case "shareFiles":
            guard let list = dict["files"] as? [[String: Any]], !list.isEmpty, list.count <= maxShareFiles else { return nil }
            var files: [SharedFile] = []
            var total = 0
            for item in list {
                guard let mime = item["mimeType"] as? String, let ext = allowedFileTypes[mime],
                      let b64 = item["base64"] as? String,
                      b64.utf8.count <= maxShareFilesTotalBytes * 4 / 3 + 64,
                      let data = Data(base64Encoded: b64), !data.isEmpty
                else { return nil }
                total += data.count
                guard total <= maxShareFilesTotalBytes else { return nil }
                files.append(SharedFile(data: data, filename: safeFilename(item["filename"] as? String, ext: ext)))
            }
            return .shareFiles(files)

        default:
            // Unknown message type — never forwarded to MainTabView.
            return nil
        }
    }

    private static func isTrusted(_ origin: TrustedWebOrigin.Origin) -> Bool {
        if origin == TrustedWebOrigin.production { return true }
        #if DEBUG
        if let override = TrustedWebOrigin.debugOverride, origin == override { return true }
        #endif
        return false
    }

    private static func string(_ value: Any?) -> String? {
        guard let s = value as? String, !s.isEmpty, s.utf8.count <= maxFieldLength else { return nil }
        return s
    }
}
