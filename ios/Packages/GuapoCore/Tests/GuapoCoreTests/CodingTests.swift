import Foundation
import Testing
@testable import GuapoCore

@Suite("Wire formats")
struct CodingTests {
    let decoder: JSONDecoder = {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return decoder
    }()

    func json(_ value: some Encodable) throws -> [String: Any] {
        let data = try JSONEncoder().encode(value)
        return try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    @Test func decodesAPostgRESTItemRow() throws {
        let row = """
        {
          "id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          "owner_id": "11111111-1111-4111-8111-111111111111",
          "created_at": "2026-12-07T15:04:05Z",
          "updated_at": "2026-12-07T15:04:05Z",
          "image_path": "11111111-1111-4111-8111-111111111111/items/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/original.jpg",
          "cutout_path": "11111111-1111-4111-8111-111111111111/items/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa/cutout.png",
          "name": "Oatmeal crewneck",
          "category": "top",
          "subcategory": "crewneck",
          "colors": ["oatmeal", "cream"],
          "pattern": "textured",
          "formality": 2,
          "seasons": ["fall", "winter"],
          "warmth": 4,
          "fit": "relaxed",
          "vibe": ["minimal"],
          "fabric": "wool blend",
          "brand": null,
          "fit_notes": "Crops short on me",
          "status": "laundry",
          "single_shoe": false,
          "ai_tags": {"name": "Oatmeal crewneck"},
          "embedding": null
        }
        """
        let item = try decoder.decode(Item.self, from: Data(row.utf8))
        #expect(item.name == "Oatmeal crewneck")
        #expect(item.category == .top)
        #expect(item.colors == [.oatmeal, .cream])
        #expect(item.vibes == [.minimal])
        #expect(item.status == .laundry)
        #expect(item.fitNotes == "Crops short on me")
        #expect(item.brand == nil)
    }

    @Test func unknownTaxonomyValuesDegradeInsteadOfFailing() throws {
        let row = """
        {"id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "image_path": "a", "cutout_path": "b", "name": "Mystery",
         "category": "top", "colors": ["chartreuse", "black"], "pattern": "paisley", "seasons": ["monsoon", "fall"],
         "fit": "baggy", "vibe": ["cottagecore"], "status": "available"}
        """
        let item = try decoder.decode(Item.self, from: Data(row.utf8))
        #expect(item.colors == [.black])
        #expect(item.pattern == nil)
        #expect(item.seasons == [.fall])
        #expect(item.fit == nil)
        #expect(item.vibes.isEmpty)
    }

    @Test func unknownCategoryIsStillAnError() {
        let row = #"""
        {"id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "image_path": "a", "cutout_path": "b",
         "name": "Hat", "category": "hat", "colors": ["black"]}
        """#
        #expect(throws: DecodingError.self) { try decoder.decode(Item.self, from: Data(row.utf8)) }
    }

    @Test func updateEncodesClearedFieldsAsNull() throws {
        var item = makeItem("Navy overshirt", .top, colors: [.navy])
        item.brand = nil
        item.fitNotes = nil
        let body = try json(ItemUpdate(item))
        #expect(body["brand"] is NSNull)
        #expect(body["fit_notes"] is NSNull)
        #expect((body["vibe"] as? [String])?.isEmpty == true)
        #expect(body["id"] == nil, "updates never rewrite the primary key")
        #expect(body["image_path"] == nil, "updates never move photos")
        #expect(body["created_at"] == nil)
    }

    @Test func insertCarriesPathsAndAITagsButNotTimestamps() throws {
        let item = makeItem("Oatmeal crewneck", .top, colors: [.oatmeal])
        let tags = ItemTags(
            name: "Oatmeal crewneck", category: .top, subcategory: "crewneck", colors: [.oatmeal],
            pattern: .textured, formality: 2, seasons: [.fall], warmth: 4, fit: .relaxed, vibes: [.minimal],
            fabric: "wool blend", brand: nil
        )
        let body = try json(ItemInsert(item: item, aiTags: tags))
        #expect(body["id"] as? String == item.id.uuidString)
        #expect(body["cutout_path"] as? String == item.cutoutPath)
        #expect(body["created_at"] == nil)
        #expect(body["owner_id"] == nil, "owner_id comes from auth.uid()")
        let aiTags = try #require(body["ai_tags"] as? [String: Any])
        #expect(aiTags["vibe"] as? [String] == ["minimal"])
    }

    @Test func decodesATagItemResponse() throws {
        let response = """
        {"tags": {"name": "Long charcoal coat", "category": "outerwear", "subcategory": "overcoat",
          "colors": ["charcoal"], "pattern": "solid", "formality": 4, "seasons": ["fall", "winter"], "warmth": 5,
          "fit": "relaxed", "vibe": ["minimal", "tailored"], "fabric": "wool blend", "brand": null},
         "model": "gemini-3.5-flash-lite", "attempts": 1, "latency_ms": 1840}
        """
        let decoded = try decoder.decode(TagItemResponse.self, from: Data(response.utf8))
        #expect(decoded.tags.category == .outerwear)
        #expect(decoded.tags.vibes == [.minimal, .tailored])
        #expect(decoded.latencyMs == 1840)
    }

    @Test func tagRequestIsPlainBase64JPEG() throws {
        let body = try json(TagItemRequest(jpeg: Data([0xFF, 0xD8, 0xFF])))
        let image = try #require(body["image"] as? [String: Any])
        #expect(image["mime_type"] as? String == "image/jpeg")
        #expect(image["data"] as? String == "/9j/")
    }

    @Test func decodesEdgeFunctionErrors() throws {
        let body = #"{"error": {"code": "rate_limited", "message": "Try again shortly."}, "request_id": "r-1"}"#
        let error = try decoder.decode(EdgeFunctionError.self, from: Data(body.utf8))
        #expect(error.error.code == "rate_limited")
        #expect(error.requestID == "r-1")
    }

    @Test func wearStatsDecodeFromTheView() throws {
        let rows = #"""
        [{"item_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "wear_count": 3, "last_worn_on": "2026-11-30"},
         {"item_id": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "wear_count": 0, "last_worn_on": null}]
        """#
        let stats = try decoder.decode([WearStats].self, from: Data(rows.utf8))
        #expect(stats[0].lastWornOn?.isoString == "2026-11-30")
        #expect(stats[1].lastWornOn == nil)
    }

    @Test func logWearParamsMatchTheRPCSignature() throws {
        let id = try #require(UUID(uuidString: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"))
        let body = try json(LogWearParams(itemIDs: [id], wornOn: testToday))
        #expect(body["p_item_ids"] as? [String] == ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"])
        #expect(body["p_worn_on"] as? String == "2026-12-07")
        #expect(body["p_occasion"] is NSNull)
        #expect(body["p_source"] == nil, "a plain wear keeps the 'manual' default")
        #expect(body["p_name"] == nil && body["p_reason"] == nil && body["p_weather"] == nil)
    }

    @Test func logWearCarriesAStyledLooksDetails() throws {
        let brief = WeatherBrief(lowC: 6, highC: 11, wet: true, windy: false, wetFrom: nil, summary: "6–11° · rain")
        let meta = OutfitMeta(
            occasion: .goingOut,
            name: "Night shift",
            reason: String(repeating: "r", count: 500),
            generated: true,
            weather: WeatherWire(brief)
        )
        let body = try json(LogWearParams(itemIDs: [UUID()], wornOn: testToday, meta: meta))
        #expect(body["p_occasion"] as? String == "going_out")
        #expect(body["p_name"] as? String == "Night shift")
        #expect((body["p_reason"] as? String)?.count == 400)
        #expect(body["p_source"] as? String == "generated")
        let weather = try #require(body["p_weather"] as? [String: Any])
        #expect(weather["summary"] as? String == "6–11° · rain")
        #expect(weather["wet"] as? Bool == true)
    }

    @Test func logWearClipsEmojiToTheDatabaseLimits() throws {
        // p_name and p_reason are checked with char_length (code points), and
        // "👍🏽" is one character but two code points, so prefix(60) of 40 of
        // them would be 86 code points. Clipping by UTF-16 units keeps whole emoji.
        let meta = OutfitMeta(
            name: "Night " + String(repeating: "👍🏽", count: 40),
            reason: String(repeating: "👍🏽", count: 300)
        )
        let body = try json(LogWearParams(itemIDs: [UUID()], wornOn: testToday, meta: meta))
        let name = try #require(body["p_name"] as? String)
        let reason = try #require(body["p_reason"] as? String)
        #expect(name == "Night " + String(repeating: "👍🏽", count: 13))
        #expect(reason == String(repeating: "👍🏽", count: 100))
        #expect(name.unicodeScalars.count <= 60 && reason.unicodeScalars.count <= 400)
    }

    @Test func looksEncodeBySlotName() throws {
        let top = UUID()
        let dress = UUID()
        let look = Look([.top: top, .fullBody: dress])
        let data = try JSONEncoder().encode(look)
        let body = try #require(JSONSerialization.jsonObject(with: data) as? [String: String])
        #expect(body == ["full_body": dress.uuidString], "full body replaces the top")
        #expect(try JSONDecoder().decode(Look.self, from: data) == look)
    }

    @Test func fitProfileUpsertDropsBlankNotes() throws {
        let owner = UUID()
        let body = try json(FitProfileUpsert(
            ownerID: owner,
            profile: FitProfile(heightCm: 183, notes: ["Long torso", "  ", " Prefer relaxed tops "])
        ))
        #expect(body["owner_id"] as? String == owner.lowercasedString)
        #expect(body["notes"] as? [String] == ["Long torso", "Prefer relaxed tops"])
        #expect(body["base_photo_paths"] == nil, "try-on photos are untouched")
    }

    @Test func storagePathsAreLowercaseAndOwnerScoped() throws {
        let owner = try #require(UUID(uuidString: "11111111-AAAA-4AAA-8AAA-111111111111"))
        let item = try #require(UUID(uuidString: "BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB"))
        #expect(StoragePath.cutout(owner: owner, item: item)
            == "11111111-aaaa-4aaa-8aaa-111111111111/items/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb/cutout.png")
        #expect(StoragePath.original(owner: owner, item: item).hasSuffix("/original.jpg"))
    }
}
