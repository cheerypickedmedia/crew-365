// Draws the picture's letters from Figtree Bold and prints them as small grey masks. Mac only.
// swift dev/glyphs.swift | node dev/glyphs.ts
import CoreGraphics
import CoreText
import Foundation
let file = CTFontManagerCreateFontDescriptorsFromURL(URL(fileURLWithPath: "public/fonts/figtree.woff2") as CFURL) as! [CTFontDescriptor]
// 2003265652 is the "wght" axis; 700 is bold.
let bold = CTFontDescriptorCreateCopyWithAttributes(file[0], [kCTFontVariationAttribute: [2003265652: 700]] as CFDictionary)
for (name, size) in [("Day", 170.0)] + "0123456789".map({ (String($0), 170.0) }) + [("of 365", 84.0)] {
  let ct = CTFontCreateWithFontDescriptor(bold, size, nil)
  guard (CTFontCopyFullName(ct) as String) == "Figtree Light Bold" else { fatalError("Figtree did not load") }
  let line = CTLineCreateWithAttributedString(NSAttributedString(string: name, attributes: [
    NSAttributedString.Key(kCTFontAttributeName as String): ct, NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 1, alpha: 1),
  ]))
  let w = Int(CTLineGetTypographicBounds(line, nil, nil, nil).rounded(.up)), h = Int(size), base = size * 0.24
  let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)!
  ctx.textPosition = CGPoint(x: 0, y: base)
  CTLineDraw(line, ctx)
  print(name + "\t\(w)\t\(h)\t" + Data(bytes: ctx.data!, count: w * h).base64EncodedString())
}
