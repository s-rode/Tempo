import CoreGraphics
import Foundation

@main
struct NotchInteractionLayoutTests {
  private static func expect(_ condition: @autoclosure () -> Bool, _ message: String) {
    guard condition() else {
      fputs("Notch interaction layout test failed: \(message)\n", stderr)
      exit(1)
    }
  }

  static func main() {
    for flipped in [false, true] {
      for notchWidth: CGFloat in [185, 210] {
        for menuHeight: CGFloat in [24, 38] {
          for height: CGFloat in [152, 166, 170, 192] {
            let layout = NotchInteractionLayout(
              panelWidth: 520, panelHeight: 194, notchWidth: notchWidth,
              menuBarHeight: menuHeight, pillWidth: 78, notchGap: 8, expandedHeight: height
            )
            func point(_ x: CGFloat, _ top: CGFloat) -> CGPoint {
              CGPoint(x: x, y: flipped ? top : 194 - top)
            }
            func contains(_ regions: [CGRect], _ x: CGFloat, _ top: CGFloat) -> Bool {
              regions.contains { $0.contains(point(x, top)) }
            }
            let collapsed = layout.interactionRects(expanded: false, isFlipped: flipped)
            let expanded = layout.interactionRects(expanded: true, isFlipped: flipped)
            let left = (520 - notchWidth) / 2
            expect(contains(collapsed, left - 8 - 39, menuHeight / 2), "left pill activates")
            expect(contains(collapsed, left + notchWidth + 8 + 39, menuHeight / 2), "right pill activates")
            for regions in [collapsed, expanded] {
              for x in [left + 1, 260, left + notchWidth - 1] {
                expect(!contains(regions, x, menuHeight / 2), "entire camera strip passes through")
              }
              expect(!contains(regions, left - 4, menuHeight / 2), "gap passes through")
              expect(!contains(regions, 10, menuHeight / 2), "empty menu-bar area passes through")
              expect(!contains(regions, 260, height + 1), "space below content passes through")
            }
            expect(!contains(collapsed, 260, menuHeight + 1), "collapsed content does not activate")
            expect(contains(expanded, 260, menuHeight + 1), "expanded content under camera is interactive")
            expect(contains(expanded, 1, height - 1), "expanded content covers full width and height")
            expect(!contains(expanded, -1, menuHeight + 1), "outside panel passes through")

            // The light style's card sits a little lower; its last row stays clickable.
            let card = NotchInteractionLayout(
              panelWidth: 520, panelHeight: 194, notchWidth: notchWidth,
              menuBarHeight: menuHeight, pillWidth: 78, notchGap: 8, expandedHeight: height, cardGap: 6
            ).interactionRects(expanded: true, isFlipped: flipped)
            expect(contains(card, 260, height + 5), "detached card bottom is interactive")
            expect(!contains(card, 260, height + 7), "space below the card passes through")
            expect(!contains(card, 260, menuHeight / 2), "camera strip passes through with a card")
          }
        }
      }
    }
    // Long menus (Firefox) shrink the left timer instead of covering them.
    let notchLeft: CGFloat = (520 - 185) / 2
    expect(NotchInteractionLayout.leftPillRoom(menuMaxX: nil, notchLeft: notchLeft, pillWidth: 78, notchGap: 8) == nil,
           "unknown menus keep the regular pill")
    expect(NotchInteractionLayout.leftPillRoom(menuMaxX: notchLeft - 86, notchLeft: notchLeft, pillWidth: 78, notchGap: 8) == nil,
           "menus that end before the pill keep the regular pill")
    expect(NotchInteractionLayout.leftPillRoom(menuMaxX: notchLeft - 50, notchLeft: notchLeft, pillWidth: 78, notchGap: 8) == 46,
           "menus reaching the pill leave the room up to the compact gap")
    expect(NotchInteractionLayout.leftPillRoom(menuMaxX: notchLeft + 20, notchLeft: notchLeft, pillWidth: 78, notchGap: 8) == 0,
           "menus up to the notch leave no room")
    for flipped in [false, true] {
      let compact = NotchInteractionLayout(
        panelWidth: 520, panelHeight: 194, notchWidth: 185, menuBarHeight: 32,
        pillWidth: 78, notchGap: 8, expandedHeight: 152, leftPillRoom: 46
      )
      let regions = compact.interactionRects(expanded: false, isFlipped: flipped)
      let top: CGFloat = flipped ? 16 : 194 - 16
      expect(regions.contains { $0.contains(CGPoint(x: notchLeft - 10, y: top)) }, "compact pill activates")
      expect(!regions.contains { $0.contains(CGPoint(x: notchLeft - 52, y: top)) }, "menu titles pass through")
      expect(regions.count == 2, "both pills keep their index")
      let none = NotchInteractionLayout(
        panelWidth: 520, panelHeight: 194, notchWidth: 185, menuBarHeight: 32,
        pillWidth: 78, notchGap: 8, expandedHeight: 152, leftPillRoom: 0
      ).pillRects(isFlipped: flipped)
      expect(!none[0].contains(CGPoint(x: notchLeft - 2, y: top)), "no room means no left hit region")
    }
    print("Notch interaction layout tests passed")
  }
}
