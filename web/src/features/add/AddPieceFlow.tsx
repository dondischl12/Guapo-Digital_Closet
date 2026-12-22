import {
    useEffect,
    useId,
    useReducer,
    useRef,
    useState,
    useSyncExternalStore,
    type CSSProperties,
    type DragEvent,
    type RefObject,
} from "react";
import { reshootPhoto } from "../../data/studio";
import { Camera, Images, RotateCw, Undo2 } from "lucide-react";
import { isDraftValid, STAGE_ASPECT_RATIO } from "../../core";
import type { ItemDraft } from "../../core";
import { useAccount } from "../../app/AccountContext";
import { cutoutTool, type CutoutSupport } from "../../data/cutout/cutoutTool";
import type { CutoutPicture } from "../../data/cutout/protocol";
import { isCancellation, userMessage } from "../../data/errors";
import {
    CUTOUT_SOURCE_MAX_SIDE,
    decodePhoto,
    DISPLAY,
    encodeJpeg,
    FOR_TAGGING,
    ORIGINAL,
    PhotoError,
    scaledBitmap,
    storedCutout,
    turnedPng,
} from "../../data/photos";
import { Button } from "../../ui/Button";
import { Sheet } from "../../ui/Sheet";
import { Spinner } from "../../ui/Spinner";
import { Linen } from "../../ui/Surfaces";
import { AccentDot, EditorialTitle, Kicker } from "../../ui/Text";
import { useToast } from "../../ui/Toast";
import { TagEditor } from "../shared/TagEditor";
import { ConfirmSheet } from "../wardrobe/ConfirmSheet";
import {
    addPieceReducer,
    canSave,
    CUTOUT_NOTES,
    INITIAL_ADD_STATE,
    newPieceItem,
    savedImage,
    savedTurns,
    showsCutout,
    shownCutout,
    taggingFailure,
    taggingImage,
    type AddPieceState,
    type Cutout,
    type CutoutImage,
    type CutoutStep,
    type PreparedPhoto,
} from "./addPiece";
import styles from "./AddPieceFlow.module.css";

interface Props {
    readonly open: boolean;
    readonly onClose: () => void;
}

/**
 * Add a piece: photograph it (or pick a photo), cut it out of its
 * background where the browser can, let the tagger read it, fix anything
 * that's off, save. Capture is on the dark ground, where the photo is the
 * subject; review switches to the light one. A port of the iOS AddItemFlow.
 * It owns its sheet and calls onClose when saved or abandoned.
 */
export function AddPieceFlow({ open, onClose }: Props) {
    // A fresh session (state, photo, tags) every time it opens. The sheet
    // stays mounted while closing, so focus returns where it came from.
    const [session, setSession] = useState({ open, key: 0 });
    if (session.open !== open) {
        setSession({ open, key: open ? session.key + 1 : session.key });
    }
    return <AddPieceSession key={session.key} open={open} onClose={onClose} />;
}

