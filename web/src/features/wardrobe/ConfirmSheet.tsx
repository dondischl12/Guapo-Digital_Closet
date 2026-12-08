import { useId } from "react";
import { Button } from "../../ui/Button";
import { Sheet } from "../../ui/Sheet";
import { EditorialTitle, Lede } from "../../ui/Text";
import styles from "./ConfirmSheet.module.css";

/**
 * Asks once before something that can't be taken back: deleting a piece,
 * dropping unsaved edits. The web's take on the app's confirmation dialog.
 *
 * Render it as a sibling placed before any sheet it sits on top of, not
 * inside one, so closing both at once restores the page in order.
 */
export function ConfirmSheet({
    open,
    title,
    message,
    confirmLabel,
    cancelLabel = "Cancel",
    onConfirm,
    onCancel,
}: {
    readonly open: boolean;
    /** The title's parts; the emphasis is set in italics: "Delete *Camel trench*?" */
    readonly title: { readonly lead: string; readonly emphasis: string; readonly trail?: string };
    readonly message?: string;
    readonly confirmLabel: string;
    readonly cancelLabel?: string;
    readonly onConfirm: () => void;
    readonly onCancel: () => void;
}) {
    const titleId = useId();
    return (
        <Sheet open={open} onClose={onCancel} labelledBy={titleId}>
            <div className={styles.content}>
                <EditorialTitle
                    id={titleId}
                    as="h2"
                    lead={title.lead}
                    emphasis={title.emphasis}
                    {...(title.trail ? { trail: title.trail } : {})}
                    size={28}
                />
                {message ? <Lede>{message}</Lede> : null}
                <div className={styles.actions}>
                    <Button block onClick={onConfirm}>
                        {confirmLabel}
                    </Button>
                    <Button variant="quiet" onClick={onCancel}>
                        {cancelLabel}
                    </Button>
                </div>
            </div>
        </Sheet>
    );
}
