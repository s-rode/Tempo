import AppKit
import Combine
import CoreGraphics
import Foundation
import SwiftUI

private let protocolVersion = 5
private let panelWidth: CGFloat = 520
// The native panel stays large enough to animate in place, but the visible
// shape and hit region use the exact current content height below.
private let panelHeight: CGFloat = 212
private let maximumExpandedPanelHeight: CGFloat = 192
// The normal details view has a compact final command row. Reserve one
// additional macOS spacing unit beneath it so its native 22-point controls
// are never clipped by the shape or hit-testing region.
private let normalExpandedPanelHeight: CGFloat = 152
// A personal distraction reminder includes two readable lines of local copy
// plus compact actions. It remains below the fixed host maximum, while the
// visible notch shape and hit region match this exact content height.
private let distractionNoticeExpandedPanelHeight: CGFloat = 170
private let normalChooserExpandedPanelHeight: CGFloat = 166
private let sessionExpandedPanelHeight: CGFloat = 192
// Keep the compact companion visually quieter than ordinary menu-bar items.
// These deliberately follow Tempo's light, compact dashboard controls rather
// than looking like two miniature floating windows.
private let pillWidth: CGFloat = 78
private let pillHeight: CGFloat = 21
private let notchGap: CGFloat = 8
// The light style opens a separate card this far below the menu bar.
private let lightCardGap: CGFloat = 6

/// How the notch timers look. Classic is the original pair of black pills;
/// Light draws ring and time straight on the menu bar, like a status item;
/// Dark puts the same ring and time in a quiet black capsule.
enum NotchStyle: String { case classic, light, dark }

/// Set from each status before it is published, read while drawing. Only the
/// main thread touches it; the root view's identity changes with it.
private var activeNotchStyle: NotchStyle = .light

/// Text and hairlines in the open notch: white on black, ink on the light card.
private var notchInk: Color {
  activeNotchStyle == .light ? Color(red: 0.141, green: 0.153, blue: 0.133) : .white
}
private let notchPaper = Color(red: 0.973, green: 0.969, blue: 0.957)
// A clear red, so a distraction reads at a glance beside the white ring.
private let distractionRed = Color(red: 0.89, green: 0.30, blue: 0.27)
// Status colours: system colours on black, calmer Sage colours on paper.
private var notchGreen: Color {
  activeNotchStyle == .light ? Color(red: 0.416, green: 0.490, blue: 0.298) : .green
}
private var notchRed: Color {
  activeNotchStyle == .light ? Color(red: 0.71, green: 0.30, blue: 0.24) : .red
}
private var notchOrange: Color {
  activeNotchStyle == .light ? Color(red: 0.74, green: 0.52, blue: 0.16) : .orange
}

struct HelperCategory: Codable, Identifiable {
  let id: String
  let name: String
  let color: String?
  let isProductive: Bool

  enum CodingKeys: String, CodingKey { case id = "_id", name, color, isProductive }
}

struct StreakClockPayload: Codable {
  let accumulatedMs: Double
  let runningSinceMs: Double?
}

struct FocusTransitionNotice: Codable, Equatable {
  let id: String
  let kind: String
  let runId: String
  let phaseId: String
  let phaseIndex: Int
  let occurredAtMs: Double
  let goal: String?
  let breakDurationMs: Double?

  var canAddTime: Bool {
    ["focus_complete", "pomodoro_complete", "task_target_reached"].contains(kind)
  }

  /// The next break or work block waits for an explicit start, so the card stays.
  var waitsForStart: Bool {
    ["break_started", "break_complete"].contains(kind)
  }
}

/**
 A live-only reminder mirrored from the same event as Notification Center.
 The helper never persists this message or any browser/activity content.
 */
struct DistractionAttentionNotice: Codable, Equatable {
  let id: String
  let eventId: String
  let title: String
  let body: String
  let occurredAtMs: Double
}

struct CalendarPauseNotice: Codable, Equatable {
  let id: String
  let title: String
  let calendarName: String
  let startMs: Double
  let endMs: Double
  let preview: Bool?
}

struct StatusPayload: Codable {
  let latestStatus: String?
  let dailyProductiveMs: Double
  let dailyUnproductiveMs: Double
  let dailyProductiveClock: StreakClockPayload?
  let dailyUnproductiveClock: StreakClockPayload?
  let productiveClock: StreakClockPayload?
  let distractedClock: StreakClockPayload?
  let provisionalDistractionStartedAtMs: Double?
  let productiveStreakMs: Double?
  let distractedStreakMs: Double?
  let statusStartedAtMs: Double?
  let animateTimerDigits: Bool?
  let showTimerSeconds: Bool?
  let categoryDetails: HelperCategory?
  let availableCategories: [HelperCategory]?
  let activitySource: String?
  let activityName: String?
  let activitySummary: String?
  let activityUrl: String?
  let categoryReasoning: String?
  let classificationStatus: String?
  let nudgeTitle: String?
  let nudgeBody: String?
  let eventIds: [String]?
  let runtimeMode: String?
  let trackingState: String?
  let suspensionReasons: [String]?
  let suspendedAtMs: Double?
  let pausedUntilMs: Double?
  let phaseRemainingMs: Double?
  let phaseRemainingSampledAtMs: Double?
  let phaseDurationMs: Double?
  let phaseGoal: String?
  let phaseKind: String?
  let phaseIndex: Int?
  let taskCheckpointReached: Bool?
  let sessionTransitionAlertsEnabled: Bool?
  let playSessionTransitionChime: Bool?
  let showDistractionNotchAlerts: Bool?
  let transitionNotice: FocusTransitionNotice?
  /// "classic", "light" or "dark"; missing means light.
  var notchStyle: String? = nil
  /// When set, the focus ring fills toward this much focused time today.
  var dailyFocusGoalMs: Double? = nil
  /// Opaque id of a foreground capture that has no stored event yet.
  var correctionCaptureId: String? = nil
  /// Start of the current continuous distraction; nil while not distracted.
  var distractionStreakStartedAtMs: Double? = nil
  /// After this long the notch opens with the current task; nil is off.
  var pullBackAfterMs: Double? = nil
  /// awaiting_goal, awaiting_start, running, suspended or completed.
  var phaseState: String? = nil
  /// The current work block, counted from 1, and the blocks in the cycle.
  var workBlockNumber: Int? = nil
  var workBlockCount: Int? = nil
}

struct CommandEnvelope: Codable {
  let version: Int
  let type: String
  let payload: StatusPayload?
  let requestId: String?
  let ok: Bool?
  let message: String?
  let action: String?
  let durationMinutes: Int?
  let distractionNotice: DistractionAttentionNotice?
  let calendarNotice: CalendarPauseNotice?
}

final class TempoNotchPanel: NSPanel {
  var acceptsKeyboardControls = false
  override var canBecomeKey: Bool { acceptsKeyboardControls }
  override var canBecomeMain: Bool { false }
}

final class PassthroughHostingView: NSHostingView<AnyView> {
  weak var controller: NotchController?

  init(rootView: AnyView, controller: NotchController) {
    self.controller = controller
    super.init(rootView: rootView)
    wantsLayer = true
    layer?.backgroundColor = NSColor.clear.cgColor
  }

  required init(rootView: AnyView) {
    super.init(rootView: rootView)
    wantsLayer = true
    layer?.backgroundColor = NSColor.clear.cgColor
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  override var isOpaque: Bool { false }

  override func hitTest(_ point: NSPoint) -> NSView? {
    guard let controller else { return nil }
    return controller.interactionRects(isFlipped: isFlipped).contains(where: { $0.contains(point) })
      ? super.hitTest(point)
      : nil
  }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    DispatchQueue.main.async { [weak self] in self?.refreshInteractionRegions() }
  }

  override func layout() {
    super.layout()
    // AppKit can assign hosting-view bounds after the panel is first framed.
    // Refreshing here keeps pointer conversion aligned with the final bounds.
    DispatchQueue.main.async { [weak self] in self?.refreshInteractionRegions() }
  }

  func refreshInteractionRegions() {
    controller?.refreshPointerInteraction()
  }
}

struct NotchGeometry {
  let screen: NSScreen
  let notchWidth: CGFloat
  let menuBarHeight: CGFloat
}

@MainActor
final class NotchController: NSObject, ObservableObject {
  @Published var status = StatusPayload(
    latestStatus: "maybe", dailyProductiveMs: 0, dailyUnproductiveMs: 0,
    dailyProductiveClock: StreakClockPayload(accumulatedMs: 0, runningSinceMs: nil),
    dailyUnproductiveClock: StreakClockPayload(accumulatedMs: 0, runningSinceMs: nil),
    productiveClock: StreakClockPayload(accumulatedMs: 0, runningSinceMs: nil),
    distractedClock: StreakClockPayload(accumulatedMs: 0, runningSinceMs: nil),
    provisionalDistractionStartedAtMs: nil,
    productiveStreakMs: 0, distractedStreakMs: 0, statusStartedAtMs: nil, animateTimerDigits: false, showTimerSeconds: true,
    categoryDetails: nil, availableCategories: [], activitySource: nil, activityName: nil,
    activitySummary: nil, activityUrl: nil, categoryReasoning: nil,
    classificationStatus: nil, nudgeTitle: nil, nudgeBody: nil, eventIds: [],
    runtimeMode: "normal", trackingState: "normal", suspensionReasons: [], suspendedAtMs: nil, pausedUntilMs: nil,
    phaseRemainingMs: nil, phaseRemainingSampledAtMs: nil,
    phaseDurationMs: nil, phaseGoal: nil, phaseKind: nil, phaseIndex: nil, taskCheckpointReached: false,
    sessionTransitionAlertsEnabled: true, playSessionTransitionChime: true,
    showDistractionNotchAlerts: true, transitionNotice: nil
  )
  @Published private(set) var pillsSuppressed = false
  @Published var hoveredPill: Int?
  @Published var expanded = false
  @Published var now = Date()
  @Published var chooserOpen = false
  @Published var pausePickerOpen = false
  // Add-time slider on a session-complete notice; closes with the notice.
  @Published var addTimePickerOpen = false
  @Published var addTimeMinutes: Double = 15
  @Published var recategorizeMessage: String?
  /// A correction is on its way; the Work/Distraction choice waits for it.
  @Published private(set) var recategorizeInFlight = false
  private var recategorizeTimeoutWork: DispatchWorkItem?
  @Published var presentedCalendarNotice: CalendarPauseNotice?
  private var calendarAlertWork: DispatchWorkItem?
  @Published var presentedTransitionNotice: FocusTransitionNotice?
  @Published var presentedDistractionNotice: DistractionAttentionNotice?
  /// A distraction has lasted the chosen time: the notch stays open with the
  /// current task until the user returns to work or chooses “Not now”.
  @Published private(set) var pullBackPresented = false
  private var pullBackWork: DispatchWorkItem?
  private var pullBackStreakStartedAtMs: Double?
  private var pullBackSnoozedUntilMs: Double?
  @Published var geometry: NotchGeometry
  /// Whether the menu bar draws light text, so the light style matches it.
  @Published private(set) var menuBarIsDark = true
  private var menuBarProbe: NSStatusItem?
  private var menuBarAppearanceObservation: NSKeyValueObservation?

  private let panel: TempoNotchPanel
  private var hoverOpenWork: DispatchWorkItem?
  private var hoverCloseWork: DispatchWorkItem?
  private var previousStatus: String?
  private var displayClockTimer: DispatchSourceTimer?
  private var globalPointerMonitor: Any?
  private var localPointerMonitor: Any?
  // Only used if AppKit cannot install a mouse monitor.
  private var pointerTimer: DispatchSourceTimer?
  private var overlapMonitor: NotchOverlapMonitor?
  private var menuBarMonitor: NotchMenuBarMonitor?
  /// Where the frontmost app's last menu title left of the notch ends, in
  /// panel coordinates; nil while unknown.
  @Published private(set) var menuMaxX: CGFloat?
  private var pillActivation = NotchPillActivation()
  private var transitionAlertWork: DispatchWorkItem?
  private var distractionAlertWork: DispatchWorkItem?
  private var queuedDistractionNotice: DistractionAttentionNotice?
  private var isHovering = false
  private weak var host: PassthroughHostingView?

  init(panel: TempoNotchPanel, geometry: NotchGeometry) {
    self.panel = panel
    self.geometry = geometry
  }

  func install() {
    let host = PassthroughHostingView(rootView: AnyView(NotchRootView(controller: self)), controller: self)
    self.host = host
    overlapMonitor = NotchOverlapMonitor { [weak self] in self?.setPillsSuppressed($0) }
    menuBarMonitor = NotchMenuBarMonitor { [weak self] in self?.setMenuMaxX(globalX: $0) }
    panel.contentView = host
    observeMenuBarAppearance()
    positionPanel()
    panel.orderFrontRegardless()
    host.refreshInteractionRegions()
    refreshBackgroundWork()
    emit(type: "ready")
    emit(type: "visibilityChanged", extra: ["visible": true])
  }

