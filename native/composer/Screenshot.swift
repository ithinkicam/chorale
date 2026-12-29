import AppKit
import Foundation
import ImageIO

let fm = FileManager.default
let root = URL(fileURLWithPath: ProcessInfo.processInfo.environment["TMPDIR"] ?? NSTemporaryDirectory()).appendingPathComponent(
  "chorale-images", isDirectory: true)
let thumbs = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
  .deletingLastPathComponent().appendingPathComponent(".thumbs", isDirectory: true)

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

func purgeOldFiles(in root: URL, keeping: Set<String> = []) {
  guard
    let files = try? fm.contentsOfDirectory(
      at: root, includingPropertiesForKeys: [.contentModificationDateKey],
      options: [.skipsHiddenFiles])
  else { return }
  for file in files
  where !keeping.contains(file.lastPathComponent) && file.lastPathComponent.hasSuffix(".png")
    && UUID(uuidString: file.deletingPathExtension().lastPathComponent) != nil
  {
    guard let values = try? file.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
      values.isRegularFile == true, values.isSymbolicLink != true
    else { continue }
    if let date = try? file.resourceValues(forKeys: [.contentModificationDateKey])
      .contentModificationDate,
      Date().timeIntervalSince(date) > 86400
    {
      try? fm.removeItem(at: file)
    }
  }
}

func png(_ image: NSImage, longest: CGFloat) -> Data {
  // NSImage.size is in points. Render the highest resolution bitmap up to the cap.
  let pixels = image.representations.map { $0.pixelsWide }.max() ?? 0
  let ratio = max(1, CGFloat(pixels) / max(1, image.size.width))
  let size = NSSize(width: image.size.width * ratio, height: image.size.height * ratio)
  guard size.width > 0, size.height > 0 else { fail("invalid image dimensions") }
  let scale = min(1, longest / max(size.width, size.height))
  let target = NSSize(
    width: max(1, floor(size.width * scale)), height: max(1, floor(size.height * scale)))
  guard
    let bitmap = NSBitmapImageRep(
      bitmapDataPlanes: nil, pixelsWide: Int(target.width), pixelsHigh: Int(target.height),
      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
      colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)
  else { fail("could not allocate image") }
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
  image.draw(
    in: NSRect(origin: .zero, size: target), from: NSRect(origin: .zero, size: image.size),
    operation: .copy, fraction: 1)
  NSGraphicsContext.restoreGraphicsState()
  guard let data = bitmap.representation(using: .png, properties: [:]) else {
    fail("PNG encoding failed")
  }
  return data
}

func imageFromFile(_ path: String) -> NSImage {
  guard path.hasPrefix("/") else { fail("file path must be absolute") }
  let url = URL(fileURLWithPath: path)
  var isDirectory: ObjCBool = false
  guard fm.fileExists(atPath: path, isDirectory: &isDirectory), !isDirectory.boolValue,
    let values = try? url.resourceValues(forKeys: [
      .isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey,
    ]),
    values.isRegularFile == true, values.isSymbolicLink != true,
    let size = values.fileSize, size > 0, size <= 50_000_000
  else { fail("invalid or oversized image file") }
  let allowed = ["png", "jpg", "jpeg", "gif", "webp", "tif", "tiff"]
  guard allowed.contains(url.pathExtension.lowercased()),
    let source = CGImageSourceCreateWithURL(url as CFURL, nil), CGImageSourceGetCount(source) > 0,
    let cg = CGImageSourceCreateImageAtIndex(source, 0, nil)
  else { fail("unsupported or invalid image") }
  return NSImage(cgImage: cg, size: NSSize(width: cg.width, height: cg.height))
}

let args = Array(CommandLine.arguments.dropFirst())
func validKeep(_ values: [String]) -> Set<String> {
  guard
    values.allSatisfy({
      $0.range(of: "^[0-9A-Fa-f-]{36}\\.png$", options: .regularExpression) != nil
        && UUID(uuidString: String($0.dropLast(4))) != nil
    })
  else { fail("invalid --keep filename") }
  return Set(values)
}
if args.count == 2 && args[0] == "check" {
  let target = URL(fileURLWithPath: args[1])
  let rootPath = root.standardizedFileURL.resolvingSymlinksInPath().path
  guard target.path == args[1], target.pathExtension == "png",
    target.deletingLastPathComponent().resolvingSymlinksInPath().path == rootPath,
    UUID(uuidString: target.deletingPathExtension().lastPathComponent) != nil,
    let vals = try? target.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
    vals.isRegularFile == true, vals.isSymbolicLink != true,
    let rootVals = try? root.resourceValues(forKeys: [.isSymbolicLinkKey]),
    rootVals.isSymbolicLink != true
  else { exit(1) }
  exit(0)
}
// Reader previews are separate from draft images. The mod can only display
// assets below its own root, and visible asset directories trigger reloads.
if args.count == 2 && args[0] == "preview" {
  let source = imageFromFile(args[1])
  let folder = thumbs.deletingLastPathComponent().appendingPathComponent(
    ".reader", isDirectory: true)
  do {
    try fm.createDirectory(
      at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    guard try folder.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink == false else {
      fail("invalid preview folder")
    }
    purgeOldFiles(in: folder)
    let name = UUID().uuidString.lowercased() + ".png"
    guard
      fm.createFile(
        atPath: folder.appendingPathComponent(name).path, contents: png(source, longest: 2560),
        attributes: [.posixPermissions: 0o600])
    else { fail("preview failed") }
    print(name)
    print(source.size.width / source.size.height)
    exit(0)
  } catch { fail("preview unavailable") }
}

let image: NSImage
let keep: Set<String>
if args.first == "paste" && (args.count == 1 || args.count >= 3 && args[1] == "--keep") {
  keep = args.count > 1 ? validKeep(Array(args.dropFirst(2))) : []
  guard
    let pasted = NSPasteboard.general.readObjects(
      forClasses: [NSImage.self], options: [.urlReadingFileURLsOnly: false])?.first as? NSImage
  else { fail("clipboard has no image") }
  image = pasted
} else if args.first == "file" && (args.count == 2 || args.count >= 4 && args[2] == "--keep") {
  keep = args.count > 2 ? validKeep(Array(args.dropFirst(3))) : []
  image = imageFromFile(args[1])
} else {
  fail("usage: Screenshot paste | file ABSOLUTE_PATH")
}

let data = png(image, longest: 2560)
do {
  try fm.createDirectory(
    at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
  guard try root.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink != true else {
    fail("invalid image folder")
  }
  try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: root.path)
  purgeOldFiles(in: root, keeping: keep)
  let name = UUID().uuidString.lowercased() + ".png"
  let output = root.appendingPathComponent(name)
  guard fm.createFile(atPath: output.path, contents: data, attributes: [.posixPermissions: 0o600])
  else { fail("could not save image") }
  if (try? fm.createDirectory(
    at: thumbs, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])) != nil,
    (try? thumbs.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink) != true
  {
    purgeOldFiles(in: thumbs, keeping: keep)
    _ = fm.createFile(
      atPath: thumbs.appendingPathComponent(name).path, contents: png(image, longest: 240),
      attributes: [.posixPermissions: 0o600])
  }
  print(output.path)
} catch { fail("could not prepare private image snapshot") }