function AddPieceSession({ open, onClose }: Props) {
    const { backend, closet, photos, session } = useAccount();
    const toast = useToast();
    const titleId = useId();
    const [state, dispatch] = useReducer(addPieceReducer, INITIAL_ADD_STATE);
    const [confirmingDiscard, setConfirmingDiscard] = useState(false);
    const hasCamera = useSyncExternalStore(subscribeCoarsePointer, isCoarsePointer, () => false);

    /** The photo being read or tagged; replaced by each new pick or retry. */
    const work = useRef<AbortController | null>(null);
    /** The cutout being made ("Skip" stops just this, not the photo). */
    const cutWork = useRef<AbortController | null>(null);
    /** The copy of the photo the cutout is cut from, while the download offer waits. */
    const cutSource = useRef<ImageBitmap | null>(null);
    const saving = useRef(false);
    const [queue, setQueue] = useState<File[]>([]);
    const [studio, setStudio] = useState<CutoutImage | null>(null);
    const [usingStudio, setUsingStudio] = useState(false);
    const [busy, setBusy] = useState(false);
    const active = usingStudio ? studio : null;
    useEffect(
        () => () => {
            if (studio) URL.revokeObjectURL(studio.previewUrl);
        },
        [studio],
    );
    const resetStudio = () => {
        setStudio(null);
        setUsingStudio(false);
        setBusy(false);
    };
    const reshoot = async () => {
        if (!state.photo || !backend.reshoot || busy || saving.current) return;
        const controller = startWork();
        const { signal } = controller;
        setBusy(true);
        try {
            const result = await reshootPhoto(backend, state.photo.original, signal);
            signal.throwIfAborted();
            setStudio({ ...result, previewUrl: URL.createObjectURL(result.png) });
            setUsingStudio(true);
        } catch {
            if (!signal.aborted)
                toast.show("Studio couldn't make a clean version. Your photo is still available.");
        } finally {
            if (!signal.aborted) setBusy(false);
        }
    };
    /** What focus moves to when the stage changes: the top of the new stage. */
    const heading = useRef<HTMLDivElement>(null);
    const shownStage = useRef<string>(state.stage);

    // Closing (or leaving) stops whatever is still reading the photo, and the
    // cutout tool lets go of the GPU unless another piece comes soon.
    useEffect(() => {
        if (!open) return undefined;
        return () => {
            work.current?.abort();
            cutSource.current?.close();
            cutSource.current = null;
            cutoutTool().idle();
        };
    }, [open]);

    const previewUrl = state.photo?.previewUrl;
    useEffect(() => {
        if (!previewUrl) return undefined;
        return () => {
            URL.revokeObjectURL(previewUrl);
        };
    }, [previewUrl]);

    const touchedUpUrl = state.photo?.cutout?.touchedUp.previewUrl;
    const plainUrl = state.photo?.cutout?.plain.previewUrl;
    useEffect(() => {
        if (!touchedUpUrl || !plainUrl) return undefined;
        return () => {
            URL.revokeObjectURL(touchedUpUrl);
            URL.revokeObjectURL(plainUrl);
        };
    }, [touchedUpUrl, plainUrl]);

    // A new stage replaces the button that led to it: focus its heading, so
    // keyboard and screen-reader users land at the top of what's new. The
    // download offer counts as its own stage: its buttons go when it's answered.
    const view = state.cutoutStep?.kind === "offer" ? "offer" : state.stage;
    useEffect(() => {
        if (shownStage.current === view) return;
        const fromSaving = shownStage.current === "saving";
        shownStage.current = view;
        if (view === "saving" || fromSaving) return;
        heading.current?.focus({ preventScroll: view !== "review" });
    }, [view]);

    const startWork = (): AbortController => {
        work.current?.abort();
        const controller = new AbortController();
        work.current = controller;
        return controller;
    };

    const tag = (photo: PreparedPhoto, controller: AbortController) => {
        backend.tag(taggingImage(photo), controller.signal).then(
            (response) => {
                if (!controller.signal.aborted) dispatch({ type: "tagged", tags: response.tags });
            },
            (error: unknown) => {
                if (controller.signal.aborted || isCancellation(error)) return;
                dispatch({ type: "tagFailed", ...taggingFailure(error) });
            },
        );
    };

    const dropCutSource = () => {
        cutSource.current?.close();
        cutSource.current = null;
    };

    const pick = (files: File[]) => {
        const [file, ...remaining] = files;
        setQueue(remaining);
        resetStudio();
        if (!file) return;
        const controller = startWork();
        dispatch({ type: "pick" });
        dropCutSource();
        void prepare(file, controller);
    };

    /** Reads the photo, then cuts it out (asking first if that needs a download) or tags it. */
    const prepare = async (file: File, controller: AbortController) => {
        // Whether this browser can cut out is asked while the photo decodes.
        const support = cutoutTool().check();
        let prepared: Awaited<ReturnType<typeof preparePhoto>>;
        try {
            prepared = await preparePhoto(file, support);
        } catch (error) {
            if (!controller.signal.aborted) {
                dispatch({ type: "prepareFailed", message: photoProblem(error) });
            }
            return;
        }
        const { source, cutouts, ...rest } = prepared;
        if (controller.signal.aborted) {
            source?.close();
            return;
        }
        const photo: PreparedPhoto = {
            ...rest,
            previewUrl: URL.createObjectURL(rest.display),
            cutout: null,
        };
        if (!source || cutouts.kind === "off") {
            source?.close();
            dispatch({ type: "prepared", photo });
            tag(photo, controller);
            return;
        }
        cutSource.current = source;
        if (cutouts.kind === "download") {
            // A download this big is the person's call: the sheet asks.
            dispatch({ type: "prepared", photo, cutout: { kind: "offer", bytes: cutouts.bytes } });
            return;
        }
        dispatch({ type: "prepared", photo, cutout: { kind: "cutting" } });
        await cutOut(photo, controller);
    };

    /** Starts the tool (downloading it the first time), cuts the piece out, then tags it. */
    const cutOut = async (photo: PreparedPhoto, controller: AbortController) => {
        const source = cutSource.current;
        cutSource.current = null;
        const cutting = new AbortController();
        cutWork.current = cutting;
        const stop = () => {
            cutting.abort();
        };
        controller.signal.addEventListener("abort", stop);
        let cutout: Cutout | null = null;
        let note: string | null = null;
        let downloaded = false;
        try {
            if (!source) throw new Error("The photo to cut out is gone.");
            const tool = cutoutTool();
            await tool.start((loaded, total) => {
                dispatch({ type: "cutoutProgress", loaded, total });
            }, cutting.signal);
            downloaded = true;
            dispatch({ type: "cutoutCutting" });
            const result = await tool.cut(source, cutting.signal);
            if (cutting.signal.aborted) return;
            if (result.kind === "cutout") {
                const { touchedUp, plain, forTagging, pieces, runsOffPhoto } = result;
                const withPreview = (image: CutoutPicture): CutoutImage => ({
                    ...image,
                    previewUrl: URL.createObjectURL(image.png),
                });
                cutout = {
                    touchedUp: withPreview(touchedUp),
                    plain: withPreview(plain),
                    forTagging,
                    pieces,
                    runsOffPhoto,
                };
            } else {
                note = CUTOUT_NOTES.unclear;
            }
        } catch (error) {
            // Skipped, retaken or closed: whoever stopped it moves on.
            if (cutting.signal.aborted) return;
            console.warn("The cutout didn't work.", error);
            note = downloaded ? CUTOUT_NOTES.failed : CUTOUT_NOTES.download;
        } finally {
            source?.close();
            controller.signal.removeEventListener("abort", stop);
        }
        dispatch({ type: "cutoutFinished", cutout, note });
        tag({ ...photo, cutout }, controller);
    };

    const acceptCutout = () => {
        const controller = work.current;
        if (state.cutoutStep?.kind !== "offer" || !state.photo || !controller) return;
        dispatch({ type: "cutoutAccepted" });
        void cutOut(state.photo, controller);
    };

    /**
     * "Keep the background" on the offer, or "Skip" while the tool downloads
     * or cuts: the photo goes on as it is. Declining the download (either
     * way) isn't asked again until the next visit.
     */
    const skipCutout = () => {
        const controller = work.current;
        if (state.stage !== "cutting" || !state.photo || !controller) return;
        if (state.cutoutStep?.kind !== "cutting") cutoutTool().declineForNow();
        cutWork.current?.abort();
        dropCutSource();
        dispatch({ type: "cutoutFinished", cutout: null, note: null });
        tag(state.photo, controller);
    };

    const retryTagging = () => {
        if (!state.photo) return;
        const controller = startWork();
        dispatch({ type: "retryTagging" });
        tag(state.photo, controller);
    };

    const fillInMyself = () => {
        work.current?.abort();
        dispatch({ type: "tagManually" });
    };

    const startOver = () => {
        work.current?.abort();
        dropCutSource();
        resetStudio();
        if (queue.length) {
            pick(queue);
            return;
        }
        dispatch({ type: "startOver" });
    };

    const save = async () => {
        dispatch({ type: "saveAttempted" });
        const { photo, draft, aiTags } = state;
        const image = active?.png ?? savedImage(state);
        if (busy) return;
        if (saving.current || !canSave(state) || !photo || !image || !isDraftValid(draft)) return;
        saving.current = true;
        dispatch({ type: "saveStarted" });
        let stored: Blob;
        try {
            // A cutout is stored as a small palette PNG, turned upright; a
            // piece that keeps its photo is stored as it is.
            stored = active
                ? await storedCutout(active.png, 0)
                : showsCutout(state)
                  ? await storedCutout(image, savedTurns(state))
                  : image;
        } catch (error) {
            dispatch({
                type: "saveFailed",
                message: userMessage(error, "save this piece").message,
            });
            saving.current = false;
            return;
        }
        const item = newPieceItem(
            draft,
            { id: crypto.randomUUID(), owner: session.userId, createdAt: Date.now() },
            !!active || showsCutout(state),
        );
        // Shown from memory at once; the grid never waits on a download.
        photos.remember(item.imagePath, photo.original);
        photos.remember(item.cutoutPath, stored);
        try {
            const saved = await closet.add(item, aiTags, photo.original, stored);
            toast.show(`Added ${saved.name}`);
            if (queue.length) pick(queue);
            else onClose();
        } catch (error) {
            photos.forget(item.imagePath);
            photos.forget(item.cutoutPath);
            dispatch({
                type: "saveFailed",
                message: userMessage(error, "save this piece").message,
            });
        } finally {
            saving.current = false;
        }
    };

    const requestClose = () => {
        if (state.stage === "saving") return;
        if (state.stage === "review") {
            setConfirmingDiscard(true);
            return;
        }
        onClose();
    };

    const dark =
        state.stage === "choosing" || state.stage === "preparing" || state.stage === "cutting";

    return (
        <>
            <ConfirmSheet
                open={open && confirmingDiscard}
                title={{ lead: "Discard this ", emphasis: "piece", trail: "?" }}
                message="The photo and its details won't be saved."
                confirmLabel="Discard"
                cancelLabel="Keep editing"
                onConfirm={() => {
                    setConfirmingDiscard(false);
                    onClose();
                }}
                onCancel={() => {
                    setConfirmingDiscard(false);
                }}
            />
            <Sheet
                open={open}
                onClose={requestClose}
                labelledBy={titleId}
                dark={dark}
                full
                dismissible={state.stage !== "saving"}
            >
                {state.stage === "choosing" ? (
                    <Choosing
                        titleId={titleId}
                        heading={heading}
                        next={queue.length ? startOver : null}
                        problem={state.problem}
                        hasCamera={hasCamera}
                        onPick={(files) => {
                            pick([...files, ...queue]);
                        }}
                    />
                ) : null}
                {state.stage === "preparing" ? (
                    <div className={styles.preparing} ref={heading} tabIndex={-1}>
                        <Spinner />
                        <h2 id={titleId} className={styles.reason}>
                            Getting your photo ready…
                        </h2>
                    </div>
                ) : null}
                {state.stage === "cutting" && state.photo && state.cutoutStep ? (
                    <Cutting
                        step={state.cutoutStep}
                        photo={state.photo}
                        titleId={titleId}
                        heading={heading}
                        onAccept={acceptCutout}
                        onSkip={skipCutout}
                    />
                ) : null}
                {state.stage === "review" || state.stage === "saving" ? (
                    <Review
                        remaining={queue.length}
                        active={active}
                        studioReady={!!studio}
                        busy={busy}
                        onStudio={
                            backend.reshoot
                                ? () => {
                                      if (studio) setUsingStudio(!usingStudio);
                                      else void reshoot();
                                  }
                                : null
                        }
                        state={state}
                        titleId={titleId}
                        heading={heading}
                        onEdit={(draft) => {
                            dispatch({ type: "edit", draft });
                        }}
                        onKeepBackground={(keep) => {
                            dispatch({ type: "keepBackground", keep });
                        }}
                        onKeepOriginalLook={(keep) => {
                            dispatch({ type: "keepOriginalLook", keep });
                        }}
                        onTurn={() => {
                            dispatch({ type: "turn" });
                        }}
                        onRetake={startOver}
                        onFillIn={fillInMyself}
                        onRetry={() => {
                            if (!busy) retryTagging();
                        }}
                        onSave={() => {
                            void save();
                        }}
                    />
                ) : null}
            </Sheet>
        </>
    );
}

