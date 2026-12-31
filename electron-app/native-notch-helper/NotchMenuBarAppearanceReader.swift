import AppKit

/// How long a new status item needs until macOS has placed it and passed on
/// the menu bar's appearance (about 0.1 s in practice).
private let appearanceSettleDelay: TimeInterval = 0.5
/// A dynamic wallpaper changes the menu bar without telling anyone.
private let appearanceMaxAge: TimeInterval = 10 * 60
private let systemSettingsBundleID = "com.apple.systempreferences"

/**
 Reads whether the menu bar draws light text, so the light timers match it.

 The menu bar follows the wallpaper, not the system appearance, and only a
 status item learns about it. macOS pads every status item, so even one of zero
 width takes 16 points. The item therefore exists only for the moment of a
 read. A new item is the leftmost one, so it moves no other item.
 */
@MainActor
final class NotchMenuBarAppearanceReader {

  private let onChange: (Bool) -> Void
  private(set) var probe: NSStatusItem?
  private var pendingRead: DispatchWorkItem?
  private var observers: [(NotificationCenter, NSObjectProtocol)] = []
  private var lastReadAt: TimeInterval = 0

  /// - Parameter onChange: called after every read with whether the menu bar is dark.
  init(onChange: @escaping (Bool) -> Void) {
    self.onChange = onChange
  }

  func start() {
    guard observers.isEmpty else { return }
    let workspace = NSWorkspace.shared.notificationCenter
    observe(workspace, NSWorkspace.activeSpaceDidChangeNotification) { reader, _ in reader.read() }
    observe(.default, NSApplication.didChangeScreenParametersNotification) { reader, _ in reader.read() }
    observe(DistributedNotificationCenter.default(), Notification.Name("AppleInterfaceThemeChangedNotification")) { reader, _ in
      reader.read()
    }
    // The wallpaper is changed in System Settings.
    observe(workspace, NSWorkspace.didDeactivateApplicationNotification) { reader, bundleID in
      if bundleID == systemSettingsBundleID { reader.read() }
    }
    observe(workspace, NSWorkspace.didActivateApplicationNotification) { reader, _ in
      if ProcessInfo.processInfo.systemUptime - reader.lastReadAt > appearanceMaxAge { reader.read() }
    }
    read()
  }

  func stop() {
    observers.forEach { $0.removeObserver($1) }
    observers = []
    pendingRead?.cancel()
    pendingRead = nil
    removeProbe()
  }

  private func observe(
    _ center: NotificationCenter, _ name: Notification.Name,
    _ handle: @escaping @MainActor (NotchMenuBarAppearanceReader, String?) -> Void
  ) {
    let token = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] notification in
      let app = notification.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
      let bundleID = app?.bundleIdentifier
      Task { @MainActor in
        guard let self, !self.observers.isEmpty else { return }
        handle(self, bundleID)
      }
    }
    observers.append((center, token))
  }

  private func read() {
    pendingRead?.cancel()
    removeProbe()
    lastReadAt = ProcessInfo.processInfo.systemUptime
    probe = NSStatusBar.system.statusItem(withLength: 0)
    let work = DispatchWorkItem { [weak self] in
      Task { @MainActor in self?.finishRead() }
    }
    pendingRead = work
    DispatchQueue.main.asyncAfter(deadline: .now() + appearanceSettleDelay, execute: work)
  }

  private func finishRead() {
    guard let button = probe?.button else { return removeProbe() }
    // An item that never reached the menu bar only knows the system appearance.
    let placed = (button.window?.frame.height ?? 0) > 0
    let match = button.effectiveAppearance.bestMatch(from: [.aqua, .darkAqua, .vibrantLight, .vibrantDark])
    removeProbe()
    if placed { onChange(match == .darkAqua || match == .vibrantDark) }
  }

  private func removeProbe() {
    if let probe { NSStatusBar.system.removeStatusItem(probe) }
    probe = nil
  }
}
