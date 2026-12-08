import { useEffect, useId, useRef, useState, type SyntheticEvent } from "react";
import { CircleMinus, LogOut, Minus, Plus, ScanFace } from "lucide-react";
import { EMPTY_FIT_PROFILE, FIT_PROFILE_HEIGHT_RANGE, FIT_PROFILE_MAX_NOTES } from "../../core";
import { useAccount } from "../../app/AccountContext";
import { MIRROR_CHECK_INTRO } from "../../app/copy";
import { userMessage } from "../../data/errors";
import { useStore } from "../../data/store";
import { Button } from "../../ui/Button";
import { Chip } from "../../ui/Chip";
import { Sheet } from "../../ui/Sheet";
import { Spinner } from "../../ui/Spinner";
import { Card, Divider } from "../../ui/Surfaces";
import { AccentDot, EditorialTitle, Kicker, Lede } from "../../ui/Text";
import { useToast } from "../../ui/Toast";
import {
    clampHeight,
    DEFAULT_HEIGHT_CM,
    draftDiffers,
    draftOf,
    FIT_NOTE_MAX_LENGTH,
    imperialHeight,
    remainingSuggestions,
    spokenImperialHeight,
    typedHeight,
    withNote,
    withoutNote,
    type FitProfileDraft,
} from "./fitProfileForm";
import { MirrorCheck } from "./MirrorCheck";
import styles from "./FitScreen.module.css";

/**
 * Fit: your height and plain-language body notes, which shape every outfit
 * the stylist builds; the mirror check; and your account. A port of the iOS
 * FitProfileView.
 */
export function FitScreen({ onSignOut }: { readonly onSignOut: () => Promise<void> }) {
    const { profile: store } = useAccount();
    const state = useStore(store);
    const toast = useToast();
    // Your unsaved edits. Null means the form shows the saved profile, so a
    // refresh can update it; once you edit, a refresh never wipes your edits.
    const [draft, setDraft] = useState<FitProfileDraft | null>(null);
    const [saving, setSaving] = useState(false);
    const [checking, setChecking] = useState(false);

    const shown = draft ?? draftOf(state.profile);
    const dirty = draft !== null && draftDiffers(draft, state.profile);
    // Before the first answer (and with nothing cached) there's no profile to
    // edit yet: saving one built from nothing would overwrite the real one.
    const known = state.phase.kind === "loaded" || state.profile !== EMPTY_FIT_PROFILE;

    const edit = (change: (current: FitProfileDraft) => FitProfileDraft) => {
        setDraft((current) => change(current ?? draftOf(store.profile)));
    };

    async function save() {
        const saved = draft;
        if (!saved || saving) return;
        setSaving(true);
        try {
            await store.save({
                heightCm: saved.heightCm,
                notes: saved.notes,
                basePhotoPaths: store.profile.basePhotoPaths,
            });
            // Edits made while it saved stay unsaved.
            setDraft((current) => (current === saved ? null : current));
            toast.show("Fit profile saved");
        } catch (error) {
            toast.show(userMessage(error, "save your fit profile").message);
        } finally {
            setSaving(false);
        }
    }

    return (
        <div className={styles.screen}>
            <header className={styles.header}>
                <Kicker>Fit profile</Kicker>
                <EditorialTitle lead="Fit, " emphasis="honestly" />
                <Lede>
                    A few plain notes about your body and how you like things to fit. Guapo keeps
                    them in mind when it builds looks.
                </Lede>
            </header>

            {state.phase.kind === "failed" ? (
                <div className={styles.loadProblem}>
                    <p className={styles.loadMessage}>
                        <AccentDot />
                        <span>{state.phase.error.message}</span>
                    </p>
                    <Button
                        variant="quiet"
                        onClick={() => {
                            void store.refresh();
                        }}
                    >
                        Try again
                    </Button>
                </div>
            ) : null}

            <Card className={styles.mirrorCard}>
                <EditorialTitle as="h2" lead="Mirror " emphasis="check" size={28} />
                <p className={styles.cardText}>{MIRROR_CHECK_INTRO}</p>
                <Button
                    block
                    icon={ScanFace}
                    onClick={() => {
                        setChecking(true);
                    }}
                >
                    Check a fit
                </Button>
            </Card>

            {known ? (
                <>
                    <HeightSection
                        heightCm={shown.heightCm}
                        onChange={(heightCm) => {
                            edit((current) => ({ ...current, heightCm }));
                        }}
                    />
                    <NotesSection
                        notes={shown.notes}
                        onChange={(notes) => {
                            edit((current) => ({ ...current, notes }));
                        }}
                    />
                    {dirty ? (
                        <div className={styles.saveBar}>
                            <Button
                                block
                                aria-busy={saving || undefined}
                                onClick={() => void save()}
                            >
                                {saving ? <Spinner label="Saving" /> : "Save fit profile"}
                            </Button>
                        </div>
                    ) : null}
                </>
            ) : state.phase.kind === "failed" ? null : (
                <div className={styles.loading}>
                    <Spinner label="Loading your fit profile" />
                </div>
            )}

            <AccountSection onSignOut={onSignOut} />

            <MirrorCheck
                open={checking}
                onClose={() => {
                    setChecking(false);
                }}
            />
        </div>
    );
}

