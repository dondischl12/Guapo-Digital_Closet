import Foundation

/// Runtime configuration, read from Info.plist keys that the build fills from
/// `ios/Config/Secrets.xcconfig` (never committed).
///
/// No secrets live in the app: the Supabase *publishable* key is designed to
/// ship in clients, and Row Level Security is what protects the data. The
/// Gemini key lives only in Edge Function secrets.
struct AppConfiguration {
    enum Backend: Equatable {
        case supabase(url: URL, publishableKey: String)
        /// Sample closet, in memory. Used when Secrets.xcconfig is missing,
        /// for previews, and with the `-GuapoDemo YES` launch argument.
        case demo(reason: String)
    }

    let backend: Backend

    var isDemo: Bool {
        if case .demo = backend { return true }
        return false
    }

    /// Where the magic link sends you back: registered as a URL scheme in Info.plist
    /// and as a redirect URL in Supabase Auth settings.
    static let authRedirectURL = URL(string: "guapo://auth-callback")!

    static func load(bundle: Bundle = .main, defaults: UserDefaults = .standard) -> AppConfiguration {
        if defaults.bool(forKey: "GuapoDemo") {
            return AppConfiguration(backend: .demo(reason: "Demo mode is on (launch argument)."))
        }

        let rawURL = (bundle.object(forInfoDictionaryKey: "GuapoSupabaseURL") as? String)?.trimmingCharacters(in: .whitespaces) ?? ""
        let key = (bundle.object(
            forInfoDictionaryKey: "GuapoSupabasePublishableKey"
        ) as? String)?.trimmingCharacters(in: .whitespaces) ?? ""

        guard !rawURL.isEmpty, !key.isEmpty, !rawURL.contains("$("), !key.contains("$(") else {
            return AppConfiguration(backend: .demo(
                reason: "No backend configured. Copy ios/Config/Secrets.example.xcconfig to Secrets.xcconfig."
            ))
        }
        guard let url = URL(string: rawURL), let scheme = url.scheme, ["http", "https"].contains(scheme), url.host() != nil else {
            return AppConfiguration(backend: .demo(reason: "SUPABASE_URL in Secrets.xcconfig is not a valid URL."))
        }
        return AppConfiguration(backend: .supabase(url: url, publishableKey: key))
    }
}
