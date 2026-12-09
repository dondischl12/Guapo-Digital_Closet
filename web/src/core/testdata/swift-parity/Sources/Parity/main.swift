import Foundation
import GuapoCore

// Prints GuapoCore's answers for fixed inputs as JSON, so the TypeScript port
// in web/src/core can assert it reproduces them bit for bit
// (web/src/core/swift-parity.test.ts reads web/src/core/testdata/swift-parity.json).
//
// Re-record after an intended change to GuapoCore, from the repository root:
//
//   swift run --quiet --package-path web/src/core/testdata/swift-parity \
//     --scratch-path "${TMPDIR:-/tmp}/guapo-parity" Parity \
//     > web/src/core/testdata/swift-parity.json
//   (cd web && npx prettier --write src/core/testdata/swift-parity.json)
//
// Then review the diff like any other code: the TypeScript port must follow.

indirect enum J: Encodable {
    case s(String), d(Double), i(Int), b(Bool), null, a([J]), o([String: J])

    struct Key: CodingKey {
        var stringValue: String
        var intValue: Int? { nil }
        init(stringValue: String) { self.stringValue = stringValue }
        init?(intValue _: Int) { nil }
    }

    func encode(to encoder: any Encoder) throws {
        switch self {
        case let .s(v): var c = encoder.singleValueContainer(); try c.encode(v)
        case let .d(v): var c = encoder.singleValueContainer(); try c.encode(v)
        case let .i(v): var c = encoder.singleValueContainer(); try c.encode(v)
        case let .b(v): var c = encoder.singleValueContainer(); try c.encode(v)
        case .null: var c = encoder.singleValueContainer(); try c.encodeNil()
        case let .a(v): var c = encoder.unkeyedContainer(); for e in v { try c.encode(e) }
        case let .o(v):
            var c = encoder.container(keyedBy: Key.self)
            for (k, e) in v { try c.encode(e, forKey: Key(stringValue: k)) }
        }
    }
}

func hex(_ v: UInt64) -> J { .s(String(v, radix: 16)) }
func id(_ u: UUID?) -> J { u.map { .s($0.uuidString.lowercased()) } ?? .null }

let boston: Calendar = {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(identifier: "America/New_York")!
    return calendar
}()

let testToday = CalendarDay(year: 2026, month: 12, day: 7)!
let snapshot = SampleCloset.snapshot(today: testToday, calendar: boston)

func lookJ(_ look: Look) -> J {
    var o: [String: J] = [:]
    for slot in OutfitSlot.allCases { if let v = look[slot] { o[slot.rawValue] = id(v) } }
    return .o(o)
}

func weather(low: Double, high: Double, wet: Bool = false, windy: Bool = false) -> WeatherBrief {
    WeatherBrief(lowC: low, highC: high, wet: wet, windy: windy, wetFrom: nil, summary: "\(Int(low))–\(Int(high))°")
}

func pool(_ context: StyleContext, items: [Item] = snapshot.items) -> CandidatePool {
    CandidatePool(
        items: items,
        stats: snapshot.stats,
        today: testToday,
        context: context,
        profile: snapshot.fitProfile,
        calendar: boston
    )
}

func named(_ name: String) -> Item { snapshot.items.first { $0.name == name }! }

var out: [String: J] = [:]

// MARK: RNG

var rng: [String: J] = [:]
for seed: UInt64 in [0, 1, 7, 42, 2026, .max] {
    var g = SeededGenerator(seed: seed)
    let raw = (0..<5).map { _ in hex(g.next()) }
    var h = SeededGenerator(seed: seed)
    let halfOpen = (0..<5).map { _ in J.d(Double.random(in: 0..<1, using: &h)) }
    let scaled = (0..<5).map { _ in J.d(Double.random(in: 0..<37.5, using: &h)) }
    let closed = (0..<5).map { _ in J.d(Double.random(in: -0.012...0.012, using: &h)) }
    let closedWide = (0..<5).map { _ in J.d(Double.random(in: -1.5...1.5, using: &h)) }
    rng["\(seed)"] = .o([
        "raw": .a(raw), "halfOpen": .a(halfOpen), "scaled": .a(scaled), "closed": .a(closed),
        "closedWide": .a(closedWide), "after": hex(h.next()),
    ])
}