// MARK: - Height

function HeightSection({
    heightCm,
    onChange,
}: {
    readonly heightCm: number | null;
    readonly onChange: (heightCm: number | null) => void;
}) {
    const ids = useId();
    const inputId = `${ids}-input`;
    const addId = `${ids}-add`;
    // What's in the field while you type; null shows the height itself.
    const [typing, setTyping] = useState<string | null>(null);
    // Read out after a step, since focus stays on the button.
    const [announcement, setAnnouncement] = useState("");
    const focusNext = useRef<string | null>(null);
    const { min, max } = FIT_PROFILE_HEIGHT_RANGE;

    // The control you used goes away (Add, Clear): focus moves to its replacement.
    useEffect(() => {
        const target = focusNext.current;
        if (target === null) return;
        focusNext.current = null;
        document.getElementById(target)?.focus();
    });

    const step = (delta: number) => {
        const next = clampHeight((heightCm ?? DEFAULT_HEIGHT_CM) + delta);
        setTyping(null);
        onChange(next);
        setAnnouncement(`${next} centimetres, ${spokenImperialHeight(next)}`);
    };

    return (
        <section className={styles.section} aria-labelledby={`${ids}-title`}>
            <Kicker as="h2">
                <span id={`${ids}-title`}>Height</span>
            </Kicker>
            {heightCm === null ? (
                <div>
                    <Button
                        id={addId}
                        variant="outline"
                        onClick={() => {
                            focusNext.current = inputId;
                            onChange(DEFAULT_HEIGHT_CM);
                        }}
                    >
                        Add your height
                    </Button>
                </div>
            ) : (
                <div className={styles.heightRow}>
                    <div className={styles.heightValue}>
                        <p className={styles.numeral}>
                            <label htmlFor={inputId} className="sr-only">
                                Height in centimetres
                            </label>
                            <input
                                id={inputId}
                                className={styles.heightInput}
                                type="text"
                                inputMode="numeric"
                                autoComplete="off"
                                enterKeyHint="done"
                                maxLength={3}
                                value={typing ?? String(heightCm)}
                                aria-describedby={`${ids}-imperial`}
                                onChange={(event) => {
                                    const text = event.target.value.replace(/\D/g, "").slice(0, 3);
                                    setTyping(text);
                                    const typed = typedHeight(text);
                                    if (typed !== null) onChange(typed);
                                }}
                                onBlur={() => {
                                    setTyping(null);
                                }}
                                onKeyDown={(event) => {
                                    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                                        event.preventDefault();
                                        const next = clampHeight(
                                            heightCm + (event.key === "ArrowUp" ? 1 : -1),
                                        );
                                        setTyping(null);
                                        onChange(next);
                                    } else if (event.key === "Enter") {
                                        event.currentTarget.blur();
                                    }
                                }}
                            />
                            <span aria-hidden> cm</span>
                        </p>
                        <p id={`${ids}-imperial`} className={styles.imperial}>
                            <span aria-hidden>{imperialHeight(heightCm)}</span>
                            <span className="sr-only">{spokenImperialHeight(heightCm)}</span>
                        </p>
                    </div>
                    <div className={styles.stepper} role="group" aria-label="Adjust height">
                        <button
                            type="button"
                            className={styles.step}
                            aria-label="1 cm shorter"
                            disabled={heightCm <= min}
                            onClick={() => {
                                step(-1);
                            }}
                        >
                            <Minus strokeWidth={1.8} aria-hidden />
                        </button>
                        <span className={styles.stepRule} aria-hidden />
                        <button
                            type="button"
                            className={styles.step}
                            aria-label="1 cm taller"
                            disabled={heightCm >= max}
                            onClick={() => {
                                step(1);
                            }}
                        >
                            <Plus strokeWidth={1.8} aria-hidden />
                        </button>
                    </div>
                    <Button
                        variant="quiet"
                        aria-label="Clear height"
                        onClick={() => {
                            focusNext.current = addId;
                            setTyping(null);
                            onChange(null);
                        }}
                    >
                        Clear
                    </Button>
                </div>
            )}
            <span className="sr-only" aria-live="polite">
                {announcement}
            </span>
            <Divider />
        </section>
    );
}