  /// The menu bar can be dark while the system is light (and the other way
  /// round), so ask a zero-width status item which appearance it draws in.
  private func observeMenuBarAppearance() {
    let item = NSStatusBar.system.statusItem(withLength: 0)
    menuBarProbe = item
    guard let button = item.button else { return }
    let isDark: (NSAppearance) -> Bool = { appearance in
      let match = appearance.bestMatch(from: [.aqua, .darkAqua, .vibrantLight, .vibrantDark])
      return match == .darkAqua || match == .vibrantDark
    }
    menuBarIsDark = isDark(button.effectiveAppearance)
    menuBarAppearanceObservation = button.observe(\.effectiveAppearance, options: [.new]) { [weak self] button, _ in
      let dark = isDark(button.effectiveAppearance)
      Task { @MainActor in
        guard let self, self.menuBarIsDark != dark else { return }
        self.menuBarIsDark = dark
      }
    }
  }

  func positionPanel() {
    geometry = resolveGeometry()
    let frame = geometry.screen.frame
    panel.setFrame(
      NSRect(x: frame.midX - panelWidth / 2, y: frame.maxY - panelHeight, width: panelWidth, height: panelHeight),
      display: true
    )
    refreshOverlapGeometry()
    refreshMenuBarGeometry()
    host?.refreshInteractionRegions()
  }

  /// Room for the left ring timer when the frontmost app's menus reach it;
  /// nil keeps the regular pill. Classic pills keep their fixed layout.
  var leftPillRoom: CGFloat? {
    guard activeNotchStyle != .classic else { return nil }
    return NotchInteractionLayout.leftPillRoom(
      menuMaxX: menuMaxX, notchLeft: (panelWidth - geometry.notchWidth) / 2,
      pillWidth: pillWidth, notchGap: notchGap
    )
  }

  private func refreshMenuBarGeometry() {
    let primaryHeight = CGDisplayBounds(CGMainDisplayID()).height
    let frame = geometry.screen.frame
    menuBarMonitor?.updateGeometry(
      notchMidX: frame.midX, menuBarTop: primaryHeight - frame.maxY, menuBarHeight: geometry.menuBarHeight
    )
  }

  private func setMenuMaxX(globalX: CGFloat?) {
    let local = globalX.map { $0 - panel.frame.minX }
    guard local != menuMaxX else { return }
    menuMaxX = local
    refreshOverlapGeometry()
    refreshPointerInteraction(allowHoverClose: false)
  }

  var expandedContentHeight: CGFloat {
    if presentedCalendarNotice != nil { return 184 }
    if presentedTransitionNotice != nil {
      return presentedTransitionNotice?.canAddTime == true ? 170 : normalExpandedPanelHeight
    }
    if pullBackPresented || presentedDistractionNotice != nil {
      return distractionNoticeExpandedPanelHeight
    }
    let presentsSession = status.runtimeMode != "normal" || status.trackingState == "paused"
    if chooserOpen || pausePickerOpen {
      return presentsSession ? sessionExpandedPanelHeight : normalChooserExpandedPanelHeight
    }
    return presentsSession ? sessionExpandedPanelHeight : normalExpandedPanelHeight
  }

  private var interactionLayout: NotchInteractionLayout {
    NotchInteractionLayout(
      panelWidth: panelWidth, panelHeight: panelHeight,
      notchWidth: geometry.notchWidth, menuBarHeight: geometry.menuBarHeight,
      pillWidth: pillWidth, notchGap: notchGap, expandedHeight: expandedContentHeight,
      // The card sits lower and adds a little bottom padding of its own.
      cardGap: activeNotchStyle == .light ? lightCardGap + 8 : 0,
      leftPillRoom: leftPillRoom
    )
  }

  func interactionRects(isFlipped: Bool) -> [NSRect] {
    interactionLayout.interactionRects(expanded: expanded, isFlipped: isFlipped, pillsSuppressed: pillsSuppressed)
  }

  private func refreshOverlapGeometry() {
    // Quartz's global origin is the primary display's top-left. AppKit uses
    // its bottom-left, including when Tempo is on a display with another origin.
    let primaryHeight = CGDisplayBounds(CGMainDisplayID()).height
    func quartz(_ rect: CGRect) -> CGRect {
      NotchOverlapPolicy.quartzRect(fromAppKit: rect, primaryDisplayHeight: primaryHeight)
    }
    let frame = geometry.screen.frame
    let notch = CGRect(x: frame.midX - geometry.notchWidth / 2,
                       y: frame.maxY - geometry.menuBarHeight,
                       width: geometry.notchWidth, height: geometry.menuBarHeight)
    let visiblePills = interactionLayout.pillRects(isFlipped: false).map { region in
      CGRect(x: panel.frame.minX + region.minX,
             y: frame.maxY - geometry.menuBarHeight / 2 - pillHeight / 2,
             width: region.width, height: pillHeight)
    }
    overlapMonitor?.updateGeometry(notch: quartz(notch), pills: visiblePills.map(quartz))
  }

  private func setPillsSuppressed(_ suppressed: Bool) {
    guard pillsSuppressed != suppressed else { return }
    hoverOpenWork?.cancel()
    hoverCloseWork?.cancel()
    hoveredPill = nil
    pillActivation.setSuppressed(suppressed)
    // Avoid an inherited SwiftUI animation: content and hit regions disappear
    // together on the first overlapping sample and return together after clear.
    var transaction = Transaction(animation: nil)
    transaction.disablesAnimations = true
    withTransaction(transaction) { pillsSuppressed = suppressed }
    // Collapsed clocks tick less often than once a second, so refresh the
    // displayed time right away when the pills come back.
    now = Date()
    refreshDisplayClock()
    // Losing a pill because another app covered it must not close open controls.
    refreshPointerInteraction(allowHoverClose: false)
  }

  private var pointerInHost: NSPoint? {
    guard let host else { return nil }
    return host.convert(panel.convertPoint(fromScreen: NSEvent.mouseLocation), from: nil)
  }

  // NSTrackingArea cannot drive hover while the window ignores mouse events.
  // Mouse-only AppKit monitors also receive movement through other apps;
  // unlike keyboard monitoring, they do not require Accessibility permission.
  func refreshPointerInteraction(allowHoverClose: Bool = true) {
    guard panel.isVisible, let host, let pointer = pointerInHost else {
      panel.ignoresMouseEvents = true
      if hoveredPill != nil { hoveredPill = nil }
      return
    }
    let pill = interactionLayout.pillRects(isFlipped: host.isFlipped)
      .firstIndex(where: { $0.contains(pointer) })
    pillActivation.observePointer(overPill: pill != nil)
    let highlightedPill = pillActivation.canActivate ? pill : nil
    if hoveredPill != highlightedPill { hoveredPill = highlightedPill }
    let overContent = expanded && interactionLayout.interactionRects(
      expanded: true, isFlipped: host.isFlipped, pillsSuppressed: true
    ).contains { $0.contains(pointer) }
    let hovering = overContent || (pill != nil && pillActivation.canActivate)
    // View-level hitTest returning nil does not pass a click to another app.
    let ignoresMouse = !expanded || !hovering
    if panel.ignoresMouseEvents != ignoresMouse { panel.ignoresMouseEvents = ignoresMouse }
    if hovering != isHovering {
      if !hovering && !allowHoverClose { isHovering = false }
      else { hoverChanged(hovering) }
    }
  }

  private func startPointerTracking() {
    guard globalPointerMonitor == nil, localPointerMonitor == nil, pointerTimer == nil else { return }
    let mask: NSEvent.EventTypeMask = [
      .mouseMoved, .leftMouseDragged, .rightMouseDragged, .otherMouseDragged,
      .leftMouseDown, .rightMouseDown, .otherMouseDown,
      .leftMouseUp, .rightMouseUp, .otherMouseUp
    ]
    panel.acceptsMouseMovedEvents = true
    globalPointerMonitor = NSEvent.addGlobalMonitorForEvents(matching: mask) { [weak self] _ in
      self?.pointerMoved()
    }
    localPointerMonitor = NSEvent.addLocalMonitorForEvents(matching: mask) { [weak self] event in
      self?.pointerMoved()
      return event
    }
    if globalPointerMonitor == nil || localPointerMonitor == nil {
      startPointerFallbackTimer()
    }
    refreshPointerInteraction()
  }

  private func pointerMoved() {
    // Another notch app can only open over our pills when the pointer is at the
    // notch. Until then the overlap monitor samples slowly; the rest of the top
    // strip (window title bars, tabs, menus) must not trigger fast sampling.
    let location = NSEvent.mouseLocation
    let screenFrame = geometry.screen.frame
    if location.y >= screenFrame.maxY - geometry.menuBarHeight - 4,
       abs(location.x - screenFrame.midX) <= panelWidth / 2 {
      overlapMonitor?.boost()
    }
    // Most mouse movement happens far from the notch. Avoid coordinate
    // conversion, layout construction and hit testing for those events.
    if !isHovering && hoveredPill == nil && !panel.frame.contains(NSEvent.mouseLocation) {
      pillActivation.observePointer(overPill: false)
      return
    }
    refreshPointerInteraction()
  }

  private func startPointerFallbackTimer() {
    let timer = DispatchSource.makeTimerSource(queue: .main)
    timer.schedule(deadline: .now(), repeating: .nanoseconds(16_666_667), leeway: .milliseconds(2))
    timer.setEventHandler { [weak self] in self?.refreshPointerInteraction() }
    pointerTimer = timer
    timer.resume()
  }

  private func stopPointerTracking() {
    if let globalPointerMonitor { NSEvent.removeMonitor(globalPointerMonitor) }
    if let localPointerMonitor { NSEvent.removeMonitor(localPointerMonitor) }
    globalPointerMonitor = nil
    localPointerMonitor = nil
    pointerTimer?.setEventHandler {}
    pointerTimer?.cancel()
    pointerTimer = nil
    hoverOpenWork?.cancel()
    hoverCloseWork?.cancel()
    hoverOpenWork = nil
    hoverCloseWork = nil
    isHovering = false
    hoveredPill = nil
    panel.ignoresMouseEvents = true
  }

