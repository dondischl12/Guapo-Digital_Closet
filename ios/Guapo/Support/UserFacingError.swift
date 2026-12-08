import Foundation
import GuapoCore

/// Errors the data layer throws, already translated out of SDK-specific types.
nonisolated enum BackendError: Error, Equatable {
    case offline
    case notSignedIn
    case notFound
    case invalidCode
    /// The email has no account and new sign-ups are turned off on the server.
    case signUpsClosed
    case rateLimited(retryAfterSeconds: Int?)
    /// The closet already holds the most pieces one person may keep (500).
    case closetFull
    /// The person's photos already take up the most space allowed (250 MB).
    case storageFull
    case edgeFunction(status: Int, code: String, message: String)
    case server(String)
}

/// What the person sees: a short sentence, never an SDK dump.
nonisolated struct UserFacingError: Error, Identifiable, Equatable {
    let id = UUID()
    let message: String
    let isRetryable: Bool

    static func == (lhs: UserFacingError, rhs: UserFacingError) -> Bool {
        lhs.message == rhs.message && lhs.isRetryable == rhs.isRetryable
    }

    init(_ message: String, isRetryable: Bool = true) {
        self.message = message
        self.isRetryable = isRetryable
    }

    /// - Parameter action: What was being attempted, as a verb phrase: "save this piece".
    static func from(_ error: any Error, while action: String) -> UserFacingError {
        switch error {
        case let error as UserFacingError:
            error
        case let error as BackendError:
            from(error, action: action)
        case let error as URLError where [.notConnectedToInternet, .networkConnectionLost, .dataNotAllowed].contains(error.code):
            UserFacingError("You're offline. Couldn't \(action).")
        case let error as URLError where error.code == .timedOut:
            UserFacingError("That took too long. Couldn't \(action).")
        // Only our own errors carry sentences written for people; an SDK's
        // errorDescription is a developer message.
        case let error as SubjectLiftError:
            UserFacingError(error.errorDescription ?? "That photo couldn't be used. Try another one.")
        default:
            UserFacingError("Something went wrong. Couldn't \(action).")
        }
    }

    // One flat case per error, each a sentence: the count is the enum's size, not branching logic.
    // swiftlint:disable:next cyclomatic_complexity
    private static func from(_ error: BackendError, action: String) -> UserFacingError {
        switch error {
        case .offline:
            UserFacingError("You're offline. Couldn't \(action).")
        case .notSignedIn:
            UserFacingError("You've been signed out. Sign in again to \(action).", isRetryable: false)
        case .notFound:
            UserFacingError("That piece no longer exists.", isRetryable: false)
        case .invalidCode:
            UserFacingError("That code didn't work. Check the latest email, or send a new one.", isRetryable: false)
        case .signUpsClosed:
            UserFacingError("That email doesn't have a Guapo closet. Use the one you signed up with.", isRetryable: false)
        case let .rateLimited(seconds?) where seconds > 0:
            UserFacingError("Too many tries. You can try again in \(Copy.seconds(seconds)).")
        case .rateLimited:
            UserFacingError("Too many tries. Give it a minute, then try again.")
        case .closetFull:
            UserFacingError("Your closet is full: 500 pieces. Remove a few to add more.", isRetryable: false)
        case .storageFull:
            UserFacingError("Your photos have reached 250 MB. Remove a few pieces to add more.", isRetryable: false)
        case let .edgeFunction(_, _, message):
            UserFacingError(message)
        case .server:
            UserFacingError("The server had a problem. Couldn't \(action).")
        }
    }
}
