// Says one reply in the Mac's own voice, and stops the moment nobody wants it.
//   aloud FOLDER ID [--silent | --stand-in [--listening MS]]
// FOLDER/ID.words holds the pieces and is removed as it is read. FOLDER/now
// holds the ID for as long as the reading is wanted, and has to stay fresh.
import AppKit
import CoreAudio
import Foundation

let lease = 4.0
let longestPiece = 300.0
let hex = "anomaly.hex"
let began = Date()

func leave(_ reason: String, _ code: Int32 = 0) -> Never {
  print(reason)
  fflush(stdout)
  exit(code)
}

var args = Array(CommandLine.arguments.dropFirst())
guard args.count >= 2 else { leave("usage", 2) }
let folder = args.removeFirst()
let id = args.removeFirst()
var silent = false, standIn = false, listening: Double?
while !args.isEmpty {
  switch args.removeFirst() {
  case "--silent": silent = true
  case "--stand-in": standIn = true
  case "--listening" where standIn && !args.isEmpty: listening = Double(args.removeFirst())
  default: leave("usage", 2)
  }
}
var info = stat()
guard id.range(of: "^[0-9a-z-]{1,64}$", options: .regularExpression) != nil, folder.hasPrefix("/"),
  lstat(folder, &info) == 0, info.st_mode & S_IFMT == S_IFDIR, info.st_mode & 0o077 == 0, info.st_uid == getuid()
else { leave("no private folder", 2) }

// The voice obeys orders written as [[…]], so none reach it.
func plain(_ text: String) -> String {
  var out = text
  while out.contains("[[") { out = out.replacingOccurrences(of: "[[", with: "[ [") }
  return out
}
let file = folder + "/" + id + ".words"
let data = FileManager.default.contents(atPath: file)
unlink(file)
guard let data, let words = try? JSONSerialization.jsonObject(with: data) as? [String], !words.isEmpty
else { leave("no words") }

let parent = getppid()
func ended() -> String? {
  if parent == 1 || getppid() != parent { return "lost" }
  let now = folder + "/now"
  var info = stat()
  guard let text = try? String(contentsOfFile: now, encoding: .utf8), text.hasPrefix(id + " "), stat(now, &info) == 0
  else { return "stopped" }
  let fresh = Double(info.st_mtimespec.tv_sec) + Double(info.st_mtimespec.tv_nsec) / 1e9
  return Date().timeIntervalSince1970 - fresh > lease ? "lost" : nil
}

func property<T>(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector, _ empty: T) -> T? {
  var address = AudioObjectPropertyAddress(
    mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
  var size = UInt32(MemoryLayout<T>.size)
  var value = empty
  return withUnsafeMutablePointer(to: &value) {
    AudioObjectGetPropertyData(object, &address, 0, nil, &size, $0) == noErr ? $0.pointee : nil
  }
}
func listeners() -> [String] {
  var address = AudioObjectPropertyAddress(
    mSelector: kAudioHardwarePropertyProcessObjectList, mScope: kAudioObjectPropertyScopeGlobal,
    mElement: kAudioObjectPropertyElementMain)
  let system = AudioObjectID(kAudioObjectSystemObject)
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &size) == noErr else { return [] }
  var all = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
  guard AudioObjectGetPropertyData(system, &address, 0, nil, &size, &all) == noErr else { return [] }
  return all.filter { property($0, kAudioProcessPropertyIsRunningInput, UInt32(0)) == 1 }
    .map { (property($0, kAudioProcessPropertyBundleID, "" as CFString) as String?) ?? "" }
}
func name(_ bundle: String) -> String {
  NSRunningApplication.runningApplications(withBundleIdentifier: bundle).first?.localizedName ?? "another app"
}
// Hex can keep the microphone open between dictations, so ask it what it is doing.
func hexRecords() -> Bool {
  guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: hex).first?.bundleURL else { return false }
  let ask = Process()
  let pipe = Pipe()
  ask.executableURL = app.appendingPathComponent("Contents/MacOS/hex")
  ask.arguments = ["status", "--json"]
  ask.standardOutput = pipe
  ask.standardError = FileHandle.nullDevice
  guard (try? ask.run()) != nil else { return true }
  let said = pipe.fileHandleForReading.readDataToEndOfFile()
  let status = try? JSONSerialization.jsonObject(with: said) as? [String: Any]
  let states = ["capture", "meeting"].map { (status?[$0] as? [String: Any])?["state"] as? String }
  return states != ["idle", "idle"]
}
var hexHeld: Bool?
func listener() -> String? {
  if standIn { return listening.map { Date().timeIntervalSince(began) * 1000 >= $0 } == true ? "Hex" : nil }
  let now = listeners()
  if let other = now.first(where: { $0 != hex }) { return name(other) }
  let held = now.contains(hex)
  defer { hexHeld = held }
  return held && (hexHeld == false || hexRecords()) ? "Hex" : nil
}

protocol Voice {
  func say(_ text: String, then: @escaping () -> Void) -> Bool
  func hush()
}
final class Own: NSObject, Voice, NSSpeechSynthesizerDelegate {
  let voice: NSSpeechSynthesizer
  var then: (() -> Void)?
  init?(silent: Bool) {
    guard let voice = NSSpeechSynthesizer(voice: nil) else { return nil }
    self.voice = voice
    super.init()
    voice.delegate = self
    if silent { voice.volume = 0 }
  }
  func say(_ text: String, then: @escaping () -> Void) -> Bool {
    self.then = then
    return voice.startSpeaking(text)
  }
  func hush() { voice.stopSpeaking() }
  func speechSynthesizer(_ sender: NSSpeechSynthesizer, didFinishSpeaking ok: Bool) { then?() }
}
struct StandIn: Voice {
  func say(_ text: String, then: @escaping () -> Void) -> Bool {
    print("saying " + text)
    fflush(stdout)
    DispatchQueue.main.asyncAfter(deadline: .now() + Double(text.count) / 100, execute: then)
    return true
  }
  func hush() {}
}

if let reason = ended() { leave(reason) }
if let who = listener() { leave("microphone " + who) }
guard let voice: Voice = standIn ? StandIn() : Own(silent: silent) else { leave("no voice") }

// A stuck voice mustn't hold up the end, so this doesn't wait for it long.
func finish(_ reason: String) {
  DispatchQueue.main.async {
    voice.hush()
    leave(reason)
  }
  usleep(100_000)
  leave(reason)
}
var saidAt = Date()
func say(_ index: Int) {
  if index == words.count { leave("done") }
  if let reason = ended() { leave(reason) }
  saidAt = Date()
  if !voice.say(plain(words[index]), then: { say(index + 1) }) { leave("no voice") }
}
DispatchQueue.main.async { say(0) }
Thread.detachNewThread {
  while true {
    if let reason = ended() { finish(reason) }
    if Date().timeIntervalSince(saidAt) > longestPiece { finish("lost") }
    usleep(50_000)
  }
}
Thread.detachNewThread {
  while true {
    if let who = listener() { finish("microphone " + who) }
    usleep(150_000)
  }
}
RunLoop.main.run()
