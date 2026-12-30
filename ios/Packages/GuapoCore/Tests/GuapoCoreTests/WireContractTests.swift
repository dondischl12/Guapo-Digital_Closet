import Foundation
import Testing
@testable import GuapoCore

/// The app and the Edge Functions implement one contract (docs/STYLIST_API.md)
/// in two languages. These golden files pin it from both sides:
///
/// 1. Here, the app encodes fixed requests and must match the `*.request.json`
///    files byte for byte.
/// 2. `supabase/functions/_shared/contract_test.ts` sends those same files
///    through the real handlers (with a scripted model) and must answer exactly
///    the `*.response.json` files.
/// 3. Back here, the app decodes those responses into looks and fit notes.
///
/// So a request the server would refuse, or an answer the app would misread,
/// fails a test instead of a demo. After an intended change, `make contract`
/// re-records both sides; review the diff like any other code.
@Suite("Wire contract")
struct WireContractTests {
    static let folder = repositoryRoot.appending(path: "supabase/functions/_shared/testing/contract")
    static let recording = ProcessInfo.processInfo.environment["GUAPO_RECORD_CONTRACT"] == "1"

    let snapshot = SampleCloset.snapshot(today: testToday, calendar: boston)

    // MARK: Fixed requests

    private func named(_ name: String) -> Item {
        snapshot.items.first { $0.name == name }!
    }

    private func pool(_ context: StyleContext) -> CandidatePool {
        CandidatePool(
            items: snapshot.items,
            stats: snapshot.stats,
            today: testToday,
            context: context,
            profile: snapshot.fitProfile,
            calendar: boston
        )
    }

    /// Stands in for a photo: the server checks the base64, not the pixels.
    static let photo = Data((0..<120).map { UInt8($0) })

    private var rainyDay: WeatherBrief {
        weather(low: 6, high: 11, wet: true)
    }

    var outfitsRequest: StyleRequest {
        let context = StyleContext(
            occasion: .date,
            request: "nothing too dressy, a bit minimal",
            rediscover: true,
            pinned: named("Long charcoal coat").id,
            weather: rainyDay
        )
        return StyleRequest(mode: .outfits, count: 3, pool: pool(context), profile: snapshot.fitProfile)
    }

    var inspoRequest: StyleRequest {
        let context = StyleContext(occasion: .everyday, weather: weather(low: 2, high: 11, wet: true))
        return StyleRequest(mode: .inspo, count: 1, pool: pool(context), profile: snapshot.fitProfile, image: Self.photo)
    }

    var fitCheckRequest: FitCheckRequest {
        let pieces = ["Long charcoal coat", "Oatmeal crewneck", "Grey wide-leg trousers", "Suede boots"].map(named)
        let idle = pool(StyleContext())
        return FitCheckRequest(
            photo: Self.photo,
            pieces: pieces,
            idleDays: { idle.idleDays($0) },
            profile: snapshot.fitProfile,
            occasion: .date
        )
    }

    // MARK: Requests: the app's half

    private static func encoded(_ value: some Encodable) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        return try encoder.encode(value) + Data("\n".utf8)
    }

    private func matchesGolden(_ value: some Encodable, _ name: String) throws {
        let url = Self.folder.appending(path: "\(name).request.json")
        let data = try Self.encoded(value)
        if Self.recording {
            try FileManager.default.createDirectory(at: Self.folder, withIntermediateDirectories: true)
            try data.write(to: url)
            return
        }
        let golden = try Data(contentsOf: url)
        #expect(
            data == golden,
            "\(name).request.json no longer matches what the app sends. If the change is intended, run `make contract`."
        )
    }

    @Test func outfitsRequestMatchesTheGolden() throws {
        try matchesGolden(outfitsRequest, "style-outfits")
    }

    @Test func inspoRequestMatchesTheGolden() throws {
        try matchesGolden(inspoRequest, "style-inspo")
    }

    @Test func fitCheckRequestMatchesTheGolden() throws {
        try matchesGolden(fitCheckRequest, "fit-check")
    }

    // MARK: Responses: the server's half, read by the app

    private func response<T: Decodable>(_: T.Type, _ name: String) throws -> T {
        let data = try Data(contentsOf: Self.folder.appending(path: "\(name).response.json"))
        return try JSONDecoder().decode(T.self, from: data)
    }

    private func names(_ look: Look) -> [String] {
        OutfitSlot.allCases.compactMap { look[$0] }.compactMap { id in snapshot.items.first { $0.id == id }?.name }
    }

    @Test(.disabled(if: recording, "Re-recording; the responses come from Deno next"))
    func outfitsResponseBecomesThreeLooksAroundThePin() throws {
        let request = outfitsRequest
        let answer = try response(StyleResponse.self, "style-outfits")
        let looks = request.looks(from: answer, stylist: LocalStylist(pool: pool(request.styleContext)))

        #expect(looks.count == 3)
        let coat = named("Long charcoal coat").id
        for styled in looks {
            #expect(styled.source == .stylist)
            #expect(styled.look[.outerwear] == coat)
            #expect(!styled.name.isEmpty && !styled.reason.isEmpty)
        }
        #expect(Set(looks.map(\.look)).count == 3)
        #expect(answer.readAs == StyleResponse.ReadAs(formality: FormalityBounds(2...3), vibes: [.minimal]))
    }

    @Test(.disabled(if: recording, "Re-recording; the responses come from Deno next"))
    func inspoResponseBecomesTheClosestLookAndWhatsMissing() throws {
        let request = inspoRequest
        let answer = try response(StyleResponse.self, "style-inspo")
        let looks = request.looks(from: answer, stylist: LocalStylist(pool: pool(request.styleContext)))

        let look = try #require(looks.first)
        #expect(looks.count == 1)
        #expect(names(look.look) == ["Camel wool trench", "Navy overshirt", "Indigo straight jeans", "Suede boots"])
        #expect(!answer.missing.isEmpty)
        #expect(answer.missing.allSatisfy { !$0.description.isEmpty })
    }

    @Test(.disabled(if: recording, "Re-recording; the responses come from Deno next"))
    func fitCheckResponseBecomesNumberedPinsAndNotes() throws {
        let request = fitCheckRequest
        let result = try request.result(from: response(FitCheckResponse.self, "fit-check"))

        #expect(result.verdict == .adjust)
        #expect(result.points.map(\.number) == Array(1...result.points.count))
        #expect(result.points.allSatisfy { (0...1).contains($0.x) && (0...1).contains($0.y) })
        let trousers = named("Grey wide-leg trousers").id
        #expect(result.points.contains { $0.kind == .issue && $0.itemID == trousers && $0.fix != nil })
        #expect(result.notes.contains { $0.itemID == trousers })
        #expect(result.itemIDs.count == 4)
    }
}
