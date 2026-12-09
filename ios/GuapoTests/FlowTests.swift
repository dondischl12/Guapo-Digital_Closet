import Foundation
import GuapoCore
import SwiftData
import Testing
import UIKit
@testable import Guapo

@Suite("Add item")
struct AddItemModelTests {
    let backend = ScriptedBackend()
    let closet: ClosetStore
    let model: AddItemModel

    init() async {
        closet = ClosetStore(backend: backend, cache: nil)
        await closet.activate(for: testUserID)
        model = AddItemModel(
            backend: backend,
            closet: closet,
            images: ImageStore(backend: backend, directory: nil),
            ownerID: testUserID
        )
    }

    /// Photo in, tags back: the review screen with a filled-in form.
    private func reviewing() async throws {
        model.process(samplePhotoJPEG())
        try #require(await eventually(timeout: .seconds(10)) { model.stage == .review && model.tagging != .running })
    }

    @Test func aPhotoIsLiftedAndTagged() async throws {
        try await reviewing()
        #expect(model.tagging == .done)
        #expect(model.subject != nil)
        #expect(model.draft.name == "New piece")
        #expect(model.draft.category == .top)
        #expect(backend.count(.tag) == 1)
    }

    @Test func theOriginalLookIsAChoiceThatStartingOverClears() async throws {
        try await reviewing()
        let subject = try #require(model.subject)
        #expect(model.shownCutout?.png == subject.cutout.png, "the touched-up cutout by default")
        model.keepsOriginalLook = true
        #expect(model.shownCutout?.png == (subject.plainCutout ?? subject.cutout).png)
        model.startOver()
        #expect(!model.keepsOriginalLook)
        #expect(model.shownCutout == nil)
    }

    @Test func rotateTurnsAQuarterAtATimeAndStartingOverClearsIt() async throws {
        try await reviewing()
        let before = try #require(model.shownPreview?.size)
        model.turn()
        #expect(model.quarterTurns == 1)
        #expect(model.shownPreview?.size == CGSize(width: before.height, height: before.width))
        for _ in 0..<3 { model.turn() }
        #expect(model.quarterTurns == 0)
        model.turn()
        model.startOver()
        #expect(model.quarterTurns == 0)
    }

    @Test func savingAddsThePieceToTheCloset() async throws {
        try await reviewing()
        let count = closet.items.count
        let saved = try #require(await model.save())
        #expect(saved.id == model.itemID)
        #expect(saved.cutoutPath.hasPrefix(testUserID.lowercasedString + "/"))
        #expect(closet.items.count == count + 1)
        #expect(closet.items.first?.id == saved.id)
    }

    @Test func aFailedSaveStaysOnReviewWithAReason() async throws {
        try await reviewing()
        backend.failures[.uploadPhotos] = BackendError.offline
        #expect(await model.save() == nil)
        #expect(model.stage == .review)
        #expect(model.problem == "You're offline. Couldn't save this piece.")
    }

    @Test func anInvalidDraftIsNotSaved() async throws {
        try await reviewing()
        model.draft.name = "   "
        #expect(await model.save() == nil)
        #expect(model.triedToSave)
        #expect(backend.count(.uploadPhotos) == 0)
    }

    @Test func aTaggingFailureCanBeRetriedOrSkipped() async throws {
        backend.failures[.tag] = BackendError.edgeFunction(
            status: 502, code: "model_unavailable", message: "The tagger is busy. Try again, or tag it yourself."
        )
        try await reviewing()
        #expect(model.tagging == .failed("The tagger is busy. Try again, or tag it yourself."))

        backend.failures[.tag] = nil
        model.retryTagging()
        #expect(await eventually { model.tagging == .done })
        #expect(model.draft.name == "New piece")

        model.tagManually()
        #expect(model.tagging == .done)
    }

    @Test func anUnreadablePickGoesBackWithAReason() async {
        model.importPhoto { nil }
        #expect(model.stage == .lifting)
        #expect(await eventually { model.stage == .choosing })
        #expect(model.problem == "That photo couldn't be read. Try another one.")
    }

    @Test func aPickThatFailsToDownloadSaysWhy() async {
        model.importPhoto { throw URLError(.notConnectedToInternet) }
        #expect(await eventually { model.stage == .choosing })
        #expect(model.problem == "You're offline. Couldn't read that photo.")
    }

    @Test func notAPhotoAtAll() async {
        model.process(Data("definitely not an image".utf8))
        #expect(await eventually { model.stage == .choosing })
        #expect(model.problem == "That photo couldn't be read. Try another one.")
    }

    @Test func startingOverClearsEverything() async throws {
        try await reviewing()
        model.startOver()
        #expect(model.stage == .choosing)
        #expect(model.subject == nil)
        #expect(model.draft == ItemDraft())
        #expect(model.problem == nil)
        #expect(!model.triedToSave)
    }
}

@Suite("App session")
struct AppModelTests {
    let scratch = ScratchDefaults()
    let container = ClosetCache.makeContainer(inMemory: true)
    let backend = DemoBackend(latency: .zero)
    let app: AppModel

    init() {
        app = AppModel(
            configuration: AppConfiguration(backend: .demo(reason: "Tests")),
            backend: backend,
            cacheContainer: container,
            defaults: scratch.defaults,
            imageDirectory: nil
        )
    }

    private func signedInAndLoaded() async throws {
        app.start()
        try #require(await eventually {
            app.account != nil && !app.closet.items.isEmpty && !app.today.looks.isEmpty
                && app.fitProfile.phase == .loaded
        })
    }

    @Test func launchingSignsInAndLoadsEverything() async throws {
        #expect(app.session == .launching)
        try await signedInAndLoaded()
        #expect(app.account?.userID == testUserID)
        #expect(app.closet.isFresh)
    }

    @Test func startingTwiceIsHarmless() async throws {
        app.start()
        try await signedInAndLoaded()
        #expect(app.account?.userID == testUserID)
    }

    @Test func signingOutLeavesNothingBehind() async throws {
        try await signedInAndLoaded()
        app.selectedTab = .wardrobe
        app.isAddingItem = true

        await app.signOut()
        #expect(await eventually { app.session == .signedOut })
        #expect(app.closet.items.isEmpty)
        #expect(app.fitProfile.profile == .empty)
        #expect(app.today.looks.isEmpty)
        #expect(app.selectedTab == .today)
        #expect(!app.isAddingItem)
        #expect(ClosetCache(container: container).value(ClosetSnapshot.self, for: ClosetCache.Key.closet(testUserID)) == nil)
        #expect(scratch.defaults.data(forKey: "guapo.today.v1.\(testUserID.lowercasedString)") == nil)
    }

    @Test func signingBackInReloads() async throws {
        try await signedInAndLoaded()
        await app.signOut()
        #expect(await eventually { app.session == .signedOut })

        try await backend.verify(email: "me@example.com", code: "123456")
        #expect(await eventually { app.account != nil && !app.closet.items.isEmpty && !app.today.looks.isEmpty })
    }

    @Test func foreignLinksAreIgnored() async throws {
        try await signedInAndLoaded()
        try await app.handle(#require(URL(string: "https://example.com/auth-callback")))
        #expect(app.toasts.current == nil)
    }
}
