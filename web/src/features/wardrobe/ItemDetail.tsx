import {
    useEffect,
    useId,
    useRef,
    useState,
    useSyncExternalStore,
    type CSSProperties,
    type FocusEvent,
} from "react";
import { reshootPhoto } from "../../data/studio";
import { storedCutout } from "../../data/photos";
import { ChevronLeft, Sparkles } from "lucide-react";
import {
    colorHexString,
    colorLabel,
    colorLuminance,
    isAvailable,
    isStale,
    ITEM_STATUSES,
    placeholderAspectRatio,
    statusLabel,
    todayIn,
} from "../../core";
import type { Item, ItemStatus } from "../../core";
import { useAccount } from "../../app/AccountContext";
import { cardSubtitle } from "../../app/copy";
import { useNavigation } from "../../app/navigation";
import { userMessage } from "../../data/errors";
import { useStore } from "../../data/store";
import { Button } from "../../ui/Button";
import { Chip, ColorSwatch, StageTag } from "../../ui/Chip";
import { Spinner } from "../../ui/Spinner";
import { Card, Linen } from "../../ui/Surfaces";
import { Kicker, Lede, NameTitle } from "../../ui/Text";
import { useToast } from "../../ui/Toast";
import { GarmentImage } from "../shared/GarmentImage";
import { useAutoGrow } from "../shared/TagEditor";
import { ConfirmSheet } from "./ConfirmSheet";
import { EditItemSheet } from "./EditItemSheet";
import { colorsText, itemFacts, itemKicker, statusNote, wearLine, withFitNotes } from "./wardrobe";
import styles from "./ItemDetail.module.css";

/**
 * One piece: its photo, its facts, how it fits you, and what to do with it.
 * A port of the iOS ItemDetailView, as a page over the Wardrobe grid.
 */
export function ItemDetail({
    itemId,
    onBack,
}: {
    readonly itemId: string;
    readonly onBack: () => void;
}) {
    const { closet } = useAccount();
    const { items, phase } = useStore(closet);
    const item = items.find((candidate) => candidate.id === itemId);
    // Set once the piece is being deleted: the page is on its way out.
    const [leaving, setLeaving] = useState(false);

    if (item) {
        return (
            <ItemPage
                key={item.id}
                item={item}
                onBack={onBack}
                onDeleting={() => {
                    setLeaving(true);
                }}
            />
        );
    }
    if (leaving) return null;

    const loading = items.length === 0 && (phase.kind === "idle" || phase.kind === "loading");
    return (
        <div className={styles.page}>
            <BackButton onBack={onBack} />
            {loading ? (
                <div className={styles.missing}>
                    <Spinner label="Loading this piece" />
                </div>
            ) : (
                <div className={styles.missing}>
                    <Lede>This piece is no longer in your closet.</Lede>
                    <Button variant="outline" onClick={onBack}>
                        Back to your wardrobe
                    </Button>
                </div>
            )}
        </div>
    );
}

function BackButton({ onBack }: { readonly onBack: () => void }) {
    return (
        <div className={styles.topBar}>
            <Button
                variant="circleSmall"
                icon={ChevronLeft}
                aria-label="Back to your wardrobe"
                onClick={onBack}
            />
        </div>
    );
}

