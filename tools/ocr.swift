// Reads numbers in a photo, on this Mac. Prints JSON: [{text, x, y, h, conf, src}], top to bottom.
// Two readers: Apple's text recognition, run on the photo and on cleaned-up copies (src "a0", "a1"...),
// and a matcher for seven-segment digits (src "seg"), which Apple's reader often gets wrong or reads upside down.
// Usage: ocr photo.jpg [odo|pump]
import Foundation
import Vision
import CoreImage
import CoreImage.CIFilterBuiltins
guard CommandLine.arguments.count > 1, let raw = CIImage(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]), options: [.applyOrientationProperty: true]) else { FileHandle.standardError.write("no image\n".data(using: .utf8)!); exit(1) }
let odo = CommandLine.arguments.count > 2 && CommandLine.arguments[2] == "odo"
let ctx = CIContext(options: [.workingColorSpace: NSNull()]), im = raw.transformed(by: CGAffineTransform(translationX: -raw.extent.minX, y: -raw.extent.minY)), W = Int(im.extent.width), H = Int(im.extent.height)
struct Item { var text: String, x: Double, y: Double, w: Double, h: Double, conf: Double, src: String }
func mix(_ r: Double, _ g: Double, _ b: Double, _ bias: Double) -> CIImage { let f = CIFilter.colorMatrix(); f.inputImage = im; let v = CIVector(x: r, y: g, z: b, w: 0); f.rVector = v; f.gVector = v; f.bVector = v; f.aVector = CIVector(x: 0, y: 0, z: 0, w: 1); f.biasVector = CIVector(x: bias, y: bias, z: bias, w: 0); let c = CIFilter.colorClamp(); c.inputImage = f.outputImage!; return c.outputImage! }
/// Thicken dark strokes, which closes the gaps between a digit's bars.
func thicken(_ i: CIImage, _ r: Double) -> CIImage { let f = CIFilter.morphologyMinimum(); f.inputImage = i; f.radius = Float(r); return f.outputImage!.clampedToExtent().applyingGaussianBlur(sigma: r / 2).cropped(to: i.extent) }
func apple(_ i: CIImage, _ src: String) -> [Item] {
  guard let cg = ctx.createCGImage(i, from: im.extent) else { return [] }
  let q = VNRecognizeTextRequest(); q.recognitionLevel = .accurate; q.usesLanguageCorrection = false; q.recognitionLanguages = ["en-US"]; try? VNImageRequestHandler(cgImage: cg).perform([q])
  return (q.results ?? []).flatMap { r in r.topCandidates(src == "a0" ? 3 : 1).map { Item(text: $0.string, x: r.boundingBox.midX, y: 1 - r.boundingBox.midY, w: r.boundingBox.width, h: r.boundingBox.height, conf: Double($0.confidence), src: src) } }
}
var items = apple(im, "a0")
let k = Double(min(W, H)) / 1125
let copies: [CIImage] = odo ? [mix(0, 0, -1, 1), thicken(mix(0, 0, -1, 1), 2 * k), thicken(mix(1.2, 1.2, -2, 1), 4 * k)] : [mix(0.3, 0.6, 0.1, 0), mix(1, 0, 0, 0), thicken(mix(1, 0, 0, 0), 4 * k)]
for n in 0..<copies.count { items += apple(copies[n], "a\(n + 1)") }

