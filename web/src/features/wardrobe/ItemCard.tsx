import { useState, type MouseEvent } from "react";
import {
    DEMO_PATH_PREFIX,
    isAvailable,
    isStale,
    placeholderAspectRatio,
    tileFitSize,
} from "../../core";
import type { CalendarDay, Item, WearStats } from "../../core";
import { useAccount } from "../../app/AccountContext";
import { cardSubtitle } from "../../app/copy";
import { AccentDot } from "../../ui/Text";
import { GarmentImage, isCutout } from "../shared/GarmentImage";
import { itemHash } from "./wardrobe";
import styles from "./ItemCard.module.css";

/** The photo area's width ÷ height (ItemCard.module.css's .photo). */
const PHOTO_ASPECT_RATIO = 0.9;

/** The id a card carries, so focus can return to it from the piece's page. */
export function cardElementId(itemId: string): string {
    return `wardrobe-card-${itemId}`;
}

/**
 * A Wardrobe tile: the piece on paper, its name, and one line of story. A
 * link to the piece's page, so it opens in a new tab like any link too.
 */
export function ItemCard({
    item,
    stats,
    today,
    timeZone,
    onOpen,
}: {
    readonly item: Item;
    readonly stats: WearStats | undefined;
    readonly today: CalendarDay;
    readonly timeZone: string;
    readonly onOpen: (item: Item) => void;
}) {
    const available = isAvailable(item);
    const stale = available && isStale(item, stats, today, timeZone);
    const subtitle = cardSubtitle(item, stats, today, timeZone);
    const { photos } = useAccount();
    const [learned, setLearned] = useState<{ path: string; ratio: number } | null>(null);
    const path = item.cutoutPath;
    // Cutouts get the same presence whatever their shape; a photo with its
    // background, or a swatch, fills the tile like a print.
    const fits = isCutout(path) && !path.startsWith(DEMO_PATH_PREFIX);
    // Until the picture loads, the category's usual shape keeps the jump small.
    const ratio =
        (learned?.path === path ? learned.ratio : null) ??
        photos.aspectRatio(path) ??
        placeholderAspectRatio(item.category);
    const fitted = fits ? tileFitSize(ratio, PHOTO_ASPECT_RATIO, 1) : null;
    return (
        <a
            id={cardElementId(item.id)}
            href={itemHash(item.id)}
            className={`${styles.card} ${available ? "" : styles.away}`}
            onClick={(event: MouseEvent<HTMLAnchorElement>) => {
                // A new tab or window is the browser's business.
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
                onOpen(item);
            }}
        >
            <span className={styles.photo}>
                <span
                    className={styles.fitted}
                    style={
                        fitted
                            ? {
                                  width: `${String((fitted.width / PHOTO_ASPECT_RATIO) * 100)}%`,
                                  height: `${String(fitted.height * 100)}%`,
                              }
                            : undefined
                    }
                >
                    <GarmentImage
                        item={item}
                        onAspectRatio={
                            fits
                                ? (next) => {
                                      setLearned({ path, ratio: next });
                                  }
                                : undefined
                        }
                    />
                </span>
            </span>
            <span className={styles.text}>
                <span className={styles.name}>{item.name}</span>
                <span className={styles.subtitle}>
                    {stale ? <AccentDot /> : null}
                    <span className={styles.subtitleText}>{subtitle}</span>
                </span>
            </span>
        </a>
    );
}
