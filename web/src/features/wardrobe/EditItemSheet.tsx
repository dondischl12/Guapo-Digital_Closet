import { useId, useState } from "react";
import { applyDraft, draftFromItem, isDraftValid } from "../../core";
import type { Item } from "../../core";
import { useAccount } from "../../app/AccountContext";
import { userMessage } from "../../data/errors";
import { Button } from "../../ui/Button";
import { Sheet } from "../../ui/Sheet";
import { Spinner } from "../../ui/Spinner";
import { AccentDot, EditorialTitle } from "../../ui/Text";
import { TagEditor } from "../shared/TagEditor";
import { ConfirmSheet } from "./ConfirmSheet";
import { sameDraft } from "./wardrobe";
import styles from "./EditItemSheet.module.css";

interface Props {
    readonly item: Item;
    readonly open: boolean;
    readonly onClose: () => void;
}

/** Edit an existing piece in a sheet. A port of the iOS EditItemSheet. */
export function EditItemSheet({ item, open, onClose }: Props) {
    // A fresh draft from the saved piece every time it opens.
    const [session, setSession] = useState({ open, key: 0 });
    if (session.open !== open) {
        setSession({ open, key: open ? session.key + 1 : session.key });
    }
    return <EditSession key={session.key} item={item} open={open} onClose={onClose} />;
}

function EditSession({ item, open, onClose }: Props) {
    const { closet } = useAccount();
    const titleId = useId();
    const [draft, setDraft] = useState(() => draftFromItem(item));
    const [triedToSave, setTriedToSave] = useState(false);
    const [saving, setSaving] = useState(false);
    /** Shown in the sheet itself: the page's toasts sit underneath it. */
    const [problem, setProblem] = useState<string | null>(null);
    const [confirmingDiscard, setConfirmingDiscard] = useState(false);
    const changed = !sameDraft(draft, draftFromItem(item));

    const requestClose = () => {
        if (saving) return;
        if (changed) setConfirmingDiscard(true);
        else onClose();
    };

    const save = async () => {
        setTriedToSave(true);
        if (saving || !changed || !isDraftValid(draft)) return;
        setSaving(true);
        setProblem(null);
        try {
            await closet.update(applyDraft(draft, closet.item(item.id) ?? item));
            onClose();
        } catch (error) {
            setProblem(userMessage(error, "save your changes").message);
        } finally {
            setSaving(false);
        }
    };

    return (
        <>
            <ConfirmSheet
                open={open && confirmingDiscard}
                title={{ lead: "Discard your ", emphasis: "changes", trail: "?" }}
                message="Your edits to this piece won't be saved."
                confirmLabel="Discard"
                cancelLabel="Keep editing"
                onConfirm={() => {
                    setConfirmingDiscard(false);
                    onClose();
                }}
                onCancel={() => {
                    setConfirmingDiscard(false);
                }}
            />
            <Sheet open={open} onClose={requestClose} labelledBy={titleId} dismissible={!saving}>
                <form
                    className={styles.form}
                    noValidate
                    onSubmit={(event) => {
                        event.preventDefault();
                        void save();
                    }}
                >
                    <EditorialTitle
                        id={titleId}
                        as="h2"
                        lead="Edit "
                        emphasis="details"
                        size={28}
                    />
                    <TagEditor
                        draft={draft}
                        onChange={setDraft}
                        showsIssues={triedToSave}
                        disabled={saving}
                    />
                    <div className={styles.saveBar}>
                        {problem ? (
                            <p className={styles.problem} role="alert">
                                <AccentDot />
                                <span>{problem}</span>
                            </p>
                        ) : null}
                        <Button
                            type="submit"
                            block
                            // The update is optimistic, so mid-save the draft already
                            // matches the piece: stay lit until it's done.
                            disabled={!changed && !saving}
                            aria-disabled={saving || undefined}
                        >
                            {saving ? (
                                <>
                                    <Spinner />
                                    Saving…
                                </>
                            ) : (
                                "Save changes"
                            )}
                        </Button>
                    </div>
                </form>
            </Sheet>
        </>
    );
}
