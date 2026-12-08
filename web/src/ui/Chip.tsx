import type { ReactNode } from "react";
import { AccentDot } from "./Text";
import styles from "./Chip.module.css";

interface ChipProps {
    readonly selected: boolean;
    readonly onClick: () => void;
    readonly children: ReactNode;
    readonly dot?: boolean;
    readonly dark?: boolean;
    readonly disabled?: boolean;
}

/** A capsule choice: occasions, filters, vibes. Pressed state is announced. */
export function Chip({
    selected,
    onClick,
    children,
    dot = false,
    dark = false,
    disabled,
}: ChipProps) {
    return (
        <button
            type="button"
            className={`${styles.chip} ${dark ? styles.dark : ""}`}
            aria-pressed={selected}
            onClick={onClick}
            disabled={disabled}
        >
            {dot ? <AccentDot /> : null}
            {children}
        </button>
    );
}

/** A row of chips that scrolls sideways past the screen's margins. */
export function ChipRow({
    children,
    label,
}: {
    readonly children: ReactNode;
    readonly label: string;
}) {
    return (
        <div className={styles.row} role="group" aria-label={label}>
            {children}
        </div>
    );
}

/** The paper label that floats on the stage: "Crewneck · never worn yet". */
export function StageTag({
    children,
    dot = true,
}: {
    readonly children: ReactNode;
    readonly dot?: boolean;
}) {
    return (
        <span className={styles.stageTag}>
            {dot ? <AccentDot /> : null}
            <span>{children}</span>
        </span>
    );
}

interface SwatchProps {
    readonly hex: string;
    readonly label: string;
    readonly selected?: boolean;
    readonly size?: number;
    readonly onClick?: () => void;
    /** Light colors get a faint ring so they don't vanish on paper. */
    readonly light?: boolean;
}

export function ColorSwatch({
    hex,
    label,
    selected = false,
    size = 28,
    onClick,
    light,
}: SwatchProps) {
    const fill = (
        <span
            className={styles.swatchFill}
            style={{
                width: size,
                height: size,
                background: hex,
                boxShadow: light ? "inset 0 0 0 1px rgb(17 17 16 / 0.12)" : undefined,
            }}
        />
    );
    if (!onClick) {
        return (
            <span className={styles.swatch} role="img" aria-label={label}>
                {fill}
            </span>
        );
    }
    return (
        <button
            type="button"
            className={styles.swatch}
            aria-pressed={selected}
            aria-label={label}
            onClick={onClick}
        >
            {fill}
        </button>
    );
}
