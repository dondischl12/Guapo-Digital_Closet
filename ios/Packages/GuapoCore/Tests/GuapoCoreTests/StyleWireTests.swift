import Foundation
import Testing
@testable import GuapoCore

private func object(_ value: some Encodable) throws -> [String: Any] {
    let data = try JSONEncoder().encode(value)
    return try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
}

private func decode<T: Decodable>(_: T.Type, _ json: String) throws -> T {
    try JSONDecoder().decode(T.self, from: Data(json.utf8))
}

func styled(
    _ name: String,
    _ category: GarmentCategory,
    formality: Int = 2,
    fitNotes: String? = nil,
    vibes: [Vibe] = []
) -> Item {
    let id = UUID()
    return Item(
        id: id,
        createdAt: testToday.adding(days: -100).startDate(in: boston),
        imagePath: "o/items/\(id.lowercasedString)/original.jpg",
        cutoutPath: "o/items/\(id.lowercasedString)/cutout.png",
        name: name,
        category: category,
        subcategory: "Sub",
        colors: [.navy, .white, .red, .black],
        formality: formality,
        warmth: 3,
        fit: .regular,
        vibes: vibes,
        fabric: "cotton",
        fitNotes: fitNotes
    )
}

struct Wardrobe {
    let tee = styled("Tee", .top)
    let shirt = styled("Shirt", .top)
    let jeans = styled("Jeans", .bottom)
    let chinos = styled("Chinos", .bottom)
    let sneakers = styled("Sneakers", .shoes)
    let dress = styled("Dress", .fullBody)

    var all: [Item] { [tee, shirt, jeans, chinos, sneakers, dress] }

    func pool(_ context: StyleContext = StyleContext()) -> CandidatePool {
        CandidatePool(items: all, stats: [:], today: testToday, context: context, calendar: boston)
    }
}

@Suite("Stylist wire format")
struct StyleWireTests {
    let wardrobe = Wardrobe()

