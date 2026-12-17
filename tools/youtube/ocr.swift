// OCR for question frames using Apple's Vision framework (Arabic + French).
// Build: swiftc -O ocr.swift -o ocr     Usage: ./ocr img1.jpg img2.jpg ...  -> JSON {path: [lines top->bottom]}
import Foundation
import Vision
import AppKit

func recognize(_ path: String) -> [String] {
    guard let img = NSImage(contentsOfFile: path),
          let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return [] }
    let req = VNRecognizeTextRequest()
    req.recognitionLevel = .accurate
    req.recognitionLanguages = ["ar", "fr-FR"]
    req.usesLanguageCorrection = true
    let handler = VNImageRequestHandler(cgImage: cg, options: [:])
    try? handler.perform([req])
    let obs = (req.results ?? []).sorted { $0.boundingBox.midY > $1.boundingBox.midY } // top first
    return obs.compactMap { o in
        guard let t = o.topCandidates(1).first else { return nil }
        let b = o.boundingBox
        return String(format: "%.2f|%.2f|%@", 1 - b.maxY, b.minX, t.string) // y(top)|x|text
    }
}

var out: [String: [String]] = [:]
for p in CommandLine.arguments.dropFirst() { out[p] = recognize(p) }
let data = try! JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted])
FileHandle.standardOutput.write(data)