  func apply(status next: StatusPayload) {
    let previous = previousStatus
    previousStatus = next.latestStatus
    activeNotchStyle = NotchStyle(rawValue: next.notchStyle ?? "") ?? .light
    status = next
    // Status changes must render at the instant they arrive, rather than
    // waiting for the next one-second display tick.
    now = Date()
    refreshBackgroundWork()
    if let notice = presentedTransitionNotice, notice.canAddTime,
       (notice.kind == "task_target_reached" && next.taskCheckpointReached != true) ||
       (notice.kind != "task_target_reached" && next.runtimeMode != nil && next.runtimeMode != "normal") {
      dismissTransientControls()
    }
    // A start card closes once its break or block has been started anywhere.
    if let notice = presentedTransitionNotice, notice.waitsForStart,
       next.runtimeMode == "normal" ||
       (next.phaseState != "awaiting_start" && next.phaseState != "awaiting_goal") {
      dismissTransientControls()
    }
    if next.trackingState == "paused" { pausePickerOpen = false }
    if next.showDistractionNotchAlerts == false {
      clearDistractionNotice()
      queuedDistractionNotice = nil
    } else {
      if let notice = presentedDistractionNotice, !isCurrentDistractionNotice(notice) {
        clearDistractionNotice()
      }
      if let notice = queuedDistractionNotice, !isCurrentDistractionNotice(notice) {
        queuedDistractionNotice = nil
      }
    }
    if next.sessionTransitionAlertsEnabled == false {
      transitionAlertWork?.cancel()
      presentedTransitionNotice = nil
    } else if let notice = next.transitionNotice,
              notice.id != presentedTransitionNotice?.id {
      presentTransitionNotice(notice, playChime: next.playSessionTransitionChime != false)
    }
    refreshPullBack()
    host?.refreshInteractionRegions()
    if presentedCalendarNotice != nil || presentedTransitionNotice != nil || presentedDistractionNotice != nil || pullBackPresented { return }
    if previous == "productive" && next.latestStatus == "unproductive" {
      setExpanded(true)
      DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
        guard let self, !self.chooserOpen, !self.pausePickerOpen, !self.pullBackPresented else { return }
        self.setExpanded(false)
      }
    }
  }

  private func presentTransitionNotice(_ notice: FocusTransitionNotice, playChime: Bool) {
    transitionAlertWork?.cancel()
    // Session boundaries are the higher-priority attention state. A stale
    // distraction reminder must never cover a scheduled break or completion.
    clearDistractionNotice()
    queuedDistractionNotice = nil
    deferPullBack()
    presentedTransitionNotice = notice
    chooserOpen = false
    pausePickerOpen = false
    if playChime {
      NSSound(named: NSSound.Name("Glass"))?.play()
    }
    setExpanded(true)
    // Completion needs a decision, and a waiting break or block needs a
    // start. Keep the actions until the user acts, hides or dismisses.
    if notice.canAddTime || notice.waitsForStart { return }
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.presentedTransitionNotice = nil
      self.panel.acceptsKeyboardControls = self.chooserOpen || self.pausePickerOpen || self.presentedDistractionNotice != nil
      self.host?.refreshInteractionRegions()
      if let queued = self.queuedDistractionNotice, self.isCurrentDistractionNotice(queued) {
        self.queuedDistractionNotice = nil
        self.showDistractionNotice(queued)
      } else if !self.isHovering { self.setExpanded(false) }
    }
    transitionAlertWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 10, execute: work)
  }

  func presentCalendarNotice(_ notice: CalendarPauseNotice?) {
    calendarAlertWork?.cancel()
    presentedCalendarNotice = notice
    if let notice {
      guard notice.endMs > Date().timeIntervalSince1970 * 1000 else { presentCalendarNotice(nil); return }
      chooserOpen = false
      pausePickerOpen = false
      clearDistractionNotice()
      deferPullBack()
      show()
      setExpanded(true)
      let work = DispatchWorkItem { [weak self] in
        guard let self, !self.isHovering else { return }
        self.setExpanded(false)
      }
      calendarAlertWork = work
      DispatchQueue.main.asyncAfter(deadline: .now() + 12, execute: work)
    } else if !isHovering { setExpanded(false) }
    host?.refreshInteractionRegions()
  }

  func respondToCalendar(_ action: String) {
    guard let notice = presentedCalendarNotice else { return }
    emit(type: "calendarResponse", extra: ["id": notice.id, "action": action])
    presentCalendarNotice(nil)
  }

  /** Shows a reminder only for the still-current distracting event. */
  func presentDistractionNotice(_ notice: DistractionAttentionNotice) {
    // The pull-back already shows the stronger reminder for this distraction.
    guard status.showDistractionNotchAlerts != false, !pullBackPresented, isCurrentDistractionNotice(notice) else { return }
    if presentedTransitionNotice != nil {
      // At most one lower-priority reminder may wait behind a session alert.
      queuedDistractionNotice = notice
      return
    }
    showDistractionNotice(notice)
  }

  private func showDistractionNotice(_ notice: DistractionAttentionNotice) {
    distractionAlertWork?.cancel()
    presentedDistractionNotice = notice
    chooserOpen = false
    pausePickerOpen = false
    setExpanded(true)
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.presentedDistractionNotice = nil
      self.panel.acceptsKeyboardControls = self.chooserOpen || self.pausePickerOpen || self.presentedTransitionNotice != nil
      self.host?.refreshInteractionRegions()
      if !self.isHovering && self.presentedTransitionNotice == nil { self.setExpanded(false) }
    }
    distractionAlertWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 10, execute: work)
  }

  private func clearDistractionNotice() {
    distractionAlertWork?.cancel()
    distractionAlertWork = nil
    presentedDistractionNotice = nil
  }

  func dismissDistractionNotice() {
    clearDistractionNotice()
    queuedDistractionNotice = nil
    panel.acceptsKeyboardControls = chooserOpen || pausePickerOpen || presentedTransitionNotice != nil
    host?.refreshInteractionRegions()
    if !isHovering && presentedTransitionNotice == nil { setExpanded(false) }
  }

  func openCategoryChooserFromDistractionNotice() {
    guard presentedDistractionNotice != nil, !(status.eventIds ?? []).isEmpty else { return }
    clearDistractionNotice()
    queuedDistractionNotice = nil
    chooserOpen = true
    pausePickerOpen = false
    setExpanded(true)
    panel.acceptsKeyboardControls = true
    host?.refreshInteractionRegions()
  }

  private func isCurrentDistractionNotice(_ notice: DistractionAttentionNotice) -> Bool {
    guard status.latestStatus == "unproductive",
          status.trackingState == "normal" || status.trackingState == "active",
          (status.suspensionReasons ?? []).isEmpty else { return false }
    return status.eventIds?.contains(notice.eventId) == true
  }

  private var monitoringActive: Bool {
    (status.trackingState == "normal" || status.trackingState == "active") &&
      (status.suspensionReasons ?? []).isEmpty
  }

  private var nowMs: Double { Date().timeIntervalSince1970 * 1000 }

  /// Schedules the pull-back for the current distraction streak, or ends it.
  func refreshPullBack() {
    let after = status.pullBackAfterMs ?? 0
    guard after > 0, monitoringActive, status.latestStatus != "productive" else { endPullBack(); return }
    guard status.latestStatus == "unproductive", let start = status.distractionStreakStartedAtMs else {
      // A brief uncertain capture keeps an open card; it never opens one.
      pullBackWork?.cancel()
      pullBackWork = nil
      return
    }
    if start != pullBackStreakStartedAtMs {
      pullBackStreakStartedAtMs = start
      pullBackSnoozedUntilMs = nil
    }
    guard !pullBackPresented else { return }
    schedulePullBack(atMs: max(start + after, pullBackSnoozedUntilMs ?? 0))
  }

  private func schedulePullBack(atMs dueMs: Double) {
    pullBackWork?.cancel()
    let work = DispatchWorkItem { [weak self] in self?.presentPullBackIfDue() }
    pullBackWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + max(0, dueMs - nowMs) / 1000, execute: work)
  }

  private func presentPullBackIfDue() {
    pullBackWork = nil
    guard !pullBackPresented, panel.isVisible, monitoringActive, status.latestStatus == "unproductive",
          let after = status.pullBackAfterMs, after > 0,
          let start = status.distractionStreakStartedAtMs, start == pullBackStreakStartedAtMs else { return }
    let dueMs = max(start + after, pullBackSnoozedUntilMs ?? 0)
    if nowMs + 50 < dueMs { schedulePullBack(atMs: dueMs); return }
    // Calendar prompts and session boundaries come first; try again after them.
    if presentedCalendarNotice != nil || presentedTransitionNotice != nil {
      schedulePullBack(atMs: nowMs + 5_000)
      return
    }
    clearDistractionNotice()
    queuedDistractionNotice = nil
    chooserOpen = false
    pausePickerOpen = false
    pullBackPresented = true
    setExpanded(true)
  }

  /// A higher-priority card takes the notch; the pull-back returns after it.
  private func deferPullBack() {
    guard pullBackPresented else { return }
    pullBackPresented = false
    schedulePullBack(atMs: nowMs + 5_000)
  }

  /// Ask again after another full delay if the distraction is still going.
  private func snoozePullBackState() {
    guard pullBackPresented else { return }
    pullBackPresented = false
    let snoozedUntil = nowMs + (status.pullBackAfterMs ?? 60_000)
    pullBackSnoozedUntilMs = snoozedUntil
    schedulePullBack(atMs: snoozedUntil)
  }

  func snoozePullBack() {
    snoozePullBackState()
    panel.acceptsKeyboardControls = chooserOpen || pausePickerOpen || presentedTransitionNotice != nil || presentedDistractionNotice != nil
    host?.refreshInteractionRegions()
    if !isHovering { setExpanded(false) }
  }

  func openCategoryChooserFromPullBack() {
    guard pullBackPresented, !(status.eventIds ?? []).isEmpty else { return }
    snoozePullBackState()
    chooserOpen = true
    pausePickerOpen = false
    setExpanded(true)
    panel.acceptsKeyboardControls = true
    host?.refreshInteractionRegions()
  }

  private func endPullBack() {
    pullBackWork?.cancel()
    pullBackWork = nil
    pullBackStreakStartedAtMs = nil
    pullBackSnoozedUntilMs = nil
    guard pullBackPresented else { return }
    pullBackPresented = false
    panel.acceptsKeyboardControls = chooserOpen || pausePickerOpen || presentedTransitionNotice != nil || presentedDistractionNotice != nil
    host?.refreshInteractionRegions()
    if !isHovering && !chooserOpen && !pausePickerOpen && presentedCalendarNotice == nil &&
        presentedTransitionNotice == nil && presentedDistractionNotice == nil {
      setExpanded(false)
    }
  }

  private var systemSuspended: Bool {
    let reasons = status.suspensionReasons ?? []
    return reasons.contains("screen_locked") || reasons.contains("system_sleep")
  }

  private func refreshBackgroundWork() {
    if panel.isVisible && !systemSuspended {
      overlapMonitor?.start()
      menuBarMonitor?.start()
      startPointerTracking()
    } else {
      stopPointerTracking()
      overlapMonitor?.stop()
      menuBarMonitor?.stop()
    }
    refreshDisplayClock()
  }

  private func refreshDisplayClock() {
    // Stop publishing an ObservableObject change every second when every
    // visible clock is frozen. Server deadlines and tracking remain separate.
    let canAdvance = status.suspendedAtMs == nil
    let runningPills = canAdvance && (!pillsSuppressed || expanded) &&
      (status.productiveClock?.runningSinceMs != nil || status.distractedClock?.runningSinceMs != nil)
    let runningTotals = canAdvance && expanded &&
      (status.dailyProductiveClock?.runningSinceMs != nil || status.dailyUnproductiveClock?.runningSinceMs != nil)
    // The compact session badge also shows live phase progress.
    let runningPhase = status.trackingState == "active" && (status.suspensionReasons ?? []).isEmpty &&
      status.phaseRemainingMs != nil && status.phaseRemainingSampledAtMs != nil
    let pauseCountdown = expanded && (status.suspensionReasons ?? []).contains("manual_pause") &&
      (status.pausedUntilMs ?? 0) > Date().timeIntervalSince1970 * 1000
    guard panel.isVisible && !systemSuspended && (runningPills || runningTotals || runningPhase || pauseCountdown) else {
      stopDisplayClock()
      return
    }
    // Tick only when something visible changes. Anything showing seconds still
    // ticks every second, without renderer IPC. A collapsed display that only
    // shows whole minutes waits for the next minute boundary, and a lone
    // session progress line redraws every 15 seconds.
    let current = Date()
    let nowMs = current.timeIntervalSince1970 * 1_000
    let clockNowMs = status.suspendedAtMs ?? nowMs
    func elapsedMs(_ clock: StreakClockPayload?, fallback: Double?) -> Double {
      guard let clock else { return fallback ?? 0 }
      let running = clock.runningSinceMs.map { max(0, clockNowMs - $0) } ?? 0
      return max(0, clock.accumulatedMs + running)
    }
    let productiveMs = elapsedMs(status.productiveClock, fallback: status.productiveStreakMs)
    let distractedMs = elapsedMs(status.distractedClock, fallback: status.distractedStreakMs)
    let pillsInMinutes = productiveMs >= 3_600_000 || distractedMs >= 3_600_000 ||
      !(status.showTimerSeconds ?? true)
    var minutePills: [Double] = []
    if runningPills && pillsInMinutes {
      if status.productiveClock?.runningSinceMs != nil { minutePills.append(productiveMs) }
      if status.distractedClock?.runningSinceMs != nil { minutePills.append(distractedMs) }
    }
    let secondsLive = expanded || (runningPills && !pillsInMinutes)
    guard let delay = NotchDisplayClockCadence.nextDelayMs(
      nowMs: nowMs, secondsLive: secondsLive,
      minutePillElapsedMs: minutePills, phaseProgressLive: runningPhase
    ) else {
      stopDisplayClock()
      return
    }
    scheduleDisplayClock(afterMs: delay)
  }

  /// One-shot timer that re-arms itself from the current state on every tick.
  private func scheduleDisplayClock(afterMs delay: Int) {
    let timer: DispatchSourceTimer
    if let existing = displayClockTimer {
      timer = existing
    } else {
      timer = DispatchSource.makeTimerSource(queue: .main)
      timer.setEventHandler { [weak self] in
        self?.now = Date()
        self?.refreshDisplayClock()
      }
      displayClockTimer = timer
      timer.resume()
    }
    timer.schedule(
      deadline: .now() + .milliseconds(delay),
      leeway: .milliseconds(delay >= 5_000 ? 250 : 20)
    )
  }

  private func stopDisplayClock() {
    displayClockTimer?.setEventHandler {}
    displayClockTimer?.cancel()
    displayClockTimer = nil
  }

  deinit {
    displayClockTimer?.setEventHandler {}
    displayClockTimer?.cancel()
    pointerTimer?.setEventHandler {}
    pointerTimer?.cancel()
    if let globalPointerMonitor { NSEvent.removeMonitor(globalPointerMonitor) }
    if let localPointerMonitor { NSEvent.removeMonitor(localPointerMonitor) }
    hoverOpenWork?.cancel()
    hoverCloseWork?.cancel()
  }

  func setExpanded(_ value: Bool) {
    hoverOpenWork?.cancel()
    hoverCloseWork?.cancel()
    let animation: Animation = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
      ? .easeOut(duration: 0.12)
      : .spring(response: 0.32, dampingFraction: 0.88)
    withAnimation(animation) { expanded = value }
    now = Date()
    refreshDisplayClock()
    panel.acceptsKeyboardControls = value && (chooserOpen || pausePickerOpen || presentedTransitionNotice != nil || presentedDistractionNotice != nil || presentedCalendarNotice != nil || pullBackPresented)
    host?.refreshInteractionRegions()
  }

  func hoverChanged(_ hovering: Bool) {
    isHovering = hovering
    hoverOpenWork?.cancel()
    hoverCloseWork?.cancel()
    if hovering {
      guard !expanded else { return }
      let work = DispatchWorkItem { [weak self] in
        guard let self, self.panel.isVisible, !self.expanded, self.pillActivation.canActivate,
              let host = self.host, let pointer = self.pointerInHost,
              self.interactionLayout.pillRects(isFlipped: host.isFlipped).contains(where: { $0.contains(pointer) }) else { return }
        self.setExpanded(true)
      }
      hoverOpenWork = work
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: work)
    } else if !chooserOpen && !pausePickerOpen && presentedTransitionNotice == nil && presentedDistractionNotice == nil && !pullBackPresented {
      let work = DispatchWorkItem { [weak self] in self?.setExpanded(false) }
      hoverCloseWork = work
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.35, execute: work)
    }
  }

  func toggleCategoryChooser() {
    chooserOpen.toggle()
    if chooserOpen { pausePickerOpen = false }
    panel.acceptsKeyboardControls = chooserOpen || pausePickerOpen
    host?.refreshInteractionRegions()
  }

  func togglePausePicker() {
    pausePickerOpen.toggle()
    if pausePickerOpen {
      chooserOpen = false
      setExpanded(true)
    }
    panel.acceptsKeyboardControls = chooserOpen || pausePickerOpen
    host?.refreshInteractionRegions()
  }

  func show() {
    panel.orderFrontRegardless()
    now = Date()
    refreshBackgroundWork()
    emit(type: "visibilityChanged", extra: ["visible": true])
  }

  func hide() {
    panel.orderOut(nil)
    stopPointerTracking()
    overlapMonitor?.stop()
    stopDisplayClock()
    emit(type: "visibilityChanged", extra: ["visible": false])
  }

  /// The current activity can be corrected: it is stored, or it is the
  /// frontmost capture that Tempo has not stored yet.
  var canCorrectCurrentActivity: Bool {
    !(status.eventIds ?? []).isEmpty || status.correctionCaptureId != nil
  }

  /// Tempo could not decide, so the notch offers Work or Distraction directly.
  var offersUncertainChoice: Bool {
    status.latestStatus == "maybe" && status.categoryDetails == nil && canCorrectCurrentActivity &&
      (status.trackingState == "normal" || status.trackingState == "active") &&
      (status.suspensionReasons ?? []).isEmpty &&
      uncertainChoice(productive: true) != nil && uncertainChoice(productive: false) != nil
  }

  /// The category behind “Work” or “Distraction”: the default category of
  /// that name when it exists, otherwise the first one of that kind.
  func uncertainChoice(productive: Bool) -> HelperCategory? {
    let candidates = (status.availableCategories ?? []).filter { $0.isProductive == productive }
    let preferred = productive ? "work" : "distraction"
    return candidates.first { $0.name.trimmingCharacters(in: .whitespaces).lowercased() == preferred } ?? candidates.first
  }

  /// More than one category of a kind: the full chooser stays one click away.
  var hasMoreCategoriesThanUncertainChoice: Bool {
    (status.availableCategories ?? []).count > 2
  }

  func requestRecategorization(_ category: HelperCategory) {
    guard !recategorizeInFlight else { return }
    let ids = status.eventIds ?? []
    var extra: [String: Any] = ["categoryId": category.id, "eventIds": ids]
    if ids.isEmpty {
      guard let captureId = status.correctionCaptureId else { return }
      extra["captureId"] = captureId
    }
    let requestId = UUID().uuidString
    extra["requestId"] = requestId
    recategorizeMessage = "Recategorizing…"
    recategorizeInFlight = true
    // Never leave the choice disabled if Tempo's window cannot answer.
    recategorizeTimeoutWork?.cancel()
    let timeout = DispatchWorkItem { [weak self] in
      guard let self, self.recategorizeInFlight else { return }
      self.recategorizeInFlight = false
      self.recategorizeMessage = "Could not recategorize"
    }
    recategorizeTimeoutWork = timeout
    DispatchQueue.main.asyncAfter(deadline: .now() + 15, execute: timeout)
    emit(type: "recategorize", extra: extra)
  }

  func requestFocusAction(_ action: String, durationMinutes: Int? = nil) {
    var payload: [String: Any] = ["action": action]
    if let durationMinutes { payload["durationMinutes"] = durationMinutes }
    if action == "extendSession" {
      guard let notice = presentedTransitionNotice, notice.canAddTime else { return }
      payload["noticeId"] = notice.id
    }
    emit(type: "focusCommand", extra: payload)
    if ["finishTask", "extendSession", "startNext", "skipBreak"].contains(action) { dismissTransientControls() }
  }

  /// A running countdown (block or break) can take 5 more minutes, as in the menu bar.
  var canAddFiveMinutes: Bool {
    guard let mode = status.runtimeMode, mode != "normal", status.phaseRemainingMs != nil else { return false }
    return status.phaseState == "running" || status.phaseState == "suspended"
  }

  func requestPause(minutes: Int) {
    pausePickerOpen = false
    panel.acceptsKeyboardControls = chooserOpen
    host?.refreshInteractionRegions()
    requestFocusAction("pause", durationMinutes: minutes)
  }

  func dismissTransientControls() {
    chooserOpen = false
    pausePickerOpen = false
    transitionAlertWork?.cancel()
    clearDistractionNotice()
    queuedDistractionNotice = nil
    presentedTransitionNotice = nil
    snoozePullBackState()
    panel.acceptsKeyboardControls = false
    host?.refreshInteractionRegions()
  }

  func receiveRecategorizationResult(_ command: CommandEnvelope) {
    recategorizeTimeoutWork?.cancel()
    recategorizeInFlight = false
    recategorizeMessage = command.ok == true ? "Recategorized" : (command.message ?? "Could not recategorize")
    if command.ok == true {
      chooserOpen = false
      panel.acceptsKeyboardControls = false
      host?.refreshInteractionRegions()
      DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
        guard let self, !self.pointerIsOverInteractionRegion else { return }
        self.setExpanded(false)
      }
    }
  }

  private var pointerIsOverInteractionRegion: Bool {
    guard let host else { return false }
    let pointInWindow = panel.convertPoint(fromScreen: NSEvent.mouseLocation)
    let pointer = host.convert(pointInWindow, from: nil)
    return interactionRects(isFlipped: host.isFlipped).contains(where: { $0.contains(pointer) })
  }

  func emit(type: String, extra: [String: Any] = [:]) {
    var message: [String: Any] = ["version": protocolVersion, "type": type]
    extra.forEach { message[$0.key] = $0.value }
    guard JSONSerialization.isValidJSONObject(message),
          let data = try? JSONSerialization.data(withJSONObject: message),
          let line = String(data: data, encoding: .utf8) else { return }
    FileHandle.standardOutput.write(Data((line + "\n").utf8))
  }
}

