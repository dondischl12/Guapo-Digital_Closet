import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { Button } from "./Button";
import styles from "./Sheet.module.css";

interface Props {
    readonly open: boolean;
    readonly onClose: () => void;
    /** Names the dialog for screen readers: the id of its title. */
    readonly labelledBy: string;
    readonly children: ReactNode;
    readonly dark?: boolean;
    /** Takes the whole screen: the capture and mirror-check flows. */
    readonly full?: boolean;
    /** Hidden while a step must not be abandoned (an upload in flight). */
    readonly dismissible?: boolean;
}

/**
 * A modal sheet on the native <dialog>: focus moves in and is trapped,
 * Escape and the backdrop close it, and the page behind stays inert.
 */
export function Sheet({
    open,
    onClose,
    labelledBy,
    children,
    dark,
    full,
    dismissible = true,
}: Props) {
    const ref = useRef<HTMLDialogElement>(null);

    useEffect(() => {
        const dialog = ref.current;
        if (!dialog) return;
        if (open && !dialog.open) dialog.showModal();
        if (!open && dialog.open) dialog.close();
    }, [open]);

    useEffect(() => {
        if (!open) return;
        const previous = document.body.style.overflow;
        document.body.style.overflow = "hidden";
        return () => {
            document.body.style.overflow = previous;
        };
    }, [open]);

    const classes = [styles.sheet, dark ? styles.dark : "", full ? styles.full : ""].join(" ");

    return (
        <dialog
            ref={ref}
            className={classes}
            aria-labelledby={labelledBy}
            onCancel={(event) => {
                event.preventDefault();
                if (dismissible) onClose();
            }}
            onClick={(event) => {
                // A click on the backdrop lands on the dialog element itself.
                if (event.target === ref.current && dismissible) onClose();
            }}
        >
            {open ? (
                <>
                    {full ? null : <div className={styles.grabber} aria-hidden />}
                    <div className={styles.header}>
                        {dismissible ? (
                            <Button
                                variant="circleSmall"
                                icon={X}
                                aria-label="Close"
                                onClick={onClose}
                                style={
                                    dark
                                        ? {
                                              color: "var(--paper)",
                                              boxShadow: "none",
                                              background: "rgb(251 249 245 / 0.12)",
                                          }
                                        : undefined
                                }
                            />
                        ) : (
                            <span style={{ height: "var(--tap)" }} />
                        )}
                    </div>
                    <div className={styles.body}>{children}</div>
                </>
            ) : null}
        </dialog>
    );
}
