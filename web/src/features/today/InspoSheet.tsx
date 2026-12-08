import { useEffect, useId, useRef, useState } from "react";
import { Images } from "lucide-react";
import { LocalStylist, looksFromStyleResponse, makeStyleRequest } from "../../core";
import type { MissingPiece, StyledLook } from "../../core";
import { useAccount } from "../../app/AccountContext";
import { capitalizedFirst, INSPO_INTRO, readAsLine } from "../../app/copy";
import { useNavigation } from "../../app/navigation";
import { isCancellation } from "../../data/errors";
import { useStore } from "../../data/store";
import { Button } from "../../ui/Button";
import { Sheet } from "../../ui/Sheet";
import { Spinner } from "../../ui/Spinner";
import { Linen } from "../../ui/Surfaces";
import { AccentDot, EditorialTitle, Kicker, Lede, NameTitle } from "../../ui/Text";
import { PhotoPickerButton } from "../fit/PhotoPicker";
import { prepareStylistPhoto, usePreviewUrl, type StylistPhoto } from "../fit/stylistPhoto";
import { stylistProblem, type StylistProblem } from "../fit/stylistProblem";
import { FlatLay } from "../shared/FlatLay";
import styles from "./InspoSheet.module.css";

interface Match {
    readonly look: StyledLook | null;
    readonly missing: readonly MissingPiece[];
    readonly readAs: string | null;
}

type Stage =
    | { readonly kind: "choosing" }
    | { readonly kind: "matching" }
    | { readonly kind: "matched"; readonly match: Match }
    | { readonly kind: "failed"; readonly problem: StylistProblem; readonly closet: boolean };

/** What a screen reader hears as focus lands on a new step. */
function stageLabel(stage: Stage): string {
    switch (stage.kind) {
        case "choosing":
            return "Choose a photo";
        case "matching":
            return "Looking through your closet";
        case "matched":
            return stage.match.look ? `Closest look: ${stage.match.look.name}` : "No close match";
        case "failed":
            return "The match stopped";
    }
}

const CLOSET_TOO_SMALL =
    "Your closet needs a top and bottoms (or a dress) that aren't in the wash.";

/**
 * "Match this photo": the closest look your closet can make to an outfit
 * you saw, and what it's missing. The photo goes to the stylist with the
 * request, re-encoded with no EXIF or location, and isn't kept. A port of
 * the iOS InspoSheet and InspoModel.
 */
export function InspoSheet({
    open,
    onClose,
}: {
    readonly open: boolean;
    readonly onClose: () => void;
}) {
    const titleId = useId();
    return (
        <Sheet open={open} onClose={onClose} labelledBy={titleId}>
            <InspoFlow titleId={titleId} onClose={onClose} />
        </Sheet>
    );
}