out["rng"] = .o(rng)

var longClosed = SeededGenerator(seed: 99)
var closedSamples: [J] = []
for index in 0..<20000 {
    let value = Double.random(in: -0.012...0.012, using: &longClosed)
    if index % 500 == 0 || index == 19999 { closedSamples.append(.d(value)) }
}

var longOpen = SeededGenerator(seed: 98)
var openSamples: [J] = []
for index in 0..<20000 {
    let value = Double.random(in: 0..<123.25, using: &longOpen)
    if index % 500 == 0 || index == 19999 { openSamples.append(.d(value)) }
}

out["longRuns"] = .o([
    "closed": .a(closedSamples), "closedAfter": hex(longClosed.next()),
    "open": .a(openSamples), "openAfter": hex(longOpen.next()),
])

// MARK: Hashing

out["fnv1a"] = .o([
    "empty": hex(StableHash.fnv1a("")),
    "hello": hex(StableHash.fnv1a("hello")),
    "creme": hex(StableHash.fnv1a("Crème brûlée 👟")),
    "combined": hex(StableHash.combined(snapshot.items.map(\.id))),
    "combinedSignature": hex(StableHash.combined(SampleCloset.signatureLook.itemIDs)),
])

// MARK: Flat lay

let builder = LookBuilder(items: snapshot.items, stats: snapshot.stats, today: testToday, calendar: boston)
let ratios = Dictionary(uniqueKeysWithValues: snapshot.items.map {
    ($0.id, SampleCloset.placeholderAspectRatio(for: $0.category))
})

func placementsJ(_ pieces: [FlatLayPiece], stage: Double = FlatLayLayout.stageAspectRatio) -> J {
    .a(FlatLayLayout.placements(for: pieces, stageAspectRatio: stage).map { p in
        .o([
            "id": .s(p.id), "pieceID": id(p.pieceID), "slot": .s(p.slot.rawValue),
            "cx": .d(p.center.x), "cy": .d(p.center.y), "w": .d(p.size.x), "h": .d(p.size.y),
            "z": .d(p.zIndex),
        ])
    })
}

func placementsJ(_ look: Look) -> J {
    placementsJ(builder.flatLayPieces(for: look, aspectRatios: ratios))
}

/// A fixed id for a made-up piece: 0c0a7000-0000-4000-8000-000000000901 and on.
func pieceID(_ number: Int) -> UUID {
    UUID(uuidString: "0c0a7000-0000-4000-8000-000000000\(number)")!
}

/// A collage piece from its number, slot, cutout shape and subcategory
/// (swift-parity.test.ts has the twin).
func collagePiece(_ number: Int, _ slot: OutfitSlot, _ ratio: Double, _ sub: String?, pair: Bool = false) -> FlatLayPiece {
    FlatLayPiece(id: pieceID(number), slot: slot, aspectRatio: ratio, drawsAsPair: pair, subcategory: sub)
}

