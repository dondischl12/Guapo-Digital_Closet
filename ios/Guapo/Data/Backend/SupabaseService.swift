import Foundation
import GuapoCore
import Supabase

/// The live backend: Supabase Auth, Postgres (via PostgREST), Storage and
/// Edge Functions, all through the official supabase-swift SDK.
final class SupabaseService: AuthService, ClosetBackend, StudioBackend {
    let client: SupabaseClient

    /// Columns the app reads. Skips `embedding` (512 floats) and `ai_tags`.
    private static let itemColumns =
        "id,created_at,image_path,cutout_path,name,category,subcategory,colors,pattern,formality,seasons,"
            + "warmth,fit,vibe,fabric,brand,fit_notes,status,single_shoe"

    init(url: URL, publishableKey: String) {
        client = SupabaseClient(
            supabaseURL: url,
            supabaseKey: publishableKey,
            options: SupabaseClientOptions(
                auth: .init(
                    redirectToURL: AppConfiguration.authRedirectURL,
                    // Opens straight into your cached closet, even offline; the
                    // SDK refreshes an expired token in the background.
                    emitLocalSessionAsInitialSession: true
                )
            )
        )
    }

    private var userID: UUID {
        get throws {
            guard let id = client.auth.currentUser?.id else { throw BackendError.notSignedIn }
            return id
        }
    }

    // MARK: Auth

    func authStates() -> AsyncStream<AuthSnapshot> {
        let auth = client.auth
        return AsyncStream { continuation in
            let task = Task {
                for await (_, session) in auth.authStateChanges {
                    continuation.yield(AuthSnapshot(userID: session?.user.id, email: session?.user.email))
                }
                continuation.finish()
            }
            continuation.onTermination = { _ in task.cancel() }
        }
    }

    func sendCode(to email: String) async throws {
        try await translating {
            try await client.auth.signInWithOTP(email: email, redirectTo: AppConfiguration.authRedirectURL)
        }
    }

    func verify(email: String, code: String) async throws {
        try await translating {
            _ = try await client.auth.verifyOTP(email: email, token: code, type: .email)
        }
    }

    func handleRedirect(_ url: URL) async throws {
        try await translating {
            _ = try await client.auth.session(from: url)
        }
    }

    func signOut() async throws {
        do {
            try await client.auth.signOut()
        } catch {
            // Offline or token already revoked: still forget the session on this device.
            try? await client.auth.signOut(scope: .local)
        }
    }

    // MARK: Closet

    func fetchCloset() async throws -> ClosetFetch {
        let client = client
        let columns = Self.itemColumns
        return try await translating {
            async let items: [Item] = client.from("items")
                .select(columns)
                .order("created_at", ascending: false)
                .execute()
                .value
            async let stats: [WearStats] = client.from("item_wear_stats").select().execute().value
            return try await ClosetFetch(items: items, stats: stats)
        }
    }

    func fetchWearStats() async throws -> [WearStats] {
        try await translating {
            try await client.from("item_wear_stats").select().execute().value
        }
    }

    func insert(_ item: Item, aiTags: ItemTags?) async throws -> Item {
        try await translating {
            try await client.from("items")
                .insert(ItemInsert(item: item, aiTags: aiTags), returning: .representation)
                .select(Self.itemColumns)
                .single()
                .execute()
                .value
        }
    }

    func update(_ item: Item) async throws -> Item {
        try await translating {
            try await client.from("items")
                .update(ItemUpdate(item), returning: .representation)
                .eq("id", value: item.id)
                .select(Self.itemColumns)
                .single()
                .execute()
                .value
        }
    }

    func setStatus(_ status: ItemStatus, for itemID: UUID) async throws {
        try await translating {
            try await client.from("items")
                .update(ItemStatusUpdate(status), returning: .minimal)
                .eq("id", value: itemID)
                .execute()
        }
    }

    func delete(_ item: Item) async throws {
        try await translating {
            try await client.from("items").delete(returning: .minimal).eq("id", value: item.id).execute()
        }
    }