function InspoFlow({
    titleId,
    onClose,
}: {
    readonly titleId: string;
    readonly onClose: () => void;
}) {
    const { backend, closet, profile, today } = useAccount();
    useStore(closet);
    const navigation = useNavigation();
    const [stage, setStage] = useState<Stage>({ kind: "choosing" });
    const [photo, setPhoto] = useState<StylistPhoto | null>(null);
    const [previewUrl, showPreview] = usePreviewUrl();
    const work = useRef<AbortController | null>(null);
    const stageRef = useRef<HTMLElement>(null);
    const shownStage = useRef(stage.kind);

    // The match in flight stops when the sheet closes.
    useEffect(
        () => () => {
            work.current?.abort();
        },
        [],
    );

    // A new step takes focus, so the keyboard and screen readers follow along.
    useEffect(() => {
        if (shownStage.current === stage.kind) return;
        shownStage.current = stage.kind;
        document.getElementById(titleId)?.scrollIntoView({ block: "nearest" });
        stageRef.current?.focus({ preventScroll: true });
    }, [stage.kind, titleId]);

    function begin(): AbortController {
        work.current?.abort();
        const controller = new AbortController();
        work.current = controller;
        return controller;
    }

    const fail = (error: unknown, controller: AbortController) => {
        if (controller.signal.aborted || isCancellation(error)) return;
        console.warn("Inspo match failed:", error);
        setStage({
            kind: "failed",
            problem: stylistProblem(error, "match that photo"),
            closet: false,
        });
    };

    async function choose(file: File) {
        const controller = begin();
        setPhoto(null);
        showPreview(null);
        setStage({ kind: "matching" });
        try {
            const prepared = await prepareStylistPhoto(file);
            if (controller.signal.aborted) return;
            setPhoto(prepared);
            showPreview(prepared.blob);
            await match(prepared, controller);
        } catch (error) {
            fail(error, controller);
        }
    }

    async function match(prepared: StylistPhoto, controller: AbortController) {
        // Today's occasion and weather still apply; Rediscover and a pinned piece don't.
        const pool = today.pool({ ...today.context(), rediscover: false, pinned: null });
        if (!pool.canMakeLook) {
            setStage({
                kind: "failed",
                problem: { message: CLOSET_TOO_SMALL, next: "later" },
                closet: true,
            });
            return;
        }
        const request = makeStyleRequest({
            mode: "inspo",
            count: 1,
            pool,
            profile: profile.profile,
            image: prepared.jpeg,
        });
        const response = await backend.style(request, controller.signal);
        if (controller.signal.aborted) return;
        const look = looksFromStyleResponse(request, response, new LocalStylist(pool))[0];
        setStage({
            kind: "matched",
            match: {
                look: look ?? null,
                missing: response.missing,
                readAs: response.readAs ? readAsLine(response.readAs) : null,
            },
        });
    }

    const retry = () => {
        if (!photo) return;
        const controller = begin();
        setStage({ kind: "matching" });
        match(photo, controller).catch((error: unknown) => {
            fail(error, controller);
        });
    };

    const pick = (file: File) => {
        void choose(file);
    };

    // The picked photo, or linen of the same size while it opens, so nothing jumps.
    const thumbnail = (size: string | undefined) => {
        const className = [styles.photo, size].filter(Boolean).join(" ");
        return previewUrl ? (
            <img src={previewUrl} alt="Your inspo photo" className={className} />
        ) : (
            <Linen className={className} style={{ borderRadius: "var(--radius-card)" }} />
        );
    };

    const content = (() => {
        switch (stage.kind) {
            case "choosing":
                return (
                    <>
                        <Lede>{INSPO_INTRO}</Lede>
                        <PhotoPickerButton icon={Images} onPick={pick}>
                            Choose a photo
                        </PhotoPickerButton>
                    </>
                );
            case "matching":
                return (
                    <>
                        {thumbnail(styles.tall)}
                        <div className={styles.progress} role="status">
                            <Spinner />
                            <p className={styles.reason}>Looking through your closet…</p>
                        </div>
                    </>
                );
            case "matched": {
                const { look, missing, readAs } = stage.match;
                return (
                    <>
                        {look ? (
                            <>
                                <div className={styles.lookHead}>
                                    {thumbnail(styles.side)}
                                    <div className={styles.lookText}>
                                        <NameTitle name={look.name} size={26} as="h3" />
                                        <p className={styles.lookReason}>{look.reason}</p>
                                    </div>
                                </div>
                                <FlatLay pieces={today.pieces(look.look)} label={look.name} />
                            </>
                        ) : (
                            <>
                                {thumbnail(styles.tall)}
                                <p className={styles.reason}>
                                    Nothing in your closet comes close to this one yet.
                                </p>
                            </>
                        )}
                        {readAs ? <p className={styles.small}>{readAs}</p> : null}
                        {missing.length > 0 ? <Missing missing={missing} /> : null}
                        <div className={styles.actions}>
                            {look ? (
                                <Button
                                    block
                                    onClick={() => {
                                        today.adopt(look);
                                        onClose();
                                    }}
                                >
                                    Wear this today
                                </Button>
                            ) : null}
                            <PhotoPickerButton
                                variant={look ? "outline" : "primary"}
                                icon={Images}
                                onPick={pick}
                            >
                                Try another photo
                            </PhotoPickerButton>
                        </div>
                    </>
                );
            }
            case "failed":
                return (
                    <>
                        {previewUrl ? thumbnail(styles.short) : null}
                        <p className={styles.problem} role="alert">
                            {stage.problem.message}
                        </p>
                        <div className={styles.actions}>
                            {stage.closet ? (
                                <Button
                                    block
                                    onClick={() => {
                                        onClose();
                                        navigation.go("wardrobe");
                                    }}
                                >
                                    Open your wardrobe
                                </Button>
                            ) : stage.problem.next === "later" ? (
                                <Button block onClick={onClose}>
                                    Done
                                </Button>
                            ) : stage.problem.next === "retry" && photo ? (
                                <>
                                    <Button block onClick={retry}>
                                        Try again
                                    </Button>
                                    <PhotoPickerButton
                                        variant="outline"
                                        icon={Images}
                                        onPick={pick}
                                    >
                                        Try another photo
                                    </PhotoPickerButton>
                                </>
                            ) : (
                                <PhotoPickerButton icon={Images} onPick={pick}>
                                    Try another photo
                                </PhotoPickerButton>
                            )}
                        </div>
                    </>
                );
        }
    })();

    return (
        <div className={styles.content}>
            <header className={styles.header}>
                <Kicker>Inspo</Kicker>
                <EditorialTitle
                    id={titleId}
                    as="h2"
                    lead="Find it in your "
                    emphasis="closet"
                    size={32}
                />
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

function Missing({ missing }: { readonly missing: readonly MissingPiece[] }) {
    const id = useId();
    return (
        <section className={styles.missing} aria-labelledby={id}>
            <Kicker as="h3">
                <span id={id}>What it&apos;s missing</span>
            </Kicker>
            <ul className={styles.missingList}>
                {missing.map((entry, index) => (
                    <li key={`${index}:${entry.description}`}>
                        <AccentDot />
                        <span>{capitalizedFirst(entry.description)}</span>
                    </li>
                ))}
            </ul>
        </section>
    );
}
