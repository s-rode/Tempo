// Appended to the helper definitions by test-notch-controller.sh so this
// extension can inspect pending work without adding a production testing API.
extension NotchController {
  @MainActor
  static func testCalendarPrompt() {
    func expect(_ condition: @autoclosure () -> Bool, _ message: String) {
      guard condition() else { fputs("Calendar notch test failed: \(message)\n", stderr); exit(1) }
    }
    let panel = TempoNotchPanel(contentRect: CGRect(x: -5000, y: -5000, width: 520, height: 194),
      styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isReleasedWhenClosed = false
    let controller = NotchController(panel: panel, geometry: resolveGeometry())
    let host = PassthroughHostingView(rootView: AnyView(EmptyView()), controller: controller)
    controller.host = host; panel.contentView = host
    defer { controller.hide() }
    let now = Date().timeIntervalSince1970 * 1000
    let originalTrackingState = controller.status.trackingState
    controller.presentCalendarNotice(CalendarPauseNotice(id: "calendar-preview", title: "Lecture", calendarName: "University", startMs: now + 600_000, endMs: now + 4_200_000, preview: true))
    expect(controller.expanded && controller.presentedCalendarNotice != nil, "calendar prompt expands")
    expect(controller.expandedContentHeight == 184 && panel.acceptsKeyboardControls, "calendar prompt has room and keyboard access")
    controller.respondToCalendar("pause")
    expect(controller.presentedCalendarNotice == nil, "an explicit choice dismisses the prompt")
    expect(controller.status.trackingState == originalTrackingState, "preview never changes tracking state")
    controller.presentCalendarNotice(CalendarPauseNotice(id: "expired", title: "Old event", calendarName: "Calendar", startMs: now - 3_600_000, endMs: now - 1, preview: nil))
    expect(controller.presentedCalendarNotice == nil, "ended events cannot present stale prompts")
    print("Calendar notch prompt tests passed")
  }

  @MainActor
  static func testCompletionActions() {
    func expect(_ condition: @autoclosure () -> Bool, _ message: String) {
      guard condition() else {
        fputs("Notch completion test failed: \(message)\n", stderr)
        exit(1)
      }
    }
    let panel = TempoNotchPanel(contentRect: CGRect(x: -5000, y: -5000, width: 520, height: 194),
                               styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isReleasedWhenClosed = false
    let controller = NotchController(panel: panel, geometry: resolveGeometry())
    let host = PassthroughHostingView(rootView: AnyView(EmptyView()), controller: controller)
    controller.host = host
    panel.contentView = host
    defer { controller.hide() }
    for kind in ["focus_complete", "pomodoro_complete", "task_target_reached"] {
      var payload = try! JSONSerialization.jsonObject(with: JSONEncoder().encode(controller.status)) as! [String: Any]
      payload["runtimeMode"] = kind == "task_target_reached" ? "custom" : "normal"
      payload["taskCheckpointReached"] = kind == "task_target_reached"
      payload["transitionNotice"] = ["id": kind, "kind": kind, "runId": "run", "phaseId": "phase",
                                     "phaseIndex": 0, "occurredAtMs": 1, "goal": "Review notes"]
      controller.apply(status: try! JSONDecoder().decode(StatusPayload.self,
        from: JSONSerialization.data(withJSONObject: payload)))
      expect(controller.expanded && controller.presentedTransitionNotice?.canAddTime == true,
             "\(kind) automatically expands with continuation actions")
      expect(controller.expandedContentHeight == 170 && panel.acceptsKeyboardControls,
             "completion reserves room for controls and accepts keyboard input")
      expect(controller.transitionAlertWork == nil || controller.transitionAlertWork?.isCancelled == true,
             "completion actions never expire while choosing a duration")
      controller.requestFocusAction("extendSession", durationMinutes: 15)
      expect(controller.presentedTransitionNotice == nil, "choosing extra time dismisses the card")
    }
    print("Notch completion action tests passed")
  }

  @MainActor
  static func testPillSuppression() {
    func expect(_ condition: @autoclosure () -> Bool, _ message: String) {
      guard condition() else {
        fputs("Notch controller suppression test failed: \(message)\n", stderr)
        exit(1)
      }
    }
    let panel = TempoNotchPanel(contentRect: CGRect(x: -5000, y: -5000, width: 520, height: 194),
                                styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isReleasedWhenClosed = false
    let controller = NotchController(panel: panel, geometry: resolveGeometry())
    let host = PassthroughHostingView(rootView: AnyView(EmptyView()), controller: controller)
    controller.host = host
    panel.contentView = host
    panel.orderBack(nil)
    defer { panel.orderOut(nil) }

    controller.hoverChanged(true)
    let pendingOpen = controller.hoverOpenWork
    expect(pendingOpen != nil, "hover starts an opening delay")
    controller.setPillsSuppressed(true)
    expect(pendingOpen?.isCancelled == true, "overlap cancels pending hover opening")
    expect(controller.pillsSuppressed && controller.hoveredPill == nil, "hidden pills have no highlight")
    expect(panel.ignoresMouseEvents, "hidden pills cannot intercept input")
    expect(controller.interactionRects(isFlipped: host.isFlipped).isEmpty, "hidden collapsed overlay has no targets")

    controller.setPillsSuppressed(false)
    controller.setExpanded(true)
    controller.isHovering = true // Simulate entry from a number before overlap.
    controller.setPillsSuppressed(true)
    expect(controller.hoverCloseWork == nil || controller.hoverCloseWork?.isCancelled == true,
           "losing a covered pill does not schedule popup closure")
    RunLoop.current.run(until: Date().addingTimeInterval(0.45))
    expect(controller.expanded, "open popup survives the normal closing deadline")

    controller.chooserOpen = true
    controller.pausePickerOpen = true
    controller.presentedTransitionNotice = FocusTransitionNotice(
      id: "test", kind: "break_started", runId: "run", phaseId: "phase", phaseIndex: 1,
      occurredAtMs: 0, goal: "Test", breakDurationMs: 60_000
    )
    controller.presentedDistractionNotice = DistractionAttentionNotice(
      id: "notice", eventId: "event", title: "Test", body: "Test", occurredAtMs: 0
    )
    let encoder = JSONEncoder()
    encoder.outputFormatting = .sortedKeys
    let statusBefore = try! encoder.encode(controller.status)
    controller.setPillsSuppressed(false)
    controller.setPillsSuppressed(true)
    expect(controller.expanded && controller.chooserOpen && controller.pausePickerOpen,
           "suppression preserves open controls")
    expect(controller.presentedTransitionNotice != nil && controller.presentedDistractionNotice != nil,
           "suppression preserves automatic notices")
    expect(try! encoder.encode(controller.status) == statusBefore, "tracking and timer state are unchanged")
    print("Notch controller suppression tests passed")
  }

  @MainActor
  static func testBatteryLifecycle() {
    func expect(_ condition: @autoclosure () -> Bool, _ message: String) {
      guard condition() else {
        fputs("Notch battery lifecycle test failed: \(message)\n", stderr)
        exit(1)
      }
    }
    let panel = TempoNotchPanel(contentRect: CGRect(x: -5000, y: -5000, width: 520, height: 194),
                                styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isReleasedWhenClosed = false
    let controller = NotchController(panel: panel, geometry: resolveGeometry())
    panel.orderBack(nil)
    defer { controller.hide() }

    func update(_ changes: [String: Any]) {
      let data = try! JSONEncoder().encode(controller.status)
      var payload = try! JSONSerialization.jsonObject(with: data) as! [String: Any]
      changes.forEach { payload[$0.key] = $0.value }
      controller.apply(status: try! JSONDecoder().decode(StatusPayload.self,
        from: JSONSerialization.data(withJSONObject: payload)))
    }

    controller.refreshBackgroundWork()
    expect(controller.globalPointerMonitor != nil && controller.localPointerMonitor != nil,
           "mouse events work without requesting Accessibility")
    expect(controller.pointerTimer == nil, "ordinary hover has no 60 Hz polling timer")
    expect(controller.displayClockTimer == nil, "static initial state does not redraw each second")
    let originalGlobal = controller.globalPointerMonitor as AnyObject?
    controller.refreshBackgroundWork()
    expect(originalGlobal === (controller.globalPointerMonitor as AnyObject?), "repeated status does not duplicate monitors")

    let time = Date().timeIntervalSince1970 * 1000
    update(["productiveClock": ["accumulatedMs": 1200, "runningSinceMs": time]])
    expect(controller.displayClockTimer != nil, "live pills retain their second clock")
    var ticks = 0
    let subscription = controller.$now.dropFirst().sink { _ in ticks += 1 }
    RunLoop.current.run(until: Date().addingTimeInterval(1.15))
    expect(ticks >= 1 && ticks <= 2, "live clock still advances once per second")
    update(["showTimerSeconds": false])
    expect(controller.displayClockTimer != nil, "minute-only pills keep a boundary timer")
    ticks = 0
    RunLoop.current.run(until: Date().addingTimeInterval(1.1))
    expect(ticks == 0, "minute-only collapsed pills do not redraw every second")
    controller.setExpanded(true)
    ticks = 0
    RunLoop.current.run(until: Date().addingTimeInterval(1.15))
    expect(ticks >= 1, "expanding returns the live clock to one tick per second")
    controller.setExpanded(false)
    update(["showTimerSeconds": true])
    controller.setPillsSuppressed(true)
    expect(controller.displayClockTimer == nil, "covered pills do not redraw while collapsed")
    ticks = 0
    RunLoop.current.run(until: Date().addingTimeInterval(1.1))
    expect(ticks == 0, "covered idle state publishes no clock ticks")
    controller.setExpanded(true)
    expect(controller.displayClockTimer != nil, "expanded live detail clock resumes immediately")
    controller.setExpanded(false)
    controller.setPillsSuppressed(false)
    expect(controller.displayClockTimer != nil, "restoring pills resumes their clock")

    update(["suspensionReasons": ["manual_pause"], "trackingState": "paused", "suspendedAtMs": time,
            "pausedUntilMs": time + 60000])
    expect(controller.displayClockTimer == nil, "collapsed frozen clocks stay asleep")
    expect(controller.globalPointerMonitor != nil, "paused controls remain interactive")
    controller.setExpanded(true)
    expect(controller.displayClockTimer != nil, "visible pause countdown keeps ticking")
    update(["suspensionReasons": ["screen_locked"]])
    expect(controller.displayClockTimer == nil && controller.globalPointerMonitor == nil &&
           controller.localPointerMonitor == nil && controller.pointerTimer == nil,
           "locking removes all helper interaction and clock wakeups")
    update(["suspensionReasons": [], "trackingState": "active", "suspendedAtMs": NSNull(),
            "runtimeMode": "custom", "phaseRemainingMs": 60000, "phaseRemainingSampledAtMs": time])
    expect(controller.globalPointerMonitor != nil && controller.displayClockTimer != nil,
           "unlock restores interaction and live clocks")
    controller.setExpanded(false)
    controller.setPillsSuppressed(true)
    expect(controller.displayClockTimer != nil, "compact phase progress stays live even with covered pills")
    controller.hide()
    expect(controller.globalPointerMonitor == nil && controller.localPointerMonitor == nil &&
           controller.pointerTimer == nil && controller.displayClockTimer == nil,
           "hide cleans up timers and both event monitors")
    update(["suspensionReasons": ["system_sleep"]])
    controller.show()
    expect(controller.globalPointerMonitor == nil && controller.displayClockTimer == nil,
           "show during sleep does not restart background work")
    withExtendedLifetime(subscription) {}
    print("Notch battery lifecycle tests passed (60 Hz pointer polling eliminated; live clock cadence preserved)")
  }

  @MainActor
  static func testUncertainChoice() {
    func expect(_ condition: @autoclosure () -> Bool, _ message: String) {
      guard condition() else { fputs("Uncertain choice test failed: \(message)\n", stderr); exit(1) }
    }
    let panel = TempoNotchPanel(contentRect: CGRect(x: -5000, y: -5000, width: 520, height: 194),
      styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isReleasedWhenClosed = false
    let controller = NotchController(panel: panel, geometry: resolveGeometry())
    let host = PassthroughHostingView(rootView: AnyView(EmptyView()), controller: controller)
    controller.host = host; panel.contentView = host
    defer { controller.hide() }
    func apply(_ change: (inout [String: Any]) -> Void) {
      var payload = try! JSONSerialization.jsonObject(with: JSONEncoder().encode(controller.status)) as! [String: Any]
      change(&payload)
      controller.apply(status: try! JSONDecoder().decode(StatusPayload.self,
        from: JSONSerialization.data(withJSONObject: payload)))
    }
    let categories: [[String: Any]] = [
      ["_id": "study", "name": "Study", "isProductive": true],
      ["_id": "work", "name": "Work", "isProductive": true],
      ["_id": "distraction", "name": "Distraction", "isProductive": false]
    ]
    apply { $0["latestStatus"] = "maybe"; $0["availableCategories"] = categories; $0["eventIds"] = ["event-1"] }
    expect(controller.offersUncertainChoice, "an uncertain stored activity offers Work or Distraction")
    expect(controller.uncertainChoice(productive: true)?.id == "work", "Work prefers the category named Work")
    expect(controller.uncertainChoice(productive: false)?.id == "distraction", "Distraction maps to the distracting category")
    expect(controller.hasMoreCategoriesThanUncertainChoice, "a third category keeps the full chooser reachable")
    controller.requestRecategorization(controller.uncertainChoice(productive: true)!)
    expect(controller.recategorizeInFlight, "a choice waits for its result")
    controller.receiveRecategorizationResult(CommandEnvelope(version: 5, type: "recategorizeResult", payload: nil,
      requestId: "r", ok: true, message: nil, action: nil, durationMinutes: nil, distractionNotice: nil, calendarNotice: nil))
    expect(!controller.recategorizeInFlight, "the result re-enables the choice")
    apply { $0["eventIds"] = [String](); $0["correctionCaptureId"] = "capture-1" }
    expect(controller.offersUncertainChoice, "an activity Tempo has not stored yet can still be classified")
    apply { $0["correctionCaptureId"] = NSNull() }
    expect(!controller.offersUncertainChoice, "nothing to correct hides the choice")
    apply { $0["eventIds"] = ["event-2"]; $0["trackingState"] = "paused" }
    expect(!controller.offersUncertainChoice, "paused monitoring hides the choice")
    apply { $0["trackingState"] = "normal"; $0["latestStatus"] = "productive"
      $0["categoryDetails"] = ["_id": "work", "name": "Work", "isProductive": true] }
    expect(!controller.offersUncertainChoice, "a classified activity keeps its category control")
    print("Uncertain Work/Distraction choice tests passed")
  }
  @MainActor
  static func testPullBack() {
    func expect(_ condition: @autoclosure () -> Bool, _ message: String) {
      guard condition() else { fputs("Pull-back test failed: \(message)\n", stderr); exit(1) }
    }
    let panel = TempoNotchPanel(contentRect: CGRect(x: -5000, y: -5000, width: 520, height: 194),
      styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isReleasedWhenClosed = false
    let controller = NotchController(panel: panel, geometry: resolveGeometry())
    let host = PassthroughHostingView(rootView: AnyView(EmptyView()), controller: controller)
    controller.host = host; panel.contentView = host
    panel.orderFrontRegardless()
    defer { controller.hide() }
    func apply(_ change: (inout [String: Any]) -> Void) {
      var payload = try! JSONSerialization.jsonObject(with: JSONEncoder().encode(controller.status)) as! [String: Any]
      change(&payload)
      controller.apply(status: try! JSONDecoder().decode(StatusPayload.self,
        from: JSONSerialization.data(withJSONObject: payload)))
    }
    func settle(_ seconds: TimeInterval = 0.2) { RunLoop.current.run(until: Date().addingTimeInterval(seconds)) }
    let now = Date().timeIntervalSince1970 * 1000

    apply { $0["latestStatus"] = "unproductive"; $0["eventIds"] = ["event-1"]; $0["phaseGoal"] = "Write the report"
      $0["distractionStreakStartedAtMs"] = now - 5_000; $0["pullBackAfterMs"] = 60_000 }
    settle()
    expect(!controller.pullBackPresented, "a young distraction does not pull back yet")

    apply { $0["distractionStreakStartedAtMs"] = now - 61_000 }
    settle()
    expect(controller.pullBackPresented && controller.expanded, "a distraction past the delay opens the notch")
    expect(controller.expandedContentHeight == 170 && panel.acceptsKeyboardControls, "the card has room and Escape works")

    apply { $0["latestStatus"] = "maybe"; $0["distractionStreakStartedAtMs"] = NSNull() }
    settle()
    expect(controller.pullBackPresented, "a brief uncertain capture keeps the card")

    apply { $0["latestStatus"] = "unproductive"; $0["distractionStreakStartedAtMs"] = now - 61_000 }
    controller.snoozePullBack()
    settle()
    expect(!controller.pullBackPresented && !controller.expanded, "Not now closes the card")
    apply { $0["activityName"] = "Another video" }
    settle()
    expect(!controller.pullBackPresented, "a snooze lasts a full delay, not until the next status update")

    apply { $0["distractionStreakStartedAtMs"] = now - 200_000 }
    settle()
    expect(controller.pullBackPresented, "a new streak starts without the old snooze")

    apply { $0["latestStatus"] = "productive"; $0["distractionStreakStartedAtMs"] = NSNull() }
    settle()
    expect(!controller.pullBackPresented && !controller.expanded, "returning to work closes the card")

    apply { $0["latestStatus"] = "unproductive"; $0["distractionStreakStartedAtMs"] = now - 120_000
      $0["pullBackAfterMs"] = NSNull() }
    settle()
    expect(!controller.pullBackPresented, "turning the setting off never pulls back")

    apply { $0["pullBackAfterMs"] = 60_000; $0["trackingState"] = "paused"; $0["suspensionReasons"] = ["manual_pause"] }
    settle()
    expect(!controller.pullBackPresented, "a paused session never pulls back")
    print("Pull-back tests passed")
  }
}

extension NotchOverlapMonitor {
  @MainActor
  static func testBatteryLifecycle() {
    func expect(_ condition: @autoclosure () -> Bool, _ message: String) {
      guard condition() else {
        fputs("Overlap battery lifecycle test failed: \(message)\n", stderr)
        exit(1)
      }
    }
    var processes = Set<Int32>()
    let monitor = NotchOverlapMonitor(onChange: { _ in }, runningProcessIDs: { processes })
    monitor.start()
    expect(monitor.started && monitor.timer == nil && !monitor.observers.isEmpty,
           "absent watched app uses lifecycle events with no polling")
    processes = [Int32.max]
    monitor.refreshProcessIDs()
    expect(monitor.timer != nil && monitor.timerIntervalMs == 500, "watched app launch polls slowly while the pointer is away")
    monitor.boost()
    expect(monitor.timerIntervalMs == 100, "pointer reaching the notch restores 100 ms sampling")
    processes = []
    monitor.refreshProcessIDs()
    monitor.sample()
    expect(monitor.timer == nil, "watched app termination removes polling")
    _ = monitor.policy.update(overlapping: true, now: ProcessInfo.processInfo.systemUptime)
    monitor.sample()
    expect(monitor.timer != nil && monitor.policy.suppressed, "termination preserves the clear grace period")
    RunLoop.current.run(until: Date().addingTimeInterval(0.5))
    expect(monitor.timer == nil && !monitor.policy.suppressed, "grace completion restores pills and stops polling")
    monitor.stop()
    expect(!monitor.started && monitor.timer == nil && monitor.observers.isEmpty, "stop removes lifecycle observers")
    monitor.start()
    expect(monitor.timer == nil && !monitor.observers.isEmpty, "hidden monitor can restart without polling")
    monitor.stop()
    print("Overlap battery lifecycle tests passed (no polling while the watched app is absent; slow sampling until the pointer nears the notch)")
  }
}

extension NotchMenuBarAppearanceReader {
  /// The probe takes room in the menu bar, so it must never outlive a read.
  @MainActor
  static func testProbeLifetime() {
    func expect(_ condition: @autoclosure () -> Bool, _ message: String) {
      guard condition() else {
        fputs("Menu bar appearance test failed: \(message)\n", stderr)
        exit(1)
      }
    }
    let reader = NotchMenuBarAppearanceReader { _ in }
    expect(reader.probe == nil, "no status item before the first read")
    reader.start()
    expect(reader.probe != nil, "a read uses a status item")
    RunLoop.current.run(until: Date().addingTimeInterval(1))
    expect(reader.probe == nil, "the status item is removed after the read")
    reader.start()
    expect(reader.probe == nil, "starting twice does not read again")
    reader.stop()
    reader.start()
    reader.stop()
    expect(reader.probe == nil, "stopping during a read removes the status item")
    print("Menu bar appearance tests passed")
  }
}

@main
struct NotchControllerSuppressionTestMain {
  @MainActor
  static func main() {
    NSApplication.shared.setActivationPolicy(.prohibited)
    NotchController.testPillSuppression()
    NotchController.testCompletionActions()
    NotchController.testCalendarPrompt()
    NotchController.testUncertainChoice()
    NotchController.testPullBack()
    NotchController.testBatteryLifecycle()
    NotchOverlapMonitor.testBatteryLifecycle()
    NotchMenuBarAppearanceReader.testProbeLifetime()
  }
}