let bootsLook = Look([
    .top: named("Oatmeal crewneck").id,
    .bottom: named("Olive cargos").id,
    .shoes: named("Suede boots").id,
    .accessory: named("Grey ribbed beanie").id,
])
/// The tee under the quarter-zip under the coat, with the beanie under the coat.
let layeredLook = Look([
    .outerwear: named("Long charcoal coat").id,
    .layer: named("Brown quarter-zip").id,
    .top: named("Cream heavyweight tee").id,
    .bottom: named("Grey wide-leg trousers").id,
    .shoes: named("White sneakers").id,
    .accessory: named("Grey ribbed beanie").id,
])
/// A layered look with two bags stacked at the right, small things stacked
/// at the left, and a tall single boot drawn as a side-by-side pair.
let bagCollage = [
    collagePiece(901, .accessory, 1.1, "shoulder bag"),
    collagePiece(902, .top, 0.95, "oxford shirt"),
    collagePiece(903, .accessory, 2.4, "sunglasses"),
    collagePiece(904, .layer, 0.9, "cardigan"),
    collagePiece(905, .bottom, 0.7, "midi skirt"),
    collagePiece(906, .shoes, 0.6, "ankle boots", pair: true),
    collagePiece(907, .accessory, 0.8, "tote"),
    collagePiece(908, .accessory, 1, "watch"),
]
/// Two coats over a dress, two pairs of shoes side by side, accessories under the coats.
let coatsCollage = [
    collagePiece(911, .outerwear, 0.8, "trench coat"),
    collagePiece(912, .outerwear, 1.1, "denim jacket"),
    collagePiece(913, .fullBody, 0.48, "midi dress"),
    collagePiece(914, .shoes, 1.7, "sneakers"),
    collagePiece(915, .shoes, 1.4, "sandals"),
    collagePiece(916, .accessory, 1, "beanie"),
    collagePiece(917, .accessory, 0.3, "scarf"),
]
/// No top: two bottoms hang side by side from the coat, a backpack beside them.
let bottomsCollage = [
    collagePiece(921, .outerwear, 0.78, "puffer"),
    collagePiece(922, .bottom, 0.52, "jeans"),
    collagePiece(923, .bottom, 0.9, "shorts"),
    collagePiece(924, .shoes, 1.9, nil, pair: true),
    collagePiece(925, .accessory, 1.2, "backpack"),
]
/// Nothing to gather around: shoes, a bag and a ring on their own.
let looseCollage = [
    collagePiece(931, .shoes, 1.7, "loafers"),
    collagePiece(932, .accessory, 1.1, "bag"),
    collagePiece(933, .accessory, 1, "ring"),
]
out["flatLay"] = .o([
    "signature": placementsJ(SampleCloset.signatureLook),
    "boots": placementsJ(bootsLook),
    "layered": placementsJ(layeredLook),
    "bagCollage": placementsJ(bagCollage),
    "bagCollageWide": placementsJ(bagCollage, stage: 1.5),
    "coatsCollage": placementsJ(coatsCollage),
    "bottomsCollage": placementsJ(bottomsCollage),
    "looseCollage": placementsJ(looseCollage),
    "solo": placementsJ([collagePiece(941, .outerwear, 0.5, "parka")]),
])

/// Every word in GarmentScale's tables, a few near misses, and nothing.
let scaleProbes: [String?] = [
    "t-shirt", "Tee", "tank top", "sweatshirt", "overshirt", "hoodie", "quarter-zip", "half-zip", "cardigan",
    "sweater", "crewneck", "turtleneck", "polo", "henley", "blouse", "oxford shirt", "shirt", "shorts", "mini skirt",
    "midi", "maxi dress", "skirt", "leggings", "joggers", "sweatpants", "jeans", "chinos", "cargos", "trousers",
    "trench coat", "overcoat", "parka", "puffer", "bomber", "denim jacket", "leather jacket", "chore coat",
    "blazer", "fleece", "rain shell", "vest", "coat", "jacket", "dress", "jumpsuit", "overalls", "suit", "sandals",
    "slides", "chelsea boots", "loafers", "beanie", "cap", "hat", "scarf", "belt", "backpack", "tote", "bag",
    "sunglasses", "watch", "ring", "bracelet", "necklace", "jewelry", "gloves", "clutch", "purse", "mules", "", nil,
]
out["garmentScale"] = .o(
    Dictionary(uniqueKeysWithValues: GarmentCategory.allCases.map { category in
        (category.rawValue, J.a(scaleProbes.map { .d(GarmentScale.size(of: category, subcategory: $0)) }))
    }).merging(["bags": .a(scaleProbes.map { .b(GarmentScale.isBag($0)) })]) { first, _ in first }
)
let tileRatios: [Double] = [0.2, 0.78, 1, 1.6, 6, .nan, 0, -1]
out["tileFit"] = .a(tileRatios.map { ratio in
    let size = TileFit.size(aspectRatio: ratio, width: 160, height: 148)
    return .a([.d(size.width), .d(size.height)])
})

// MARK: Look builder

var suggestions: [J] = []
var g7 = SeededGenerator(seed: 7)
for _ in 0..<6 { suggestions.append(lookJ(builder.suggest(using: &g7))) }
var g42 = SeededGenerator(seed: 42)
for _ in 0..<6 { suggestions.append(lookJ(builder.suggest(rediscover: true, using: &g42))) }
var g1 = SeededGenerator(seed: 1)
for _ in 0..<6 { suggestions.append(lookJ(builder.suggest(includeOuterwear: false, using: &g1))) }
var g9 = SeededGenerator(seed: 9)
var singles: [J] = []
for slot in OutfitSlot.allCases { singles.append(id(builder.suggestPiece(for: slot, using: &g9)?.id)) }
out["lookBuilder"] = .o([
    "suggestions": .a(suggestions),
    "singles": .a(singles),
    "candidates": .o(Dictionary(uniqueKeysWithValues: OutfitSlot.allCases.map { slot in
        (slot.rawValue, J.a(builder.candidates(for: slot).map { .s($0.name) }))
    })),
])

