import Foundation
import Testing
@testable import Guapo

@Suite("App configuration")
struct ConfigurationTests {
    let scratch = ScratchDefaults()

    /// A throwaway bundle whose Info.plist holds what the xcconfig would put there.
    private func bundle(url: String?, key: String?) throws -> Bundle {
        let directory = FileManager.default.temporaryDirectory
            .appending(path: "GuapoConfig-\(UUID().uuidString).bundle", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        var info: [String: Any] = ["CFBundleIdentifier": "app.guapo.tests.config"]
        info["GuapoSupabaseURL"] = url
        info["GuapoSupabasePublishableKey"] = key
        let plist = try PropertyListSerialization.data(fromPropertyList: info, format: .xml, options: 0)
        try plist.write(to: directory.appending(path: "Info.plist"))
        return try #require(Bundle(url: directory))
    }

    private func load(url: String?, key: String?) throws -> AppConfiguration.Backend {
        try AppConfiguration.load(bundle: bundle(url: url, key: key), defaults: scratch.defaults).backend
    }

    @Test func aCompleteConfigurationUsesSupabase() throws {
        let backend = try load(url: " https://abcd.supabase.co ", key: "sb_publishable_123")
        #expect(try backend == .supabase(url: #require(URL(string: "https://abcd.supabase.co")), publishableKey: "sb_publishable_123"))
    }

    @Test func aLocalStackIsAllowed() throws {
        let backend = try load(url: "http://127.0.0.1:54321", key: "sb_publishable_local")
        #expect(try backend == .supabase(url: #require(URL(string: "http://127.0.0.1:54321")), publishableKey: "sb_publishable_local"))
    }

    @Test(arguments: [
        (nil, nil), ("", "sb_publishable_123"), ("https://abcd.supabase.co", ""),
        // Without Secrets.xcconfig, the build leaves the variables unexpanded.
        ("$(GUAPO_SUPABASE_URL)", "$(GUAPO_SUPABASE_PUBLISHABLE_KEY)"),
    ] as [(String?, String?)])
    func missingSettingsFallBackToDemo(url: String?, key: String?) throws {
        let backend = try load(url: url, key: key)
        guard case let .demo(reason) = backend else {
            Issue.record("Expected demo mode, got \(backend)")
            return
        }
        #expect(reason.contains("Secrets.example.xcconfig"))
    }

    @Test(arguments: ["abcd.supabase.co", "ftp://abcd.supabase.co", "https://", "not a url"])
    func malformedURLsFallBackToDemo(url: String) throws {
        let backend = try load(url: url, key: "sb_publishable_123")
        #expect(backend == .demo(reason: "SUPABASE_URL in Secrets.xcconfig is not a valid URL."))
    }

    @Test func theLaunchArgumentForcesDemo() throws {
        scratch.defaults.set(true, forKey: "GuapoDemo")
        let configuration = try AppConfiguration.load(
            bundle: bundle(url: "https://abcd.supabase.co", key: "sb_publishable_123"),
            defaults: scratch.defaults
        )
        #expect(configuration.isDemo)
    }
}