private func resolveGeometry() -> NotchGeometry {
  let screens = NSScreen.screens
  let builtInNotched = screens.first { screen in
    guard let number = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber else { return false }
    return CGDisplayIsBuiltin(number.uint32Value) != 0 && screen.safeAreaInsets.top > 0
  }
  let screen = builtInNotched ?? NSScreen.main ?? screens[0]
  let left = screen.auxiliaryTopLeftArea ?? .zero
  let right = screen.auxiliaryTopRightArea ?? .zero
  let measuredWidth = max(0, NSMinX(right) - NSMaxX(left))
  let notchWidth = measuredWidth > 0 ? measuredWidth : 185
  let menuHeight = max(28, screen.frame.maxY - screen.visibleFrame.maxY)
  return NotchGeometry(screen: screen, notchWidth: notchWidth, menuBarHeight: menuHeight)
}

private func format(_ milliseconds: Double) -> String {
  let seconds = max(0, Int(milliseconds / 1000))
  let hours = seconds / 3600
  let minutes = (seconds % 3600) / 60
  let remainder = seconds % 60
  return hours > 0 ? "\(hours):\(String(format: "%02d", minutes)):\(String(format: "%02d", remainder))" : "\(minutes):\(String(format: "%02d", remainder))"
}

// Compact pills use one precision mode as a pair. Once either side reaches an
// hour, explicit minute units keep the shorter counter from looking like it is
// showing seconds next to an h:mm value.
private func formatPill(_ milliseconds: Double, precision: NotchTimerPrecision) -> String {
  guard precision == .minutes else { return format(milliseconds) }
  let totalMinutes = max(0, Int(milliseconds / 60_000))
  let hours = totalMinutes / 60
  let minutes = totalMinutes % 60
  return hours > 0 ? "\(hours)h \(minutes)m" : "\(minutes)m"
}

private func statusColor(_ value: String?) -> Color {
  switch value {
  case "productive": return notchGreen
  case "unproductive": return notchRed
  default: return notchOrange
  }
}

private func formatRemaining(_ milliseconds: Double?) -> String {
  guard let milliseconds else { return "" }
  return format(milliseconds)
}

private struct NotchMorphShape: Shape {
  var progress: CGFloat
  var notchWidth: CGFloat
  var menuBarHeight: CGFloat
  var expandedHeight: CGFloat

  var animatableData: CGFloat {
    get { progress }
    set { progress = newValue }
  }

  func path(in rect: CGRect) -> Path {
    let p = min(1, max(0, progress))
    let width = notchWidth + (panelWidth - notchWidth) * p
    let height = menuBarHeight + (expandedHeight - menuBarHeight) * p
    let x = rect.midX - width / 2
    let y = rect.minY
    let radius = 8 + (18 - 8) * p
    return Path(roundedRect: CGRect(x: x, y: y, width: width, height: height), cornerRadius: radius)
  }
}

/**
 A deterministic, shape-clipped menu-bar surface for both macOS appearances.
 The helper deliberately avoids `Material`: an opaque dark surface is more
 legible over light applications and cannot leak a full-hosting-view rectangle.
 */
private struct NotchSurface<S: Shape>: View {
  let shape: S
  let expanded: Bool

  var body: some View {
    let reduceTransparency = NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency
    let increaseContrast = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
    ZStack {
      shape.fill(Color.black.opacity((expanded || reduceTransparency) ? 1 : 0.90))
      if !expanded && !reduceTransparency {
        shape.fill(Color.white.opacity(0.025))
      }
      shape.stroke(Color.white.opacity(increaseContrast ? 0.28 : 0.14), lineWidth: increaseContrast ? 1 : 0.75)
    }
    .clipShape(shape)
    .shadow(color: Color.black.opacity(expanded ? 0.32 : 0.12), radius: expanded ? 8 : 2, y: expanded ? 3 : 1)
  }
}

private struct NativeClockTimerText: View {
  let identity: String
  let text: String
  let value: Int
  let precision: NotchTimerPrecision
  let isFrozen: Bool
  let animationsEnabled: Bool

  private final class AnimationMemory {
    static let shared = AnimationMemory()
    var snapshots: [String: NotchTimerAnimationSnapshot] = [:]
  }

  private var snapshot: NotchTimerAnimationSnapshot {
    NotchTimerAnimationSnapshot(value: value, precision: precision, isFrozen: isFrozen)
  }

  private var shouldAnimate: Bool {
    shouldAnimateNotchTimerTransition(
      from: AnimationMemory.shared.snapshots[identity],
      to: snapshot,
      reduceMotion: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,
      animationsEnabled: animationsEnabled
    )
  }

  @ViewBuilder
  var body: some View {
    if #available(macOS 14.0, *) {
      timerText
        .contentTransition(shouldAnimate ? .numericText(value: Double(value)) : .identity)
        // The system numeric transition only animates inside an animation
        // transaction. This is deliberately shorter than the one-second clock
        // tick, so no transition stacks up or creates continuous work.
        .transaction { transaction in
          transaction.animation = shouldAnimate ? .easeInOut(duration: 0.24) : nil
        }
        .onAppear { AnimationMemory.shared.snapshots[identity] = snapshot }
        .onChange(of: snapshot) { nextSnapshot in
          AnimationMemory.shared.snapshots[identity] = nextSnapshot
        }
    } else {
      // Tempo supports macOS 13 as well. Keep the existing static number there
      // rather than substituting a custom, less-native animation.
      timerText
        .onAppear { AnimationMemory.shared.snapshots[identity] = snapshot }
        .onChange(of: snapshot) { nextSnapshot in
          AnimationMemory.shared.snapshots[identity] = nextSnapshot
        }
    }
  }

  private var timerText: some View {
    Text(text)
      .font(.system(size: 12, weight: .semibold).monospacedDigit())
  }
}

/**
 Two bars in place of the ring or dot while Tempo is not counting (a manual
 or calendar pause, a locked screen, sleep, or the moment of resuming), so a
 frozen time in the menu bar is never mistaken for a running one.
 */