// MARK: Layering

/// The sample closet with the tee back from the wash: a base top, so the
/// crewneck, the overshirt and the quarter-zip go over it as layers.
let washed = snapshot.items.map { item in
    var copy = item
    if copy.name == "Cream heavyweight tee" { copy.status = .available }
    return copy
}

let layeredBuilder = LookBuilder(items: washed, stats: snapshot.stats, today: testToday, calendar: boston)
var layeredSuggestions: [J] = []
var g5 = SeededGenerator(seed: 5)
for _ in 0..<4 { layeredSuggestions.append(lookJ(layeredBuilder.suggest(using: &g5))) }
var g6 = SeededGenerator(seed: 6)
for _ in 0..<4 { layeredSuggestions.append(lookJ(layeredBuilder.suggest(rediscover: true, using: &g6))) }
out["layering"] = .o([
    "midLayers": .a(washed.filter(Layering.isMidLayer).map { .s($0.name) }),
    "suggestions": .a(layeredSuggestions),
    "candidates": .o(Dictionary(uniqueKeysWithValues: OutfitSlot.allCases.map { slot in
        (slot.rawValue, J.a(layeredBuilder.candidates(for: slot).map { .s($0.name) }))
    })),
    "slots": .o(Dictionary(uniqueKeysWithValues: washed.map { ($0.name, J.s(layeredBuilder.slot(of: $0).rawValue)) })),
    "availableSlots": .a(layeredBuilder.availableSlots.map(\.rawValue).sorted().map { .s($0) }),
])

// MARK: Local stylist

func scoreJ(_ score: OutfitRubric.Score) -> J {
    var dims: [String: J] = [:]
    for d in OutfitRubric.Dimension.allCases { dims[d.rawValue] = .d(score[d]) }
    return .o(["total": .d(score.total), "dimensions": .o(dims)])
}

let rainyDay = weather(low: 6, high: 11, wet: true)
let contexts: [(String, StyleContext)] = [
    ("plain", StyleContext()),
    ("date", StyleContext(
        occasion: .date,
        request: "nothing too dressy, a bit minimal",
        rediscover: true,
        pinned: named("Long charcoal coat").id,
        weather: rainyDay
    )),
    ("work", StyleContext(occasion: .work, request: "smart casual", comfort: true, weather: weather(low: 12, high: 18))),
    ("hot", StyleContext(occasion: .goingOut, request: "streetwear, y2k", weather: weather(low: 24, high: 31))),
    ("gym", StyleContext(occasion: .gym)),
    ("pinTop", StyleContext(occasion: .familyDinner, pinned: named("Navy overshirt").id, weather: weather(low: 2, high: 5, windy: true))),
    // The tee from the wash, pinned: a base top, so the knits go over it.
    ("layered", StyleContext(pinned: named("Cream heavyweight tee").id, weather: weather(low: 3, high: 8))),
    ("mild", StyleContext(occasion: .work, pinned: named("Cream heavyweight tee").id, weather: weather(low: 15, high: 21))),
    // These two style the washed closet (see Layering above).
    ("pinLayer", StyleContext(pinned: named("Brown quarter-zip").id, weather: weather(low: 9, high: 14, wet: true))),
    ("washed", StyleContext(rediscover: true, weather: weather(low: 10, high: 16))),
]
let washedContexts: Set<String> = ["pinLayer", "washed"]

