import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { Camera, Check, CornerDownRight, Images, Plus } from "lucide-react";
import {
    fitCheckResult,
    fitNoteSuggestionId,
    fitVerdictLabel,
    FIT_PROFILE_MAX_NOTES,
    idleDays,
    makeFitCheckRequest,
    occasionLabel,
    OCCASIONS,
    todayIn,
} from "../../core";
import type { FitCheckResult, FitNoteSuggestion, FitPoint, Item, Occasion } from "../../core";
import { useAccount } from "../../app/AccountContext";
import { BackendError, isCancellation, userMessage } from "../../data/errors";
import { useStore } from "../../data/store";
import { Button } from "../../ui/Button";
import { Chip, ChipRow } from "../../ui/Chip";
import { Sheet } from "../../ui/Sheet";
import { Spinner } from "../../ui/Spinner";
import { Card, Divider } from "../../ui/Surfaces";
import { EditorialTitle, Kicker, Lede } from "../../ui/Text";
import {
    appendingFitNote,
    defaultPieceIds,
    noteTarget,
    pinInset,
    pinLabel,
    pointKindLabel,
    pointsSummary,
    profileWithNote,
    togglePiece,
} from "./fitCheckRules";
import { PhotoPickerButton, useCameraLikely } from "./PhotoPicker";
import { PiecePicker } from "./PiecePicker";
import { prepareStylistPhoto, usePreviewUrl, type StylistPhoto } from "./stylistPhoto";
import { stylistProblem, type StylistProblem } from "./stylistProblem";
import styles from "./MirrorCheck.module.css";

type Stage =
    | { readonly kind: "capture" }
    | { readonly kind: "preparing" }
    /** Photo in hand: confirm what you're wearing and where you're going. */
    | { readonly kind: "details" }
    | { readonly kind: "picking" }
    | { readonly kind: "checking" }
    | { readonly kind: "result"; readonly result: FitCheckResult }
    | { readonly kind: "failed"; readonly problem: StylistProblem };

/** What a screen reader hears as focus lands on a new step. */
function stageLabel(stage: Stage): string {
    switch (stage.kind) {
        case "capture":
            return "Choose a photo";
        case "preparing":
            return "Opening your photo";
        case "details":
            return "Your photo";
        case "picking":
            return "Your pieces";
        case "checking":
            return "Checking your fit";
        case "result":
            return `${fitVerdictLabel(stage.result.verdict)}. ${stage.result.headline}`;
        case "failed":
            return "The check stopped";
    }
}

/**
 * Mirror check: pick a photo of yourself in an outfit, say what you're
 * wearing, and read a verdict with numbered notes pinned to the photo. The
 * photo stays in this tab for the length of the check: it's sent to the
 * stylist re-encoded (no EXIF, no location), never stored, and only the
 * written result is kept. A port of the iOS FitCheckFlow and FitCheckModel.
 */
export function MirrorCheck({
    open,
    onClose,
}: {
    readonly open: boolean;
    readonly onClose: () => void;
}) {
    const titleId = useId();
    return (
        <Sheet open={open} onClose={onClose} labelledBy={titleId} full>
            <MirrorCheckFlow titleId={titleId} onClose={onClose} />
        </Sheet>
    );
}

