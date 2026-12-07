#!/usr/bin/env swift
// Renders the app icon (1024×1024 PNG) from the bundled Instrument Serif font,
// so the icon is reproducible from source: `make icon`.
//
// Usage: swift scripts/make-app-icon.swift <font.ttf> <output.png>

import AppKit
import CoreText

let arguments = CommandLine.arguments
guard arguments.count == 3 else {
    FileHandle.standardError.write(Data("usage: make-app-icon.swift <font.ttf> <output.png>\n".utf8))
    exit(64)
}

let fontURL = URL(fileURLWithPath: arguments[1])
let outputURL = URL(fileURLWithPath: arguments[2])

func rgb(_ hex: UInt32) -> CGColor {
    CGColor(
        srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
        green: CGFloat((hex >> 8) & 0xFF) / 255,
        blue: CGFloat(hex & 0xFF) / 255,
        alpha: 1
    )
}

guard let descriptors = CTFontManagerCreateFontDescriptorsFromURL(fontURL as CFURL) as? [CTFontDescriptor],
      let descriptor = descriptors.first
else {
    FileHandle.standardError.write(Data("could not load font at \(fontURL.path)\n".utf8))
    exit(1)
}

let side = 1024
let space = CGColorSpace(name: CGColorSpace.sRGB)!
guard let context = CGContext(
    data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0, space: space,
    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
) else { exit(1) }

let size = CGFloat(side)
let center = CGPoint(x: size / 2, y: size / 2)

// Linen: the same three stops as the flat-lay stage.
let gradient = CGGradient(
    colorsSpace: space,
    colors: [rgb(0xF4EFE7), rgb(0xEBE4D9), rgb(0xE1D9CC)] as CFArray,
    locations: [0, 0.62, 1]
)!
context.drawRadialGradient(
    gradient, startCenter: CGPoint(x: size * 0.46, y: size * 0.56), startRadius: 0,
    endCenter: center, endRadius: size * 0.78, options: [.drawsAfterEndLocation]
)

// An italic lowercase g in ink, optically centred (descender pulls it down).
let font = CTFontCreateWithFontDescriptor(descriptor, size * 0.8, nil)
let attributed = NSAttributedString(string: "g", attributes: [
    NSAttributedString.Key(kCTFontAttributeName as String): font,
    NSAttributedString.Key(kCTForegroundColorAttributeName as String): rgb(0x111110),
])
let line = CTLineCreateWithAttributedString(attributed)
let bounds = CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
context.textPosition = CGPoint(
    x: center.x - bounds.midX - size * 0.01,
    y: center.y - bounds.midY + size * 0.005
)
CTLineDraw(line, context)

/// The rust accent dot, the app's one note of color.
let dot = size * 0.062
context.setFillColor(rgb(0x9C4A2A))
context.fillEllipse(in: CGRect(x: size * 0.69, y: size * 0.64, width: dot, height: dot))

guard let image = context.makeImage(),
      let destination = CGImageDestinationCreateWithURL(outputURL as CFURL, "public.png" as CFString, 1, nil)
else { exit(1) }
CGImageDestinationAddImage(destination, image, nil)
guard CGImageDestinationFinalize(destination) else { exit(1) }
print("wrote \(outputURL.path)")