var stylists: [String: J] = [:]
for (label, context) in contexts {
    let built = pool(context, items: washedContexts.contains(label) ? washed : snapshot.items)
    let stylist = LocalStylist(pool: built)
    var g = SeededGenerator(seed: 11)
    let looks = stylist.looks(count: 3, using: &g)
    var h = SeededGenerator(seed: 11)
    let styledLooks = stylist.styledLooks(count: 3, using: &h)
    let signature = SampleCloset.signatureLook
    let swaps = OutfitSlot.allCases.map { slot in
        J.o([
            "slot": .s(slot.rawValue),
            "options": .a(stylist.swapOptions(for: slot, in: signature).map { option in
                .o(["name": .s(option.item.name), "score": .d(option.score), "highlights": .a(option.highlights.map { .s($0) })])
            }),
        ])
    }
    let withoutLayer = signature.setting(nil, for: .outerwear)
    stylists[label] = .o([
        "relaxed": .a(built.relaxed.map(\.rawValue).sorted().map { .s($0) }),
        "candidates": .a(built.allCandidates.map { .s($0.name) }),
        "looks": .a(looks.map { .o(["look": lookJ($0.look), "score": .d($0.score)]) }),
        "styled": .a(styledLooks.map {
            .o(["look": lookJ($0.look), "name": .s($0.name), "reason": .s($0.reason), "score": .d($0.score)])
        }),
        "signatureScore": scoreJ(stylist.score(signature)),
        "swaps": .a(swaps),
        "layer": id(stylist.layer(for: withoutLayer)?.id),
        "layerWithCoat": id(stylist.layer(for: signature)?.id),
        "signatureReason": .s(LookCopy.reason(for: stylist.pieces(of: signature), pool: built)),
        "signatureName": .s(LookCopy.name(for: signature.itemIDs.compactMap { built.item($0) })),
    ])
}

out["stylist"] = .o(stylists)

// MARK: Wire: reading the golden responses