function ItemPage({
    item,
    onBack,
    onDeleting,
}: {
    readonly item: Item;
    readonly onBack: () => void;
    readonly onDeleting: () => void;
}) {
    const account = useAccount();
    const { closet, photos, timeZone } = account;
    const { stats: allStats } = useStore(closet);
    const navigation = useNavigation();
    const toast = useToast();
    const [editing, setEditing] = useState(false);
    const [confirmingDelete, setConfirmingDelete] = useState(false);
    const heading = useRef<HTMLDivElement>(null);

    // Screen readers start at the piece's name, not wherever the grid left off.
    useEffect(() => {
        heading.current?.focus({ preventScroll: true });
    }, []);

    const today = todayIn(timeZone);
    const stats = allStats.get(item.id);
    const available = isAvailable(item);
    const stale = available && isStale(item, stats, today, timeZone);

    const setStatus = (status: ItemStatus) => {
        closet.setStatus(status, item.id).catch((error: unknown) => {
            toast.show(userMessage(error, "update this piece").message);
        });
    };

    const buildLook = () => {
        account.today.pin(item);
        navigation.go("today");
    };

    const deletePiece = () => {
        setConfirmingDelete(false);
        onDeleting();
        onBack();
        closet.delete(item).then(
            () => {
                // The confirmation promised the photos go too, this browser's copies included.
                photos.forget(item.imagePath);
                photos.forget(item.cutoutPath);
                toast.show(`Deleted ${item.name}`);
            },
            (error: unknown) => {
                toast.show(userMessage(error, "delete this piece").message);
            },
        );
    };

    return (
        <article className={styles.page} aria-labelledby={`item-${item.id}-name`}>
            <BackButton onBack={onBack} />

            <PhotoStage
                item={item}
                tag={stale ? cardSubtitle(item, stats, today, timeZone) : null}
            />

            {account.backend.reshoot ? <Studio key={item.cutoutPath} item={item} /> : null}
            <div className={styles.titleBlock} ref={heading} tabIndex={-1}>
                <Kicker>{itemKicker(item)}</Kicker>
                <NameTitle id={`item-${item.id}-name`} name={item.name} size={34} />
                <p className={styles.wear}>{wearLine(stats, today)}</p>
            </div>

            {available ? (
                <Button block icon={Sparkles} onClick={buildLook}>
                    Build a look around this
                </Button>
            ) : null}

            <StatusPicker status={item.status} onChange={setStatus} />

            <FitNotes item={item} />

            <Card className={styles.facts}>
                <dl className={styles.factList}>
                    <div className={styles.fact}>
                        <dt>Colors</dt>
                        <dd className={styles.colors}>
                            <span className={styles.swatches} aria-hidden>
                                {item.colors.map((color) => (
                                    <ColorSwatch
                                        key={color}
                                        hex={colorHexString(color)}
                                        label={colorLabel(color)}
                                        size={18}
                                        light={colorLuminance(color) > 0.8}
                                    />
                                ))}
                            </span>
                            <span>{colorsText(item)}</span>
                        </dd>
                    </div>
                    {itemFacts(item).map((fact) => (
                        <div key={fact.label} className={styles.fact}>
                            <dt>{fact.label}</dt>
                            <dd>{fact.value}</dd>
                        </div>
                    ))}
                </dl>
            </Card>

            <div className={styles.actions}>
                <Button
                    variant="outline"
                    block
                    aria-haspopup="dialog"
                    onClick={() => {
                        setEditing(true);
                    }}
                >
                    Edit details
                </Button>
                <Button
                    variant="quiet"
                    className={styles.delete}
                    aria-haspopup="dialog"
                    onClick={() => {
                        setConfirmingDelete(true);
                    }}
                >
                    Delete this piece
                </Button>
            </div>

            <ConfirmSheet
                open={confirmingDelete}
                title={{ lead: "Delete ", emphasis: item.name, trail: "?" }}
                message="Its photos and wear history go too. This can't be undone."
                confirmLabel="Delete"
                onConfirm={deletePiece}
                onCancel={() => {
                    setConfirmingDelete(false);
                }}
            />
            <EditItemSheet
                item={item}
                open={editing}
                onClose={() => {
                    setEditing(false);
                }}
            />
        </article>
    );
}

// MARK: Sections

/**
 * The piece on linen at its own shape, tilted a touch. The frame keeps the
 * photo's proportions (learned as it loads), so a photo is never cropped.
 */
function PhotoStage({ item, tag }: { readonly item: Item; readonly tag: string | null }) {
    const { photos } = useAccount();
    useSyncExternalStore(photos.subscribe, photos.snapshot);
    const ratio = photos.aspectRatio(item.cutoutPath) ?? placeholderAspectRatio(item.category);
    return (
        <Linen className={styles.stage}>
            <div
                className={styles.stageInner}
                role="img"
                aria-label={`Photo of ${item.name}`}
                style={{ "--ratio": ratio } as CSSProperties}
            >
                <div className={styles.photo}>
                    <GarmentImage item={item} />
                </div>
            </div>
            {tag ? (
                <div className={styles.stageTag}>
                    <StageTag>{tag}</StageTag>
                </div>
            ) : null}
        </Linen>
    );
}

function StatusPicker({
    status,
    onChange,
}: {
    readonly status: ItemStatus;
    readonly onChange: (status: ItemStatus) => void;
}) {
    const id = useId();
    const note = statusNote(status);
    return (
        <section className={styles.section}>
            <Kicker as="h2">
                <span id={id}>Status</span>
            </Kicker>
            <div className={styles.choices} role="group" aria-labelledby={id}>
                {ITEM_STATUSES.map((option) => (
                    <Chip
                        key={option}
                        selected={status === option}
                        onClick={() => {
                            onChange(option);
                        }}
                    >
                        {statusLabel(option)}
                    </Chip>
                ))}
            </div>
            {note ? <p className={styles.note}>{note}</p> : null}
        </section>
    );
}

/**
 * Edited in place and saved when you leave the field (or tap Save). While
 * you type, your words win over anything the closet refreshes underneath.
 */
