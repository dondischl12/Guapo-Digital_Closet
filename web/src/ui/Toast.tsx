import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import styles from "./Toast.module.css";

/** The open modal sheet on top, if any: everything outside it is inert. */
function topModal(): HTMLDialogElement | null {
    const open = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).filter(
        (dialog) => dialog.matches(":modal"),
    );
    return open.at(-1) ?? null;
}

/**
 * A modal <dialog> makes the rest of the page inert and sits above it, so a
 * toast outside it could be neither seen nor read out. Toasts render inside
 * the open sheet instead, and move back to the page when it closes.
 */
function useToastHost(): HTMLDialogElement | null {
    const [host, setHost] = useState<HTMLDialogElement | null>(null);
    useEffect(() => {
        const update = () => {
            setHost(topModal());
        };
        update();
        const observer = new MutationObserver(update);
        observer.observe(document.body, {
            subtree: true,
            attributes: true,
            attributeFilter: ["open"],
        });
        return () => {
            observer.disconnect();
        };
    }, []);
    return host;
}

interface ToastApi {
    readonly show: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

interface Toast {
    readonly id: number;
    readonly message: string;
}

/** One-line messages above the tab bar, read out by screen readers. */
export function ToastProvider({ children }: { readonly children: ReactNode }) {
    const [toasts, setToasts] = useState<readonly Toast[]>([]);
    const next = useRef(0);

    const show = useCallback((message: string) => {
        const id = next.current++;
        setToasts((current) => [
            ...current.filter((toast) => toast.message !== message),
            { id, message },
        ]);
        window.setTimeout(() => {
            setToasts((current) => current.filter((toast) => toast.id !== id));
        }, 4500);
    }, []);

    const api = useMemo(() => ({ show }), [show]);

    const host = useToastHost();
    const region = (
        <div className={styles.region} role="status" aria-live="polite">
            {toasts.map((toast) => (
                <div key={toast.id} className={styles.toast}>
                    {toast.message}
                </div>
            ))}
        </div>
    );

    return (
        <ToastContext.Provider value={api}>
            {children}
            {host ? createPortal(region, host) : region}
        </ToastContext.Provider>
    );
}

export function useToast(): ToastApi {
    const api = useContext(ToastContext);
    if (!api) throw new Error("useToast needs a ToastProvider");
    return api;
}
