// Extracts still frames from a local video file with AVFoundation (no ffmpeg needed).
// Build: swiftc -O frames.swift -o frames
// Usage: ./frames <video.mp4> <outDir> <name1>=<seconds1> [<name2>=<seconds2> ...]   -> outDir/name.jpg
import AVFoundation
import AppKit

let args = CommandLine.arguments
guard args.count >= 4 else { print("usage: frames video outDir name=sec ..."); exit(1) }
let asset = AVURLAsset(url: URL(fileURLWithPath: args[1]))
let gen = AVAssetImageGenerator(asset: asset)
gen.appliesPreferredTrackTransform = true
gen.requestedTimeToleranceBefore = CMTime(seconds: 0.2, preferredTimescale: 600)
gen.requestedTimeToleranceAfter = CMTime(seconds: 0.2, preferredTimescale: 600)
let out = URL(fileURLWithPath: args[2])
try? FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
for spec in args.dropFirst(3) {
    let parts = spec.split(separator: "=")
    guard parts.count == 2, let sec = Double(parts[1]) else { continue }
    do {
        let cg = try gen.copyCGImage(at: CMTime(seconds: sec, preferredTimescale: 600), actualTime: nil)
        let rep = NSBitmapImageRep(cgImage: cg)
        let data = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.85])!
        try data.write(to: out.appendingPathComponent("\(parts[0]).jpg"))
        print("ok \(parts[0]) \(sec)")
    } catch {
        print("fail \(parts[0]) \(sec): \(error.localizedDescription)")
    }
}