// MARK: Choosing

function Choosing({
    next,
    titleId,
    heading,
    problem,
    hasCamera,
    onPick,
}: {
    readonly titleId: string;
    readonly heading: RefObject<HTMLDivElement | null>;
    readonly next: (() => void) | null;
    readonly problem: string | null;
    readonly hasCamera: boolean;
    readonly onPick: (files: File[]) => void;
}) {
    const camera = useRef<HTMLInputElement>(null);
    const library = useRef<HTMLInputElement>(null);
    const [dragging, setDragging] = useState(false);

    const onDragOver = (event: DragEvent) => {
        if (!event.dataTransfer.types.includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setDragging(true);
    };

    return (
        <div
            className={styles.choosing}
            onDragOver={onDragOver}
            onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    setDragging(false);
                }
            }}
            onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                onPick(Array.from(event.dataTransfer.files));
            }}
        >
            <div className={styles.intro} ref={heading} tabIndex={-1}>
                <Kicker style={{ color: "rgb(251 249 245 / 0.6)" }}>New piece</Kicker>
                <EditorialTitle
                    id={titleId}
                    as="h2"
                    lead="Lay it "
                    emphasis="flat"
                    trail="."
                    size={44}
                    color="var(--paper)"
                />
                <p className={styles.lede}>
                    Flat on the floor or on a hanger against a plain wall. Whole piece in frame,
                    good light, no other clothes in the shot.
                </p>
            </div>

            <div
                className={styles.stageArea}
                style={{ "--stage-ratio": STAGE_ASPECT_RATIO } as CSSProperties}
                aria-hidden
            >
                <div className={`${styles.stage} ${dragging ? styles.dragging : ""}`}>
                    <HangerIcon className={styles.hanger} />
                    {hasCamera ? null : (
                        <span className={styles.dropHint}>Or drop a photo here</span>
                    )}
                </div>
            </div>

            {problem ? (
                <p className={styles.problem} role="alert">
                    <AccentDot />
                    <span>{problem}</span>
                </p>
            ) : null}

            <div className={styles.actions}>
                {next ? (
                    <Button variant="light" block onClick={next}>
                        Continue with next photo
                    </Button>
                ) : null}
                {hasCamera ? (
                    <Button
                        variant="light"
                        block
                        icon={Camera}
                        onClick={() => {
                            camera.current?.click();
                        }}
                    >
                        Take a photo
                    </Button>
                ) : null}
                <Button
                    variant={hasCamera ? "outlineDark" : "light"}
                    block
                    icon={Images}
                    onClick={() => {
                        library.current?.click();
                    }}
                >
                    Choose one or more photos
                </Button>
            </div>

            <PhotoInput ref={camera} capture onPick={onPick} />
            <PhotoInput ref={library} onPick={onPick} />
        </div>
    );
}