/// Repository root, found relative to this file (…/web/src/core/testdata/swift-parity/Sources/Parity/).
let repositoryRoot: URL = {
    var url = URL(fileURLWithPath: #filePath)
    for _ in 0..<8 { url.deleteLastPathComponent() }
    return url
}()

let contractFolder = repositoryRoot.appending(path: "supabase/functions/_shared/testing/contract")
let outfitsContext = contexts[1].1
let outfitsRequest = StyleRequest(mode: .outfits, count: 3, pool: pool(outfitsContext), profile: snapshot.fitProfile)
let outfitsAnswer = try JSONDecoder().decode(
    StyleResponse.self, from: Data(contentsOf: contractFolder.appending(path: "style-outfits.response.json"))
)
let outfitsLooks = outfitsRequest.looks(from: outfitsAnswer, stylist: LocalStylist(pool: pool(outfitsContext)))
let inspoContext = StyleContext(occasion: .everyday, weather: rainyDay)
let inspoRequest = StyleRequest(mode: .inspo, count: 1, pool: pool(inspoContext), profile: snapshot.fitProfile, image: Data([1, 2, 3]))
let inspoAnswer = try JSONDecoder().decode(
    StyleResponse.self, from: Data(contentsOf: contractFolder.appending(path: "style-inspo.response.json"))
)
let inspoLooks = inspoRequest.looks(from: inspoAnswer, stylist: LocalStylist(pool: pool(inspoContext)))
out["wire"] = .o([
    "outfits": .a(outfitsLooks.map { .o(["look": lookJ($0.look), "name": .s($0.name), "score": .d($0.score)]) }),
    "inspo": .a(inspoLooks.map { .o(["look": lookJ($0.look), "name": .s($0.name), "score": .d($0.score)]) }),
])

// MARK: Copy and words

out["durations"] = .a((0...800).map { .s(LookCopy.duration(days: $0)) } + [3000, 5000, 40000].map { .s(LookCopy.duration(days: $0)) })
out["spelled"] = .a((-2...14).map { .s(LookCopy.spelled($0)) } + [1234, 1_234_567].map { .s(LookCopy.spelled($0)) })

let phrases = [
    "not too casual", "isn't formal", "business-casual", "semi formal", "smart casual but not dressy",
    "Prep school vibes", "y2k going out", "no black tie", "laid-back sunday", "dressed up dinner",
    "workout then brunch", "informal formal", "never casual, always formal", "Old Money", "old-money",
    "grungey", "edgy-ish", "athleisure", "it's casual", "non formal", "non-formal", "the gala",
    "Cocktail; semi-formal", "minimal, classic", "BOHEMIAN summer", "smart-casual", "no, not casual",
    "nothing streetwear", "without tailored pieces", "classic, not prep",
]
out["phrases"] = .a(phrases.map { text in
    let context = StyleContext(occasion: .everyday, request: text)
    let formality = DressCode.formality(for: text)
    return .o([
        "text": .s(text),
        "formality": formality.map { .a([.i($0.lowerBound), .i($0.upperBound)]) } ?? .null,
        "vibes": .a(Vibe.allCases.filter { context.favoredVibes.contains($0) }.map { .s($0.rawValue) }),
    ])
})

// MARK: Closet

out["closet"] = .o(Dictionary(uniqueKeysWithValues: ClosetQuery.Sort.allCases.map { sort in
    (
        sort.rawValue,
        J
            .a(
                ClosetQuery(sort: sort).apply(to: snapshot.items, stats: snapshot.stats, today: testToday, calendar: boston)
                    .map { .s($0.name) }
            )
    )
}))
let summary = ClosetSummary(items: snapshot.items, stats: snapshot.stats, today: testToday, calendar: boston)
out["summary"] = .a([.i(summary.pieceCount), .i(summary.wornThisMonth), .i(summary.waitingTheirTurn), .i(summary.inTheWash)])
out["sampleCreatedAt"] = .a(snapshot.items.map { .d($0.createdAt.timeIntervalSince1970) })

// MARK: Touch-up

/// A synthetic photo of a shirt: integer arithmetic only, so the TypeScript
/// test makes the same bytes (swift-parity.test.ts has the twin). "wall" is a
/// one-colour blue shirt, lit from one side and creased, on a warm white wall;
/// "floor" is a two-tone shirt on a wooden floor; "leaning" is the wall shirt
/// turned 10.4° clockwise (an exact turn: the 11-60-61 right triangle).
func touchUpScene(_ kind: String, width: Int, height: Int) -> [UInt8] {
    var rgba = [UInt8](repeating: 0, count: width * height * 4)
    let center = width / 2
    let middle = height / 2
    func isPiece(_ column: Int, _ row: Int) -> Bool {
        guard column >= 0, column < width else { return false }
        var x = column
        var y = row
        if kind == "leaning" {
            // Kept positive while dividing, so Swift and JavaScript round alike.
            let (across, down) = (column - center, row - middle)
            x = center + (across * 60 + down * 11 + 61000) / 61 - 1000
            y = middle + (down * 60 - across * 11 + 61000) / 61 - 1000
        }
        let offset = abs(x - center)
        let shoulders = height / 4
        guard y >= shoulders, y < height * 7 / 8 else { return false }
        return offset <= width / 5 || (y < shoulders + height / 6 && offset <= width * 2 / 5)
    }
    for row in 0..<height {
        for column in 0..<width {
            let noise = (column * 7 + row * 13 + column * row % 11) % 16
            var pixel: [Int]
            if isPiece(column, row) {
                if kind == "floor" {
                    pixel = row < height / 2
                        ? [228 + noise / 2, 226 + noise / 2, 222 + noise / 2, 255]
                        : [30 + noise, 36 + noise, 64 + noise, 255]
                } else {
                    let light = 120 - column * 50 / width
                    let crease = (column + row / 2) % 9 < 2 ? 18 : 0
                    pixel = [64, 96, 156].map { $0 * light / 100 + noise - crease } + [255]
                }
            } else {
                let alpha = isPiece(column - 1, row) || isPiece(column + 1, row) ? 96 : 0
                if kind == "floor" {
                    pixel = [150 + noise, 96 + noise, 52 + noise, alpha]
                } else {
                    let shade = row * 14 / height
                    pixel = [236, 229, 212].map { $0 - shade + noise / 2 } + [alpha]
                }
            }
            for channel in 0..<4 {
                rgba[(row * width + column) * 4 + channel] = UInt8(pixel[channel])
            }
        }
    }
    return rgba
}

/// Every fifth pixel's colour, base64: enough to pin the picture without
/// filling the recording.
func sampledColours(_ rgba: [UInt8]) -> J {
    let pixels = stride(from: 0, to: rgba.count / 4, by: 5).flatMap { rgba[$0 * 4..<$0 * 4 + 3] }
    return .s(Data(pixels).base64EncodedString())
}

var touchUp: [String: J] = [:]
for kind in ["wall", "floor"] {
    let scene = touchUpScene(kind, width: 96, height: 80)
    let backdrop = TouchUp.measureBackdrop(rgba: scene, width: 96, height: 80)
    touchUp[kind] = .o([
        "gains": .a([.d(backdrop.redGain), .d(backdrop.greenGain), .d(backdrop.blueGain)]),
        "exposure": .d(backdrop.exposure),
        "pixels": sampledColours(TouchUp.apply(rgba: scene, width: 96, height: 80, backdrop: backdrop)),
    ])
}

touchUp["levelAngle"] = .o(Dictionary(uniqueKeysWithValues: ["wall", "floor", "leaning"].map { kind in
    (kind, J.d(TouchUp.levelAngle(rgba: touchUpScene(kind, width: 120, height: 100), width: 120, height: 100)))
}))
let wallScene = touchUpScene("wall", width: 96, height: 80)
let wallBounds = TouchUp.opaqueBounds(rgba: wallScene, width: 96, height: 80)!
let wallCrop = TouchUp.cropped(rgba: wallScene, width: 96, height: 80, to: wallBounds)
touchUp["bounds"] = .a([.i(wallBounds.x), .i(wallBounds.y), .i(wallBounds.width), .i(wallBounds.height)])
touchUp["runsOff"] = .o([
    "whole": .b(TouchUp.runsOffPhoto(rgba: wallScene, width: 96, height: 80)),
    "cropped": .b(TouchUp.runsOffPhoto(rgba: wallCrop, width: wallBounds.width, height: wallBounds.height)),
])
out["touchUp"] = .o(touchUp)

// MARK: Indexed colours

/// A few flat colours on a transparent margin, one of them see-through:
/// fewer than 256, so the palette holds them exactly.
func flatScene(width: Int, height: Int) -> [UInt8] {
    let colours: [[UInt8]] = [[200, 30, 40, 255], [20, 120, 60, 255], [240, 240, 235, 255], [30, 30, 90, 128]]
    var rgba = [UInt8](repeating: 0, count: width * height * 4)
    for y in 0..<height {
        for x in 4..<width - 4 {
            let colour = colours[(x / 8 + y / 10) % colours.count]
            rgba.replaceSubrange((y * width + x) * 4..<(y * width + x) * 4 + 4, with: colour)
        }
    }
    return rgba
}

/// Smooth shading in every direction (more colours than a palette holds),
/// fading in from the left edge and out at the bottom.
func gradientScene(width: Int, height: Int) -> [UInt8] {
    var rgba = [UInt8](repeating: 0, count: width * height * 4)
    for y in 0..<height {
        for x in 0..<width {
            let offset = (y * width + x) * 4
            rgba[offset] = UInt8(40 + x * 180 / width)
            rgba[offset + 1] = UInt8(60 + y * 150 / height)
            rgba[offset + 2] = UInt8(90 + (x + y) * 120 / (width + height))
            rgba[offset + 3] = x < 6 ? UInt8(x * 40) : y >= height - 5 ? UInt8((height - y) * 50) : 255
        }
    }
    return rgba
}

/// The palette and every pixel's index, base64: the scenes are small enough to keep whole.
func indexedJ(_ rgba: [UInt8], width: Int, height: Int) -> J {
    let image = IndexedColors.reduce(rgba: rgba, width: width, height: height)
    return .o([
        "palette": .s(Data(image.palette).base64EncodedString()),
        "indices": .s(Data(image.indices).base64EncodedString()),
    ])
}

// 48 × 40: the flat scene, the gradient, and the wall shirt as photographed
// (noise, a crease, a half-transparent edge and a background to skip).
out["indexedColors"] = .o([
    "flat": indexedJ(flatScene(width: 48, height: 40), width: 48, height: 40),
    "gradient": indexedJ(gradientScene(width: 48, height: 40), width: 48, height: 40),
    "wall": indexedJ(touchUpScene("wall", width: 48, height: 40), width: 48, height: 40),
])

let encoder = JSONEncoder()
encoder.outputFormatting = [.sortedKeys, .prettyPrinted, .withoutEscapingSlashes]
try FileHandle.standardOutput.write(encoder.encode(J.o(out)))
FileHandle.standardOutput.write(Data("\n".utf8))
