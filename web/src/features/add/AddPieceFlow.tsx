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
import { Camera, Images, Undo2 } from "lucide-react";
import { isDraftValid, STAGE_ASPECT_RATIO } from "../../core";
import type { ItemDraft } from "../../core";
import { useAccount } from "../../app/AccountContext";
import { isCancellation, userMessage } from "../../data/errors";
import {
    decodePhoto,
    DISPLAY,
    encodeJpeg,
    FOR_TAGGING,
    ORIGINAL,
    PhotoError,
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
    INITIAL_ADD_STATE,
    newPieceItem,
    taggingFailure,
    type AddPieceState,
    type PreparedPhoto,
} from "./addPiece";
import styles from "./AddPieceFlow.module.css";

interface Props {
    readonly open: boolean;
    readonly onClose: () => void;
}

/**
 * Add a piece: photograph it (or pick a photo), let the tagger read it, fix
 * anything that's off, save. Capture is on the dark ground, where the photo
 * is the subject; review switches to the light one. A port of the iOS
 * AddItemFlow. It owns its sheet and calls onClose when saved or abandoned.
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
    const saving = useRef(false);
    /** What focus moves to when the stage changes: the top of the new stage. */
    const heading = useRef<HTMLDivElement>(null);
    const shownStage = useRef(state.stage);

    // Closing (or leaving) stops whatever is still reading the photo.
    useEffect(() => {
        if (!open) return undefined;
        return () => {
            work.current?.abort();
        };
    }, [open]);

    const previewUrl = state.photo?.previewUrl;
    useEffect(() => {
        if (!previewUrl) return undefined;
        return () => {
            URL.revokeObjectURL(previewUrl);
        };
    }, [previewUrl]);

    // A new stage replaces the button that led to it: focus its heading, so
    // keyboard and screen-reader users land at the top of what's new.
    useEffect(() => {
        if (shownStage.current === state.stage) return;
        const fromSaving = shownStage.current === "saving";
        shownStage.current = state.stage;
        if (state.stage === "saving" || fromSaving) return;
        heading.current?.focus({ preventScroll: state.stage !== "review" });
    }, [state.stage]);

    const startWork = (): AbortController => {
        work.current?.abort();
        const controller = new AbortController();
        work.current = controller;
        return controller;
    };

    const tag = (photo: PreparedPhoto, controller: AbortController) => {
        backend.tag(photo.forTagging, controller.signal).then(
            (response) => {
                if (!controller.signal.aborted) dispatch({ type: "tagged", tags: response.tags });
            },
            (error: unknown) => {
                if (controller.signal.aborted || isCancellation(error)) return;
                dispatch({ type: "tagFailed", ...taggingFailure(error) });
            },
        );
    };

    const pick = (file: File | undefined) => {
        if (!file) return;
        const controller = startWork();
        dispatch({ type: "pick" });
        preparePhoto(file).then(
            (prepared) => {
                if (controller.signal.aborted) return;
                const photo = { ...prepared, previewUrl: URL.createObjectURL(prepared.display) };
                dispatch({ type: "prepared", photo });
                tag(photo, controller);
            },
            (error: unknown) => {
                if (!controller.signal.aborted) {
                    dispatch({ type: "prepareFailed", message: photoProblem(error) });
                }
            },
        );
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
        dispatch({ type: "startOver" });
    };

    const save = async () => {
        dispatch({ type: "saveAttempted" });
        const { photo, draft, aiTags } = state;
        if (saving.current || !canSave(state) || !photo || !isDraftValid(draft)) return;
        saving.current = true;
        dispatch({ type: "saveStarted" });
        const item = newPieceItem(draft, {
            id: crypto.randomUUID(),
            owner: session.userId,
            createdAt: Date.now(),
        });
        // Shown from memory at once; the grid never waits on a download.
        photos.remember(item.imagePath, photo.original);
        photos.remember(item.cutoutPath, photo.display);
        try {
            const saved = await closet.add(item, aiTags, photo.original, photo.display);
            toast.show(`Added ${saved.name}`);
            onClose();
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

    const dark = state.stage === "choosing" || state.stage === "preparing";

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
                        problem={state.problem}
                        hasCamera={hasCamera}
                        onPick={pick}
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
                {state.stage === "review" || state.stage === "saving" ? (
                    <Review
                        state={state}
                        titleId={titleId}
                        heading={heading}
                        onEdit={(draft) => {
                            dispatch({ type: "edit", draft });
                        }}
                        onRetake={startOver}
                        onFillIn={fillInMyself}
                        onRetry={retryTagging}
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
    titleId,
    heading,
    problem,
    hasCamera,
    onPick,
}: {
    readonly titleId: string;
    readonly heading: RefObject<HTMLDivElement | null>;
    readonly problem: string | null;
    readonly hasCamera: boolean;
    readonly onPick: (file: File | undefined) => void;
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
                onPick(event.dataTransfer.files[0]);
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
                    {hasCamera ? "Choose from library" : "Choose a photo"}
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
    readonly onPick: (file: File | undefined) => void;
}) {
    return (
        <input
            ref={ref}
            type="file"
            accept="image/*"
            capture={capture ? "environment" : undefined}
            hidden
            tabIndex={-1}
            onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                // Picking the same photo again still counts as a pick.
                event.currentTarget.value = "";
                onPick(file);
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
    state,
    titleId,
    heading,
    onEdit,
    onRetake,
    onFillIn,
    onRetry,
    onSave,
}: {
    readonly state: AddPieceState;
    readonly titleId: string;
    readonly heading: RefObject<HTMLDivElement | null>;
    readonly onEdit: (draft: ItemDraft) => void;
    readonly onRetake: () => void;
    readonly onFillIn: () => void;
    readonly onRetry: () => void;
    readonly onSave: () => void;
}) {
    const isSaving = state.stage === "saving";
    const tagging = state.tagging;
    const photo = state.photo;

    return (
        <div className={styles.review}>
            <div className={styles.reviewHeader} ref={heading} tabIndex={-1}>
                <Kicker as="h2">
                    <span id={titleId}>New piece</span>
                </Kicker>
                <Button variant="quiet" icon={Undo2} disabled={isSaving} onClick={onRetake}>
                    Retake
                </Button>
            </div>

            {photo ? (
                <Linen className={styles.photoStage}>
                    <div className={styles.photoFrame}>
                        <img
                            className={styles.photo}
                            src={photo.previewUrl}
                            width={photo.width}
                            height={photo.height}
                            alt="Your photo of the new piece"
                            draggable={false}
                        />
                    </div>
                </Linen>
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
                disabled={tagging.kind === "running"}
                aria-disabled={isSaving || undefined}
                className={isSaving ? styles.busy : undefined}
                onClick={onSave}
            >
                {isSaving ? (
                    <>
                        <Spinner />
                        Saving…
                    </>
                ) : (
                    "Save to wardrobe"
                )}
            </Button>
        </div>
    );
}

// MARK: Photo

/** One decode, three re-encodes: what's stored, what's shown, what the tagger reads. */
async function preparePhoto(file: Blob): Promise<Omit<PreparedPhoto, "previewUrl">> {
    const image = await decodePhoto(file);
    try {
        const original = await encodeJpeg(image, ORIGINAL);
        const display = await encodeJpeg(image, DISPLAY);
        const forTagging = await encodeJpeg(image, FOR_TAGGING);
        return { original, display, forTagging, width: image.width, height: image.height };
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
