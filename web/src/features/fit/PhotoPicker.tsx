import { useRef, useSyncExternalStore, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Button, type ButtonVariant } from "../../ui/Button";

const COARSE_POINTER = "(pointer: coarse)";

function subscribeCoarsePointer(onChange: () => void) {
    const query = window.matchMedia(COARSE_POINTER);
    query.addEventListener("change", onChange);
    return () => {
        query.removeEventListener("change", onChange);
    };
}

/** True on phones and tablets, where a file input can open the camera directly. */
export function useCameraLikely(): boolean {
    return useSyncExternalStore(
        subscribeCoarsePointer,
        () => window.matchMedia(COARSE_POINTER).matches,
        () => false,
    );
}

/**
 * A capsule button that opens the photo picker. With `camera`, phones go
 * straight to the camera; without it they offer the library (and the camera)
 * and computers open a file dialog. The file goes to `onPick`; nothing is
 * uploaded here.
 */
export function PhotoPickerButton({
    children,
    onPick,
    variant = "primary",
    icon,
    camera = false,
    disabled,
}: {
    readonly children: ReactNode;
    readonly onPick: (file: File) => void;
    readonly variant?: ButtonVariant;
    readonly icon?: LucideIcon;
    readonly camera?: boolean;
    readonly disabled?: boolean;
}) {
    const input = useRef<HTMLInputElement>(null);
    return (
        <>
            <Button
                variant={variant}
                icon={icon}
                block
                disabled={disabled}
                onClick={() => {
                    input.current?.click();
                }}
            >
                {children}
            </Button>
            <input
                ref={input}
                type="file"
                accept="image/*"
                capture={camera ? "environment" : undefined}
                hidden
                tabIndex={-1}
                onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    // Cleared so picking the same photo again still counts as a change.
                    event.currentTarget.value = "";
                    if (file) onPick(file);
                }}
            />
        </>
    );
}
