import AppKit
import ApplicationServices

private let menuBarFollowUpDelay: TimeInterval = 0.8
private let menuBarMessagingTimeout: Float = 0.25

/**
 Finds where the frontmost app's menu titles end, so the left timer can make
 room when an app has many menus (Firefox, Office).

 Event driven, never polled: it reads once when an app becomes active and once
 more a moment later, because some apps fill their menu bar after activating.
 It reads only the frames of the menu bar items (no titles), off the main
 thread, with a short Accessibility timeout so a hung app cannot stall Tempo.
 Without Accessibility permission it reports nothing and the timers keep
 their regular layout.
 */
@MainActor
final class NotchMenuBarMonitor {

  private let onChange: (CGFloat?) -> Void
  private let queue = DispatchQueue(label: "Tempo.NotchMenuBarMonitor", qos: .utility)
  private var activationObserver: NSObjectProtocol?
  private var followUp: DispatchWorkItem?
  /// Bumped on every read, so a late answer for an app that is no longer in
  /// front is dropped.
  private var generation = 0
  private var notchMidX: CGFloat = 0
  private var menuBarTop: CGFloat = 0
  private var menuBarHeight: CGFloat = 0
  private(set) var menuMaxX: CGFloat?

  /// - Parameter onChange: the global x (Quartz and AppKit share it) where the
  ///   last menu title left of the notch ends, or nil when unknown.
  init(onChange: @escaping (CGFloat?) -> Void) {
    self.onChange = onChange
  }

  /// All values in global Quartz coordinates (origin at the top-left of the
  /// primary display).
  func updateGeometry(notchMidX: CGFloat, menuBarTop: CGFloat, menuBarHeight: CGFloat) {
    guard notchMidX != self.notchMidX || menuBarTop != self.menuBarTop || menuBarHeight != self.menuBarHeight else { return }
    self.notchMidX = notchMidX
    self.menuBarTop = menuBarTop
    self.menuBarHeight = menuBarHeight
    if activationObserver != nil { frontmostChanged() }
  }

  func start() {
    guard activationObserver == nil else { return }
    activationObserver = NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
    ) { [weak self] _ in
      Task { @MainActor in self?.frontmostChanged() }
    }
    frontmostChanged()
  }

  func stop() {
    if let activationObserver { NSWorkspace.shared.notificationCenter.removeObserver(activationObserver) }
    activationObserver = nil
    followUp?.cancel()
    followUp = nil
    generation += 1
  }

  private func frontmostChanged() {
    followUp?.cancel()
    read()
    let work = DispatchWorkItem { [weak self] in
      Task { @MainActor in self?.read() }
    }
    followUp = work
    DispatchQueue.main.asyncAfter(deadline: .now() + menuBarFollowUpDelay, execute: work)
  }

  private func read() {
    generation += 1
    let current = generation
    guard AXIsProcessTrusted(), let app = NSWorkspace.shared.frontmostApplication, menuBarHeight > 0 else {
      publish(nil)
      return
    }
    let pid = app.processIdentifier
    let midX = notchMidX, top = menuBarTop, height = menuBarHeight
    queue.async { [weak self] in
      let edge = Self.menuMaxX(pid: pid, notchMidX: midX, menuBarTop: top, menuBarHeight: height)
      Task { @MainActor in
        guard let self, self.generation == current else { return }
        self.publish(edge)
      }
    }
  }

  private func publish(_ edge: CGFloat?) {
    guard edge != menuMaxX else { return }
    menuMaxX = edge
    onChange(edge)
  }

  nonisolated private static func menuMaxX(pid: pid_t, notchMidX: CGFloat, menuBarTop: CGFloat, menuBarHeight: CGFloat) -> CGFloat? {
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, menuBarMessagingTimeout)
    var menuBarValue: CFTypeRef?
    guard AXUIElementCopyAttributeValue(app, kAXMenuBarAttribute as CFString, &menuBarValue) == .success,
          let menuBarValue, CFGetTypeID(menuBarValue) == AXUIElementGetTypeID() else { return nil }
    let menuBar = menuBarValue as! AXUIElement
    AXUIElementSetMessagingTimeout(menuBar, menuBarMessagingTimeout)
    var itemsValue: CFTypeRef?
    guard AXUIElementCopyAttributeValue(menuBar, kAXChildrenAttribute as CFString, &itemsValue) == .success,
          let items = itemsValue as? [AXUIElement] else { return nil }
    // Titles run left to right, so the last one left of the notch is usually
    // the last item: one or two frame reads per activation.
    for item in items.reversed() {
      AXUIElementSetMessagingTimeout(item, menuBarMessagingTimeout)
      guard let frame = frame(of: item) else { continue }
      // The menu bar is on another display: nothing to make room for here.
      guard abs(frame.minY - menuBarTop) <= 2, frame.height <= menuBarHeight + 2 else { return nil }
      // macOS moves titles that do not fit to the right of the notch.
      if frame.minX >= notchMidX { continue }
      return frame.width > 0 ? frame.maxX : nil
    }
    return nil
  }

  nonisolated private static func frame(of element: AXUIElement) -> CGRect? {
    var positionValue: CFTypeRef?
    var sizeValue: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, kAXPositionAttribute as CFString, &positionValue) == .success,
          AXUIElementCopyAttributeValue(element, kAXSizeAttribute as CFString, &sizeValue) == .success,
          let positionValue, let sizeValue,
          CFGetTypeID(positionValue) == AXValueGetTypeID(), CFGetTypeID(sizeValue) == AXValueGetTypeID() else { return nil }
    var origin = CGPoint.zero
    var size = CGSize.zero
    guard AXValueGetValue(positionValue as! AXValue, .cgPoint, &origin),
          AXValueGetValue(sizeValue as! AXValue, .cgSize, &size) else { return nil }
    return CGRect(origin: origin, size: size)
  }

  deinit {
    followUp?.cancel()
    if let activationObserver { NSWorkspace.shared.notificationCenter.removeObserver(activationObserver) }
  }
}