    @Test func requestMatchesTheContract() throws {
        let context = StyleContext(
            occasion: .date,
            request: "  smart casual ",
            comfort: true,
            rediscover: true,
            pinned: wardrobe.jeans.id,
            weather: WeatherBrief(lowC: 6.04, highC: 11.26, wet: true, windy: false, wetFrom: nil, summary: "6–11° · rain")
        )
        let request = StyleRequest(
            mode: .outfits,
            count: 9,
            pool: wardrobe.pool(context),
            profile: FitProfile(heightCm: 183, notes: [" Long torso ", " "])
        )
        let body = try object(request)
        #expect(Set(body.keys) == ["mode", "count", "context", "profile", "candidates", "image"])
        #expect(body["mode"] as? String == "outfits")
        #expect(body["count"] as? Int == 5, "capped")
        #expect(body["image"] is NSNull)

        let ctx = try #require(body["context"] as? [String: Any])
        #expect(ctx["occasion"] as? String == "date")
        #expect(ctx["request"] as? String == "smart casual")
        #expect(ctx["formality"] as? [String: Int] == ["min": 2, "max": 4])
        #expect(ctx["comfort"] as? Bool == true)
        #expect(ctx["rediscover"] as? Bool == true)
        let pinnedRef = try #require(ctx["pinned"] as? String)
        #expect(request.refs[pinnedRef] == wardrobe.jeans.id)
        let weather = try #require(ctx["weather"] as? [String: Any])
        #expect(weather["low_c"] as? Double == 6)
        #expect(weather["high_c"] as? Double == 11.3)
        #expect(weather["wet"] as? Bool == true)

        let profile = try #require(body["profile"] as? [String: Any])
        #expect(profile["height_cm"] as? Int == 183)
        #expect(profile["notes"] as? [String] == ["Long torso"])

        let candidates = try #require(body["candidates"] as? [[String: Any]])
        #expect(candidates.count == wardrobe.all.count)
        #expect(candidates.map { $0["ref"] as? String } == (1...6).map { "c\($0)" })
        let first = try #require(candidates.first)
        #expect(Set(first.keys) == [
            "ref", "slot", "name", "subcategory", "colors", "pattern", "formality", "warmth", "fit", "vibe",
            "fabric", "fit_notes", "idle_days",
        ])
        #expect((first["colors"] as? [String])?.count == 3, "at most three colors")
        #expect(first["idle_days"] as? Int == 100)
    }

    @Test func inspoAsksForOneLookAndCarriesThePhoto() throws {
        let request = StyleRequest(
            mode: .inspo,
            count: 3,
            pool: wardrobe.pool(StyleContext(rediscover: true)),
            profile: .empty,
            image: Data([0xFF, 0xD8, 0xFF])
        )
        let body = try object(request)
        #expect(body["count"] as? Int == 1)
        #expect((body["context"] as? [String: Any])?["rediscover"] as? Bool == false)
        let image = try #require(body["image"] as? [String: String])
        #expect(image == ["mime_type": "image/jpeg", "data": "/9j/"])
    }

    @Test func aHugeClosetIsTrimmedButKeepsThePinnedPiece() {
        var items: [Item] = []
        for index in 0..<260 { items.append(styled("Tee \(index)", .top)) }
        for index in 0..<10 { items.append(styled("Jeans \(index)", .bottom)) }
        let pinned = items[3]
        let pool = CandidatePool(items: items, stats: [:], today: testToday, context: StyleContext(pinned: pinned.id), calendar: boston)
        let request = StyleRequest(mode: .outfits, count: 3, pool: pool, profile: .empty)
        #expect(request.candidates.count <= StyleRequest.maxCandidates)
        #expect(request.refs.values.contains(pinned.id))
        #expect(request.candidates.contains { $0.slot == .bottom })
        #expect(Set(request.refs.keys).count == request.candidates.count)
    }

    @Test func fitNotesAreTrimmedAndBlankOnesDropped() {
        let blank = CandidateWire(ref: "c1", item: styled("A", .top, fitNotes: "   "), idleDays: -4)
        #expect(blank.fitNotes == nil)
        #expect(blank.idleDays == 0)
        let long = CandidateWire(ref: "c2", item: styled("B", .top, fitNotes: String(repeating: "x", count: 400)), idleDays: 1)
        #expect(long.fitNotes?.count == 300)
    }

    // MARK: Reading the answer

    private func request(_ context: StyleContext = StyleContext(), mode: StyleRequest.Mode = .outfits) -> (StyleRequest, LocalStylist) {
        let pool = wardrobe.pool(context)
        return (StyleRequest(mode: mode, count: 3, pool: pool, profile: .empty), LocalStylist(pool: pool))
    }

    private func ref(_ item: Item, in request: StyleRequest) -> String {
        request.refs.first { $0.value == item.id }!.key
    }

    private func outfit(_ pieces: [String: String], _ name: String, _ reason: String = "Because.") -> [String: Any] {
        ["pieces": pieces, "name": name, "reason": reason]
    }

    private func response(_ outfits: [[String: Any]], _ rest: [String: Any] = [:]) throws -> StyleResponse {
        let body = rest.merging(["outfits": outfits]) { _, new in new }
        return try JSONDecoder().decode(StyleResponse.self, from: JSONSerialization.data(withJSONObject: body))
    }

    @Test func keepsValidOutfitsAndDropsTheRest() throws {
        let (request, stylist) = request()
        let closet = wardrobe
        func tag(_ item: Item) -> String { ref(item, in: request) }
        let basics = ["top": tag(closet.tee), "bottom": tag(closet.jeans), "shoes": tag(closet.sneakers)]
        let dress = ["full_body": tag(closet.dress), "shoes": tag(closet.sneakers)]
        let answer = try response([
            outfit(basics, "Easy", "Clean basics."),
            outfit(["top": tag(closet.jeans), "bottom": tag(closet.chinos), "shoes": tag(closet.sneakers)], "Wrong slot"),
            outfit(["top": "c99", "bottom": tag(closet.chinos), "shoes": tag(closet.sneakers)], "Unknown ref"),
            outfit(["top": tag(closet.shirt), "bottom": tag(closet.chinos)], "No shoes"),
            outfit(["top": tag(closet.shirt), "bottom": tag(closet.shirt), "shoes": tag(closet.sneakers)], "Used twice"),
            outfit(basics, "Again", "Same set."),
            outfit(dress, "  ", "Blank name."),
            outfit(["top": tag(closet.shirt), "bottom": tag(closet.chinos), "hat": tag(closet.tee)], "Bad key"),
            outfit(dress, "One and done", String(repeating: "y", count: 200)),
        ], [
            "read_as": ["formality": ["min": 2, "max": 3], "vibe": ["minimal", "cottagecore"]],
            "missing": [],
            "model": "gemini-test",
        ])
        #expect(answer.readAs?.vibes == [.minimal], "unknown vibes are skipped")
        #expect(answer.readAs?.formality?.range == 2...3)

        let looks = request.looks(from: answer, stylist: stylist)
        #expect(Set(looks.map(\.name)) == ["Easy", "One and done"])
        #expect(looks.allSatisfy { $0.source == .stylist })
        #expect(looks.map(\.score) == looks.map(\.score).sorted(by: >))
        let kept = try #require(looks.first { $0.name == "One and done" })
        #expect(kept.reason.count == 160)
        #expect(kept.look[.fullBody] == closet.dress.id)
    }

    @Test func respectsPinnedAndInspoRules() throws {
        let (pinnedRequest, pinnedStylist) = request(StyleContext(pinned: wardrobe.chinos.id))
        func tag(_ item: Item) -> String { ref(item, in: pinnedRequest) }
        let answer = try response([
            outfit(["top": tag(wardrobe.tee), "bottom": tag(wardrobe.jeans), "shoes": tag(wardrobe.sneakers)], "A"),
            outfit(["top": tag(wardrobe.tee), "bottom": tag(wardrobe.chinos), "shoes": tag(wardrobe.sneakers)], "B"),
        ])
        #expect(pinnedRequest.looks(from: answer, stylist: pinnedStylist).map(\.name) == ["B"])

        let (inspo, inspoStylist) = request(mode: .inspo)
        let match = try response(
            [outfit(["top": ref(wardrobe.shirt, in: inspo), "bottom": ref(wardrobe.jeans, in: inspo)], "Close match")],
            [
                "read_as": NSNull(),
                "missing": [
                    ["slot": "shoes", "description": "White leather low-tops"],
                    ["slot": "cape", "description": "A cape"],
                ],
            ]
        )
        #expect(inspo.looks(from: match, stylist: inspoStylist).map(\.name) == ["Close match"], "shoes are optional")
        #expect(match.missing.map(\.slot) == [.shoes, nil])
        #expect(match.readAs == nil)
    }

    @Test func styledLooksSurviveARoundTrip() throws {
        let look = StyledLook(
            look: Look([.top: wardrobe.tee.id, .bottom: wardrobe.jeans.id]),
            name: "Easy",
            reason: "Basics.",
            source: .local,
            score: 0.8
        )
        let data = try JSONEncoder().encode(look)
        #expect(try JSONDecoder().decode(StyledLook.self, from: data) == look)
    }
}

