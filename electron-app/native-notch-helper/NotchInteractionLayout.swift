import CoreGraphics
import Foundation

/// All coordinates originate at the top of the panel, then convert to the
/// hosting view's coordinate system. The camera strip never belongs to Tempo.
struct NotchInteractionLayout {
  let panelWidth: CGFloat
  let panelHeight: CGFloat
  let notchWidth: CGFloat
  let menuBarHeight: CGFloat
  let pillWidth: CGFloat
  let notchGap: CGFloat
  let expandedHeight: CGFloat
  /// Space between the menu bar and a detached card (the light style).
  var cardGap: CGFloat = 0
  /// Room left for the left timer when the frontmost app's menus reach it
  /// (see `leftPillRoom`). nil keeps the regular pill.
  var leftPillRoom: CGFloat? = nil

  /// A compact left timer sits this close to the notch, so long menus keep
  /// as much room as possible.
  static let compactNotchGap: CGFloat = 4

  /// How much room the left timer has between the last menu title of the
  /// frontmost app and the notch, in panel coordinates. Returns nil while the
  /// regular pill (and its gap) still clears the menus, or when the menu edge
  /// is unknown. Menu bar items already carry their own padding, so no extra
  /// clearance is added.
  static func leftPillRoom(menuMaxX: CGFloat?, notchLeft: CGFloat, pillWidth: CGFloat, notchGap: CGFloat) -> CGFloat? {
    guard let menuMaxX, menuMaxX > notchLeft - notchGap - pillWidth else { return nil }
    return max(0, notchLeft - compactNotchGap - menuMaxX)
  }

  private func rect(x: CGFloat, top: CGFloat, width: CGFloat, height: CGFloat, isFlipped: Bool) -> CGRect {
    CGRect(x: x, y: isFlipped ? top : panelHeight - top - height, width: width, height: height)
  }

  func pillRects(isFlipped: Bool) -> [CGRect] {
    let notchLeft = (panelWidth - notchWidth) / 2
    let left = leftPillRoom.map {
      rect(x: notchLeft - Self.compactNotchGap - $0, top: 0, width: $0, height: menuBarHeight, isFlipped: isFlipped)
    } ?? rect(x: notchLeft - notchGap - pillWidth, top: 0, width: pillWidth, height: menuBarHeight, isFlipped: isFlipped)
    return [
      left,
      rect(x: notchLeft + notchWidth + notchGap, top: 0, width: pillWidth, height: menuBarHeight, isFlipped: isFlipped),
    ]
  }

  func interactionRects(expanded: Bool, isFlipped: Bool, pillsSuppressed: Bool = false) -> [CGRect] {
    var regions = pillsSuppressed ? [] : pillRects(isFlipped: isFlipped)
    if expanded && expandedHeight > menuBarHeight {
      regions.append(rect(
        x: 0, top: menuBarHeight, width: panelWidth,
        height: expandedHeight - menuBarHeight + cardGap, isFlipped: isFlipped
      ))
    }
    return regions
  }
}
