import type { CSSProperties, ElementType, ReactNode } from "react";
import styles from "./Text.module.css";

/** The taupe caps label above titles: "48 PIECES", "NEW PIECE". */
export function Kicker({
    children,
    as: Tag = "p",
    style,
}: {
    readonly children: ReactNode;
    readonly as?: ElementType;
    readonly style?: CSSProperties;
}) {
    return (
        <Tag className={styles.kicker} style={style}>
            {children}
        </Tag>
    );
}

interface TitleProps {
    readonly lead?: string;
    readonly emphasis: string;
    readonly trail?: string;
    /** Font size in px; screen titles are 36, sheet titles 28. */
    readonly size?: number;
    readonly as?: ElementType;
    readonly color?: string;
    readonly id?: string;
}

/** A serif title with one italic word: "Fit, *honestly*", "Swap the *shoes*". */
export function EditorialTitle({
    lead = "",
    emphasis,
    trail = "",
    size = 36,
    as: Tag = "h1",
    color,
    id,
}: TitleProps) {
    return (
        <Tag id={id} className={styles.title} style={{ fontSize: size, color }}>
            {lead}
            <em>{emphasis}</em>
            {trail}
        </Tag>
    );
}

/** Splits a name so its last word is italic: "Oatmeal *crewneck*". */
export function NameTitle({
    name,
    size = 36,
    as,
    color,
    id,
}: {
    readonly name: string;
    readonly size?: number;
    readonly as?: ElementType;
    readonly color?: string;
    readonly id?: string;
}) {
    const trimmed = name.trim();
    const space = trimmed.lastIndexOf(" ");
    const lead = space >= 0 ? trimmed.slice(0, space + 1) : "";
    const emphasis = space >= 0 ? trimmed.slice(space + 1) : trimmed;
    return (
        <EditorialTitle
            lead={lead}
            emphasis={emphasis}
            size={size}
            {...(as ? { as } : {})}
            {...(color ? { color } : {})}
            {...(id ? { id } : {})}
        />
    );
}

export function Lede({ children }: { readonly children: ReactNode }) {
    return <p className={styles.lede}>{children}</p>;
}

/** The 6 px terracotta dot: Rediscover, verdicts, stale pieces. */
export function AccentDot() {
    return <span className={styles.dot} aria-hidden />;
}