@Suite("Fit check wire format")
struct FitCheckWireTests {
    let knit = styled("Crewneck", .top)
    let trousers = styled("Trousers", .bottom)

    @Test func requestCarriesPhotoPiecesAndOccasion() throws {
        let request = FitCheckRequest(
            photo: Data([0xFF, 0xD8]),
            pieces: [knit, trousers],
            profile: FitProfile(heightCm: 183, notes: ["Long torso"]),
            occasion: .date
        )
        let body = try object(request)
        #expect(Set(body.keys) == ["image", "pieces", "profile", "occasion"])
        #expect(body["occasion"] as? String == "date")
        #expect((body["pieces"] as? [[String: Any]])?.compactMap { $0["ref"] as? String } == ["c1", "c2"])
        #expect(request.refs == ["c1": knit.id, "c2": trousers.id])
    }

    @Test func atMostEightPieces() {
        let many = (0..<12).map { styled("P\($0)", .accessory) }
        let request = FitCheckRequest(photo: Data(), pieces: many, profile: .empty, occasion: nil)
        #expect(request.pieces.count == FitCheckRequest.maxPieces)
    }

    @Test func readsTheContractExample() throws {
        let request = FitCheckRequest(photo: Data(), pieces: [knit, trousers], profile: .empty, occasion: .date)
        let json = #"""
        {
          "verdict": "adjust",
          "headline": "Sharp, but the hem is fighting you",
          "points": [
            {"x": 0.46, "y": 0.58, "kind": "issue", "title": "Hem stops at the hip",
             "detail": "With a long torso the crewneck ends where the trousers start.",
             "fix": "Tuck the front.", "ref": "c1"},
            {"x": 1.4, "y": -0.2, "kind": "works", "title": "  ", "detail": "Dropped: blank title.", "fix": null, "ref": null},
            {"x": 0.5, "y": 0.3, "kind": "works", "title": "Shoulder seam sits right",
             "detail": "It lands on the shoulder bone.", "fix": "ignored on a works point", "ref": "c9"}
          ],
          "fit_notes": [
            {"ref": "c1", "note": "Crops short on me; tuck it"},
            {"ref": null, "note": "Long torso: favour high rise"},
            {"ref": "c7", "note": "Unknown piece"}
          ],
          "model": "gemini-test", "attempts": 1, "latency_ms": 3120
        }
        """#
        let result = try request.result(from: decode(FitCheckResponse.self, json))
        #expect(result.verdict == .adjust)
        #expect(result.headline == "Sharp, but the hem is fighting you")
        #expect(result.points.map(\.number) == [1, 2], "renumbered after the blank point is dropped")
        #expect(result.points[0].itemID == knit.id)
        #expect(result.points[0].fix == "Tuck the front.")
        #expect(result.points[1].fix == nil)
        #expect(result.points[1].itemID == nil, "unknown ref")
        #expect(result.issues.count == 1)
        #expect(result.notes == [
            FitNoteSuggestion(itemID: knit.id, note: "Crops short on me; tuck it"),
            FitNoteSuggestion(itemID: nil, note: "Long torso: favour high rise"),
        ])
        #expect(result.itemIDs == [knit.id, trousers.id])
        #expect(result.occasion == .date)
    }

    @Test func pinsAreClampedToThePhoto() {
        let point = FitPoint(number: 1, x: 1.4, y: -0.2, kind: .works, title: "t", detail: "d", fix: "f", itemID: nil)
        #expect(point.x == 1)
        #expect(point.y == 0)
        #expect(point.fix == nil)
    }

    @Test func savedRowHasNoPhotoAndLowercaseIDs() throws {
        let owner = UUID()
        let result = FitCheckResult(
            verdict: .works,
            headline: "Clean",
            points: [FitPoint(number: 1, x: 0.5, y: 0.5, kind: .issue, title: "t", detail: "d", fix: "f", itemID: knit.id)],
            notes: [],
            occasion: nil,
            itemIDs: [knit.id]
        )
        let body = try object(FitCheckInsert(ownerID: owner, result: result))
        #expect(Set(body.keys) == ["owner_id", "item_ids", "verdict", "headline", "points", "occasion"])
        #expect(body["owner_id"] as? String == owner.lowercasedString)
        #expect(body["item_ids"] as? [String] == [knit.id.lowercasedString])
        let points = try #require(body["points"] as? [[String: Any]])
        #expect(points.first?["item_id"] as? String == knit.id.lowercasedString)
        #expect(body["occasion"] is NSNull)
    }
}