function MirrorCheckFlow({
    titleId,
    onClose,
}: {
    readonly titleId: string;
    readonly onClose: () => void;
}) {
    const { backend, closet, profile, today, timeZone, isDemo } = useAccount();
    const { items } = useStore(closet);
    const camera = useCameraLikely();

    const [stage, setStage] = useState<Stage>({ kind: "capture" });
    const [photo, setPhoto] = useState<StylistPhoto | null>(null);
    const [previewUrl, showPreview] = usePreviewUrl();
    // What you're probably wearing, and where: today's look and occasion.
    const [selected, setSelected] = useState<readonly string[]>(() =>
        defaultPieceIds(
            today.getSnapshot().worn,
            today.current()?.look ?? null,
            (id) => closet.item(id) !== undefined,
        ),
    );
    const [occasion, setOccasion] = useState<Occasion | null>(() => today.getSnapshot().occasion);
    const [savedNotes, setSavedNotes] = useState<ReadonlySet<string>>(() => new Set());
    const [savingNote, setSavingNote] = useState<string | null>(null);
    const [noteProblem, setNoteProblem] = useState<{ id: string; message: string } | null>(null);

    const ids = useId();
    const changeId = `${ids}-change`;
    const work = useRef<AbortController | null>(null);
    const stageRef = useRef<HTMLElement>(null);
    const shownStage = useRef(stage.kind);
    const focusNext = useRef<string | null>(null);

    // The photo check in flight stops when the sheet closes.
    useEffect(
        () => () => {
            work.current?.abort();
        },
        [],
    );

    // Each step starts at the top, with focus on it, so the keyboard and
    // screen readers follow along.
    useEffect(() => {
        if (shownStage.current === stage.kind) return;
        shownStage.current = stage.kind;
        const target = focusNext.current;
        focusNext.current = null;
        document.getElementById(titleId)?.scrollIntoView({ block: "nearest" });
        const element = (target ? document.getElementById(target) : null) ?? stageRef.current;
        element?.focus({ preventScroll: true });
    }, [stage.kind, titleId]);

    const selectedItems = selected.flatMap((id) => {
        const item = closet.item(id);
        return item ? [item] : [];
    });

    function begin(): AbortController {
        work.current?.abort();
        const controller = new AbortController();
        work.current = controller;
        return controller;
    }

    async function choosePhoto(file: File) {
        const controller = begin();
        setPhoto(null);
        showPreview(null);
        setStage({ kind: "preparing" });
        try {
            const prepared = await prepareStylistPhoto(file);
            if (controller.signal.aborted) return;
            setPhoto(prepared);
            showPreview(prepared.blob);
            setStage({ kind: "details" });
        } catch (error) {
            if (controller.signal.aborted) return;
            setStage({ kind: "failed", problem: stylistProblem(error, "open that photo") });
        }
    }

    async function check() {
        if (!photo) return;
        const controller = begin();
        setStage({ kind: "checking" });
        const day = todayIn(timeZone);
        const { stats } = closet.getSnapshot();
        const request = makeFitCheckRequest({
            photo: photo.jpeg,
            pieces: selectedItems,
            idleDays: (item) => idleDays(item, stats.get(item.id), day, timeZone),
            profile: profile.profile,
            occasion,
        });
        try {
            const response = await backend.fitCheck(request, controller.signal);
            if (controller.signal.aborted) return;
            const result = fitCheckResult(request, response);
            setSavedNotes(new Set());
            setNoteProblem(null);
            setStage({ kind: "result", result });
            // The written result goes into your history. Failing to keep it
            // doesn't undo the check you're reading, so it's logged, not shown.
            backend.saveFitCheck(result).catch((error: unknown) => {
                console.warn("Couldn't save the fit check:", error);
            });
        } catch (error) {
            if (controller.signal.aborted || isCancellation(error)) return;
            console.warn("Fit check failed:", error);
            setStage({ kind: "failed", problem: stylistProblem(error, "check this fit") });
        }
    }

    function cancelCheck() {
        work.current?.abort();
        setStage({ kind: "details" });
    }

    /** Back to the start with nothing kept. */
    function startOver() {
        work.current?.abort();
        setPhoto(null);
        showPreview(null);
        setStage({ kind: "capture" });
    }

    /** Adds a note to the piece it's about, or to your fit profile. */
    async function saveNote(note: FitNoteSuggestion) {
        const id = fitNoteSuggestionId(note);
        if (savingNote !== null || savedNotes.has(id)) return;
        setSavingNote(id);
        setNoteProblem(null);
        try {
            if (note.itemId !== null) {
                const item = closet.item(note.itemId);
                if (!item) throw new BackendError({ kind: "notFound" });
                await closet.update({
                    ...item,
                    fitNotes: appendingFitNote(note.note, item.fitNotes),
                });
            } else {
                const next = profileWithNote(profile.profile, note.note);
                if (next === null) {
                    setNoteProblem({
                        id,
                        message: `Your fit profile already holds ${FIT_PROFILE_MAX_NOTES} notes. Remove one on the Fit tab to add this.`,
                    });
                    return;
                }
                if (next !== profile.profile) await profile.save(next);
            }
            setSavedNotes((current) => new Set(current).add(id));
        } catch (error) {
            setNoteProblem({ id, message: userMessage(error, "save that note").message });
        } finally {
            setSavingNote(null);
        }
    }

    const picking = stage.kind === "picking";
    const content = (() => {
        switch (stage.kind) {
            case "capture":
                return (
                    <div className={styles.column}>
                        <Lede>
                            A full-length mirror photo works best. You&apos;ll get a verdict and a
                            few numbered notes on proportion, color and fit, read against your fit
                            profile. The photo isn&apos;t kept.
                        </Lede>
                        <div className={styles.actions}>
                            {camera ? (
                                <>
                                    <PhotoPickerButton
                                        camera
                                        icon={Camera}
                                        onPick={(file) => void choosePhoto(file)}
                                    >
                                        Take a photo
                                    </PhotoPickerButton>
                                    <PhotoPickerButton
                                        variant="outline"
                                        icon={Images}
                                        onPick={(file) => void choosePhoto(file)}
                                    >
                                        Choose from library
                                    </PhotoPickerButton>
                                </>
                            ) : (
                                <PhotoPickerButton
                                    icon={Images}
                                    onPick={(file) => void choosePhoto(file)}
                                >
                                    Choose a photo
                                </PhotoPickerButton>
                            )}
                        </div>
                    </div>
                );
            case "preparing":
                return (
                    <div className={styles.preparing}>
                        <Spinner label="Opening your photo" />
                    </div>
                );
            case "details":
                return (
                    <Details
                        previewUrl={previewUrl}
                        pieces={selectedItems}
                        occasion={occasion}
                        changeId={changeId}
                        onChangePieces={() => {
                            setStage({ kind: "picking" });
                        }}
                        onOccasion={(next) => {
                            setOccasion((current) => (current === next ? null : next));
                        }}
                        onCheck={() => void check()}
                        onStartOver={startOver}
                    />
                );
            case "picking":
                return (
                    <PiecePicker
                        items={items}
                        selected={selected}
                        onToggle={(id) => {
                            setSelected((current) => togglePiece(current, id));
                        }}
                        onDone={() => {
                            focusNext.current = changeId;
                            setStage({ kind: "details" });
                        }}
                    />
                );
            case "checking":
                return (
                    <div className={styles.checking}>
                        <div className={styles.checkingPhoto}>
                            {previewUrl ? (
                                <img src={previewUrl} alt="" className={styles.cover} />
                            ) : null}
                            <div className={styles.veil} aria-hidden />
                        </div>
                        <div className={styles.progress} role="status">
                            <Spinner />
                            <p className={styles.reading}>Reading the fit…</p>
                        </div>
                        <Button variant="quiet" onClick={cancelCheck}>
                            Cancel
                        </Button>
                    </div>
                );
            case "result":
                return (
                    <Result
                        result={stage.result}
                        photo={photo}
                        previewUrl={previewUrl}
                        isDemo={isDemo}
                        savedNotes={savedNotes}
                        savingNote={savingNote}
                        noteProblem={noteProblem}
                        targetOf={(note) => noteTarget(note, (id) => closet.item(id))}
                        onSaveNote={(note) => void saveNote(note)}
                        onDone={onClose}
                        onAnother={startOver}
                    />
                );
            case "failed": {
                const { problem } = stage;
                const retry = problem.next === "retry" && photo !== null;
                const later = problem.next === "later";
                return (
                    <div className={styles.column}>
                        {previewUrl ? (
                            <img
                                src={previewUrl}
                                alt="Your fit photo"
                                className={styles.failedPhoto}
                            />
                        ) : null}
                        <p className={styles.problem} role="alert">
                            {problem.message}
                        </p>
                        <div className={styles.actions}>
                            {retry ? (
                                <Button block onClick={() => void check()}>
                                    Try again
                                </Button>
                            ) : null}
                            {later ? (
                                <Button block onClick={onClose}>
                                    Done
                                </Button>
                            ) : (
                                <Button
                                    block
                                    variant={retry ? "outline" : "primary"}
                                    onClick={startOver}
                                >
                                    Use a different photo
                                </Button>
                            )}
                        </div>
                    </div>
                );
            }
        }
    })();

    return (
        <div className={styles.flow}>
            <header className={styles.header}>
                <Kicker>Mirror check</Kicker>
                {picking ? (
                    <EditorialTitle
                        id={titleId}
                        as="h2"
                        lead="What you're "
                        emphasis="wearing"
                        size={32}
                    />
                ) : (
                    <EditorialTitle
                        id={titleId}
                        as="h2"
                        lead="How does it "
                        emphasis="sit?"
                        size={32}
                    />
                )}
            </header>
            <section
                ref={stageRef}
                tabIndex={-1}
                aria-label={stageLabel(stage)}
                className={styles.stage}
            >
                {content}
            </section>
        </div>
    );
}