function PhotoInput({
    ref,
    capture = false,
    onPick,
}: {
    readonly ref: RefObject<HTMLInputElement | null>;
    readonly capture?: boolean;
    readonly onPick: (files: File[]) => void;
}) {
    return (
        <input
            ref={ref}
            type="file"
            accept="image/*"
            multiple={!capture}
            capture={capture ? "environment" : undefined}
            hidden
            tabIndex={-1}
            onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                // Picking the same photo again still counts as a pick.
                event.currentTarget.value = "";
                if (files.length) onPick(files);
            }}
        />
    );
}

/** The app's hanger glyph (SF Symbols' "hanger"), drawn ultra-light. */
function HangerIcon({ className }: { readonly className?: string }) {
    return (
        <svg
            className={className}
            viewBox="0 0 64 40"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
        >
            <path d="M27 8.5a5 5 0 1 1 7.1 4.6c-1.3.6-2.1 1.6-2.1 3V18" />
            <path d="M32 18 5.6 34.2c-1.3.8-.7 2.8.8 2.8h51.2c1.5 0 2.1-2 .8-2.8L32 18Z" />
        </svg>
    );
}

// MARK: Review

function Review({
    remaining,
    active,
    studioReady,
    busy,
    onStudio,
    state,
    titleId,
    heading,
    onEdit,
    onKeepBackground,
    onKeepOriginalLook,
    onTurn,
    onRetake,
    onFillIn,
    onRetry,
    onSave,
}: {
    readonly remaining: number;
    readonly active: CutoutImage | null;
    readonly studioReady: boolean;
    readonly busy: boolean;
    readonly onStudio: (() => void) | null;
    readonly state: AddPieceState;
    readonly titleId: string;
    readonly heading: RefObject<HTMLDivElement | null>;
    readonly onEdit: (draft: ItemDraft) => void;
    readonly onKeepBackground: (keep: boolean) => void;
    readonly onKeepOriginalLook: (keep: boolean) => void;
    readonly onTurn: () => void;
    readonly onRetake: () => void;
    readonly onFillIn: () => void;
    readonly onRetry: () => void;
    readonly onSave: () => void;
}) {
    const isSaving = state.stage === "saving";
    const tagging = state.tagging;
    const photo = state.photo;
    const cutout = useTurnedCutout(active ?? shownCutout(state), active ? 0 : state.quarterTurns);

    return (
        <div className={styles.review}>
            <div className={styles.reviewHeader} ref={heading} tabIndex={-1}>
                <Kicker as="h2">
                    <span id={titleId}>
                        {remaining ? String(remaining) + " more after this" : "New piece"}
                    </span>
                </Kicker>
                <Button variant="quiet" icon={Undo2} disabled={isSaving} onClick={onRetake}>
                    {remaining ? "Skip" : "Retake"}
                </Button>
            </div>

            {photo ? (
                <div className={styles.photoBlock}>
                    <Linen className={styles.photoStage}>
                        <div className={styles.photoFrame}>
                            {cutout ? (
                                <img
                                    className={styles.cutout}
                                    src={cutout.previewUrl}
                                    width={cutout.width}
                                    height={cutout.height}
                                    alt="The new piece, cut out of your photo"
                                    draggable={false}
                                />
                            ) : (
                                <img
                                    className={styles.photo}
                                    src={photo.previewUrl}
                                    width={photo.width}
                                    height={photo.height}
                                    alt="Your photo of the new piece"
                                    draggable={false}
                                />
                            )}
                        </div>
                    </Linen>
                    {onStudio && tagging.kind !== "running" ? (
                        <div>
                            <Button
                                block
                                variant="outline"
                                disabled={busy || isSaving}
                                onClick={onStudio}
                            >
                                {busy
                                    ? "Creating studio photo…"
                                    : studioReady
                                      ? active
                                          ? "Compare with original"
                                          : "Use AI studio photo"
                                      : "AI studio reshoot"}
                            </Button>
                            <p className={styles.hint} role="status">
                                {studioReady
                                    ? "Check the logo, color and shape before saving."
                                    : "Sends a small copy of your photo to Cloudflare AI. Your original stays saved."}
                            </p>
                        </div>
                    ) : null}
                    {photo.cutout && !active ? (
                        <div className={styles.cutoutToggles}>
                            {state.keepsBackground ? null : (
                                <Button
                                    variant="quiet"
                                    className={styles.toggle}
                                    disabled={isSaving}
                                    aria-pressed={state.keepsOriginalLook}
                                    onClick={() => {
                                        onKeepOriginalLook(!state.keepsOriginalLook);
                                    }}
                                >
                                    Original look
                                </Button>
                            )}
                            {state.keepsBackground ? null : (
                                <Button
                                    variant="quiet"
                                    icon={RotateCw}
                                    disabled={isSaving}
                                    onClick={onTurn}
                                >
                                    Rotate
                                </Button>
                            )}
                            <Button
                                variant="quiet"
                                className={styles.toggle}
                                disabled={isSaving}
                                aria-pressed={state.keepsBackground}
                                onClick={() => {
                                    onKeepBackground(!state.keepsBackground);
                                }}
                            >
                                Keep the background
                            </Button>
                        </div>
                    ) : null}
                    {!active && !photo.cutout && state.cutoutNote ? (
                        <p className={styles.hint}>{state.cutoutNote}</p>
                    ) : null}
                    {!active && cutout && photo.cutout?.runsOffPhoto ? (
                        <p className={styles.notice}>
                            <AccentDot />
                            <span>
                                Part of this piece is cut off at the photo&rsquo;s edge. For the
                                cleanest look, retake it with a little room around it.
                            </span>
                        </p>
                    ) : null}
                </div>
            ) : null}

            <div className={styles.tagging} aria-live="polite">
                {tagging.kind === "running" ? (
                    <div className={styles.reading}>
                        <Spinner />
                        <p className={styles.reason}>Reading the details…</p>
                        <Button variant="quiet" onClick={onFillIn}>
                            Fill in myself
                        </Button>
                    </div>
                ) : null}
                {tagging.kind === "done" ? (
                    <p className={styles.hint}>
                        Filled in from the photo. Fix anything that&rsquo;s off, then save.
                    </p>
                ) : null}
                {tagging.kind === "failed" ? (
                    <div className={styles.failed}>
                        <p className={styles.notice}>
                            <AccentDot />
                            <span>{tagging.message}</span>
                        </p>
                        {tagging.canRetry ? (
                            <Button
                                variant="quiet"
                                className={styles.retry}
                                disabled={isSaving}
                                onClick={onRetry}
                            >
                                Try tagging again
                            </Button>
                        ) : null}
                    </div>
                ) : null}
            </div>

            {tagging.kind !== "running" ? (
                <div className={styles.editor}>
                    <TagEditor
                        draft={state.draft}
                        onChange={onEdit}
                        showsIssues={state.triedToSave}
                        disabled={isSaving}
                    />
                </div>
            ) : null}

            {state.problem ? (
                <p className={styles.notice} role="alert">
                    <AccentDot />
                    <span>{state.problem}</span>
                </p>
            ) : null}

            <Button
                block
                disabled={busy || tagging.kind === "running"}
                aria-disabled={isSaving || undefined}
                className={isSaving ? styles.busy : undefined}
                onClick={onSave}
            >
                {isSaving ? (
                    <>
                        <Spinner />
                        Saving…
                    </>
                ) : remaining ? (
                    "Save and continue"
                ) : (
                    "Save to wardrobe"
                )}
            </Button>
        </div>
    );
}

