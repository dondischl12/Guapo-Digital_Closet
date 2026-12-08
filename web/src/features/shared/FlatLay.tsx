import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
    flatLayPiece,
    flatLayPlacements,
    OUTFIT_SLOTS,
    placeholderAspectRatio,
    slotNoun,
    STAGE_ASPECT_RATIO,
} from "../../core";
import type { FlatLayPlacement, Item, OutfitSlot } from "../../core";
import { useAccount } from "../../app/AccountContext";
import type { StageTag as StageTagModel } from "../today/todayStore";
import { StageTag } from "../../ui/Chip";
import { Linen } from "../../ui/Surfaces";
import { GarmentImage } from "./GarmentImage";
import styles from "./FlatLay.module.css";

const TAG_INSET = 8;

function subscribeReducedMotion(onChange: () => void) {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    query.addEventListener("change", onChange);
    return () => {
        query.removeEventListener("change", onChange);
    };
}

function prefersReducedMotion(): boolean {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

interface Size {
    readonly width: number;
    readonly height: number;
}

/**
 * The signature component: an outfit's pieces arranged like clothes laid on
 * linen, each with a soft contact shadow and a small deterministic tilt.
 * Geometry comes from core's flatLayPlacements (unit-tested); this only maps
 * unit coordinates onto the stage. A port of the iOS FlatLayView.
 */
export function FlatLay({
    pieces,
    highlightedSlot = null,
    tag = null,
    onSelect,
    label,
}: {
    readonly pieces: Partial<Record<OutfitSlot, Item>>;
    /** Lifts this piece and dims the rest: the swap sheet's "you're changing this". */
    readonly highlightedSlot?: OutfitSlot | null;
    readonly tag?: StageTagModel | null;
    /** Makes pieces buttons. Without it the stage is a static picture. */
    readonly onSelect?: (slot: OutfitSlot) => void;
    /** Names the whole stage for screen readers: the look's name. */
    readonly label: string;
}) {
    const { photos } = useAccount();
    useSyncExternalStore(photos.subscribe, photos.snapshot);
    const reduceMotion = useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion);

    const entries = OUTFIT_SLOTS.flatMap((slot) => {
        const item = pieces[slot];
        return item ? [{ slot, item }] : [];
    });
    const ratioKey = entries
        .map(
            ({ item }) =>
                photos.aspectRatio(item.cutoutPath) ?? placeholderAspectRatio(item.category),
        )
        .join(",");
    const pieceKey = entries
        .map(({ slot, item }) => `${slot}:${item.id}:${item.singleShoe}`)
        .join("|");
    const placements = useMemo(
        () =>
            flatLayPlacements(
                entries.map(({ slot, item }) =>
                    flatLayPiece(
                        item.id,
                        slot,
                        photos.aspectRatio(item.cutoutPath) ??
                            placeholderAspectRatio(item.category),
                        item.singleShoe,
                    ),
                ),
                { jitter: !reduceMotion },
            ),
        // entries is rebuilt every render; its content is what pieceKey and ratioKey name.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [pieceKey, ratioKey, reduceMotion],
    );

    const stage = useRef<HTMLDivElement>(null);
    const tagRef = useRef<HTMLDivElement>(null);
    const [stageSize, setStageSize] = useState<Size | null>(null);
    const [tagSize, setTagSize] = useState<Size | null>(null);

    useLayoutEffect(() => {
        const element = stage.current;
        if (!element) return;
        const observer = new ResizeObserver(([entry]) => {
            if (entry)
                setStageSize({ width: entry.contentRect.width, height: entry.contentRect.height });
        });
        observer.observe(element);
        return () => {
            observer.disconnect();
        };
    }, []);

    useLayoutEffect(() => {
        const element = tagRef.current;
        if (!element) {
            setTagSize(null);
            return;
        }
        setTagSize({ width: element.offsetWidth, height: element.offsetHeight });
    }, [tag?.text, stageSize?.width]);

    const tagShown = tag !== null && placements.some((p) => p.slot === tag.slot);
    const tagCenter =
        tagShown && stageSize
            ? tagPosition(
                  tagSize ?? { width: tag.text.length * 6.6 + 42, height: 30 },
                  tag.slot,
                  placements,
                  stageSize,
              )
            : null;

    return (
        <Linen className={styles.linen} style={{ aspectRatio: String(STAGE_ASPECT_RATIO) }}>
            <div ref={stage} className={styles.stage} role="group" aria-label={label}>
                {placements.map((placement) => {
                    const item = pieces[placement.slot];
                    if (!item) return null;
                    const highlighted = highlightedSlot === placement.slot;
                    const dimmed = highlightedSlot !== null && !highlighted;
                    // A single-shoe photo is drawn twice; only the first copy is announced.
                    const echo = placement.id.endsWith("#1");
                    const style = {
                        left: `${(placement.center.x - placement.size.x / 2) * 100}%`,
                        top: `${(placement.center.y - placement.size.y / 2) * 100}%`,
                        width: `${placement.size.x * 100}%`,
                        height: `${placement.size.y * 100}%`,
                        zIndex: Math.round(placement.zIndex * 10) + (highlighted ? 500 : 0),
                        transform: `rotate(${placement.rotationDegrees}deg) scale(${highlighted ? 1.035 : 1})`,
                        opacity: dimmed ? 0.42 : 1,
                    };
                    const image = <GarmentImage item={item} />;
                    return onSelect && !echo ? (
                        <button
                            key={placement.id}
                            type="button"
                            className={`${styles.piece} ${styles.button}`}
                            style={style}
                            aria-label={`${item.name}. Swap the ${slotNoun(placement.slot)}`}
                            onClick={() => {
                                onSelect(placement.slot);
                            }}
                        >
                            {image}
                        </button>
                    ) : (
                        <div
                            key={placement.id}
                            className={styles.piece}
                            style={style}
                            role={echo ? undefined : "img"}
                            aria-label={echo ? undefined : item.name}
                            aria-hidden={echo || undefined}
                            onClick={
                                onSelect
                                    ? () => {
                                          onSelect(placement.slot);
                                      }
                                    : undefined
                            }
                        >
                            {image}
                        </div>
                    );
                })}
                {tagShown ? (
                    <div
                        ref={tagRef}
                        className={styles.tag}
                        style={{
                            maxWidth: `calc(100% - ${2 * TAG_INSET}px)`,
                            left: tagCenter ? tagCenter.x : TAG_INSET,
                            top: tagCenter ? tagCenter.y : TAG_INSET,
                            visibility: tagCenter ? "visible" : "hidden",
                        }}
                    >
                        <StageTag>{tag.text}</StageTag>
                    </div>
                ) : null}
            </div>
        </Linen>
    );
}

