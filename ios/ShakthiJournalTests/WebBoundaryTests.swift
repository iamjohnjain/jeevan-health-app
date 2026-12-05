import XCTest
import WebKit
import CoreLocation
@testable import Jeevan

/// Covers the pure, WebKit-independent trust-boundary logic added in
/// Milestone 1B — TrustedWebOrigin, WebNavigationPolicy, DeepLinkValidator,
/// and BridgeMessageValidator, plus the Milestone 1B Remediation additions
/// (`WebBoundaryState.showsFullScreenOverlay`, popup navigation-type
/// mapping, the `signOut` bridge message). These instantiate no WKWebView
/// at all — true WKWebView integration tests (the auth-cleanup JS
/// injection against a live page) live in
/// WebSessionBoundaryIntegrationTests.swift instead.
///
/// `JeevanTests` is a hosted bundle (`TEST_HOST`/`BUNDLE_LOADER` pointing at
/// the app target) — the `WebBoundary` source files are no longer given a
/// second, separate build-file membership in this target's own Sources
/// phase (that used to produce a second, distinct per-module copy of each
/// type, requiring explicit `Jeevan.`-qualification below to disambiguate).
/// Everything here now reaches the app's own types exclusively through
/// `@testable import Jeevan`.
final class WebBoundaryTests: XCTestCase {

    // MARK: - TrustedWebOrigin: allowed

    func test_allowed_exactProductionOrigin() {
        XCTAssertTrue(TrustedWebOrigin.matches(URL(string: "https://jeevan-health-fitness-app.pages.dev")!))
    }

    func test_allowed_withPathQueryAndFragment() {
        XCTAssertTrue(TrustedWebOrigin.matches(URL(string: "https://jeevan-health-fitness-app.pages.dev/nutrition?quick=photo#top")!))
    }

    func test_allowed_explicitPort443() {
        XCTAssertTrue(TrustedWebOrigin.matches(URL(string: "https://jeevan-health-fitness-app.pages.dev:443/")!))
    }

    // MARK: - TrustedWebOrigin: rejected

    func test_rejected_plainHTTP() {
        XCTAssertFalse(TrustedWebOrigin.matches(URL(string: "http://jeevan-health-fitness-app.pages.dev")!))
    }

    func test_rejected_wrongPort() {
        XCTAssertFalse(TrustedWebOrigin.matches(URL(string: "https://jeevan-health-fitness-app.pages.dev:444")!))
    }

    func test_rejected_lookalikeSuffixDomain() {
        XCTAssertFalse(TrustedWebOrigin.matches(URL(string: "https://jeevan-health-fitness-app.pages.dev.evil.example")!))
    }

    func test_rejected_lookalikePrefixDomain() {
        XCTAssertFalse(TrustedWebOrigin.matches(URL(string: "https://evil-jeevan-health-fitness-app.pages.dev")!))
    }

    func test_rejected_userinfoHost() {
        // URL(string:) parses "...@evil.example" as userinfo on host evil.example —
        // either way this must not be treated as the trusted origin.
        XCTAssertFalse(TrustedWebOrigin.matches(URL(string: "https://jeevan-health-fitness-app.pages.dev@evil.example")!))
    }

    func test_rejected_subdomain() {
        XCTAssertFalse(TrustedWebOrigin.matches(URL(string: "https://sub.jeevan-health-fitness-app.pages.dev")!))
    }

    func test_rejected_legacyShakthiOrigin() {
        XCTAssertFalse(TrustedWebOrigin.matches(URL(string: "https://shakthi-journal.pages.dev")!))
    }

    func test_rejected_localhost() {
        XCTAssertFalse(TrustedWebOrigin.matches(URL(string: "http://localhost:5173")!))
        XCTAssertFalse(TrustedWebOrigin.matches(URL(string: "https://localhost")!))
    }

    func test_rejected_fileScheme() {
        XCTAssertFalse(TrustedWebOrigin.matches(URL(string: "file:///etc/passwd")!))
    }

