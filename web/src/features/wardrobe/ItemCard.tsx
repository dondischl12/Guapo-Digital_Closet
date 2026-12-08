import type { MouseEvent } from "react";
import { isAvailable, isStale } from "../../core";
import type { CalendarDay, Item, WearStats } from "../../core";
import { cardSubtitle } from "../../app/copy";
import { AccentDot } from "../../ui/Text";
import { GarmentImage } from "../shared/GarmentImage";
import { itemHash } from "./wardrobe";
import styles from "./ItemCard.module.css";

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
                <GarmentImage item={item} />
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