struct PauseGlyph: View {
  let color: Color
  var size: CGFloat = 12

  var body: some View {
    HStack(spacing: size * 0.2) {
      RoundedRectangle(cornerRadius: size * 0.1, style: .continuous)
        .frame(width: size * 0.26, height: size * 0.78)
      RoundedRectangle(cornerRadius: size * 0.1, style: .continuous)
        .frame(width: size * 0.26, height: size * 0.78)
    }
    .foregroundStyle(color)
    .frame(width: size, height: size)
    .accessibilityHidden(true)
  }
}

struct TimerPill: View {
  let label: String
  let elapsedMilliseconds: Double
  let precision: NotchTimerPrecision
  let active: Bool
  let paused: Bool
  let isFrozen: Bool
  let animateDigits: Bool
  let color: Color
  var hovered = false

  private var displayValue: Int {
    let divisor = precision == .minutes ? 60_000 : 1_000
    return max(0, Int(elapsedMilliseconds / Double(divisor)))
  }

  private var text: String {
    formatPill(elapsedMilliseconds, precision: precision)
  }

  var body: some View {
    HStack(spacing: 4) {
      if paused {
        PauseGlyph(color: Color.white.opacity(0.85), size: 8)
      } else {
        Circle()
          .fill(active ? color : Color.white.opacity(0.30))
          .frame(width: 6, height: 6)
      }
      NativeClockTimerText(identity: label, text: text, value: displayValue, precision: precision, isFrozen: isFrozen, animationsEnabled: animateDigits)
    }
    .foregroundStyle(paused ? Color.white.opacity(0.50) : active ? .white : Color.white.opacity(0.70))
    .frame(width: pillWidth, height: pillHeight)
    .background {
      let shape = Capsule(style: .continuous)
      ZStack {
        shape.fill(Color.black.opacity(paused ? 0.76 : 0.94))
        if hovered { shape.fill(Color.white.opacity(0.10)) }
        shape.stroke(Color.white.opacity(paused ? 0.10 : 0.14), lineWidth: 0.7)
        if !paused && active {
          shape.stroke(color.opacity(0.52), lineWidth: 0.8)
        }
      }
      // Shadow the static capsule rather than the animating glyphs. This
      // preserves the pill silhouette without re-blurring text every frame.
      .shadow(color: Color.black.opacity(0.22), radius: 2, y: 1)
    }
    .accessibilityLabel("\(label), \(text)\(paused ? ", paused" : active ? ", active" : "")")
  }
}

/// How much of the ring timer fits beside the frontmost app's menus: the
/// regular fixed-width pill, just ring and time, or only the ring.
enum RingPillFit { case regular, compact, ringOnly }

/**
 Ring and time for the light and dark styles, drawn like the Pomodoro item in
 the menu bar. The ring shows this side's share of the session; a distraction
 turns the whole ring red.
 */
struct RingTimerPill: View {
  let label: String
  let elapsedMilliseconds: Double
  let share: Double
  let precision: NotchTimerPrecision
  let active: Bool
  let alert: Bool
  let paused: Bool
  let isFrozen: Bool
  let animateDigits: Bool
  let style: NotchStyle
  let menuBarIsDark: Bool
  var hovered = false
  var fit: RingPillFit = .regular

  private var displayValue: Int {
    let divisor = precision == .minutes ? 60_000 : 1_000
    return max(0, Int(elapsedMilliseconds / Double(divisor)))
  }

  private var text: String { formatPill(elapsedMilliseconds, precision: precision) }

  /// Light follows the menu bar's own text colour; dark always sits on black.
  private var foreground: Color {
    style == .dark || menuBarIsDark ? .white : Color.black.opacity(0.85)
  }

  private var showsAlert: Bool { alert && !paused }

  var body: some View {
    let ring = showsAlert ? distractionRed : foreground
    HStack(spacing: 5) {
      if paused {
        PauseGlyph(color: foreground.opacity(0.9))
      } else {
        ZStack {
          Circle()
            .stroke(ring.opacity(showsAlert ? 0.38 : 0.30), lineWidth: 1.8)
          Circle()
            .trim(from: 0, to: CGFloat(min(1, max(0, share))))
            .stroke(ring.opacity(active || showsAlert ? 1 : 0.62), style: StrokeStyle(lineWidth: 1.8, lineCap: .butt))
            .rotationEffect(.degrees(-90))
        }
        .frame(width: 12, height: 12)
      }
      if fit != .ringOnly {
        NativeClockTimerText(identity: label, text: text, value: displayValue, precision: precision, isFrozen: isFrozen, animationsEnabled: animateDigits)
      }
    }
    .foregroundStyle(paused ? foreground.opacity(0.5) : active || showsAlert ? foreground : foreground.opacity(0.62))
    .modifier(RingPillFrame(fit: fit, style: style))
    .background {
      let shape = Capsule(style: .continuous)
      ZStack {
        if style == .dark {
          shape.fill(Color.black.opacity(paused ? 0.78 : 0.92))
          shape.stroke(Color.white.opacity(0.12), lineWidth: 0.7)
        }
        if hovered {
          RoundedRectangle(cornerRadius: style == .dark ? pillHeight / 2 : 5, style: .continuous)
            .fill(foreground.opacity(style == .dark ? 0.10 : 0.14))
        }
      }
    }
    .accessibilityLabel("\(label), \(text)\(paused ? ", paused" : active || showsAlert ? ", active" : "")")
  }
}

/// Regular pills share one fixed width. Compact ones hug ring and time, with
/// just enough padding for the hover highlight (or the dark capsule).
private struct RingPillFrame: ViewModifier {
  let fit: RingPillFit
  let style: NotchStyle

  func body(content: Content) -> some View {
    switch fit {
    case .regular:
      content.frame(width: pillWidth, height: pillHeight)
    case .compact:
      content
        .padding(.horizontal, style == .dark ? 7 : 3)
        .fixedSize(horizontal: true, vertical: false)
        .frame(height: pillHeight)
    case .ringOnly:
      content.frame(width: style == .dark ? pillHeight : 18, height: pillHeight)
    }
  }
}

/** The light style's open state: a paper card a little below the menu bar. */
private struct LightNotchCard: View {
  var body: some View {
    let shape = RoundedRectangle(cornerRadius: 14, style: .continuous)
    let increaseContrast = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
    shape
      .fill(notchPaper)
      .overlay(shape.stroke(Color.black.opacity(increaseContrast ? 0.30 : 0.12), lineWidth: increaseContrast ? 1 : 0.5))
      // A small shadow: the panel ends just below the card and would clip a wide one.
      .shadow(color: Color.black.opacity(0.22), radius: 4, y: 2)
      .accessibilityHidden(true)
  }
}

/** A compact session-status row that keeps the current goal prominent. */
private struct FocusSessionCard: View {
  let title: String
  let goal: String?
  let remaining: String?
  let progress: CGFloat
  let tint: Color

  var body: some View {
    VStack(alignment: .leading, spacing: 3) {
      HStack(spacing: 7) {
        Image(systemName: "target")
          .font(.system(size: 11, weight: .semibold))
          .foregroundStyle(tint)
        Text(title)
          .font(.system(size: 12, weight: .semibold))
          .foregroundStyle(tint)
        Spacer(minLength: 8)
        if let remaining {
          Text(remaining)
            .font(.system(size: 12, weight: .semibold).monospacedDigit())
            .foregroundStyle(notchInk.opacity(0.92))
        }
      }
      if let goal, !goal.isEmpty {
        Text(goal)
          .font(.system(size: 11, weight: .regular))
          .foregroundStyle(notchInk.opacity(0.80))
          .lineLimit(1)
      }
      // Keep this explicitly height-bound. A max-width overlay without a
      // concrete height can receive an unbounded SwiftUI proposal and push the
      // footer out of the fixed-height notch panel.
      GeometryReader { proxy in
        ZStack(alignment: .leading) {
          Rectangle().fill(notchInk.opacity(0.12))
          Rectangle().fill(tint)
            .frame(width: max(2, proxy.size.width * progress), height: 3)
        }
      }
      .frame(height: 3)
    }
    .padding(.horizontal, 2)
    .padding(.vertical, 3)
    .frame(height: 36)
  }
}

/** A short, action-oriented card shown only for a newly completed phase. */
private struct FocusTransitionCard: View {
  let symbol: String
  let title: String
  let message: String
  let tint: Color

  var body: some View {
    HStack(alignment: .top, spacing: 9) {
      Image(systemName: symbol)
        .font(.system(size: 13, weight: .semibold))
        .foregroundStyle(tint)
        .frame(width: 18, height: 18)
        .background(Circle().fill(tint.opacity(0.13)))
      VStack(alignment: .leading, spacing: 2) {
        Text(title)
          .font(.system(size: 12, weight: .semibold))
          .foregroundStyle(notchInk.opacity(0.96))
        Text(message)
          .font(.system(size: 10, weight: .regular))
          .foregroundStyle(notchInk.opacity(0.67))
          .lineLimit(1)
      }
      Spacer(minLength: 0)
    }
    .frame(height: 34, alignment: .leading)
    .accessibilityElement(children: .combine)
    .accessibilityLabel("\(title). \(message)")
  }
}

/**
 A compact native attention card for a reminder that has already been approved
 for Notification Center. The only semantic accent is the warning glyph; the
 message itself remains the hierarchy, not a loud colored panel.
 */
private struct DistractionAttentionCard: View {
  let title: String
  let message: String
  let context: String

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Image(systemName: "exclamationmark.circle.fill")
          .font(.system(size: 12, weight: .semibold))
          .foregroundStyle(notchRed.opacity(0.88))
          .accessibilityHidden(true)
        Text("Focus check")
          .font(.system(size: 11, weight: .semibold))
          .foregroundStyle(notchInk.opacity(0.82))
        Spacer(minLength: 6)
        Text(context)
          .font(.system(size: 10, weight: .regular))
          .foregroundStyle(notchInk.opacity(0.58))
          .lineLimit(1)
      }
      Text(title)
        .font(.system(size: 13, weight: .semibold))
        .foregroundStyle(notchInk.opacity(0.96))
        .lineLimit(1)
      Text(message)
        .font(.system(size: 10, weight: .regular))
        .foregroundStyle(notchInk.opacity(0.72))
        .lineLimit(2)
        .fixedSize(horizontal: false, vertical: true)
    }
    .frame(height: 76, alignment: .topLeading)
    .accessibilityElement(children: .combine)
    .accessibilityLabel("Focus check. \(title). \(message). \(context).")
  }
}

/**
 The notch's pull-back after a long distraction. The task is the largest text,
 so the way back is what stands out; amber, not red, keeps it calm.
 */
private struct PullBackCard: View {
  let goal: String?
  let source: String?
  let elapsed: String

  private var title: String { goal.map { "Back to \($0)" } ?? "Back to your work" }
  private var message: String {
    source.map { "You’ve been on \($0) for a while. Close it and take the next small step." }
      ?? "Take the next small step on what you planned."
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Image(systemName: "arrow.uturn.backward.circle.fill")
          .font(.system(size: 12, weight: .semibold))
          .foregroundStyle(notchOrange.opacity(0.9))
          .accessibilityHidden(true)
        Text("Time to come back")
          .font(.system(size: 11, weight: .semibold))
          .foregroundStyle(notchInk.opacity(0.82))
        Spacer(minLength: 6)
        Text([source, elapsed].compactMap { $0 }.joined(separator: " · "))
          .font(.system(size: 10, weight: .regular).monospacedDigit())
          .foregroundStyle(notchInk.opacity(0.58))
          .lineLimit(1)
      }
      Text(title)
        .font(.system(size: 15, weight: .semibold))
        .foregroundStyle(notchInk)
        .lineLimit(1)
        .truncationMode(.tail)
      Text(message)
        .font(.system(size: 10, weight: .regular))
        .foregroundStyle(notchInk.opacity(0.72))
        .lineLimit(2)
        .fixedSize(horizontal: false, vertical: true)
    }
    .frame(height: 76, alignment: .topLeading)
    .accessibilityElement(children: .combine)
    .accessibilityLabel("Time to come back. \(title). \(message)")
  }
}

private enum NotchActionTone: Equatable {
  case neutral
  case productive
  case destructive

  var accent: Color {
    switch self {
    case .neutral: return notchInk
    case .productive: return notchGreen
    case .destructive: return notchRed
    }
  }

  var isNeutral: Bool { self == .neutral }
}

