import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import Vision

// Probe only the app spawned by the Python fixture. No permission prompts,
// no full-display capture, and no events posted to another app or the session.
func emit(_ value: [String: Any]) -> Never {
    let data = try! JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
    print(String(data: data, encoding: .utf8)!)
    exit(0)
}
func windowInfo(_ pid: pid_t) -> [String: Any]? {
    guard let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
        return nil
    }
    let owned = windows.compactMap { info -> [String: Any]? in
        guard let owner = info[kCGWindowOwnerPID as String] as? NSNumber, owner.int32Value == pid,
              let layer = info[kCGWindowLayer as String] as? NSNumber, layer.intValue == 0,
              let bounds = info[kCGWindowBounds as String] as? [String: Any],
              let x = bounds["X"] as? NSNumber, let y = bounds["Y"] as? NSNumber,
              let width = bounds["Width"] as? NSNumber, width.doubleValue >= 900,
              let height = bounds["Height"] as? NSNumber, height.doubleValue >= 580,
              let id = info[kCGWindowNumber as String] as? NSNumber else { return nil }
        return ["id": id.uint32Value, "x": x.doubleValue, "y": y.doubleValue,
                "width": width.doubleValue, "height": height.doubleValue]
    }
    return owned.count == 1 ? owned[0] : nil
}
func attribute(_ item: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(item, name as CFString, &value) == .success else { return nil }
    return value
}
func axButton(_ app: AXUIElement, _ point: CGPoint, _ expected: String) -> AXUIElement? {
    var found: AXUIElement?
    guard AXUIElementCopyElementAtPosition(app, Float(point.x), Float(point.y), &found) == .success else { return nil }
    for _ in 0..<6 {
        guard let item = found else { return nil }
        let role = attribute(item, kAXRoleAttribute as String) as? String
        let labels = [kAXTitleAttribute as String, kAXDescriptionAttribute as String, kAXHelpAttribute as String]
            .compactMap { attribute(item, $0) as? String }
        if role == "AXButton" && labels.contains(where: { $0.contains(expected) }) {
            return item
        }
        guard let parent = attribute(item, kAXParentAttribute as String), CFGetTypeID(parent) == AXUIElementGetTypeID() else { return nil }
        found = (parent as! AXUIElement)
    }
    return nil
}
func visibleText(_ value: CFTypeRef?) -> String? {
    if let string = value as? String { return string }
    if let attributed = value as? NSAttributedString { return attributed.string }
    return nil
}
let args = CommandLine.arguments
// Read only the actual window image saved by the probe. Vision processes on
// the hosted Mac, not via any external OCR service or renderer mock.
if args.count == 3 && args[1] == "ocr" {
    let file = URL(fileURLWithPath: args[2])
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    do {
        let supported = try request.supportedRecognitionLanguages()
        let languages = ["zh-Hans", "en-US"].filter { supported.contains($0) }
        guard !languages.isEmpty else {
            emit(["status": "unavailable", "reason": "Vision has no Simplified Chinese or English recognition"])
        }
        request.recognitionLanguages = languages
        try VNImageRequestHandler(url: file, options: [:]).perform([request])
        let lines: [[String: Any]] = (request.results ?? []).prefix(150).compactMap { observation in
            guard let text = observation.topCandidates(1).first else { return nil }
            return ["text": String(text.string.prefix(240)), "confidence": Double(text.confidence),
                    "bounds": [Double(observation.boundingBox.minX), Double(observation.boundingBox.minY),
                               Double(observation.boundingBox.width), Double(observation.boundingBox.height)]]
        }
        emit(["status": "available", "languages": languages, "lines": lines])
    } catch {
        emit(["status": "unavailable", "reason": "Vision OCR failed: " + String(describing: error)])
    }
}
// LaunchServices starts the app independently of /usr/bin/open. Find only
// the newly extracted bundle by its exact canonical bundle URL, not its name.
if args.count == 3 && args[1] == "find" {
    let expected = URL(fileURLWithPath: args[2]).resolvingSymlinksInPath().standardizedFileURL.path
    let matches = NSRunningApplication.runningApplications(withBundleIdentifier: "studio.orbit.desktop").filter {
        $0.bundleURL?.resolvingSymlinksInPath().standardizedFileURL.path == expected && !$0.isTerminated
    }
    if matches.count == 1 {
        emit(["status": "available", "pid": matches[0].processIdentifier])
    }
    emit(["status": "unavailable", "reason": "exact extracted bundle not registered"])
}
guard args.count >= 3, let pid = Int32(args[2]), pid > 1,
      let app = NSRunningApplication(processIdentifier: pid), app.bundleIdentifier == "studio.orbit.desktop" else {
    emit(["status": "unavailable", "reason": "isolated Uwa process not registered with AppKit"])
}
if args[1] == "inspect" {
    guard CGPreflightScreenCaptureAccess() else {
        emit(["status": "unavailable", "reason": "Screen Recording permission unavailable (not requested)"])
    }
    _ = app.activate(options: [.activateIgnoringOtherApps])
    for _ in 0..<32 {
        if let window = windowInfo(pid) {
            emit(["status": "available", "window": window,
                  "accessibility": AXIsProcessTrusted(), "post_events": CGPreflightPostEventAccess()])
        }
        Thread.sleep(forTimeInterval: 0.25)
    }
    emit(["status": "unavailable", "reason": "no single onscreen isolated Uwa window"])
}
// Inspect only the launched fixture's native accessibility tree. The
// initial boot uses bot.import; the Python verifier first checks that actual
// GUI-created private DB exists before running any standalone CLI request.
if args[1] == "health" && args.count == 4 {
    guard AXIsProcessTrusted() else {
        emit(["status": "unavailable", "reason": "Accessibility permission unavailable (not requested)"])
    }
    guard let id = UInt32(args[3]), let window = windowInfo(pid), window["id"] as? UInt32 == id else {
        emit(["status": "failed", "reason": "original native window not available for AX health check"])
    }
    let root = AXUIElementCreateApplication(pid)
    _ = AXUIElementSetMessagingTimeout(root, 1.0)
    var nodes = [root], cursor = 0
    var records: [[String: Any]] = []
    while cursor < nodes.count && cursor < 320 {
        let item = nodes[cursor]
        cursor += 1
        var texts: [String] = []
        for key in [kAXTitleAttribute as String, kAXDescriptionAttribute as String,
                    kAXValueAttribute as String, kAXHelpAttribute as String,
                    kAXRoleDescriptionAttribute as String, kAXIdentifierAttribute as String] {
            if let value = visibleText(attribute(item, key)), !value.isEmpty {
                let clipped = String(value.prefix(240))
                if !texts.contains(clipped) { texts.append(clipped) }
            }
        }
        let role = visibleText(attribute(item, kAXRoleAttribute as String)) ?? ""
        if !texts.isEmpty || !role.isEmpty {
            records.append(["role": role, "texts": texts])
        }
        let children = attribute(item, kAXChildrenAttribute as String) as? [AXUIElement]
        let visible = children?.isEmpty == false ? children : (attribute(item, kAXVisibleChildrenAttribute as String) as? [AXUIElement])
        let contents = visible?.isEmpty == false ? visible : (attribute(item, "AXContents") as? [AXUIElement])
        if let contents = contents {
            nodes.append(contentsOf: contents.prefix(max(0, 320 - nodes.count)))
        }
    }
    emit(["status": "available", "records": records, "examined": cursor])
}
// Action uses the measured icon center, not an unverified coordinate chosen at
// runtime. Validate the same window ID, hit target and explicit prior label.
guard args[1] == "toggle", args.count == 7,
      let requestedID = UInt32(args[3]), let dx = Double(args[4]), let dy = Double(args[5]),
      (92...124).contains(dx), (10...42).contains(dy),
      ["收起侧栏", "展开侧栏"].contains(args[6]),
      let window = windowInfo(pid), window["id"] as? UInt32 == requestedID,
      let x = window["x"] as? Double, let y = window["y"] as? Double else {
    emit(["status": "failed", "reason": "window ID or verified toggle target changed"])
}
let point = CGPoint(x: x + dx, y: y + dy)
_ = app.activate(options: [.activateIgnoringOtherApps])
Thread.sleep(forTimeInterval: 0.3)
if AXIsProcessTrusted(), let button = axButton(AXUIElementCreateApplication(pid), point, args[6]) {
    let result = AXUIElementPerformAction(button, kAXPressAction as CFString)
    // An AX action can return CannotComplete after dispatch; do not post a
    // second click, which could undo a successful first click.
    if result == .success || result == .cannotComplete {
        emit(["status": "posted", "method": "AXPress", "ax_result": result.rawValue])
    }
    emit(["status": "failed", "reason": "AXPress failed", "ax_result": result.rawValue])
}
guard CGPreflightPostEventAccess() else {
    emit(["status": "unavailable", "reason": "matched AX button and permitted CGEvent posting unavailable (not requested)"])
}
guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else {
    emit(["status": "unavailable", "reason": "isolated Uwa app could not become frontmost; no input posted"])
}
guard let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left),
      let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left) else {
    emit(["status": "failed", "reason": "could not create native mouse event"])
}
down.postToPid(pid)
Thread.sleep(forTimeInterval: 0.08)
up.postToPid(pid)
emit(["status": "posted", "method": "CGEvent.postToPid"])
