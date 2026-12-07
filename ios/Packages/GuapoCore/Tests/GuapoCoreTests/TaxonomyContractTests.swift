import Foundation
import Testing
@testable import GuapoCore

/// The Swift enums must match supabase/functions/_shared/taxonomy.json, the
/// same file the Edge Function validates against and the database CHECKs are
/// tested against. One vocabulary, three languages, zero drift.
@Suite("Taxonomy contract")
struct TaxonomyContractTests {
    struct Entry: Decodable {
        let id: String
        let hex: String?
        let temperature: String?
        let neutral: Bool? // swiftlint:disable:this discouraged_optional_boolean
        let subcategories: [String]?
    }

    struct Taxonomy: Decodable {
        let categories: [Entry]
        let patterns: [Entry]
        let fits: [Entry]
        let seasons: [Entry]
        let statuses: [Entry]
        let vibes: [Entry]
        let colors: [Entry]
        let occasions: [Entry]
    }

    let taxonomy: Taxonomy

    init() throws {
        let url = repositoryRoot.appending(path: "supabase/functions/_shared/taxonomy.json")
        taxonomy = try JSONDecoder().decode(Taxonomy.self, from: Data(contentsOf: url))
    }

    @Test func categoriesMatch() {
        #expect(GarmentCategory.allCases.map(\.rawValue) == taxonomy.categories.map(\.id))
    }

    @Test func subcategoriesMatch() {
        for category in GarmentCategory.allCases {
            let entry = taxonomy.categories.first { $0.id == category.rawValue }
            #expect(category.suggestedSubcategories == entry?.subcategories, "\(category)")
        }
    }

    @Test func patternsFitsSeasonsStatusesVibesMatch() {
        #expect(GarmentPattern.allCases.map(\.rawValue) == taxonomy.patterns.map(\.id))
        #expect(GarmentFit.allCases.map(\.rawValue) == taxonomy.fits.map(\.id))
        #expect(Season.allCases.map(\.rawValue) == taxonomy.seasons.map(\.id))
        #expect(ItemStatus.allCases.map(\.rawValue) == taxonomy.statuses.map(\.id))
        #expect(Vibe.allCases.map(\.rawValue) == taxonomy.vibes.map(\.id))
    }

    @Test func colorsMatchIncludingSwatchesAndTemperature() {
        #expect(GarmentColor.allCases.map(\.rawValue) == taxonomy.colors.map(\.id))
        for entry in taxonomy.colors {
            let color = GarmentColor(rawValue: entry.id)
            #expect(color?.hexString == entry.hex, "\(entry.id) hex")
            #expect(color?.temperature.rawValue == entry.temperature, "\(entry.id) temperature")
            #expect(color?.isNeutral == entry.neutral, "\(entry.id) neutral")
        }
    }

    @Test func occasionsMatch() {
        #expect(Occasion.allCases.map(\.rawValue) == taxonomy.occasions.map(\.id))
    }

    @Test func everyCategoryMapsToItsOwnSlot() {
        for category in GarmentCategory.allCases {
            #expect(category.slot.category == category)
        }
    }
}