    func logWear(itemIDs: [UUID], on day: CalendarDay, meta: OutfitMeta) async throws -> WearLogEntry {
        try await translating {
            try await client.rpc("log_wear", params: LogWearParams(itemIDs: itemIDs, wornOn: day, meta: meta))
                .single()
                .execute()
                .value
        }
    }

    // MARK: Photos

    func uploadPhotos(original: Data, cutout: Data, for item: Item) async throws {
        let bucket = client.storage.from(StoragePath.bucket)
        try await translating {
            // Paths are immutable per item, so the files can be cached forever.
            async let originalUpload = bucket.upload(
                item.imagePath,
                data: original,
                options: FileOptions(cacheControl: "31536000", contentType: "image/jpeg", upsert: true)
            )
            async let cutoutUpload = bucket.upload(
                item.cutoutPath,
                data: cutout,
                options: FileOptions(cacheControl: "31536000", contentType: "image/png", upsert: true)
            )
            _ = try await (originalUpload, cutoutUpload)
        }
    }

    func replacePhoto(_ data: Data, at path: String) async throws {
        let contentType = path.lowercased().hasSuffix(".png") ? "image/png" : "image/jpeg"
        try await translating {
            _ = try await client.storage.from(StoragePath.bucket).upload(
                path,
                data: data,
                options: FileOptions(cacheControl: "31536000", contentType: contentType, upsert: true)
            )
        }
    }

    func deletePhotos(at paths: [String]) async throws {
        guard !paths.isEmpty else { return }
        try await translating {
            _ = try await client.storage.from(StoragePath.bucket).remove(paths: paths)
        }
    }

    func downloadPhoto(at path: String) async throws -> Data {
        try await translating {
            try await client.storage.from(StoragePath.bucket).download(path: path)
        }
    }

    // MARK: Tagging

    func tag(jpeg: Data) async throws -> TagItemResponse {
        try await translating {
            try await client.functions.invoke(
                "tag-item",
                options: FunctionInvokeOptions(body: TagItemRequest(jpeg: jpeg), timeoutInterval: 45)
            )
        }
    }

    private nonisolated struct StudioResponse: Decodable, Sendable {
        let image: Data
    }

    func setCutout(_ path: String, for item: Item) async throws -> Item {
        try await translating {
            try await client.from("items")
                .update(["cutout_path": path], returning: .representation)
                .eq("id", value: item.id)
                .eq("cutout_path", value: item.cutoutPath)
                .select(Self.itemColumns)
                .single()
                .execute()
                .value
        }
    }

    func reshoot(jpeg: Data) async throws -> Data {
        let response: StudioResponse = try await translating {
            try await client.functions.invoke(
                "studio", options: FunctionInvokeOptions(body: TagItemRequest(jpeg: jpeg), timeoutInterval: 45)
            )
        }
        return response.image
    }

    // MARK: Stylist

    /// The model's budget is 40 s; this outlasts it so the server's own
    /// timeout error (with a sentence for people) arrives first.
    private static let modelTimeout: TimeInterval = 45

    func style(_ request: StyleRequest) async throws -> StyleResponse {
        try await translating {
            try await client.functions.invoke(
                "style",
                options: FunctionInvokeOptions(body: request, timeoutInterval: Self.modelTimeout)
            )
        }
    }

    func fitCheck(_ request: FitCheckRequest) async throws -> FitCheckResponse {
        try await translating {
            try await client.functions.invoke(
                "fit-check",
                options: FunctionInvokeOptions(body: request, timeoutInterval: Self.modelTimeout)
            )
        }
    }

    func saveFitCheck(_ result: FitCheckResult) async throws {
        let owner = try userID
        try await translating {
            try await client.from("fit_checks")
                .insert(FitCheckInsert(ownerID: owner, result: result), returning: .minimal)
                .execute()
        }
    }

    // MARK: Fit profile

    func fetchFitProfile() async throws -> FitProfile? {
        try await translating {
            let rows: [FitProfile] = try await client.from("fit_profile")
                .select("height_cm,notes,base_photo_paths")
                .limit(1)
                .execute()
                .value
            return rows.first
        }
    }

