// Regenerates Samples/markview-banner.png. Run from the repo root:
//   swift tools/make-sample-image.swift

import AppKit

let width = 1200
let height = 420
let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height,
    bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
    colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!

NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

let card = NSRect(x: 0, y: 0, width: CGFloat(width), height: CGFloat(height))
let shape = NSBezierPath(roundedRect: card, xRadius: 28, yRadius: 28)
NSGradient(
    colors: [
        NSColor(calibratedRed: 0.36, green: 0.38, blue: 0.88, alpha: 1.0),
        NSColor(calibratedRed: 0.20, green: 0.19, blue: 0.55, alpha: 1.0),
    ])!.draw(in: shape, angle: -35)

// Faint oversized mark on the right as texture.
let ghostAttrs: [NSAttributedString.Key: Any] = [
    .font: NSFont.monospacedSystemFont(ofSize: 430, weight: .bold),
    .foregroundColor: NSColor.white.withAlphaComponent(0.10),
]
NSAttributedString(string: "M\u{2193}", attributes: ghostAttrs)
    .draw(at: NSPoint(x: 640, y: -60))

// Wordmark and tagline.
NSAttributedString(
    string: "MarkView",
    attributes: [
        .font: NSFont.systemFont(ofSize: 96, weight: .heavy),
        .foregroundColor: NSColor.white,
        .kern: -1.5,
    ]
).draw(at: NSPoint(x: 72, y: 210))

NSAttributedString(
    string: "Markdown, read beautifully.",
    attributes: [
        .font: NSFont.systemFont(ofSize: 34, weight: .medium),
        .foregroundColor: NSColor.white.withAlphaComponent(0.85),
    ]
).draw(at: NSPoint(x: 76, y: 150))

NSGraphicsContext.restoreGraphicsState()

let png = rep.representation(using: .png, properties: [:])!
try! png.write(to: URL(fileURLWithPath: "Samples/markview-banner.png"))
print("wrote Samples/markview-banner.png (\(width)x\(height))")
