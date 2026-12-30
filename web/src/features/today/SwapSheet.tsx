import { KindFilter } from "../shared/KindFilter";
import { itemKind, kindKeys, type UpperKind } from "../../core/looks/layering";
import { useId, useState } from "react";
import { isNeutralColor, slotNoun, STALE_AFTER_DAYS } from "../../core";
import type { Item, OutfitSlot } from "../../core";
import { useAccount } from "../../app/AccountContext";
import { capitalizedFirst } from "../../app/copy";
import { useStore } from "../../data/store";
import { Button } from "../../ui/Button";
import { Chip, ChipRow } from "../../ui/Chip";
import { Sheet } from "../../ui/Sheet";
import { AccentDot, EditorialTitle, Kicker } from "../../ui/Text";
import { FlatLay } from "../shared/FlatLay";
import { GarmentImage } from "../shared/GarmentImage";
import styles from "./SwapSheet.module.css";

const LEANS = ["any", "dressier", "comfier", "bolder"] as const;
type Lean = (typeof LEANS)[number];

/** Lean filters, relative to the piece being replaced. */
export function leanFilter(items: readonly Item[], lean: Lean, current: Item | undefined): Item[] {
    const baseline = current?.formality ?? 3;
    return items.filter((item) => {
        switch (lean) {
            case "any":
                return true;
            case "dressier":
                return (item.formality ?? 3) > baseline;
            case "comfier":
                return (
                    (item.formality ?? 3) < baseline ||
                    item.fit === "relaxed" ||
                    item.fit === "oversized"
                );
            case "bolder": {
                const color = item.colors[0];
                return (
                    (color !== undefined && !isNeutralColor(color)) ||
                    (item.pattern !== null && item.pattern !== "solid")
                );
            }
        }
    });
}

/**
 * Swap one piece of the look on screen, the rest held in place. The best
 * three come first, ranked by the rubric the stylist's looks pass through,
 * each saying what it does better; everything else follows. A port of the
 * iOS SwapSheet.
 */
export function SwapSheet({
    slot,
    onClose,
}: {
    readonly slot: OutfitSlot | null;
    readonly onClose: () => void;
}) {
    const titleId = useId();
    return (
        <Sheet open={slot !== null} onClose={onClose} labelledBy={titleId}>
            {slot !== null ? (
                <SwapContent key={slot} slot={slot} titleId={titleId} onClose={onClose} />
            ) : null}
        </Sheet>
    );
}