// MARK: - Details

function Details({
    previewUrl,
    pieces,
    occasion,
    changeId,
    onChangePieces,
    onOccasion,
    onCheck,
    onStartOver,
}: {
    readonly previewUrl: string | null;
    readonly pieces: readonly Item[];
    readonly occasion: Occasion | null;
    readonly changeId: string;
    readonly onChangePieces: () => void;
    readonly onOccasion: (occasion: Occasion) => void;
    readonly onCheck: () => void;
    readonly onStartOver: () => void;
}) {
    const ids = useId();
    return (
        <div className={styles.column}>
            <div className={styles.summary}>
                <div className={styles.thumb}>
                    {previewUrl ? (
                        <img src={previewUrl} alt="Your fit photo" className={styles.cover} />
                    ) : null}
                </div>
                <section className={styles.wearing} aria-labelledby={`${ids}-wearing`}>
                    <Kicker as="h3">
                        <span id={`${ids}-wearing`}>Wearing</span>
                    </Kicker>
                    {pieces.length === 0 ? (
                        <p className={styles.small}>
                            Nothing named yet. The check still works; naming pieces lets it save
                            notes to them.
                        </p>
                    ) : (
                        <ul className={styles.pieceNames}>
                            {pieces.map((item) => (
                                <li key={item.id}>{item.name}</li>
                            ))}
                        </ul>
                    )}
                    <div className={styles.change}>
                        <Button
                            id={changeId}
                            variant="quiet"
                            aria-label={
                                pieces.length === 0 ? undefined : "Change what you're wearing"
                            }
                            onClick={onChangePieces}
                        >
                            {pieces.length === 0 ? "Name what you're wearing" : "Change"}
                        </Button>
                    </div>
                </section>
            </div>

            <section className={styles.where} aria-labelledby={`${ids}-where`}>
                <Kicker as="h3">
                    <span id={`${ids}-where`}>Where to</span>
                </Kicker>
                <ChipRow label="Where to">
                    {OCCASIONS.map((choice) => (
                        <Chip
                            key={choice}
                            selected={occasion === choice}
                            onClick={() => {
                                onOccasion(choice);
                            }}
                        >
                            {occasionLabel(choice)}
                        </Chip>
                    ))}
                </ChipRow>
            </section>

            <div className={styles.actions}>
                <Button block onClick={onCheck}>
                    Check my fit
                </Button>
                <Button block variant="quiet" onClick={onStartOver}>
                    Use a different photo
                </Button>
            </div>
        </div>
    );
}