    func test_rejected_javascriptScheme() {
        XCTAssertFalse(TrustedWebOrigin.matches(URL(string: "javascript:alert(1)")!))
    }

    func test_rejected_dataScheme() {
        XCTAssertFalse(TrustedWebOrigin.matches(URL(string: "data:text/html,hi")!))
    }

    func test_rejected_malformedURL() {
        XCTAssertNil(URL(string: ""))
        // A URL with an empty host string is treated as untrusted, not a crash.
        if let noHost = URL(string: "https://") {
            XCTAssertFalse(TrustedWebOrigin.matches(noHost))
        }
    }

    // MARK: - WebNavigationPolicy

    private let trusted = URL(string: "https://jeevan-health-fitness-app.pages.dev/nutrition")!
    private let external = URL(string: "https://example.com")!
    private let httpTrustedHost = URL(string: "http://jeevan-health-fitness-app.pages.dev")!

    func test_navigation_trustedOrigin_allowed() {
        XCTAssertEqual(WebNavigationPolicy.decide(url: trusted, kind: .other), .allow)
        XCTAssertEqual(WebNavigationPolicy.decide(url: trusted, kind: .linkActivated), .allow)
    }

    func test_navigation_userClickedExternalLink_opensExternally() {
        XCTAssertEqual(WebNavigationPolicy.decide(url: external, kind: .linkActivated), .openExternally)
    }

    func test_navigation_nonUserInitiatedCrossOrigin_blocked() {
        XCTAssertEqual(WebNavigationPolicy.decide(url: external, kind: .other), .block)
        XCTAssertEqual(WebNavigationPolicy.decide(url: external, kind: .formSubmitted), .block)
        XCTAssertEqual(WebNavigationPolicy.decide(url: external, kind: .backForward), .block)
        XCTAssertEqual(WebNavigationPolicy.decide(url: external, kind: .reload), .block)
    }

    func test_navigation_httpScheme_denied_evenOnTrustedHost() {
        XCTAssertEqual(WebNavigationPolicy.decide(url: httpTrustedHost, kind: .other), .deny)
    }

    func test_navigation_fileScheme_denied() {
        XCTAssertEqual(WebNavigationPolicy.decide(url: URL(string: "file:///etc/passwd")!, kind: .linkActivated), .deny)
    }

    // MARK: - DeepLinkValidator

    func test_deepLink_allowedSnapMealPath() {
        let resolved = DeepLinkValidator.resolve("/nutrition?quick=photo")
        XCTAssertNotNil(resolved)
        XCTAssertTrue(TrustedWebOrigin.matches(resolved!))
    }

    func test_deepLink_schemeRelative_rejected() {
        XCTAssertNil(DeepLinkValidator.resolve("//evil.example"))
    }

    func test_deepLink_absoluteExternalURL_rejected() {
        XCTAssertNil(DeepLinkValidator.resolve("https://evil.example/nutrition?quick=photo"))
    }

    func test_deepLink_javascriptURL_rejected() {
        XCTAssertNil(DeepLinkValidator.resolve("javascript:alert(1)"))
    }

    func test_deepLink_notOnAllowlist_rejected() {
        XCTAssertNil(DeepLinkValidator.resolve("/some/other/path"))
    }

    func test_deepLink_malformedEncodedPath_rejected() {
        XCTAssertNil(DeepLinkValidator.resolve("/nutrition?quick=photo%"))
    }

    // MARK: - BridgeMessageValidator

    private func frame(trusted: Bool, isMainFrame: Bool = true) -> BridgeMessageValidator.FrameContext {
        trusted
            ? .init(isMainFrame: isMainFrame, originScheme: "https", originHost: "jeevan-health-fitness-app.pages.dev", originPort: 443)
            : .init(isMainFrame: isMainFrame, originScheme: "https", originHost: "evil.example", originPort: 443)
    }

