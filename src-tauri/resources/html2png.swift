// Renders a self-contained HTML file to a single tall PNG.
//   swift html2png.swift <in.html> <out.png> <logical-width>
// Runs an offscreen WKWebView and captures the document in viewport-sized
// tiles (giant single snapshots hit GPU layer limits), then composites.

import AppKit
import WebKit

let args = CommandLine.arguments
guard args.count >= 4, let widthArg = Double(args[3]), widthArg > 100 else {
    FileHandle.standardError.write(Data("usage: html2png <in.html> <out.png> <width>\n".utf8))
    exit(64)
}
let htmlURL = URL(fileURLWithPath: args[1])
let outURL = URL(fileURLWithPath: args[2])
let width = CGFloat(widthArg)
let viewportHeight: CGFloat = 1600

let app = NSApplication.shared
app.setActivationPolicy(.prohibited) // no Dock icon, no focus steal

let webView = WKWebView(frame: NSRect(x: 0, y: 0, width: width, height: viewportHeight))
let window = NSWindow(
    contentRect: NSRect(x: 0, y: 0, width: width, height: viewportHeight),
    styleMask: [.borderless], backing: .buffered, defer: false)
window.contentView = webView
window.setFrameOrigin(NSPoint(x: -width - 10_000, y: -10_000)) // far offscreen
window.orderBack(nil) // must be window-attached to render

var tiles: [(offset: CGFloat, image: NSImage)] = []
var totalHeight: CGFloat = 0

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

func writeComposite() {
    let scale = window.backingScaleFactor > 0 ? window.backingScaleFactor : 2
    let pxWidth = Int(width * scale)
    let pxHeight = Int(totalHeight * scale)
    guard pxWidth > 0, pxHeight > 0,
        let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: pxWidth, pixelsHigh: pxHeight,
            bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
            colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)
    else { fail("could not allocate \(Int(width))x\(Int(totalHeight)) image") }
    rep.size = NSSize(width: width, height: totalHeight)

    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    for tile in tiles {
        // Tile origin is a top-based scroll offset; the canvas is bottom-origin.
        let drawY = totalHeight - tile.offset - viewportHeight
        tile.image.draw(
            in: NSRect(x: 0, y: drawY, width: width, height: viewportHeight),
            from: .zero, operation: .copy, fraction: 1)
    }
    NSGraphicsContext.restoreGraphicsState()

    guard let png = rep.representation(using: .png, properties: [:]) else {
        fail("PNG encoding failed")
    }
    do { try png.write(to: outURL) } catch { fail("write failed: \(error)") }
    exit(0)
}

func captureTile(requestedOffset: CGFloat) {
    webView.evaluateJavaScript("window.scrollTo(0, \(requestedOffset));") { _, _ in
        // Give WebKit a beat to repaint at the new offset.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
            webView.evaluateJavaScript("window.scrollY") { value, _ in
                let actual = CGFloat((value as? Double) ?? Double(requestedOffset))
                let config = WKSnapshotConfiguration()
                config.rect = webView.bounds
                config.afterScreenUpdates = true
                webView.takeSnapshot(with: config) { image, error in
                    guard let image else {
                        fail("snapshot failed: \(error?.localizedDescription ?? "unknown")")
                    }
                    tiles.append((actual, image))
                    if actual + viewportHeight >= totalHeight - 0.5 {
                        writeComposite()
                    } else {
                        captureTile(requestedOffset: requestedOffset + viewportHeight)
                    }
                }
            }
        }
    }
}

final class Delegate: NSObject, WKNavigationDelegate {
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        // Extra settling time for layout and any remote images.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
            webView.evaluateJavaScript("document.documentElement.scrollHeight") { value, _ in
                guard let h = value as? Double, h > 0 else { fail("could not measure document") }
                totalHeight = CGFloat(h)
                captureTile(requestedOffset: 0)
            }
        }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        fail("load failed: \(error.localizedDescription)")
    }
}

let delegate = Delegate()
webView.navigationDelegate = delegate
webView.loadFileURL(htmlURL, allowingReadAccessTo: htmlURL.deletingLastPathComponent())

DispatchQueue.main.asyncAfter(deadline: .now() + 180) { fail("timed out") }
app.run()
