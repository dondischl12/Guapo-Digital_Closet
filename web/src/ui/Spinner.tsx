import styles from "./Spinner.module.css";

export function Spinner({ label }: { readonly label?: string }) {
    return (
        <span className={styles.spinner} role={label ? "status" : undefined} aria-label={label} />
    );
}