    func test_bridge_trustedMainFrame_openHealthSync_accepted() {
        let result = BridgeMessageValidator.validate(
            handlerName: "jeevanNative",
            frame: frame(trusted: true),
            body: ["type": "openHealthSync"]
        )
        XCTAssertEqual(result, .openHealthSync)
    }

    func test_bridge_shareImage_pngDataUrl_accepted() {
        let png = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        let result = BridgeMessageValidator.validate(
            handlerName: "jeevanNative",
            frame: frame(trusted: true),
            body: ["type": "shareImage", "dataUrl": "data:image/png;base64," + png.base64EncodedString(), "filename": "Weekly Wrap 2026-11-23.png"]
        )
        XCTAssertEqual(result, .shareImage(data: png, filename: "Weekly Wrap 2026-11-23.png"))
    }

    func test_bridge_shareImage_rejectsRemoteUrlAndUntrustedOrigin() {
        XCTAssertNil(BridgeMessageValidator.validate(
            handlerName: "jeevanNative", frame: frame(trusted: true),
            body: ["type": "shareImage", "dataUrl": "https://evil.example/x.png"]))
        XCTAssertNil(BridgeMessageValidator.validate(
            handlerName: "jeevanNative", frame: frame(trusted: true),
            body: ["type": "shareImage", "dataUrl": "data:text/html;base64,PGgxPg=="]))
        XCTAssertNil(BridgeMessageValidator.validate(
            handlerName: "jeevanNative", frame: frame(trusted: false),
            body: ["type": "shareImage", "dataUrl": "data:image/png;base64,iVBORw0KGgo="]))
    }

    func test_bridge_shareImage_sanitizesFilename() {
        let result = BridgeMessageValidator.validate(
            handlerName: "jeevanNative", frame: frame(trusted: true),
            body: ["type": "shareImage", "dataUrl": "data:image/png;base64,iVBORw0KGgo=", "filename": "../../etc/passwd"])
        guard case .shareImage(_, let name)? = result else { return XCTFail("expected shareImage") }
        XCTAssertFalse(name.contains("/"))
    }

    func test_bridge_trustedMainFrame_silentHealthSync_accepted() {
        let result = BridgeMessageValidator.validate(
            handlerName: "jeevanNative",
            frame: frame(trusted: true),
            body: ["type": "silentHealthSync"]
        )
        XCTAssertEqual(result, .silentHealthSync)
    }

    func test_bridge_silentHealthSync_rejected_fromUntrustedFrame() {
        let result = BridgeMessageValidator.validate(
            handlerName: "jeevanNative",
            frame: frame(trusted: false),
            body: ["type": "silentHealthSync"]
        )
        XCTAssertNil(result)
    }

    func test_bridge_trustedSubframe_rejected() {
        let result = BridgeMessageValidator.validate(
            handlerName: "jeevanNative",
            frame: frame(trusted: true, isMainFrame: false),
            body: ["type": "openHealthSync"]
        )
        XCTAssertNil(result)
    }

    func test_bridge_untrustedMainFrame_rejected() {
        let result = BridgeMessageValidator.validate(
            handlerName: "jeevanNative",
            frame: frame(trusted: false),
            body: ["type": "openHealthSync"]
        )
        XCTAssertNil(result)
    }

    func test_bridge_unknownMessageType_rejected() {
        let result = BridgeMessageValidator.validate(
            handlerName: "jeevanNative",
            frame: frame(trusted: true),
            body: ["type": "somethingElse"]
        )
        XCTAssertNil(result)
    }

    func test_bridge_invalidPayload_missingFields_rejected() {
        let result = BridgeMessageValidator.validate(
            handlerName: "jeevanNative",
            frame: frame(trusted: true),
            body: ["type": "sessionRefreshed", "accessToken": "abc"] // missing refreshToken/userId/email
        )
        XCTAssertNil(result)
    }

    func test_bridge_wrongHandlerName_rejected() {
        let result = BridgeMessageValidator.validate(
            handlerName: "somethingElse",
            frame: frame(trusted: true),
            body: ["type": "openHealthSync"]
        )
        XCTAssertNil(result)
    }

