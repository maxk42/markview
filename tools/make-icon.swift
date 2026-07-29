// Regenerates app-icon.png (1024x1024). Run from the repo root:
//   swift tools/make-icon.swift
// Then rebuild the derived sizes in src-tauri/icons/ (see README or run
// the icon step in tools/: sips resizes + iconutil for icon.icns).

import AppKit

let canvas = 1024
let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: canvas, pixelsHigh: canvas,
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!

NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

// macOS-style icon: rounded square with margins on a transparent canvas.
let tile = NSRect(x: 100, y: 100, width: 824, height: 824)
let shape = NSBezierPath(roundedRect: tile, xRadius: 185, yRadius: 185)
let gradient = NSGradient(
    colors: [
        NSColor(calibratedRed: 0.42, green: 0.44, blue: 0.90, alpha: 1.0),
        NSColor(calibratedRed: 0.24, green: 0.24, blue: 0.62, alpha: 1.0),
    ])!
gradient.draw(in: shape, angle: -70)

// The mark: "M" with a markdown down-arrow, in the system's heavy rounded face.
let paragraph = NSMutableParagraphStyle()
paragraph.alignment = .center
let font = NSFont.systemFont(ofSize: 400, weight: .heavy)
let text = NSAttributedString(
    string: "M\u{2193}",
    attributes: [
        .font: font,
        .foregroundColor: NSColor.white,
        .paragraphStyle: paragraph,
        .kern: -14,
    ])
let size = text.size()
text.draw(in: NSRect(x: 0, y: (CGFloat(canvas) - size.height) / 2 - 12,
                     width: CGFloat(canvas), height: size.height))

NSGraphicsContext.restoreGraphicsState()

let png = rep.representation(using: .png, properties: [:])!
try! png.write(to: URL(fileURLWithPath: "app-icon.png"))
print("wrote app-icon.png (\(canvas)x\(canvas))")