// MARK: Cutting

/**
 * The shown cutout turned by the review's quarter turns. Each turned copy is
 * made once and kept until the review closes; until it's ready, the unturned
 * one shows.
 */
function useTurnedCutout(image: CutoutImage | null, quarterTurns: number): CutoutImage | null {
    const [turned, setTurned] = useState<ReadonlyMap<string, CutoutImage>>(() => new Map());
    const made = useRef<string[]>([]);
    const key = image && quarterTurns !== 0 ? `${image.previewUrl}#${String(quarterTurns)}` : null;
    const ready = key ? turned.get(key) : undefined;

    useEffect(() => {
        if (!image || !key || ready) return undefined;
        let current = true;
        turnedPng(image.png, quarterTurns).then(
            (result) => {
                if (!current) return;
                const previewUrl = URL.createObjectURL(result.png);
                made.current.push(previewUrl);
                setTurned((map) => new Map(map).set(key, { ...result, previewUrl }));
            },
            () => {
                // The unturned picture stays on screen; saving turns it again.
            },
        );
        return () => {
            current = false;
        };
    }, [image, key, quarterTurns, ready]);

    useEffect(() => {
        const urls = made.current;
        return () => {
            for (const url of urls) URL.revokeObjectURL(url);
        };
    }, []);

    return ready ?? image;
}