private struct NotchActionStyle: ButtonStyle {
  let tone: NotchActionTone

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .font(.system(size: 11, weight: .semibold))
      .foregroundStyle(activeNotchStyle == .light && !tone.isNeutral ? tone.accent : notchInk.opacity(configuration.isPressed ? 0.78 : 0.94))
      .padding(.horizontal, 7)
      .frame(minHeight: 22)
      .background {
        let shape = RoundedRectangle(cornerRadius: 5, style: .continuous)
        ZStack {
          if activeNotchStyle == .light {
            // Paper card: white buttons with a hairline, tinted ones for status.
            shape.fill(tone.isNeutral ? Color.white.opacity(configuration.isPressed ? 0.6 : 1) : tone.accent.opacity(configuration.isPressed ? 0.22 : 0.12))
            shape.stroke(tone.isNeutral ? notchInk.opacity(0.16) : tone.accent.opacity(0.5), lineWidth: 0.6)
          } else {
            shape.fill(tone.isNeutral ? notchInk.opacity(configuration.isPressed ? 0.16 : 0.09) : tone.accent.opacity(configuration.isPressed ? 0.46 : 0.28))
            shape.stroke(tone.isNeutral ? notchInk.opacity(0.16) : tone.accent.opacity(0.62), lineWidth: 0.75)
          }
        }
        .shadow(color: Color.black.opacity(activeNotchStyle == .light && tone.isNeutral ? 0.06 : 0), radius: 0.5, y: 0.5)
      }
      .contentShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
  }
}

/**
 A category is a small status control, not a prominent action button. Keeping
 it beside the activity title makes its scope obvious and avoids a detached,
 web-style blue “Reclassify” button at the edge of the notch.
 */
private struct NotchCategoryControl: View {
  let name: String
  let status: String?
  let isEnabled: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      HStack(spacing: 4) {
        Circle()
          .fill(statusColor(status))
          .frame(width: 5, height: 5)
        Text(name)
        if isEnabled {
          Image(systemName: "chevron.down")
            .font(.system(size: 7, weight: .semibold))
            .foregroundStyle(notchInk.opacity(0.54))
        }
      }
      .font(.system(size: 10, weight: .medium))
      .foregroundStyle(notchInk.opacity(isEnabled ? 0.78 : 0.64))
      .padding(.horizontal, 6)
      .frame(minHeight: 20)
      .background {
        RoundedRectangle(cornerRadius: 5, style: .continuous)
          .fill(activeNotchStyle == .light ? Color.white.opacity(isEnabled ? 1 : 0.6) : notchInk.opacity(isEnabled ? 0.075 : 0.035))
          .overlay {
            RoundedRectangle(cornerRadius: 5, style: .continuous)
              .stroke(notchInk.opacity(isEnabled ? 0.14 : 0.08), lineWidth: 0.7)
          }
      }
    }
    .buttonStyle(.plain)
    .disabled(!isEnabled)
    .accessibilityLabel(isEnabled ? "Change category, currently \(name)" : "Category: \(name)")
  }
}

/**
 Tempo could not tell whether this activity fits the current goal. Two quiet
 choices sit where the category normally is, so it can be settled from the
 notch without opening Tempo. They save the same correction as the Classify
 dialog, which Tempo also uses to learn from.
 */
private struct NotchUncertainChoice: View {
  let work: HelperCategory
  let distraction: HelperCategory
  let showsMore: Bool
  let isEnabled: Bool
  let choose: (HelperCategory) -> Void
  let more: () -> Void

  var body: some View {
    HStack(spacing: 4) {
      chip("Work", category: work, status: "productive")
        .accessibilityIdentifier("tempo-mark-work")
      chip("Distraction", category: distraction, status: "unproductive")
        .accessibilityIdentifier("tempo-mark-distraction")
      if showsMore {
        Button(action: more) {
          Image(systemName: "ellipsis")
            .font(.system(size: 9, weight: .semibold))
            .foregroundStyle(notchInk.opacity(0.62))
            .frame(width: 20, height: 20)
            .background { chipBackground }
        }
        .buttonStyle(.plain)
        .disabled(!isEnabled)
        .help("Choose another category")
        .accessibilityLabel("Choose another category")
      }
    }
    .opacity(isEnabled ? 1 : 0.55)
  }

  private func chip(_ title: String, category: HelperCategory, status: String) -> some View {
    Button { choose(category) } label: {
      HStack(spacing: 4) {
        Circle()
          .fill(statusColor(status))
          .frame(width: 5, height: 5)
        Text(title)
      }
      .font(.system(size: 10, weight: .medium))
      .foregroundStyle(notchInk.opacity(0.84))
      .padding(.horizontal, 6)
      .frame(minHeight: 20)
      .background { chipBackground }
      .contentShape(RoundedRectangle(cornerRadius: 5, style: .continuous))
    }
    .buttonStyle(.plain)
    .disabled(!isEnabled)
    .help(category.name.lowercased() == title.lowercased() ? "Count this as \(title)" : "Count this as \(title) (\(category.name))")
    .accessibilityLabel("Mark this activity as \(title)")
  }

  private var chipBackground: some View {
    RoundedRectangle(cornerRadius: 5, style: .continuous)
      .fill(activeNotchStyle == .light ? Color.white : notchInk.opacity(0.075))
      .overlay {
        RoundedRectangle(cornerRadius: 5, style: .continuous)
          .stroke(notchInk.opacity(0.14), lineWidth: 0.7)
      }
  }
}

struct NotchRootView: View {
  @ObservedObject var controller: NotchController

  private func elapsed(_ clock: StreakClockPayload?, fallback: Double?) -> Double {
    guard let clock else { return fallback ?? 0 }
    // The parent sends the exact lock/sleep boundary. Do not advance from wall
    // time while macOS is suspended, even though this display timer still redraws.
    let clockNow = controller.status.suspendedAtMs ?? controller.now.timeIntervalSince1970 * 1000
    let running = clock.runningSinceMs.map { max(0, clockNow - $0) } ?? 0
    return max(0, clock.accumulatedMs + running)
  }
  private var productiveTime: Double {
    elapsed(controller.status.productiveClock, fallback: controller.status.productiveStreakMs)
  }
  private var distractedTime: Double {
    elapsed(controller.status.distractedClock, fallback: controller.status.distractedStreakMs)
  }
  private var dailyProductiveTime: Double {
    elapsed(controller.status.dailyProductiveClock, fallback: controller.status.dailyProductiveMs)
  }
  private var dailyUnproductiveTime: Double {
    elapsed(controller.status.dailyUnproductiveClock, fallback: controller.status.dailyUnproductiveMs)
  }
  private var useMinutePrecision: Bool {
    productiveTime >= 3_600_000 || distractedTime >= 3_600_000
  }
  private var timerPillPrecision: NotchTimerPrecision {
    useMinutePrecision || !showsTimerSeconds ? .minutes : .seconds
  }
  private var showsTimerSeconds: Bool {
    controller.status.showTimerSeconds ?? true
  }
  private func totalText(_ milliseconds: Double) -> String {
    showsTimerSeconds ? format(milliseconds) : formatPill(milliseconds, precision: .minutes)
  }
  private var areTimerPillsFrozen: Bool {
    let reasons = controller.status.suspensionReasons ?? []
    return !reasons.isEmpty || controller.status.trackingState == "paused" || controller.status.trackingState == "break"
  }
  private var shouldAnimateTimerPills: Bool {
    controller.status.animateTimerDigits ?? false
  }
  private var phaseProgress: CGFloat {
    guard let total = controller.status.phaseDurationMs,
          let remaining = livePhaseRemainingMs,
          total > 0 else { return 0 }
    return min(1, max(0, CGFloat((total - remaining) / total)))
  }
  private var livePhaseRemainingMs: Double? {
    guard let remaining = controller.status.phaseRemainingMs else { return nil }
    guard controller.status.trackingState == "active",
          (controller.status.suspensionReasons ?? []).isEmpty,
          let sampledAt = controller.status.phaseRemainingSampledAtMs else {
      return max(0, remaining)
    }
    let elapsed = max(0, controller.now.timeIntervalSince1970 * 1_000 - sampledAt)
    return max(0, remaining - elapsed)
  }
  private var isManualPause: Bool {
    (controller.status.suspensionReasons ?? []).contains("manual_pause")
  }
  /// Tempo is not counting right now: paused by hand or for a calendar event,
  /// or frozen by a locked screen or sleep. A scheduled break keeps its look.
  private var isTrackingPaused: Bool {
    let pauseReasons: Set<String> = ["manual_pause", "calendar_event", "screen_locked", "system_sleep", "awaiting_system_resume"]
    return controller.status.trackingState == "paused" ||
      !pauseReasons.isDisjoint(with: controller.status.suspensionReasons ?? [])
  }
  private var pauseRemaining: String? {
    guard isManualPause, let until = controller.status.pausedUntilMs else { return nil }
    return format(max(0, until - controller.now.timeIntervalSince1970 * 1000))
  }
  private var sessionTint: Color {
    if controller.status.trackingState == "paused" { return notchInk.opacity(0.6) }
    if controller.status.trackingState == "break" { return notchOrange }
    return notchGreen
  }
  private var pomodoroBlockNumber: Int {
    controller.status.workBlockNumber ?? ((controller.status.phaseIndex ?? 0) / 2 + 1)
  }
  private var sessionRemaining: String? {
    if let pauseRemaining { return "\(pauseRemaining) paused" }
    if controller.status.taskCheckpointReached == true { return "Work time reached" }
    guard let phaseRemaining = livePhaseRemainingMs else { return nil }
    return "\(formatRemaining(phaseRemaining)) left"
  }
  private var hasActiveSessionPresentation: Bool {
    controller.status.runtimeMode != "normal" || controller.status.trackingState == "paused"
  }
  private var transitionNotice: FocusTransitionNotice? {
    controller.presentedTransitionNotice
  }
  private var distractionNotice: DistractionAttentionNotice? {
    controller.presentedDistractionNotice
  }
  private var transitionTitle: String {
    switch transitionNotice?.kind {
    case "focus_complete": return "Focus session complete"
    case "break_started": return "Work block complete. Time for a break"
    case "break_complete": return "Break is over"
    case "pomodoro_complete": return "Pomodoro complete"
    case "task_target_reached": return "Work time reached"
    default: return "Session update"
    }
  }
  private var transitionMessage: String {
    guard let notice = transitionNotice else { return "" }
    switch notice.kind {
    case "focus_complete": return notice.goal.map { "Time’s up for \($0). Need more time?" } ?? "Your focus timer is done. Need more time?"
    case "break_started":
      let duration = max(1, Int((notice.breakDurationMs ?? 0) / 60_000))
      return "Start your \(duration)-minute break when you step away."
    case "break_complete": return notice.goal.map { "Start the next block for \($0) when you are ready." } ?? "Choose one clear goal for your next work block."
    case "pomodoro_complete": return "Your Pomodoro is complete. Add time to keep working on your last goal."
    case "task_target_reached": return notice.goal.map { "Finished with \($0)?" } ?? "Finished with this task?"
    default: return ""
    }
  }
  private var transitionSymbol: String {
    switch transitionNotice?.kind {
    case "break_started": return "cup.and.saucer.fill"
    case "break_complete": return "target"
    default: return "checkmark.circle.fill"
    }
  }
  private var transitionTint: Color {
    transitionNotice?.kind == "break_started" ? notchOrange : notchGreen
  }
  private var distractionContext: String {
    let source = activitySource ?? "Current activity"
    return "\(source) · \(totalText(distractedTime)) distracted"
  }
  private var expandedContentHeight: CGFloat { controller.expandedContentHeight }
  /// Today's focus toward the daily goal when one is set, else the focused
  /// share of this session's counted time.
  private var focusedShare: Double {
    if let goal = controller.status.dailyFocusGoalMs, goal > 0 {
      return min(1, dailyProductiveTime / goal)
    }
    let total = productiveTime + distractedTime
    return total > 0 ? productiveTime / total : 0
  }
  private var distractedShare: Double {
    let total = productiveTime + distractedTime
    return total > 0 ? distractedTime / total : 0
  }
  private var pullBackGoal: String? {
    let goal = controller.status.phaseGoal?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return goal.isEmpty ? nil : goal
  }
  private var pullBackElapsed: String {
    guard let start = controller.status.distractionStreakStartedAtMs else { return totalText(distractedTime) }
    return totalText(controller.now.timeIntervalSince1970 * 1000 - start)
  }
  private var activitySource: String? {
    let source = controller.status.activitySource?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return source.isEmpty ? nil : source
  }
  private var activityLabel: String? {
    let label = controller.status.activityName?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return label.isEmpty ? nil : label
  }
  private var activityPrimaryText: String {
    // A distraction presentation label already contains its source, e.g.
    // “Distracted by ChatGPT”. It is the whole primary identity—not a second
    // subtitle next to the exact same phrase.
    if controller.status.latestStatus == "unproductive" {
      return activityLabel ?? activitySource ?? "Waiting for activity"
    }
    return activitySource ?? activityLabel ?? "Waiting for activity"
  }
  private var activitySecondaryText: String? {
    guard controller.status.latestStatus != "unproductive",
          let source = activitySource,
          let label = activityLabel,
          label.caseInsensitiveCompare(source) != .orderedSame else { return nil }
    return label
  }

