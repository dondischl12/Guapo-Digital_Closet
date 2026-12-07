# Swift for Python developers, by way of this codebase

Every concept below points at a real file, so you can read it in context.

## Values and types

| Python | Swift | In Guapo |
| --- | --- | --- |
| `@dataclass(frozen=True)` | `struct` with `let` fields | `Item`, `Look`, `CalendarDay` (GuapoCore) |
| dataclass you mutate | `struct` with `var` fields, copied on assignment | `ItemDraft` |
| a regular class (shared reference) | `final class` | `ClosetStore`, `AppModel` |
| `enum.Enum` | `enum` with cases, which can carry data | `BackendError.rateLimited(retryAfterSeconds:)` |
| `Optional[str]`, `None` | `String?`, `nil` | `Item.subcategory` |
| `typing.Protocol` / ABC | `protocol` | `ClosetBackend`, `AuthService` (Data/Backend/Backend.swift) |

Structs are the default. Assigning one copies it, so a function can't change
your value behind your back. Classes appear only where something must be
shared and observed (the stores).

## Optionals instead of None checks

```swift
guard let item = closet.item(id) else { return }   // early return if nil
if let stats { … }                                 // shorthand for `if let stats = stats`
let count = stats?.wearCount ?? 0                  // `?.` then a default, like `x.y if x else 0`
```

The compiler won't let you use a `String?` as a `String` until you've handled
`nil`. That's why there are no `AttributeError: 'NoneType'` crashes to hunt.

## Errors

`throws` + `try` + `do/catch` behave like `raise` and `try/except`, but every
call that can throw is marked `try` at the call site, so you can see failure
points while reading. See `ClosetStore.update` for a rollback in a `catch`.

## async/await and actors

Swift's `async/await` reads like Python's, without an event loop to manage.
The main difference is **isolation**: the compiler proves no two threads touch
the same mutable state.

- This project sets the default to the **main actor** (`project.yml`), so
  views and stores run on the UI thread without annotations.
- `nonisolated` marks code that's safe anywhere (pure functions and values,
  such as `Copy` and the GuapoCore models).
- `@concurrent` moves heavy work off the main thread: see
  `SubjectLifter.lift` (Vision) and `ImageFiles` in ImageStore.swift.
- `async let a = …; async let b = …; await (a, b)` runs two things at once,
  like `asyncio.gather`. See `AppModel.refresh`.

## SwiftUI in one paragraph

A view is a struct whose `body` describes the UI for the current state.
SwiftUI re-runs `body` whenever state it read changes. `@State` is state the
view owns. `@Observable` classes (the stores) are shared state, injected with
`.environment(…)` and read with `@Environment(ClosetStore.self)`. You never
"update a label"; you change state, and the UI follows. Start with
Features/Today/TodayView.swift, then TodayModel.swift beside it.

## Testing

Swift Testing is close to pytest:

```swift
@Test(arguments: [(180, "5′11″"), (152, "5′0″")])     // like @pytest.mark.parametrize
func heightsReadInFeetAndInches(centimeters: Int, expected: String) {
    #expect(FitProfileView.imperial(centimeters) == expected)   // like assert, with values in the failure
}
```

`try #require(x)` unwraps an optional or stops the test, like
`assert x is not None` followed by using `x`. Suites are plain structs; `init`
plays the role of a fixture. See ios/GuapoTests.

## Reading order for this repo

1. `ios/Packages/GuapoCore/Sources/GuapoCore/Models/Item.swift`: the core model.
2. `…/Looks/LookBuilder.swift`: real logic in plain Swift.
3. `ios/Guapo/Data/ClosetStore.swift`: a store, async calls, rollback.
4. `ios/Guapo/Features/Today/TodayView.swift`: SwiftUI reading a store.
5. `ios/GuapoTests/TodayModelTests.swift`: how it's all tested.