    func test_bridge_nonDictionaryBody_rejected() {
        let result = BridgeMessageValidator.validate(
            handlerName: "jeevanNative",
            frame: frame(trusted: true),
            body: "not a dictionary"
        )
        XCTAssertNil(result)
    }

    func test_bridge_validSessionRefreshed_accepted() {
        let result = BridgeMessageValidator.validate(
            handlerName: "jeevanNative",
            frame: frame(trusted: true),
            body: [
                "type": "sessionRefreshed",
                "accessToken": "at", "refreshToken": "rt",
                "userId": "u1", "email": "a@b.com",
            ]
        )
        XCTAssertEqual(result, .sessionRefreshed(accessToken: "at", refreshToken: "rt", userId: "u1", email: "a@b.com"))
    }

    func test_bridge_signOut_accepted_fromTrustedMainFrame() {
        let result = BridgeMessageValidator.validate(
            handlerName: "jeevanNative",
            frame: frame(trusted: true),
            body: ["type": "signOut"]
        )
        XCTAssertEqual(result, .signOut)
    }

    func test_bridge_signOut_rejected_fromUntrustedFrame() {
        let result = BridgeMessageValidator.validate(
            handlerName: "jeevanNative",
            frame: frame(trusted: false),
            body: ["type": "signOut"]
        )
        XCTAssertNil(result)
    }

    // MARK: - WebBoundaryState.showsFullScreenOverlay (Remediation)

    func test_overlay_readyState_doesNotShowFullScreenOverlay() {
        XCTAssertFalse(WebBoundaryState.ready.showsFullScreenOverlay)
    }

    func test_overlay_blockedNavigation_doesNotShowFullScreenOverlay() {
        // The specific regression this guards: a blocked navigation must
        // render only its small banner, never the full-screen black
        // overlay — the real page underneath was never actually replaced.
        XCTAssertFalse(WebBoundaryState.blockedNavigation.showsFullScreenOverlay)
    }

    func test_overlay_everyOtherState_showsFullScreenOverlay() {
        for state: WebBoundaryState in [.loading, .offline, .serverError, .sessionExpired, .processTerminated] {
            XCTAssertTrue(state.showsFullScreenOverlay, "\(state) should show the full-screen overlay")
        }
    }

    // MARK: - Popup navigation-type preservation (Remediation)

    func test_popupNavigationKind_userActivatedLink_mapsToLinkActivated() {
        // The specific regression this guards: a real target="_blank" tap
        // (WebKit reports .linkActivated) was previously hardcoded to
        // `.other` for the popup path, which made a genuine user-clicked
        // external link get blocked in-app instead of opening in Safari.
        XCTAssertEqual(WebAppView.Coordinator.navigationKind(for: .linkActivated), .linkActivated)
    }

    func test_popupNavigationKind_scriptOpened_mapsToOther() {
        XCTAssertEqual(WebAppView.Coordinator.navigationKind(for: .other), .other)
    }

    func test_popupDecision_userActivatedExternalLink_opensExternally() {
        let kind = WebAppView.Coordinator.navigationKind(for: .linkActivated)
        XCTAssertEqual(WebNavigationPolicy.decide(url: external, kind: kind), .openExternally)
    }

    func test_popupDecision_scriptOpenedExternalPopup_blocked() {
        let kind = WebAppView.Coordinator.navigationKind(for: .other)
        XCTAssertEqual(WebNavigationPolicy.decide(url: external, kind: kind), .block)
    }

    // MARK: - sessionRefreshed access/refresh token pairing (Remediation #3)

    func test_sessionRefreshed_matchingAccessAndRefreshUser_accepted() {
        XCTAssertTrue(AuthManager.isPairedIdentity(
            accessUser: "user-1", refreshUser: "user-1", claimedUserId: "user-1"
        ))
    }