function Cutting({
    step,
    photo,
    titleId,
    heading,
    onAccept,
    onSkip,
}: {
    readonly step: CutoutStep;
    readonly photo: PreparedPhoto;
    readonly titleId: string;
    readonly heading: RefObject<HTMLDivElement | null>;
    readonly onAccept: () => void;
    readonly onSkip: () => void;
}) {
    // Once the last byte is in, starting the model is part of cutting it out.
    const downloading = step.kind === "downloading" && step.loaded < step.total;
    return (
        <div className={styles.cutting}>
            <div className={styles.cuttingPhoto}>
                <img
                    className={`${styles.cuttingImage} ${step.kind === "offer" ? "" : styles.working}`}
                    src={photo.previewUrl}
                    width={photo.width}
                    height={photo.height}
                    alt=""
                    draggable={false}
                />
            </div>
            {step.kind === "offer" ? (
                <div className={styles.offer} ref={heading} tabIndex={-1}>
                    <EditorialTitle
                        id={titleId}
                        as="h2"
                        lead="Lift it off the "
                        emphasis="background"
                        trail="?"
                        size={32}
                        color="var(--paper)"
                    />
                    <p className={styles.lede}>
                        Guapo can cut the piece out right here, on this device. The cutout tool is a
                        one-time {megabytes(step.bytes)} MB download, so Wi-Fi is best.
                    </p>
                    <div className={styles.actions}>
                        <Button variant="light" block onClick={onAccept}>
                            Download · {megabytes(step.bytes)} MB
                        </Button>
                        <Button variant="outlineDark" block onClick={onSkip}>
                            Keep the background
                        </Button>
                    </div>
                </div>
            ) : (
                <div className={styles.progress} ref={heading} tabIndex={-1}>
                    <h2 id={titleId} className={styles.reason}>
                        {downloading ? "Getting the cutout tool…" : "Cutting it out…"}
                    </h2>
                    {downloading ? (
                        <>
                            <div
                                className={styles.bar}
                                role="progressbar"
                                aria-label="Download"
                                aria-valuemin={0}
                                aria-valuemax={step.total}
                                aria-valuenow={step.loaded}
                                aria-valuetext={`${megabytes(step.loaded)} of ${megabytes(step.total)} MB`}
                            >
                                <div
                                    className={styles.barFill}
                                    style={{
                                        transform: `scaleX(${step.total > 0 ? step.loaded / step.total : 0})`,
                                    }}
                                />
                            </div>
                            <p className={styles.meta}>
                                {megabytes(step.loaded)} of {megabytes(step.total)} MB · just this
                                once
                            </p>
                        </>
                    ) : (
                        <Spinner />
                    )}
                    <Button variant="quiet" className={styles.skip} onClick={onSkip}>
                        Skip
                    </Button>
                </div>
            )}
        </div>
    );
}