  var body: some View {
    GeometryReader { proxy in
      let notchLeft = proxy.size.width / 2 - controller.geometry.notchWidth / 2
      let style = activeNotchStyle
      let cardOffset: CGFloat = style == .light ? lightCardGap : 0
      ZStack(alignment: .topLeading) {
        // Light covers nothing at the camera; its open state is a card below.
        if style != .light {
          NotchSurface(
            shape: NotchMorphShape(
              progress: controller.expanded ? 1 : 0,
              notchWidth: controller.geometry.notchWidth,
              menuBarHeight: controller.geometry.menuBarHeight,
              expandedHeight: expandedContentHeight
            ),
            expanded: controller.expanded
          )
          // The hosting panel remains fixed so the morph has a stable anchor;
          // only this clipped shape is visible and interactive at its content
          // height. This prevents an empty black rectangle below short states.
          .frame(width: panelWidth, height: maximumExpandedPanelHeight, alignment: .top)
          .accessibilityHidden(true)
        }
        if controller.expanded {
          if style == .light {
            // The card wraps its content, so short states leave no empty space.
            details
              .padding(.top, 5)
              .padding(.bottom, 12)
              .background(LightNotchCard())
              .padding(.horizontal, 6)
              .offset(y: controller.geometry.menuBarHeight + cardOffset)
              .transition(.opacity.combined(with: .scale(scale: 0.97, anchor: .top)))
          } else {
            details
              .offset(y: controller.geometry.menuBarHeight + 5)
              .transition(.opacity.combined(with: .move(edge: .top)))
          }
        }
        Group {
          if style == .classic {
            TimerPill(label: "Focused", elapsedMilliseconds: productiveTime, precision: timerPillPrecision, active: controller.status.latestStatus == "productive", paused: isTrackingPaused, isFrozen: areTimerPillsFrozen, animateDigits: shouldAnimateTimerPills, color: .green, hovered: controller.hoveredPill == 0)
              .position(x: notchLeft - notchGap - pillWidth / 2, y: controller.geometry.menuBarHeight / 2)
            TimerPill(label: controller.status.latestStatus == "maybe" ? "Uncertain" : "Distracted", elapsedMilliseconds: distractedTime, precision: timerPillPrecision, active: controller.status.latestStatus == "unproductive", paused: isTrackingPaused, isFrozen: areTimerPillsFrozen, animateDigits: shouldAnimateTimerPills, color: statusColor(controller.status.latestStatus), hovered: controller.hoveredPill == 1)
              .position(x: notchLeft + controller.geometry.notchWidth + notchGap + pillWidth / 2, y: controller.geometry.menuBarHeight / 2)
          } else {
            let focused = { (fit: RingPillFit) in
              RingTimerPill(label: "Focused", elapsedMilliseconds: productiveTime, share: focusedShare, precision: timerPillPrecision, active: controller.status.latestStatus == "productive", alert: false, paused: isTrackingPaused, isFrozen: areTimerPillsFrozen, animateDigits: shouldAnimateTimerPills, style: style, menuBarIsDark: controller.menuBarIsDark, hovered: controller.hoveredPill == 0, fit: fit)
            }
            if let room = controller.leftPillRoom {
              // The frontmost app's menus reach the regular pill (Firefox):
              // keep ring and time against the notch, or only the ring, or
              // nothing when the menus run up to the notch.
              ViewThatFits(in: .horizontal) {
                focused(.compact)
                focused(.ringOnly)
                Color.clear.frame(width: 0, height: pillHeight)
              }
              .frame(width: room, height: pillHeight, alignment: .trailing)
              .position(x: notchLeft - NotchInteractionLayout.compactNotchGap - room / 2, y: controller.geometry.menuBarHeight / 2)
            } else {
              focused(.regular)
                .position(x: notchLeft - notchGap - pillWidth / 2, y: controller.geometry.menuBarHeight / 2)
            }
            RingTimerPill(label: controller.status.latestStatus == "maybe" ? "Uncertain" : "Distracted", elapsedMilliseconds: distractedTime, share: distractedShare, precision: timerPillPrecision, active: false, alert: controller.status.latestStatus == "unproductive", paused: isTrackingPaused, isFrozen: areTimerPillsFrozen, animateDigits: shouldAnimateTimerPills, style: style, menuBarIsDark: controller.menuBarIsDark, hovered: controller.hoveredPill == 1)
              .position(x: notchLeft + controller.geometry.notchWidth + notchGap + pillWidth / 2, y: controller.geometry.menuBarHeight / 2)
          }
        }
        .opacity(controller.pillsSuppressed ? 0 : 1)
        .allowsHitTesting(!controller.pillsSuppressed)
        .accessibilityHidden(controller.pillsSuppressed)
        // No session badge in the collapsed notch: its centre sits behind the
        // camera, and the menu bar timer shows the countdown instead.
      }
      .onExitCommand {
        if controller.addTimePickerOpen {
          controller.addTimePickerOpen = false
          return
        }
        controller.dismissTransientControls()
        controller.setExpanded(false)
      }
      .onChange(of: controller.presentedTransitionNotice?.id) { _ in controller.addTimePickerOpen = false }
      // Views read the style while drawing; rebuild them when it changes.
      .id(style)
    }
    .frame(width: panelWidth, height: panelHeight, alignment: .top)
  }

  private var openWindowButton: some View {
    Button("Open window") { controller.emit(type: "openMain") }
      .buttonStyle(NotchActionStyle(tone: .neutral))
      .accessibilityLabel("Open Tempo window")
      .accessibilityIdentifier("tempo-open-window")
      .help("Show the Tempo window")
  }

