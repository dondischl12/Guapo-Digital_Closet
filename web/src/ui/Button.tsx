import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import styles from "./Button.module.css";

export type ButtonVariant =
    | "primary"
    | "outline"
    | "light"
    | "outlineDark"
    | "quiet"
    | "circle"
    | "circleSmall"
    | "circleInk";

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
    readonly variant?: ButtonVariant;
    readonly icon?: LucideIcon;
    /** Fills the row: the capsule buttons under a screen. */
    readonly block?: boolean;
    readonly children?: ReactNode;
}

/**
 * The app's buttons: ink capsule (primary), outlined capsule, light capsule
 * on the dark capture screen, and round icon buttons. A circle button has no
 * visible text, so give it an aria-label.
 */
export function Button({
    variant = "primary",
    icon: Icon,
    block = false,
    className,
    children,
    type = "button",
    ...rest
}: Props) {
    const classes = [styles.button, styles[variant], block ? styles.block : "", className ?? ""]
        .filter(Boolean)
        .join(" ");
    return (
        <button type={type} className={classes} {...rest}>
            {Icon ? <Icon className={styles.icon} strokeWidth={1.6} aria-hidden /> : null}
            {children}
        </button>
    );
}