/**
 * The stage corner whose label would hide the least of the outfit. Corners
 * are mostly linen; resting on the piece the label names reads as pinned to
 * it, so that overlap costs half. Ties go to the corner nearest that piece.
 * Returns the label's top-left corner in pixels.
 */
export function tagPosition(
    size: Size,
    slot: OutfitSlot,
    placements: readonly FlatLayPlacement[],
    stage: Size,
): { x: number; y: number } {
    const width = Math.min(size.width, stage.width - 2 * TAG_INSET);
    type Point = { x: number; y: number };
    const corners: [Point, Point, Point, Point] = [
        { x: TAG_INSET, y: TAG_INSET },
        { x: stage.width - TAG_INSET - width, y: TAG_INSET },
        { x: TAG_INSET, y: stage.height - TAG_INSET - size.height },
        { x: stage.width - TAG_INSET - width, y: stage.height - TAG_INSET - size.height },
    ];
    const frames = placements.map((p) => ({
        weight: p.slot === slot ? 0.5 : 1,
        x: (p.center.x - p.size.x / 2) * stage.width,
        y: (p.center.y - p.size.y / 2) * stage.height,
        width: p.size.x * stage.width,
        height: p.size.y * stage.height,
    }));
    const named = placements.find((p) => p.slot === slot);
    const target = named
        ? { x: named.center.x * stage.width, y: named.center.y * stage.height }
        : null;
    const cost = (corner: { x: number; y: number }) => {
        let hidden = 0;
        for (const frame of frames) {
            const w =
                Math.min(corner.x + width, frame.x + frame.width) - Math.max(corner.x, frame.x);
            const h =
                Math.min(corner.y + size.height, frame.y + frame.height) -
                Math.max(corner.y, frame.y);
            if (w > 0 && h > 0) hidden += w * h * frame.weight;
        }
        // A pixel of distance is worth far less than a pixel of hidden garment.
        const center = { x: corner.x + width / 2, y: corner.y + size.height / 2 };
        const distance = target ? Math.hypot(target.x - center.x, target.y - center.y) : 0;
        return hidden + distance * 0.01;
    };
    let best = corners[0];
    let bestCost = cost(best);
    for (const corner of corners.slice(1)) {
        const c = cost(corner);
        if (c < bestCost) {
            best = corner;
            bestCost = c;
        }
    }
    return best;
}
