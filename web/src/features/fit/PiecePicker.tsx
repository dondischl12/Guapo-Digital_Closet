import { useId } from "react";
import { CircleCheck } from "lucide-react";
import { categoryPluralLabel, FIT_CHECK_MAX_PIECES } from "../../core";
import type { Item } from "../../core";
import { Button } from "../../ui/Button";
import { Kicker } from "../../ui/Text";
import { GarmentImage } from "../shared/GarmentImage";
import { piecesByCategory } from "./fitCheckRules";
import styles from "./PiecePicker.module.css";

function countLine(count: number): string {
    if (count === 0) return `Pick what you're wearing, up to ${FIT_CHECK_MAX_PIECES} pieces.`;
    if (count >= FIT_CHECK_MAX_PIECES)
        return `${count} picked, as many as a check can read. Unpick one to change it.`;
    return `${count} picked, up to ${FIT_CHECK_MAX_PIECES}.`;
}

/**
 * What you're wearing, from your closet by category. Naming the pieces lets
 * the check talk about them and save notes onto them. A port of the iOS
 * FitCheckPiecePicker; on the web it's a step of the mirror check rather
 * than a sheet on top of it.
 */
export function PiecePicker({
    items,
    selected,
    onToggle,
    onDone,
}: {
    readonly items: readonly Item[];
    readonly selected: readonly string[];
    readonly onToggle: (id: string) => void;
    readonly onDone: () => void;
}) {
    const baseId = useId();
    const groups = piecesByCategory(items);
    const full = selected.length >= FIT_CHECK_MAX_PIECES;

    return (
        <div className={styles.picker}>
            <p className={styles.count}>{countLine(selected.length)}</p>
            {groups.length === 0 ? (
                <p className={styles.empty}>
                    Your closet is empty, so there&apos;s nothing to name yet. The check still works
                    without it.
                </p>
            ) : null}
            {groups.map(({ category, items: pieces }) => (
                <section
                    key={category}
                    className={styles.group}
                    aria-labelledby={`${baseId}-${category}`}
                >
                    <Kicker as="h3">
                        <span id={`${baseId}-${category}`}>{categoryPluralLabel(category)}</span>
                    </Kicker>
                    <ul className={styles.grid}>
                        {pieces.map((item) => {
                            const isSelected = selected.includes(item.id);
                            return (
                                <li key={item.id}>
                                    <button
                                        type="button"
                                        className={styles.tile}
                                        aria-pressed={isSelected}
                                        disabled={!isSelected && full}
                                        onClick={() => {
                                            onToggle(item.id);
                                        }}
                                    >
                                        <span className={styles.frame}>
                                            <GarmentImage item={item} />
                                            {isSelected ? (
                                                <CircleCheck
                                                    className={styles.check}
                                                    strokeWidth={1.8}
                                                    aria-hidden
                                                />
                                            ) : null}
                                        </span>
                                        <span className={styles.name}>{item.name}</span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </section>
            ))}
            <div className={styles.done}>
                <Button block onClick={onDone}>
                    Done
                </Button>
            </div>
        </div>
    );
}