  private var details: some View {
    VStack(alignment: .leading, spacing: 6) {
      if let notice = controller.presentedCalendarNotice {
        VStack(alignment: .leading, spacing: 8) {
          HStack(spacing: 7) {
            Image(systemName: "calendar.badge.clock").foregroundStyle(Color.blue)
            Text(notice.preview == true ? "Preview calendar reminder" : "Pause tracking for this event?")
              .font(.system(size: 12, weight: .semibold)).foregroundStyle(notchInk)
          }
          Text(notice.title).font(.system(size: 13, weight: .medium)).foregroundStyle(notchInk.opacity(0.96)).lineLimit(2)
          Text("\(notice.calendarName) · \(Date(timeIntervalSince1970: notice.startMs / 1000).formatted(date: .omitted, time: .shortened))–\(Date(timeIntervalSince1970: notice.endMs / 1000).formatted(date: .omitted, time: .shortened))")
            .font(.system(size: 10)).foregroundStyle(notchInk.opacity(0.68)).lineLimit(1)
          Text(notice.preview == true ? "Try either action. Tracking will stay unchanged." : notice.startMs > controller.now.timeIntervalSince1970 * 1000 ? "Pause at the start; resume automatically at the end." : "Resume automatically when this event ends.")
            .font(.system(size: 10)).foregroundStyle(notchInk.opacity(0.72))
          HStack(spacing: 8) {
            Button("Pause during event") { controller.respondToCalendar("pause") }
              .buttonStyle(.borderedProminent).tint(.blue).controlSize(.small).environment(\.colorScheme, .dark)
              .accessibilityIdentifier("tempo-calendar-pause")
            Button("Keep tracking") { controller.respondToCalendar("keep") }
              .buttonStyle(NotchActionStyle(tone: .neutral))
              .accessibilityIdentifier("tempo-calendar-keep-tracking")
            Spacer(minLength: 0)
          }
        }
        .accessibilityElement(children: .contain)
      } else if transitionNotice != nil {
        FocusTransitionCard(
          symbol: transitionSymbol,
          title: transitionTitle,
          message: transitionMessage,
          tint: transitionTint
        )
        Rectangle().fill(notchInk.opacity(0.10)).frame(height: 1 / (NSScreen.main?.backingScaleFactor ?? 2))
        if controller.addTimePickerOpen {
          HStack(spacing: 8) {
            Button("Cancel") { controller.addTimePickerOpen = false }
              .buttonStyle(NotchActionStyle(tone: .neutral))
            Slider(value: $controller.addTimeMinutes, in: 0...120, step: 1)
              .controlSize(.small)
              .environment(\.colorScheme, .dark)
              .accessibilityLabel("Minutes to add")
              .accessibilityValue("\(Int(controller.addTimeMinutes)) minutes")
              .accessibilityIdentifier("tempo-add-session-time-slider")
            Text("\(Int(controller.addTimeMinutes)) min")
              .font(.system(size: 11, weight: .semibold).monospacedDigit())
              .foregroundStyle(notchInk.opacity(0.86))
              .frame(width: 52, alignment: .trailing)
            Button("Add") {
              let minutes = Int(controller.addTimeMinutes)
              controller.addTimePickerOpen = false
              controller.requestFocusAction("extendSession", durationMinutes: minutes)
            }
            .buttonStyle(NotchActionStyle(tone: .productive))
            .keyboardShortcut(.defaultAction)
            .disabled(Int(controller.addTimeMinutes) < 1)
            .accessibilityLabel("Add \(Int(controller.addTimeMinutes)) minutes to this focus session")
          }
          .frame(height: 24)
        } else {
        HStack(spacing: 7) {
          if transitionNotice?.kind == "task_target_reached" {
            Button("I’m finished") { controller.requestFocusAction("finishTask") }
              .buttonStyle(NotchActionStyle(tone: .productive))
              .accessibilityLabel("Finish this planned task and check it off")
          } else if transitionNotice?.kind == "break_complete" && transitionNotice?.goal == nil {
            Button("Set next goal") { controller.emit(type: "openFocusGoal") }
              .buttonStyle(NotchActionStyle(tone: .productive))
              .accessibilityLabel("Open Tempo to set the next Pomodoro goal")
          } else if transitionNotice?.kind == "break_complete" {
            Button("Start next block") { controller.requestFocusAction("startNext") }
              .buttonStyle(NotchActionStyle(tone: .productive))
              .keyboardShortcut(.defaultAction)
              .accessibilityLabel("Start the next Pomodoro block with the same goal")
            Button("Other goal…") { controller.emit(type: "openFocusGoal") }
              .buttonStyle(NotchActionStyle(tone: .neutral))
              .accessibilityLabel("Open Tempo to choose a different goal")
          } else if transitionNotice?.kind == "break_started" {
            Button("Start break") { controller.requestFocusAction("startNext") }
              .buttonStyle(NotchActionStyle(tone: .productive))
              .keyboardShortcut(.defaultAction)
              .accessibilityLabel("Start the Pomodoro break")
          } else {
            openWindowButton
          }
          if transitionNotice?.canAddTime == true {
            Button("Add time…") { controller.addTimePickerOpen = true }
              .buttonStyle(NotchActionStyle(tone: .neutral))
              .accessibilityLabel("Add more time to this focus session")
              .accessibilityIdentifier("tempo-add-session-time")
              .help("Continue the same goal for up to 120 more minutes")
          }
          if transitionNotice?.kind == "break_started" {
            Button("Skip break") { controller.requestFocusAction("skipBreak") }
              .buttonStyle(NotchActionStyle(tone: .neutral))
              .accessibilityLabel("Skip the scheduled Pomodoro break")
          }
          if transitionNotice?.kind == "break_started" {
            Button("+5 min") { controller.requestFocusAction("addTime", durationMinutes: 5) }
              .buttonStyle(NotchActionStyle(tone: .neutral))
              .accessibilityLabel("Work 5 more minutes before the break")
              .accessibilityIdentifier("tempo-add-five-minutes-before-break")
              .help("Keep working 5 more minutes, then take the break")
          }
          Spacer(minLength: 0)
          Button("Dismiss") {
            controller.dismissTransientControls()
            controller.setExpanded(false)
          }
          .buttonStyle(NotchActionStyle(tone: .neutral))
          .accessibilityLabel("Dismiss this notification")
          .accessibilityIdentifier("tempo-dismiss-transition-notice")
          .help("Close this card and keep the timers visible")
          Button("Hide") { controller.hide() }
            .buttonStyle(NotchActionStyle(tone: .neutral))
        }
        }
      } else if controller.pullBackPresented {
        PullBackCard(goal: pullBackGoal, source: activitySource, elapsed: pullBackElapsed)
        Rectangle().fill(notchInk.opacity(0.10)).frame(height: 1 / (NSScreen.main?.backingScaleFactor ?? 2))
        HStack(spacing: 7) {
          openWindowButton
          Button("Change category…") { controller.openCategoryChooserFromPullBack() }
            .buttonStyle(NotchActionStyle(tone: .neutral))
            .disabled((controller.status.eventIds ?? []).isEmpty)
            .accessibilityLabel("Change the category for this activity")
          Spacer(minLength: 0)
          Button("Not now") { controller.snoozePullBack() }
            .buttonStyle(NotchActionStyle(tone: .neutral))
            .accessibilityLabel("Close this reminder for now")
            .help("Close this card. Tempo asks again if the distraction keeps going.")
        }
      } else if let notice = distractionNotice {
        DistractionAttentionCard(
          title: notice.title,
          message: notice.body,
          context: distractionContext
        )
        Rectangle().fill(notchInk.opacity(0.10)).frame(height: 1 / (NSScreen.main?.backingScaleFactor ?? 2))
        HStack(spacing: 7) {
          openWindowButton
          Button("Change category…") { controller.openCategoryChooserFromDistractionNotice() }
            .buttonStyle(NotchActionStyle(tone: .neutral))
            .disabled((controller.status.eventIds ?? []).isEmpty)
            .accessibilityLabel("Change the category for this activity")
          Spacer(minLength: 0)
          Button("Dismiss") { controller.dismissDistractionNotice() }
            .buttonStyle(NotchActionStyle(tone: .neutral))
            .accessibilityLabel("Dismiss this distraction reminder")
        }
      } else {
      if !hasActiveSessionPresentation {
        HStack(spacing: 6) {
          Circle().fill(statusColor(controller.status.latestStatus)).frame(width: 6, height: 6)
          Text(statusHeading)
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(notchInk.opacity(0.92))
          Spacer()
          Text("Today  \(totalText(dailyProductiveTime)) focused · \(totalText(dailyUnproductiveTime)) distracted")
            .font(.system(size: 10, weight: .regular)).foregroundStyle(notchInk.opacity(0.62))
        }
        Rectangle().fill(notchInk.opacity(0.10)).frame(height: 1 / (NSScreen.main?.backingScaleFactor ?? 2))
      }
      if hasActiveSessionPresentation {
        FocusSessionCard(
          title: sessionHeading,
          goal: controller.status.phaseGoal,
          remaining: sessionRemaining,
          progress: phaseProgress,
          tint: sessionTint
        )
      }
      if hasActiveSessionPresentation && controller.status.trackingState != "active" {
        Text(suspensionDescription)
          .font(.system(size: 11, weight: .regular))
          .foregroundStyle(notchInk.opacity(0.66))
          .lineLimit(1)
      } else {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
          Text(activityPrimaryText)
            .font(.system(size: 13, weight: .semibold))
            .foregroundStyle(notchInk)
            .lineLimit(1)
            .layoutPriority(-1)
          if let secondary = activitySecondaryText {
            Text(secondary)
              .font(.system(size: 11, weight: .regular))
              .foregroundStyle(notchInk.opacity(0.62))
              .lineLimit(1)
              .layoutPriority(-1)
          }
          Spacer(minLength: 4)
          if let category = controller.status.categoryDetails {
            NotchCategoryControl(
              name: category.name,
              status: controller.status.latestStatus,
              isEnabled: !controller.chooserOpen && !(controller.status.eventIds ?? []).isEmpty,
              action: { controller.toggleCategoryChooser() }
            )
            .accessibilityIdentifier("tempo-reclassify")
            .layoutPriority(1)
          } else if controller.offersUncertainChoice && !controller.chooserOpen,
                    let work = controller.uncertainChoice(productive: true),
                    let distraction = controller.uncertainChoice(productive: false) {
            NotchUncertainChoice(
              work: work,
              distraction: distraction,
              showsMore: controller.hasMoreCategoriesThanUncertainChoice,
              isEnabled: !controller.recategorizeInFlight,
              choose: { controller.requestRecategorization($0) },
              more: { controller.toggleCategoryChooser() }
            )
            .layoutPriority(1)
          }
        }
        if let summary = controller.status.activitySummary {
          Text(summary)
            .font(.system(size: 11, weight: .regular))
            .foregroundStyle(notchInk.opacity(0.66))
            .lineLimit(1)
        } else if controller.status.latestStatus == "unproductive", let nudge = controller.status.nudgeBody {
          Text(nudge)
            .font(.system(size: 10, weight: .regular))
            .foregroundStyle(notchRed.opacity(0.88))
            .lineLimit(1)
        } else if !hasActiveSessionPresentation, let reasoning = controller.status.categoryReasoning {
          Text(reasoning)
            .font(.system(size: 10, weight: .regular))
            .foregroundStyle(notchInk.opacity(0.56))
            .lineLimit(1)
        }
      }
      Rectangle().fill(notchInk.opacity(0.10)).frame(height: 1 / (NSScreen.main?.backingScaleFactor ?? 2))
      if controller.chooserOpen {
        HStack(spacing: 7) {
          Button("Cancel") { controller.toggleCategoryChooser() }
            .buttonStyle(NotchActionStyle(tone: .neutral))
          Text("Change category")
            .font(.system(size: 10, weight: .medium))
            .foregroundStyle(notchInk.opacity(0.62))
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
              ForEach(controller.status.availableCategories ?? []) { category in
                Button(category.name) { controller.requestRecategorization(category) }
                  .buttonStyle(NotchActionStyle(tone: category.isProductive ? .productive : .destructive))
                  .accessibilityLabel("Set category to \(category.name), \(category.isProductive ? "productive" : "distracting")")
              }
            }
          }
          .frame(maxWidth: .infinity, alignment: .trailing)
        }
        .frame(height: 32)
      } else if controller.pausePickerOpen {
        HStack(spacing: 6) {
          Button("Cancel") { controller.togglePausePicker() }
            .buttonStyle(NotchActionStyle(tone: .neutral))
          Text("Pause for")
            .font(.system(size: 11, weight: .semibold))
            .foregroundStyle(notchInk.opacity(0.72))
          ForEach([1, 5, 20, 30, 60, 120], id: \.self) { minutes in
            Button(minutes < 60 ? "\(minutes)m" : "\(minutes / 60)h") {
              controller.requestPause(minutes: minutes)
            }
            .buttonStyle(NotchActionStyle(tone: .neutral))
            .accessibilityLabel("Pause monitoring for \(minutes) minutes")
          }
        }
        .frame(height: 32, alignment: .leading)
      } else {
        HStack(spacing: 7) {
          openWindowButton
          if controller.status.trackingState == "paused", ((controller.status.suspensionReasons ?? []).contains("manual_pause") || (controller.status.suspensionReasons ?? []).contains("calendar_event")) {
            Button("Resume") { controller.requestFocusAction("resume") }
              .buttonStyle(NotchActionStyle(tone: .neutral))
          } else if controller.status.trackingState == "active" || controller.status.trackingState == "normal" {
            Button("Pause…") { controller.togglePausePicker() }
              .buttonStyle(NotchActionStyle(tone: .neutral))
              .accessibilityIdentifier("tempo-pause")
              .accessibilityLabel("Pause monitoring for a selected duration")
          }
          if controller.status.trackingState == "break" {
            Button("Skip break") { controller.requestFocusAction("skipBreak") }
              .buttonStyle(NotchActionStyle(tone: .neutral))
          }
          if controller.canAddFiveMinutes {
            Button("+5 min") { controller.requestFocusAction("addTime", durationMinutes: 5) }
              .buttonStyle(NotchActionStyle(tone: .neutral))
              .accessibilityLabel(controller.status.trackingState == "break" ? "Add 5 minutes to this break" : "Add 5 minutes to this block")
              .accessibilityIdentifier("tempo-add-five-minutes")
          }
          if controller.status.runtimeMode != "normal" {
            Button("End") { controller.requestFocusAction("endRun") }
              .buttonStyle(NotchActionStyle(tone: .destructive))
          }
          Spacer(minLength: 0)
          if let message = controller.recategorizeMessage {
            Text(message)
              .font(.system(size: 10, weight: .regular))
              .foregroundStyle(notchInk.opacity(0.60))
              .lineLimit(1)
          }
          Button("Hide") { controller.hide() }
            .buttonStyle(NotchActionStyle(tone: .neutral))
        }
      }
      }
    }
    .padding(.horizontal, 16)
    .padding(.top, hasActiveSessionPresentation ? 4 : 5)
    // The light card is inset a little so its shadow fits inside the panel.
    .frame(width: activeNotchStyle == .light ? panelWidth - 12 : panelWidth, alignment: .leading)
  }

  private var suspensionDescription: String {
    let reasons = controller.status.suspensionReasons ?? []
    if reasons.contains("screen_locked") { return "Tempo is frozen until the screen is unlocked." }
    if reasons.contains("system_sleep") { return "Tempo is frozen while your Mac is asleep." }
    if reasons.contains("awaiting_system_resume") { return "Tempo is rechecking the frontmost app." }
    if let pauseRemaining { return "Monitoring is paused · \(pauseRemaining) remaining." }
    if controller.status.trackingState == "break" { return "Monitoring is paused for your scheduled break." }
    return "Monitoring is paused."
  }

  private var statusHeading: String {
    let reasons = controller.status.suspensionReasons ?? []
    if reasons.contains("screen_locked") { return "LOCKED" }
    if reasons.contains("system_sleep") { return "SLEEPING" }
    if reasons.contains("awaiting_system_resume") { return "RESUMING" }
    if controller.status.trackingState == "paused" { return "PAUSED" }
    if controller.status.trackingState == "break" { return "BREAK" }
    return controller.status.latestStatus == "productive" ? "FOCUSED" : controller.status.latestStatus == "unproductive" ? "DISTRACTED" : "UNCERTAIN"
  }

  private var sessionHeading: String {
    let reasons = controller.status.suspensionReasons ?? []
    if reasons.contains("screen_locked") { return "Screen locked — Tempo is frozen" }
    if reasons.contains("system_sleep") { return "Mac sleeping — Tempo is frozen" }
    if reasons.contains("awaiting_system_resume") { return "Resuming — rechecking the frontmost app" }
    if controller.status.trackingState == "break" { return controller.status.phaseKind == "long_break" ? "Long break" : "Short break" }
    if controller.status.trackingState == "paused" { return "Tempo paused" }
    if controller.status.runtimeMode == "pomodoro" { return "Pomodoro \(pomodoroBlockNumber)" }
    return controller.status.runtimeMode == "custom" ? "Focus session" : ""
  }
}

struct FlowLayout: Layout {
  var spacing: CGFloat = 6

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let width = proposal.width ?? panelWidth - 36
    var x: CGFloat = 0, y: CGFloat = 0, rowHeight: CGFloat = 0
    for view in subviews {
      let size = view.sizeThatFits(.unspecified)
      if x > 0 && x + size.width > width { x = 0; y += rowHeight + spacing; rowHeight = 0 }
      x += size.width + spacing
      rowHeight = max(rowHeight, size.height)
    }
    return CGSize(width: width, height: y + rowHeight)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var x = bounds.minX, y = bounds.minY, rowHeight: CGFloat = 0
    for view in subviews {
      let size = view.sizeThatFits(.unspecified)
      if x > bounds.minX && x + size.width > bounds.maxX { x = bounds.minX; y += rowHeight + spacing; rowHeight = 0 }
      view.place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
      x += size.width + spacing
      rowHeight = max(rowHeight, size.height)
    }
  }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
  private var controller: NotchController?

  func applicationDidFinishLaunching(_ notification: Notification) {
    // `.hudWindow` adds AppKit's own translucent rectangular HUD treatment,
    // which is visible below a custom-shaped transparent panel. The native
    // panel itself must stay entirely clear; NotchSurface owns every pixel.
    let panel = TempoNotchPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel, .utilityWindow], backing: .buffered, defer: false)
    panel.ignoresMouseEvents = true
    panel.isFloatingPanel = true
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.level = .mainMenu + 3
    panel.collectionBehavior = [.fullScreenAuxiliary, .stationary, .canJoinAllSpaces, .ignoresCycle]
    panel.isMovable = false
    panel.hasShadow = false
    panel.isReleasedWhenClosed = false
    let controller = NotchController(panel: panel, geometry: resolveGeometry())
    self.controller = controller
    controller.install()

    NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak controller] _ in
      Task { @MainActor in controller?.positionPanel() }
    }
    readCommands()
  }

  private func readCommands() {
    DispatchQueue.global(qos: .userInitiated).async { [weak self] in
      while let line = readLine() {
        guard let data = line.data(using: .utf8), let command = try? JSONDecoder().decode(CommandEnvelope.self, from: data), command.version == protocolVersion else { continue }
        DispatchQueue.main.async {
          Task { @MainActor in self?.handle(command) }
        }
      }
      DispatchQueue.main.async { NSApplication.shared.terminate(nil) }
    }
  }

  @MainActor private func handle(_ command: CommandEnvelope) {
    guard let controller else { return }
    switch command.type {
    case "status": if let payload = command.payload { controller.apply(status: payload) }
    case "distractionNotice":
      if let notice = command.distractionNotice { controller.presentDistractionNotice(notice) }
    case "calendarNotice": controller.presentCalendarNotice(command.calendarNotice)
    case "show": controller.show()
    case "hide": controller.hide()
    case "refreshGeometry": controller.positionPanel()
    case "recategorizeResult": controller.receiveRecategorizationResult(command)
    case "shutdown": NSApplication.shared.terminate(nil)
    default: controller.emit(type: "error", extra: ["code": "unsupported_command"])
    }
  }
}

@main
struct TempoNotchHelperMain {
  @MainActor
  static func main() {
    let application = NSApplication.shared
    application.setActivationPolicy(.accessory)
    let delegate = AppDelegate()
    application.delegate = delegate
    application.run()
  }
}