/** Decimal megabytes, as phones count them. */
function megabytes(bytes: number): number {
    return Math.round(bytes / 1_000_000);
}

// MARK: Photo

/**
 * One decode, three re-encodes (what's stored, what's shown, what the tagger
 * reads) and, where cutouts can run, a ≤ 2048 px copy to cut the piece from.
 */
async function preparePhoto(
    file: Blob,
    support: Promise<CutoutSupport>,
): Promise<
    Omit<PreparedPhoto, "previewUrl" | "cutout"> & {
        readonly source: ImageBitmap | null;
        readonly cutouts: CutoutSupport;
    }
> {
    const image = await decodePhoto(file);
    try {
        const original = await encodeJpeg(image, ORIGINAL);
        const display = await encodeJpeg(image, DISPLAY);
        const forTagging = await encodeJpeg(image, FOR_TAGGING);
        const cutouts = await support;
        const source =
            cutouts.kind === "off" ? null : await scaledBitmap(image, CUTOUT_SOURCE_MAX_SIDE);
        return {
            original,
            display,
            forTagging,
            width: image.width,
            height: image.height,
            source,
            cutouts,
        };
    } finally {
        image.close();
    }
}

function photoProblem(error: unknown): string {
    return error instanceof PhotoError
        ? error.message
        : userMessage(error, "read that photo").message;
}

function subscribeCoarsePointer(onChange: () => void) {
    const query = window.matchMedia("(pointer: coarse)");
    query.addEventListener("change", onChange);
    return () => {
        query.removeEventListener("change", onChange);
    };
}

/** A touch screen: offer the camera. A desktop's file picker would open twice over. */
function isCoarsePointer(): boolean {
    return window.matchMedia("(pointer: coarse)").matches;
}
