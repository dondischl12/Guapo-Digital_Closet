import { useId, useRef } from "react";
import { CLOSET_SORTS, closetSortLabel, ITEM_STATUSES, statusLabel } from "../../core";
import type { ClosetQuery } from "../../core";
import { Button } from "../../ui/Button";
import { Chip } from "../../ui/Chip";
import { Sheet } from "../../ui/Sheet";
import { EditorialTitle, Kicker } from "../../ui/Text";
import { isDefaultView } from "./wardrobe";
import styles from "./FilterSheet.module.css";

/**
 * The grid's order and which statuses it shows: the iOS app's sort-and-filter
 * menu. Choices apply as they're tapped; the grid is right behind.
 */
export function FilterSheet({
    open,
    query,
    onChange,
    onClose,
}: {
    readonly open: boolean;
    readonly query: ClosetQuery;
    readonly onChange: (query: ClosetQuery) => void;
    readonly onClose: () => void;
}) {
    const titleId = useId();
    const sortId = useId();
    const showId = useId();
    const content = useRef<HTMLDivElement>(null);
    return (
        <Sheet open={open} onClose={onClose} labelledBy={titleId}>
            <div className={styles.content} ref={content}>
                <EditorialTitle id={titleId} as="h2" lead="Sort and " emphasis="filter" size={28} />

                <section className={styles.section}>
                    <Kicker as="h3">
                        <span id={sortId}>Sort</span>
                    </Kicker>
                    <div className={styles.choices} role="group" aria-labelledby={sortId}>
                        {CLOSET_SORTS.map((sort) => (
                            <Chip
                                key={sort}
                                selected={query.sort === sort}
                                onClick={() => {
                                    onChange({ ...query, sort });
                                }}
                            >
                                {closetSortLabel(sort)}
                            </Chip>
                        ))}
                    </div>
                </section>

                <section className={styles.section}>
                    <Kicker as="h3">
                        <span id={showId}>Show</span>
                    </Kicker>
                    <div className={styles.choices} role="group" aria-labelledby={showId}>
                        <Chip
                            selected={query.status === null}
                            onClick={() => {
                                onChange({ ...query, status: null });
                            }}
                        >
                            Everything
                        </Chip>
                        {ITEM_STATUSES.map((status) => (
                            <Chip
                                key={status}
                                selected={query.status === status}
                                onClick={() => {
                                    onChange({ ...query, status });
                                }}
                            >
                                {statusLabel(status)}
                            </Chip>
                        ))}
                    </div>
                </section>

                <div className={styles.actions}>
                    <Button block onClick={onClose}>
                        Done
                    </Button>
                    {isDefaultView(query) ? null : (
                        <Button
                            variant="quiet"
                            onClick={() => {
                                onChange({ ...query, sort: "recentlyAdded", status: null });
                                // Reset goes away once there's nothing to reset: focus the
                                // order it went back to (the first) instead of losing it.
                                content.current
                                    ?.querySelector<HTMLElement>('[role="group"] button')
                                    ?.focus();
                            }}
                        >
                            Reset
                        </Button>
                    )}
                </div>
            </div>
        </Sheet>
    );
}