// MARK: - Notes

function NotesSection({
    notes,
    onChange,
}: {
    readonly notes: readonly string[];
    readonly onChange: (notes: readonly string[]) => void;
}) {
    const ids = useId();
    const inputId = `${ids}-input`;
    const [text, setText] = useState("");
    const list = useRef<HTMLUListElement>(null);
    const chips = useRef<HTMLDivElement>(null);
    const focusNext = useRef<(() => void) | null>(null);
    const full = notes.length >= FIT_PROFILE_MAX_NOTES;
    const suggestions = remainingSuggestions(notes);

    // A removed note or a used suggestion takes its button with it: focus
    // moves to the one that took its place, or to the note field.
    useEffect(() => {
        const move = focusNext.current;
        focusNext.current = null;
        move?.();
    });

    const focusIn = (container: HTMLElement | null, index: number) => {
        const buttons = container?.querySelectorAll<HTMLButtonElement>("button");
        const target = buttons?.[Math.min(index, buttons.length - 1)];
        (target ?? document.getElementById(inputId))?.focus();
    };

    const add = (event: SyntheticEvent) => {
        event.preventDefault();
        if (text.trim() === "") return;
        onChange(withNote(notes, text));
        setText("");
    };

    return (
        <section className={styles.section} aria-labelledby={`${ids}-title`}>
            <Kicker as="h2">
                <span id={`${ids}-title`}>Body notes</span>
            </Kicker>
            {notes.length > 0 ? (
                <ul ref={list} className={styles.notes}>
                    {notes.map((note, index) => (
                        <li key={`${index}:${note}`} className={styles.note}>
                            <span className={styles.noteText}>{note}</span>
                            <button
                                type="button"
                                className={styles.remove}
                                aria-label={`Remove ${note}`}
                                onClick={() => {
                                    onChange(withoutNote(notes, index));
                                    focusNext.current = () => {
                                        focusIn(list.current, index);
                                    };
                                }}
                            >
                                <CircleMinus strokeWidth={1.6} aria-hidden />
                            </button>
                        </li>
                    ))}
                </ul>
            ) : null}

            {full ? (
                <p className={styles.hint}>
                    That&apos;s {FIT_PROFILE_MAX_NOTES} notes, as many as a profile holds. Remove
                    one to add another.
                </p>
            ) : (
                <form className={styles.addNote} onSubmit={add}>
                    <label htmlFor={inputId} className="sr-only">
                        Add a body note
                    </label>
                    <input
                        id={inputId}
                        className={styles.noteInput}
                        type="text"
                        placeholder="Add a note, like “long arms”"
                        autoComplete="off"
                        enterKeyHint="done"
                        maxLength={FIT_NOTE_MAX_LENGTH}
                        value={text}
                        onChange={(event) => {
                            setText(event.target.value);
                        }}
                    />
                    {text.trim() !== "" ? (
                        <Button type="submit" variant="quiet">
                            Add
                        </Button>
                    ) : null}
                </form>
            )}

            {suggestions.length > 0 ? (
                <div
                    ref={chips}
                    className={styles.suggestions}
                    role="group"
                    aria-label="Suggested notes"
                >
                    {suggestions.map((suggestion, index) => (
                        <Chip
                            key={suggestion}
                            selected={false}
                            onClick={() => {
                                onChange(withNote(notes, suggestion));
                                focusNext.current = () => {
                                    focusIn(chips.current, index);
                                };
                            }}
                        >
                            <span className="sr-only">Add </span>
                            {suggestion}
                        </Chip>
                    ))}
                </div>
            ) : null}
        </section>
    );
}