// MARK: - Result

function Result({
    result,
    photo,
    previewUrl,
    isDemo,
    savedNotes,
    savingNote,
    noteProblem,
    targetOf,
    onSaveNote,
    onDone,
    onAnother,
}: {
    readonly result: FitCheckResult;
    readonly photo: StylistPhoto | null;
    readonly previewUrl: string | null;
    readonly isDemo: boolean;
    readonly savedNotes: ReadonlySet<string>;
    readonly savingNote: string | null;
    readonly noteProblem: { readonly id: string; readonly message: string } | null;
    readonly targetOf: (note: FitNoteSuggestion) => string;
    readonly onSaveNote: (note: FitNoteSuggestion) => void;
    readonly onDone: () => void;
    readonly onAnother: () => void;
}) {
    const ids = useId();
    const [active, setActive] = useState<number | null>(null);
    const pointId = (number: number) => `${ids}-point-${number}`;

    /** A tap on a pin brings its note into view and reads it. */
    const showPoint = (number: number) => {
        setActive(number);
        const row = document.getElementById(pointId(number));
        if (!row) return;
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        row.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
        row.focus({ preventScroll: true });
    };

    return (
        <div className={styles.column}>
            <div className={styles.verdict}>
                <p className={styles.verdictLabel}>
                    <span
                        className={`${styles.verdictDot} ${result.verdict === "works" ? "" : styles.accent}`}
                        aria-hidden
                    />
                    <Kicker as="span" style={{ color: "var(--ink)" }}>
                        {fitVerdictLabel(result.verdict)}
                    </Kicker>
                </p>
                <p className={styles.headline}>{result.headline}</p>
                {isDemo ? (
                    <p className={styles.small}>
                        Demo mode: this is sample feedback, not a read of your photo.
                    </p>
                ) : null}
            </div>

            {photo && previewUrl ? (
                <PinnedPhoto
                    url={previewUrl}
                    width={photo.width}
                    height={photo.height}
                    points={result.points}
                    active={active}
                    onPin={showPoint}
                />
            ) : null}

            {result.points.length > 0 ? (
                <ol className={styles.points} aria-label="Notes on this fit">
                    {result.points.map((point) => (
                        <li
                            key={point.number}
                            id={pointId(point.number)}
                            tabIndex={-1}
                            className={styles.point}
                            data-active={active === point.number || undefined}
                            onMouseEnter={() => {
                                setActive(point.number);
                            }}
                            onMouseLeave={() => {
                                setActive(null);
                            }}
                            onBlur={() => {
                                setActive(null);
                            }}
                        >
                            <span
                                className={`${styles.badge} ${point.kind === "issue" ? styles.issue : ""}`}
                                aria-hidden
                            >
                                {point.number}
                            </span>
                            <div className={styles.pointText}>
                                <p className={styles.pointTitle}>
                                    <span className="sr-only">
                                        {point.number}. {pointKindLabel(point.kind)}:{" "}
                                    </span>
                                    {point.title}
                                </p>
                                <p>{point.detail}</p>
                                {point.fix !== null ? (
                                    <p className={styles.fix}>
                                        <CornerDownRight
                                            className={styles.fixIcon}
                                            strokeWidth={1.8}
                                            aria-hidden
                                        />
                                        <span className="sr-only">Fix: </span>
                                        {point.fix}
                                    </p>
                                ) : null}
                            </div>
                        </li>
                    ))}
                </ol>
            ) : null}

            {result.notes.length > 0 ? (
                <section className={styles.notes} aria-labelledby={`${ids}-notes`}>
                    <Divider />
                    <Kicker as="h3">
                        <span id={`${ids}-notes`}>Worth remembering</span>
                    </Kicker>
                    {result.notes.map((note) => {
                        const id = fitNoteSuggestionId(note);
                        const target = targetOf(note);
                        return (
                            <Card key={id} className={styles.noteCard}>
                                <p>{note.note}</p>
                                {savedNotes.has(id) ? (
                                    <p className={styles.saved} role="status">
                                        <Check
                                            className={styles.savedIcon}
                                            strokeWidth={1.8}
                                            aria-hidden
                                        />
                                        Saved to {target}
                                    </p>
                                ) : (
                                    <div className={styles.saveNote}>
                                        <Button
                                            variant="quiet"
                                            icon={savingNote === id ? undefined : Plus}
                                            disabled={savingNote !== null && savingNote !== id}
                                            aria-busy={savingNote === id || undefined}
                                            onClick={() => {
                                                onSaveNote(note);
                                            }}
                                        >
                                            {savingNote === id
                                                ? `Saving to ${target}…`
                                                : `Save to ${target}`}
                                        </Button>
                                    </div>
                                )}
                                {noteProblem?.id === id ? (
                                    <p className={styles.noteProblem} role="alert">
                                        {noteProblem.message}
                                    </p>
                                ) : null}
                            </Card>
                        );
                    })}
                </section>
            ) : null}

            <div className={styles.actions}>
                <Button block onClick={onDone}>
                    Done
                </Button>
                <Button block variant="quiet" onClick={onAnother}>
                    Check another fit
                </Button>
            </div>
        </div>
    );
}

