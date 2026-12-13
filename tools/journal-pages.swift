// สร้างภาพหน้าวารสาร (สำหรับหน้าอ่านวารสารบนเว็บ journal-read.html) จากไฟล์ PDF ของแต่ละฉบับ
//
// ใช้ (ที่โฟลเดอร์หลักของเว็บ ต้องใช้ macOS):
//   swift tools/journal-pages.swift assets/journals/y1-n1.pdf [assets/journals/y1-n2.pdf ...]
//
// ผลลัพธ์ต่อหนึ่งฉบับ (รหัสฉบับคือชื่อไฟล์ PDF):
//   assets/journals/pages/<รหัส>/001.png, 002.jpg, ...  ภาพแต่ละหน้า กว้าง 1100 px
//     หน้าขาวดำบันทึกเป็นภาพเทา (.png หรือ .jpg แล้วแต่ไฟล์ไหนเล็กกว่า) หน้าที่มีสีบันทึกเป็น .jpg
//   assets/journals/pages.js  ของทุกฉบับ: จำนวนหน้า ขนาดภาพ ชนิดไฟล์ของแต่ละหน้า ขนาดไฟล์ PDF
//     และ offset (หน้าที่พิมพ์เลข 1 ไว้ คือหน้าที่ 1 + offset ของไฟล์ PDF หาจากเลขหน้าที่พิมพ์ไว้ท้ายหน้า
//     หน้าอ่านวารสารใช้พาไปยังเรื่องในสารบัญ หาไม่ได้เป็น 0)
// ภาพเดิมของฉบับนั้นถูกลบแล้วสร้างใหม่ทั้งหมด ฉบับอื่นใน pages.js คงไว้
import Foundation
import PDFKit
import ImageIO

let width = 1100
let jpegQuality = 0.6
let fm = FileManager.default
let root = URL(fileURLWithPath: fm.currentDirectoryPath)
let pagesDir = root.appendingPathComponent("assets/journals/pages")
let manifestURL = root.appendingPathComponent("assets/journals/pages.js")

func fail(_ s: String) -> Never { FileHandle.standardError.write((s + "\n").data(using: .utf8)!); exit(1) }

func render(_ page: PDFPage, gray: Bool) -> CGImage {
  let box = page.bounds(for: .cropBox)
  let scale = CGFloat(width) / box.width
  let h = Int((box.height * scale).rounded())
  let cg = CGContext(data: nil, width: width, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                     space: gray ? CGColorSpaceCreateDeviceGray() : CGColorSpace(name: CGColorSpace.sRGB)!,
                     bitmapInfo: gray ? CGImageAlphaInfo.none.rawValue : CGImageAlphaInfo.noneSkipLast.rawValue)!
  cg.setFillColor(CGColor(gray: 1, alpha: 1))
  cg.fill(CGRect(x: 0, y: 0, width: width, height: h))
  cg.interpolationQuality = .high
  cg.scaleBy(x: scale, y: scale)
  cg.translateBy(x: -box.minX, y: -box.minY)
  page.draw(with: .cropBox, to: cg)
  return cg.makeImage()!
}

func encode(_ img: CGImage, _ type: String) -> Data {
  let d = NSMutableData()
  let dest = CGImageDestinationCreateWithData(d, type as CFString, 1, nil)!
  CGImageDestinationAddImage(dest, img, [kCGImageDestinationLossyCompressionQuality: jpegQuality] as CFDictionary)
  if !CGImageDestinationFinalize(dest) { fail("บันทึกภาพไม่ได้") }
  return d as Data
}