    func test_sessionRefreshed_validAccessTokenPairedWithUnrelatedRefreshToken_rejected() {
        // The specific attack this guards: a genuinely verified, valid
        // access token for user-1 arriving paired with a refresh token
        // that exchanges to a DIFFERENT user (or simply doesn't belong to
        // user-1) must be rejected outright — checking only the access
        // token was the gap the prior implementation had.
        XCTAssertFalse(AuthManager.isPairedIdentity(
            accessUser: "user-1", refreshUser: "user-2", claimedUserId: "user-1"
        ))
    }

    func test_sessionRefreshed_accessAndRefreshAgreeButDisagreeWithClaimedUserId_rejected() {
        XCTAssertFalse(AuthManager.isPairedIdentity(
            accessUser: "user-1", refreshUser: "user-1", claimedUserId: "user-2"
        ))
    }

    // MARK: - Live GPS bridge messages

    func test_bridge_startLiveCardio_validatesAndClamps() {
        let result = BridgeMessageValidator.validate(
            handlerName: "jeevanNative", frame: frame(trusted: true),
            body: ["type": "startLiveCardio", "activity": "cycling", "unit": "km", "voice": false,
                   "title": "  Tempo Ride  ", "targetDistanceM": 20000, "targetDurationSec": 5,
                   "weightKg": 82.5, "ageYears": 34, "sex": "female"])
        guard case .startLiveCardio(let r)? = result else { return XCTFail("expected startLiveCardio") }
        XCTAssertEqual(r.activity, .cycling)
        XCTAssertTrue(r.metric)
        XCTAssertFalse(r.voice)
        XCTAssertEqual(r.title, "Tempo Ride")
        XCTAssertEqual(r.targetDistanceM, 20000)
        XCTAssertNil(r.targetDurationSec)          // 5 s is out of range → dropped
        XCTAssertEqual(r.weightKg, 82.5)
        XCTAssertTrue(r.female)
    }

    func test_bridge_startLiveCardio_rejectsUnknownActivityAndUntrustedFrame() {
        XCTAssertNil(BridgeMessageValidator.validate(
            handlerName: "jeevanNative", frame: frame(trusted: true),
            body: ["type": "startLiveCardio", "activity": "teleport"]))
        XCTAssertNil(BridgeMessageValidator.validate(
            handlerName: "jeevanNative", frame: frame(trusted: false),
            body: ["type": "startLiveCardio", "activity": "running"]))
        XCTAssertNil(BridgeMessageValidator.validate(
            handlerName: "jeevanNative", frame: frame(trusted: true, isMainFrame: false),
            body: ["type": "startLiveCardio", "activity": "running"]))
    }

    func test_bridge_liveCardioSaved_requiresSafeIds() {
        XCTAssertEqual(BridgeMessageValidator.validate(
            handlerName: "jeevanNative", frame: frame(trusted: true),
            body: ["type": "liveCardioSaved", "ids": ["6F1C2B9A-0D3E-4C55-9E21-7A0B5C3D2E10"]]),
            .liveCardioSaved(ids: ["6F1C2B9A-0D3E-4C55-9E21-7A0B5C3D2E10"]))
        XCTAssertNil(BridgeMessageValidator.validate(
            handlerName: "jeevanNative", frame: frame(trusted: true),
            body: ["type": "liveCardioSaved", "ids": ["../etc/passwd"]]))
        XCTAssertNil(BridgeMessageValidator.validate(
            handlerName: "jeevanNative", frame: frame(trusted: true),
            body: ["type": "liveCardioSaved", "ids": []]))
    }

    func test_liveRoute_thinsLongPathsAndKeepsEnds() {
        let pts = (0..<5000).map { CLLocationCoordinate2D(latitude: 37 + Double($0) * 1e-5, longitude: -122 + sin(Double($0) / 200) * 1e-3) }
        let thin = LiveRoute.thin(pts, maxPoints: 800)
        XCTAssertLessThanOrEqual(thin.count, 800)
        XCTAssertEqual(thin.first?.latitude, pts.first?.latitude)
        XCTAssertEqual(thin.last?.latitude, pts.last?.latitude)
    }
}
