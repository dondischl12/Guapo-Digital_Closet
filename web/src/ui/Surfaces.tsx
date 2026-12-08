import type { CSSProperties, ReactNode } from "react";
import styles from "./Surfaces.module.css";

/** The linen stage looks are laid out on. */
export function Linen({
    children,
    style,
    className,
}: {
    readonly children?: ReactNode;
    readonly style?: CSSProperties;
    readonly className?: string;
}) {
    return (
        <div className={`${styles.linen} ${className ?? ""}`} style={style}>
            {children}
        </div>
    );
}

export function Card({
    children,
    className,
}: {
    readonly children: ReactNode;
    readonly className?: string;
}) {
    return <section className={`${styles.card} ${className ?? ""}`}>{children}</section>;
}

export function Divider() {
    return <hr className={styles.divider} />;
}
