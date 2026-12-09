import Foundation

/// Writes an `IndexedColors.Image` as a palette PNG (colour type 3, 8 bits a
/// pixel), the kind every browser and image library reads. Still a `.png`, so
/// storage paths, upload types and every client stay as they are.
///
/// The website writes the same chunks in `web/src/core/images/indexed-png.ts`
/// (its deflate differs, so the files differ byte for byte, but decode to the
/// same pixels).
public enum IndexedPNG {
    public static func encode(_ image: IndexedColors.Image) -> Data? {
        let entries = image.colorCount
        guard entries >= 1, entries <= 256,
              image.indices.count == image.width * image.height,
              image.width > 0, image.height > 0
        else { return nil }

        // Each row starts with its filter type: 0, none (the best for palette images).
        var scanlines = Data(capacity: (image.width + 1) * image.height)
        for row in 0..<image.height {
            scanlines.append(0)
            scanlines.append(contentsOf: image.indices[row * image.width..<(row + 1) * image.width])
        }
        guard let compressed = zlib(scanlines) else { return nil }

        var header = Data()
        header.appendBigEndian(UInt32(image.width))
        header.appendBigEndian(UInt32(image.height))
        header.append(contentsOf: [8, 3, 0, 0, 0])

        var colours = Data(capacity: entries * 3)
        var alphas = Data(capacity: entries)
        for entry in 0..<entries {
            colours.append(contentsOf: image.palette[entry * 4..<entry * 4 + 3])
            alphas.append(image.palette[entry * 4 + 3])
        }
        // Trailing opaque entries can be left out of tRNS.
        while alphas.last == 255 {
            alphas.removeLast()
        }

        var png = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
        png.appendChunk("IHDR", header)
        png.appendChunk("PLTE", colours)
        if !alphas.isEmpty {
            png.appendChunk("tRNS", alphas)
        }
        png.appendChunk("IDAT", compressed)
        png.appendChunk("IEND", Data())
        return png
    }

    /// The zlib stream PNG wants: Apple's DEFLATE with zlib's header and checksum around it.
    static func zlib(_ data: Data) -> Data? {
        guard let deflated = try? (data as NSData).compressed(using: .zlib) as Data else { return nil }
        var stream = Data([0x78, 0x9C])
        stream.append(deflated)
        stream.appendBigEndian(adler32(data))
        return stream
    }

    static func adler32(_ data: Data) -> UInt32 {
        var low: UInt32 = 1
        var high: UInt32 = 0
        for byte in data {
            low = (low + UInt32(byte)) % 65521
            high = (high + low) % 65521
        }
        return high << 16 | low
    }

    static let crcTable: [UInt32] = (0..<256).map { index in
        var value = UInt32(index)
        for _ in 0..<8 {
            value = value & 1 == 1 ? 0xEDB8_8320 ^ (value >> 1) : value >> 1
        }
        return value
    }

    static func crc32(_ bytes: some Sequence<UInt8>) -> UInt32 {
        var crc: UInt32 = 0xFFFF_FFFF
        for byte in bytes {
            crc = crcTable[Int((crc ^ UInt32(byte)) & 0xFF)] ^ (crc >> 8)
        }
        return crc ^ 0xFFFF_FFFF
    }
}

extension Data {
    fileprivate mutating func appendBigEndian(_ value: UInt32) {
        append(contentsOf: [UInt8(value >> 24 & 0xFF), UInt8(value >> 16 & 0xFF), UInt8(value >> 8 & 0xFF), UInt8(value & 0xFF)])
    }

    fileprivate mutating func appendChunk(_ type: String, _ body: Data) {
        appendBigEndian(UInt32(body.count))
        let typeBytes = Data(type.utf8)
        append(typeBytes)
        append(body)
        appendBigEndian(IndexedPNG.crc32(typeBytes + body))
    }
}