    func saveFitProfile(_ profile: FitProfile) async throws {
        let owner = try userID
        try await translating {
            try await client.from("fit_profile")
                .upsert(FitProfileUpsert(ownerID: owner, profile: profile), onConflict: "owner_id", returning: .minimal)
                .execute()
        }
    }

    // MARK: Error translation

    /// Runs `work`, converting SDK errors into `BackendError` so nothing above
    /// this file needs to know Supabase's error types.
    @discardableResult
    private func translating<T>(_ work: () async throws -> T) async throws -> T {
        do {
            return try await work()
        } catch {
            throw Self.translate(error)
        }
    }

    /// Auth API errors by their stable `error_code`, never by message text.
    static func translate(auth error: AuthError) -> BackendError {
        switch error.errorCode {
        case .otpExpired, .invalidCredentials, .flowStateExpired, .flowStateNotFound:
            return .invalidCode
        case .overEmailSendRateLimit, .overRequestRateLimit:
            return .rateLimited(retryAfterSeconds: retryAfterSeconds(in: error.message))
        // Sign-ups are closed once the owner has an account (see README).
        case .otpDisabled, .signupDisabled, .userNotFound:
            return .signUpsClosed
        case .sessionNotFound, .sessionExpired, .refreshTokenNotFound:
            return .notSignedIn
        default:
            if case let .api(message, _, _, response) = error, response.statusCode == 429 {
                return .rateLimited(retryAfterSeconds: retryAfterSeconds(in: message))
            }
            return .server("auth \(error.errorCode.rawValue): \(error.message)")
        }
    }

    /// GoTrue's resend cooldown: "For security purposes, you can only request this after 42 seconds."
    static func retryAfterSeconds(in message: String) -> Int? {
        message.firstMatch(of: /after (\d+) seconds?/).flatMap { Int($0.1) }
    }

    /// SDK errors in, `BackendError` out, so screens never see SDK types.
    static func translate(_ error: any Error) -> any Error {
        switch error {
        case is CancellationError, is BackendError:
            error
        case let error as URLError:
            translate(url: error)
        case let error as FunctionsError:
            translate(functions: error)
        case let error as AuthError:
            translate(auth: error)
        case let error as PostgrestError:
            translate(postgrest: error)
        case let error as StorageError:
            translate(storage: error)
        default:
            error
        }
    }

    /// Connectivity failures become `.offline`; a request cancelled with its
    /// task becomes `CancellationError`, so callers that ignore cancellation
    /// don't show it as a failure. Others (timeouts…) keep their identity.
    static func translate(url error: URLError) -> any Error {
        switch error.code {
        case .cancelled:
            CancellationError()
        case .notConnectedToInternet, .networkConnectionLost, .dataNotAllowed, .cannotFindHost,
             .cannotConnectToHost, .internationalRoamingOff:
            BackendError.offline
        default:
            error
        }
    }

    /// Edge Functions answer failures with `{"error": {"code", "message"}}`.
    static func translate(functions error: FunctionsError) -> BackendError {
        switch error {
        case let .httpError(code, data):
            if let body = try? JSONDecoder().decode(EdgeFunctionError.self, from: data) {
                return .edgeFunction(status: code, code: body.error.code, message: body.error.message)
            }
            return code == 401 ? .notSignedIn : .server("edge function returned \(code)")
        case .relayError:
            return .server("functions relay error")
        }
    }

    static func translate(postgrest error: PostgrestError) -> BackendError {
        switch error.code {
        case "PGRST116": .notFound // .single() matched no rows
        case "PGRST301", "42501": .notSignedIn // expired JWT; RLS refused the row
        case "54000": .closetFull // enforce_closet_size: 500 pieces
        default: .server("postgrest \(error.code ?? "?"): \(error.message)")
        }
    }

    static func translate(storage error: StorageError) -> BackendError {
        switch error.statusCode {
        case "404": .notFound
        // The insert policy refuses an upload past the 250 MB folder limit.
        case "403": .storageFull
        default: .server("storage: \(error.message)")
        }
    }
}