// หน้าที่มีสี: มีจุดที่ค่าสีแดง เขียว น้ำเงินต่างกันเกิน 24 (จาก 255) มากกว่า 0.2% ของภาพ
func isColour(_ img: CGImage) -> Bool {
  let w = img.width, h = img.height
  var buf = [UInt8](repeating: 0, count: w * h * 4)
  let ctx = CGContext(data: &buf, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                      space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
  ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
  var n = 0
  for i in stride(from: 0, to: buf.count, by: 4 * 3) {   // ตรวจทุก 3 จุด
    let r = Int(buf[i]), g = Int(buf[i + 1]), b = Int(buf[i + 2])
    if max(r, g, b) - min(r, g, b) > 24 { n += 1 }
  }
  return n * 3 > w * h / 500
}

// อ่าน pages.js เดิม (บรรทัดละฉบับ) เพื่อคงฉบับอื่นไว้
var manifest: [String: String] = [:]
if let old = try? String(contentsOf: manifestURL, encoding: .utf8) {
  let re = try! NSRegularExpression(pattern: "^  \"([a-z0-9-]+)\": (\\{.*\\}),?$", options: .anchorsMatchLines)
  for m in re.matches(in: old, range: NSRange(old.startIndex..., in: old)) {
    manifest[String(old[Range(m.range(at: 1), in: old)!])] = String(old[Range(m.range(at: 2), in: old)!])
  }
}

let args = Array(CommandLine.arguments.dropFirst())
if args.isEmpty { fail("ใช้: swift tools/journal-pages.swift assets/journals/<รหัส>.pdf ...") }
for path in args {
  let url = URL(fileURLWithPath: path)
  let id = url.deletingPathExtension().lastPathComponent
  if id.range(of: "^[a-z0-9-]+$", options: .regularExpression) == nil { fail("ชื่อไฟล์ต้องเป็นรหัสฉบับ เช่น y1-n1.pdf: \(path)") }
  guard let doc = PDFDocument(url: url), doc.pageCount > 0 else { fail("เปิด PDF ไม่ได้: \(path)") }
  let dir = pagesDir.appendingPathComponent(id)
  try? fm.removeItem(at: dir)
  try! fm.createDirectory(at: dir, withIntermediateDirectories: true)
  var kinds = "", height = 0, bytes = 0
  var offsets: [Int: Int] = [:]
  for n in 0..<doc.pageCount {
    let page = doc.page(at: n)!
    // เลขหน้าที่พิมพ์ไว้: บรรทัดที่มีแต่ตัวเลข 1-3 หลัก
    for line in (page.string ?? "").components(separatedBy: .newlines) {
      if let num = Int(line.trimmingCharacters(in: .whitespaces)), num > 0, num < 1000 { offsets[n + 1 - num, default: 0] += 1 }
    }
    let colour = render(page, gray: false)
    if n == 0 { height = colour.height }
    var data: Data, ext: String
    if isColour(colour) {
      data = encode(colour, "public.jpeg"); ext = "jpg"
    } else {
      let g = render(page, gray: true)
      let png = encode(g, "public.png"), jpg = encode(g, "public.jpeg")
      if png.count <= jpg.count { data = png; ext = "png" } else { data = jpg; ext = "jpg" }
    }
    try! data.write(to: dir.appendingPathComponent(String(format: "%03d.", n + 1) + ext))
    kinds += ext == "png" ? "p" : "j"
    bytes += data.count
  }
  // ค่าที่พบมากที่สุด และพบอย่างน้อยครึ่งหนึ่งของจำนวนหน้า จึงเชื่อได้
  let best = offsets.max { $0.value < $1.value }
  let offset = best != nil && best!.value * 2 >= doc.pageCount && best!.key >= 0 ? best!.key : 0
  let pdfBytes = (try? fm.attributesOfItem(atPath: url.path)[.size] as? Int) ?? 0
  manifest[id] = "{ \"pages\": \(doc.pageCount), \"width\": \(width), \"height\": \(height), \"offset\": \(offset), \"pdfBytes\": \(pdfBytes), \"types\": \"\(kinds)\" }"
  print("\(id): \(doc.pageCount) หน้า ภาพรวม \(bytes / 1_048_576) MB เลขหน้า 1 อยู่ที่หน้า \(1 + offset) ของ PDF")
}

let ids = manifest.keys.sorted()
var out = "/* สร้างโดย tools/journal-pages.swift อย่าแก้ด้วยมือ\n" +
  "   ภาพหน้าวารสารของแต่ละฉบับ: assets/journals/pages/<รหัส>/001.png ...\n" +
  "   types บอกชนิดไฟล์ของแต่ละหน้าตามลำดับ (p = .png, j = .jpg) width/height คือขนาดภาพหน้าแรก\n" +
  "   offset: เลขหน้าที่พิมพ์ในวารสาร + offset = ลำดับหน้าในไฟล์ PDF  pdfBytes: ขนาดไฟล์ PDF */\n" +
  "window.JOURNAL_PAGES = {\n"
for (k, id) in ids.enumerated() { out += "  \"\(id)\": \(manifest[id]!)" + (k < ids.count - 1 ? "," : "") + "\n" }
out += "};\n"
try! out.write(to: manifestURL, atomically: true, encoding: .utf8)