function FitNotes({ item }: { readonly item: Item }) {
    const { closet } = useAccount();
    const toast = useToast();
    const id = useId();
    const field = useRef<HTMLTextAreaElement>(null);
    const header = useRef<HTMLDivElement>(null);
    /** null while showing what's saved; the typed text while editing. */
    const [typed, setTyped] = useState<string | null>(null);
    const value = typed ?? item.fitNotes ?? "";
    useAutoGrow(field, value);

    const save = (text: string) => {
        setTyped(null);
        // The latest saved piece: a status change may have landed since this render.
        const current = closet.item(item.id) ?? item;
        const updated = withFitNotes(current, text);
        if (!updated) return;
        closet.update(updated).then(
            () => {
                toast.show("Fit note saved");
            },
            (error: unknown) => {
                toast.show(userMessage(error, "save the fit note").message);
            },
        );
    };

    const onBlur = (event: FocusEvent<HTMLElement>) => {
        // Moving to this section's own Save button isn't leaving.
        if (event.currentTarget.contains(event.relatedTarget)) return;
        if (typed !== null) save(typed);
    };

    return (
        <section className={styles.section} onBlur={onBlur}>
            <div className={styles.notesHeader} ref={header} tabIndex={-1}>
                <label htmlFor={id}>
                    <Kicker as="span">Fit notes</Kicker>
                </label>
                {typed !== null ? (
                    <Button
                        variant="quiet"
                        className={styles.saveNotes}
                        onClick={() => {
                            // The button goes once saved; focus stays in the section.
                            header.current?.focus();
                            save(typed);
                        }}
                    >
                        Save
                    </Button>
                ) : null}
            </div>
            <div className={styles.notesField}>
                <textarea
                    ref={field}
                    id={id}
                    className={styles.notes}
                    value={value}
                    placeholder="How does it fit you?"
                    rows={1}
                    maxLength={1000}
                    onChange={(event) => {
                        setTyped(event.target.value);
                    }}
                    onKeyDown={(event) => {
                        if (event.key === "Escape" && typed !== null) {
                            event.preventDefault();
                            setTyped(null);
                        }
                    }}
                />
                <span className={styles.rule} aria-hidden />
            </div>
        </section>
    );
}

function Studio({ item }: { readonly item: Item }) {
    const { backend, closet, photos } = useAccount();
    const toast = useToast();
    const [preview, setPreview] = useState<{ url: string; png: Blob } | null>(null);
    const [busy, setBusy] = useState(false);
    const controller = useRef<AbortController | null>(null);
    useEffect(
        () => () => {
            controller.current?.abort();
        },
        [],
    );
    useEffect(
        () => () => {
            if (preview) URL.revokeObjectURL(preview.url);
        },
        [preview],
    );
    const generate = async () => {
        if (busy) return;
        const work = new AbortController();
        controller.current = work;
        setBusy(true);
        try {
            const original = await backend.downloadPhoto(item.imagePath);
            work.signal.throwIfAborted();
            const { png } = await reshootPhoto(backend, original, work.signal);
            work.signal.throwIfAborted();
            setPreview({ url: URL.createObjectURL(png), png });
        } catch {
            if (!work.signal.aborted)
                toast.show("Studio couldn't make a clean version. Your photo is unchanged.");
        } finally {
            if (!work.signal.aborted) setBusy(false);
        }
    };
    const save = async () => {
        if (!preview || busy) return;
        setBusy(true);
        try {
            const png = await storedCutout(preview.png, 0);
            const path = await closet.saveStudio(item, png);
            photos.remember(path, png);
            photos.forget(item.cutoutPath);
            toast.show("Studio photo saved");
        } catch {
            toast.show("Couldn't save the photo. Refresh and try again.");
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className={styles.actions}>
            {preview ? (
                <>
                    <img
                        src={preview.url}
                        alt="Studio preview"
                        style={{ width: "100%", height: 240, objectFit: "contain" }}
                    />
                    <p className={styles.wear}>
                        Compare the color, logo and shape with the photo above.
                    </p>
                    <Button block disabled={busy} onClick={() => void save()}>
                        {busy ? "Saving…" : "Use studio photo"}
                    </Button>
                    <Button
                        variant="quiet"
                        disabled={busy}
                        onClick={() => {
                            setPreview(null);
                        }}
                    >
                        Keep current photo
                    </Button>
                </>
            ) : (
                <>
                    <Button block variant="outline" disabled={busy} onClick={() => void generate()}>
                        {busy ? "Creating studio photo…" : "AI studio reshoot"}
                    </Button>
                    <p className={styles.wear}>
                        Sends a small copy of the original to Cloudflare AI. Preview before saving.
                    </p>
                </>
            )}
        </div>
    );
}