// MARK: - Account

function AccountSection({ onSignOut }: { readonly onSignOut: () => Promise<void> }) {
    const { session, isDemo } = useAccount();
    const ids = useId();
    const [confirming, setConfirming] = useState(false);
    const [signingOut, setSigningOut] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);

    const close = () => {
        if (signingOut) return;
        setConfirming(false);
        setProblem(null);
    };

    async function signOut() {
        if (signingOut) return;
        setSigningOut(true);
        setProblem(null);
        try {
            // On success the whole signed-in site goes away with this screen.
            await onSignOut();
        } catch (error) {
            setProblem(userMessage(error, "sign out").message);
        } finally {
            setSigningOut(false);
        }
    }

    return (
        <section className={styles.section} aria-labelledby={`${ids}-title`}>
            <Kicker as="h2">
                <span id={`${ids}-title`}>Account</span>
            </Kicker>
            <div className={styles.account}>
                <p className={styles.email}>{session.email ?? "Signed in"}</p>
                {isDemo ? (
                    <p className={styles.hint}>
                        This is a demo closet: sample pieces, kept in this tab. Nothing you change
                        here is saved.
                    </p>
                ) : null}
            </div>
            <div>
                <Button
                    variant="outline"
                    icon={LogOut}
                    onClick={() => {
                        setConfirming(true);
                    }}
                >
                    Sign out
                </Button>
            </div>

            <Sheet
                open={confirming}
                onClose={close}
                labelledBy={`${ids}-confirm`}
                dismissible={!signingOut}
            >
                <div className={styles.confirm}>
                    <EditorialTitle
                        id={`${ids}-confirm`}
                        as="h2"
                        lead="Sign out of "
                        emphasis="Guapo?"
                        size={28}
                    />
                    <Lede>
                        {isDemo
                            ? "The demo closet goes away, along with anything you changed in it."
                            : "Your closet stays safe in your account. This browser forgets its copy."}
                    </Lede>
                    {problem ? (
                        <p className={styles.problem} role="alert">
                            {problem}
                        </p>
                    ) : null}
                    <div className={styles.confirmActions}>
                        <Button
                            block
                            aria-busy={signingOut || undefined}
                            onClick={() => void signOut()}
                        >
                            {signingOut ? <Spinner label="Signing out" /> : "Sign out"}
                        </Button>
                        <Button block variant="outline" disabled={signingOut} onClick={close}>
                            Cancel
                        </Button>
                    </div>
                </div>
            </Sheet>
        </section>
    );
}
