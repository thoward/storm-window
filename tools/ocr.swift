// Reads text in a photo with the Mac's own text recognition. Prints JSON: [{text, x, y, h, conf}], top to bottom.
import Foundation
import Vision
import ImageIO
guard CommandLine.arguments.count > 1, let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: CommandLine.arguments[1]) as CFURL, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { FileHandle.standardError.write("no image\n".data(using: .utf8)!); exit(1) }
let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any]
let turn = CGImagePropertyOrientation(rawValue: (props?[kCGImagePropertyOrientation] as? UInt32) ?? 1) ?? .up
let req = VNRecognizeTextRequest(); req.recognitionLevel = .accurate; req.usesLanguageCorrection = false; req.recognitionLanguages = ["en-US"]
try VNImageRequestHandler(cgImage: img, orientation: turn).perform([req])
let out: [[String: Any]] = (req.results ?? []).flatMap { r in r.topCandidates(3).map { c in ["text": c.string, "x": Double(r.boundingBox.midX), "y": Double(1 - r.boundingBox.midY), "h": Double(r.boundingBox.height), "conf": Double(c.confidence)] } }.sorted { ($0["y"] as! Double) < ($1["y"] as! Double) }
print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