function SwapContent({
    slot,
    titleId,
    onClose,
}: {
    readonly slot: OutfitSlot;
    readonly titleId: string;
    readonly onClose: () => void;
}) {
    const { today, closet } = useAccount();
    useStore(today);
    useStore(closet);
    const [lean, setLean] = useState<Lean>("any");

    const [preview, setPreview] = useState<Item | null | undefined>(undefined);
    const [comparing, setComparing] = useState(false);
    const pending = preview !== undefined;
    const look = today.current()?.look;
    const pieces = look ? today.pieces(look) : {};
    const current = pieces[slot];
    const [kind, setKind] = useState<UpperKind>();
    const available = today.allOptions(slot);
    const present = new Set(available.map(itemKind));
    const kinds = kindKeys.filter((k) => present.has(k));
    const active = kind && kinds.length > 1 && kinds.includes(kind) ? kind : undefined;
    const ranked = today.swapOptions(slot).filter((o) => !active || itemKind(o.item) === active);
    const best = ranked.slice(0, 3);
    const rankedIds = new Set(ranked.map((option) => option.item.id));
    const others = [
        ...ranked.slice(best.length).map((option) => option.item),
        ...available.filter(
            (item) => !rankedIds.has(item.id) && (!active || itemKind(item) === active),
        ),
    ];
    const rest = leanFilter(others, lean, current);
    const pool = today.pool();
    const removable =
        !(slot === "layer" && pieces.top && itemKind(pieces.top) === "base") &&
        current !== undefined &&
        slot !== "top" &&
        slot !== "bottom" &&
        slot !== "full_body";

    const shown = { ...pieces };
    if (!comparing && pending) {
        if (preview) shown[slot] = preview;
        else Reflect.deleteProperty(shown, slot);
    }
    const choose = (item: Item | null) => {
        setPreview(item);
        setComparing(false);
    };

    return (
        <div className={styles.content}>
            <header className={styles.header}>
                <div className={styles.heading}>
                    <Kicker>{current ? "Swap" : "Add"}</Kicker>
                    <EditorialTitle
                        id={titleId}
                        as="h2"
                        lead={current ? "Swap the " : "Add "}
                        emphasis={slotNoun(slot)}
                        size={32}
                    />
                    <p className={styles.now} aria-live="polite">
                        {pending && !comparing
                            ? (preview?.name ?? "Without " + slotNoun(slot))
                            : (current?.name ?? "Original look")}
                    </p>
                    {pending ? (
                        <div className={styles.actions}>
                            <Button
                                variant="quiet"
                                onClick={() => {
                                    setComparing(!comparing);
                                }}
                            >
                                {comparing ? "Show swap" : "Compare"}
                            </Button>
                            <Button
                                disabled={
                                    comparing ||
                                    (!!preview && !available.some((i) => i.id === preview.id))
                                }
                                onClick={() => {
                                    today.swap(slot, preview);
                                    onClose();
                                }}
                            >
                                Apply
                            </Button>
                        </div>
                    ) : (
                        <p className={styles.now}>Tap a piece to preview the whole look.</p>
                    )}
                </div>
                <div className={styles.preview} aria-hidden>
                    <FlatLay pieces={shown} label="" />
                </div>
            </header>

            <KindFilter kinds={kinds} value={active} select={setKind} />
            {ranked.length === 0 && others.length === 0 ? (
                <p className={styles.empty}>
                    Nothing else in your closet fits this spot right now.
                </p>
            ) : null}

            {best.length > 0 ? (
                <section className={styles.section} aria-labelledby={`${titleId}-best`}>
                    <Kicker as="h3">
                        <span id={`${titleId}-best`}>Best swaps</span>
                    </Kicker>
                    <ol className={styles.best}>
                        {best.map((option, index) => (
                            <li key={option.item.id}>
                                <button
                                    type="button"
                                    aria-pressed={preview?.id === option.item.id}
                                    className={styles.bestRow}
                                    onClick={() => {
                                        choose(option.item);
                                    }}
                                >
                                    <span className={styles.thumb}>
                                        <GarmentImage item={option.item} />
                                    </span>
                                    <span className={styles.bestText}>
                                        <span className={styles.bestName}>{option.item.name}</span>
                                        {option.highlights.length > 0 ? (
                                            <span className={styles.highlights}>
                                                {option.highlights.join(" · ")}
                                            </span>
                                        ) : null}
                                    </span>
                                    <span className={styles.rank} aria-hidden>
                                        {index + 1}
                                    </span>
                                </button>
                            </li>
                        ))}
                    </ol>
                </section>
            ) : null}

            {others.length > 0 ? (
                <section className={styles.section} aria-labelledby={`${titleId}-rest`}>
                    <Kicker as="h3">
                        <span id={`${titleId}-rest`}>Everything else</span>
                    </Kicker>
                    <ChipRow label="Lean">
                        {LEANS.map((option) => (
                            <Chip
                                key={option}
                                selected={lean === option}
                                onClick={() => {
                                    setLean(option);
                                }}
                            >
                                {capitalizedFirst(option)}
                            </Chip>
                        ))}
                    </ChipRow>
                    {rest.length === 0 ? (
                        <p className={styles.empty}>
                            Nothing {lean} for this spot. Try another lean.
                        </p>
                    ) : (
                        <ul className={styles.grid}>
                            {rest.map((item) => {
                                const idle = pool.idleDays(item);
                                const stale = idle >= STALE_AFTER_DAYS;
                                return (
                                    <li key={item.id}>
                                        <button
                                            type="button"
                                            aria-pressed={preview?.id === item.id}
                                            className={styles.tile}
                                            aria-label={
                                                stale
                                                    ? `${item.name}, not worn in ${idle} days`
                                                    : item.name
                                            }
                                            onClick={() => {
                                                choose(item);
                                            }}
                                        >
                                            <span className={styles.tileImage}>
                                                <GarmentImage item={item} />
                                                {stale ? (
                                                    <span className={styles.tileDot}>
                                                        <AccentDot />
                                                    </span>
                                                ) : null}
                                            </span>
                                            <span className={styles.tileName} aria-hidden>
                                                {item.name}
                                            </span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </section>
            ) : null}

            {removable ? (
                <div>
                    <Button
                        variant="quiet"
                        onClick={() => {
                            choose(null);
                        }}
                    >
                        Leave out the {slotNoun(slot)}
                    </Button>
                </div>
            ) : null}
        </div>
    );
}