/** The photo at its own aspect ratio, with numbered pins where the notes point. */
function PinnedPhoto({
    url,
    width,
    height,
    points,
    active,
    onPin,
}: {
    readonly url: string;
    readonly width: number;
    readonly height: number;
    readonly points: readonly FitPoint[];
    readonly active: number | null;
    readonly onPin: (number: number) => void;
}) {
    return (
        <div
            className={styles.pinned}
            style={
                {
                    "--photo-ratio": width / height,
                    aspectRatio: `${width} / ${height}`,
                } as CSSProperties
            }
            role="group"
            aria-label={`Your fit photo, with ${pointsSummary(points.length)}`}
        >
            <img src={url} alt="" className={styles.pinnedImage} />
            {points.map((point, index) => (
                <button
                    key={point.number}
                    type="button"
                    className={`${styles.pin} ${point.kind === "issue" ? styles.issue : ""}`}
                    style={
                        {
                            left: `${pinInset(point.x) * 100}%`,
                            top: `${pinInset(point.y) * 100}%`,
                            "--order": index,
                        } as CSSProperties
                    }
                    aria-label={pinLabel(point)}
                    data-active={active === point.number || undefined}
                    onClick={() => {
                        onPin(point.number);
                    }}
                >
                    <span aria-hidden>{point.number}</span>
                </button>
            ))}
        </div>
    );
}