// ---- seven-segment digits ----
let TW = 20, TH = 32
/// Bars a...g of each digit; 6, 7 and 9 come in two styles.
let SEG: [(Character, String)] = [("0", "abcdef"), ("1", "bc"), ("2", "abged"), ("3", "abgcd"), ("4", "fgbc"), ("5", "afgcd"), ("6", "afgedc"), ("6", "fgedc"), ("7", "abc"), ("7", "fabc"), ("8", "abcdefg"), ("9", "abgfcd"), ("9", "abgfc")]
let BAR: [Character: (Double, Double, Double, Double)] = ["a": (0.08, 0.0, 0.92, 0.12), "g": (0.08, 0.44, 0.92, 0.56), "d": (0.08, 0.88, 0.92, 1.0), "f": (0.0, 0.05, 0.2, 0.48), "b": (0.8, 0.05, 1.0, 0.48), "e": (0.0, 0.52, 0.2, 0.95), "c": (0.8, 0.52, 1.0, 0.95)]
/// Fit a set of points into the standard box; slim shapes (a 1) keep their proportions.
func fit(_ p: [(Double, Double)], cell: Double) -> [Float] {
  var g = [Float](repeating: 0, count: TW * TH); let xs = p.map(\.0), ys = p.map(\.1), x0 = xs.min()!, x1 = xs.max()! + cell, y0 = ys.min()!, y1 = ys.max()! + cell, sy = Double(TH) / (y1 - y0), slim = (x1 - x0) < 0.4 * (y1 - y0), sx = slim ? sy : Double(TW) / (x1 - x0), ox = slim ? (Double(TW) - (x1 - x0) * sx) / 2 : 0
  for (x, y) in p { let a = Int((x - x0) * sx + ox), b = max(a, Int((x - x0 + cell) * sx + ox - 0.01)), c = Int((y - y0) * sy), d = max(c, Int((y - y0 + cell) * sy - 0.01)); for i in a...b where i < TW && i >= 0 { for j in c...d where j < TH && j >= 0 { g[j * TW + i] = 1 } } }
  return g
}
let templates: [(Character, [Float])] = SEG.flatMap { (ch, bars) in
  var p: [(Double, Double)] = []; let n = 48.0
  for yi in 0..<Int(n) { for xi in 0..<Int(n * 0.55) { let x = (Double(xi) + 0.5) / (n * 0.55), y = (Double(yi) + 0.5) / n; if bars.contains(where: { let b = BAR[$0]!; return x >= b.0 && x <= b.2 && y >= b.1 && y <= b.3 }) { p.append((Double(xi) / n, Double(yi) / n)) } } }
  return stride(from: -0.3, through: 0.31, by: 0.06).flatMap { kx in stride(from: -0.3, through: 0.31, by: 0.1).map { ky in (ch, fit(p.map { ($0.0 - kx * $0.1, $0.1 + ky * $0.0) }, cell: 1 / n)) } }
}
func match(_ g: [Float]) -> (Character, Double, Double) {
  var best: [Character: Double] = [:]
  for (c, t) in templates { var a: Float = 0, b: Float = 0; for i in 0..<g.count { a += min(g[i], t[i]); b += max(g[i], t[i]) }; best[c] = max(best[c] ?? 0, Double(a / b)) }
  let s = best.sorted { $0.value > $1.value }; return (s[0].key, s[0].value, s[0].value - s[1].value)
}
var px = [UInt8](repeating: 0, count: W * H * 4); ctx.render(im, toBitmap: &px, rowBytes: W * 4, bounds: im.extent, format: .RGBA8, colorSpace: nil)
/// Read a row of digits inside a box. `score` says how strongly a pixel looks lit.
func segments(_ x0: Int, _ y0: Int, _ x1: Int, _ y1: Int, _ score: (Int, Int, Int) -> Int) -> [(String, Double)] {
  let w = x1 - x0, h = y1 - y0; if w < 40 || h < 15 { return [] }
  var v = [Int](repeating: 0, count: w * h), hist = [Int](repeating: 0, count: 256)
  for y in 0..<h { for x in 0..<w { let i = ((y + y0) * W + x + x0) * 4, s = max(0, min(255, score(Int(px[i]), Int(px[i + 1]), Int(px[i + 2])))); v[y * w + x] = s; hist[s] += 1 } }
  var sum = 0.0, sb = 0.0, wb = 0.0, top = 0.0, cut = 0; for i in 0..<256 { sum += Double(i * hist[i]) }
  for i in 0..<256 { wb += Double(hist[i]); let wf = Double(w * h) - wb; if wb == 0 || wf <= 0 { continue }; sb += Double(i * hist[i]); let d = sb / wb - (sum - sb) / wf, q = wb * wf * d * d; if q > top { top = q; cut = i } }
  var out: [(String, Double)] = []
  for lift in [0, 20, 45] {
    var id = [Int](repeating: 0, count: w * h), parts: [(Int, Int, Int, Int, [(Int, Int)])] = []
    for s in 0..<(w * h) where v[s] > cut + lift && id[s] == 0 {
      var q = [s], pts: [(Int, Int)] = [], a = w, b = 0, c = h, d = 0; id[s] = 1
      while let i = q.popLast() { let x = i % w, y = i / w; pts.append((x, y)); a = min(a, x); b = max(b, x); c = min(c, y); d = max(d, y); for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (-1, -1), (1, -1), (-1, 1), (2, 0), (-2, 0), (0, 2), (0, -2), (0, 3), (0, -3)] { let nx = x + dx, ny = y + dy; if nx >= 0, nx < w, ny >= 0, ny < h, v[ny * w + nx] > cut + lift, id[ny * w + nx] == 0 { id[ny * w + nx] = 1; q.append(ny * w + nx) } } }
      if pts.count > w * h / 4000 { parts.append((a, b, c, d, pts)) }
    }
    // Bars of one digit overlap from side to side; neighbors don't.
    parts.sort { $0.0 < $1.0 }; var glyphs: [(Int, Int, Int, Int, [(Int, Int)])] = []
    for p in parts { if let l = glyphs.last, Double(min(l.1, p.1) - max(l.0, p.0)) > 0.35 * Double(min(l.1 - l.0, p.1 - p.0)) { glyphs[glyphs.count - 1] = (min(l.0, p.0), max(l.1, p.1), min(l.2, p.2), max(l.3, p.3), l.4 + p.4) } else { glyphs.append(p) } }
    let tall = glyphs.map { $0.3 - $0.2 }.sorted(); guard let big = tall.last, big > 8 else { continue }; let row = glyphs.filter { Double($0.3 - $0.2) > 0.65 * Double(big) && Double($0.1 - $0.0) < 1.0 * Double(big) }
    if row.count < 4 || row.count > 7 { continue }
    let r = row.map { g in match(fit(g.4.map { (Double($0.0), Double($0.1)) }, cell: 1)) }
    out.append((String(r.map(\.0)), r.map(\.1).min()! * (r.map(\.2).min()! > 0.03 ? 1 : 0.8)))
  }
  return out
}
if odo {
  var seen: [(Double, Double, Double, Double)] = []
  for b in items where b.text.filter({ $0.isLetter || $0.isNumber }).count >= 4 && b.text.filter(\.isNumber).count >= 3 && b.w > 1.5 * b.h * Double(H) / Double(W) {
    if seen.contains(where: { abs($0.0 - b.x) < 0.03 && abs($0.1 - b.y) < 0.015 && abs($0.2 - b.w) < 0.05 }) { continue }; seen.append((b.x, b.y, b.w, b.h))
    let x0 = max(0, Int((b.x - b.w * 0.72) * Double(W))), x1 = min(W, Int((b.x + b.w * 0.72) * Double(W))), y0 = max(0, Int((b.y - b.h * 0.75) * Double(H))), y1 = min(H, Int((b.y + b.h * 0.75) * Double(H)))
    for s in [{ (r: Int, g: Int, b: Int) in b - max(r, g) }, { (r: Int, g: Int, b: Int) in (3 * r + 6 * g + b) / 10 }, { (r: Int, g: Int, b: Int) in 255 - (3 * r + 6 * g + b) / 10 }] { for (t, c) in segments(x0, y0, x1, y1, s) { items.append(Item(text: t, x: b.x, y: b.y, w: b.w, h: b.h, conf: c, src: "seg")) } }
  }
}
let out: [[String: Any]] = items.sorted { $0.y < $1.y }.map { ["text": $0.text, "x": $0.x, "y": $0.y, "h": $0.h, "conf": $0.conf, "src": $0.src] }
print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
