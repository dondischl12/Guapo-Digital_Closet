import { useState, type CSSProperties } from "react";
import {
    categoryLabel,
    colorHexString,
    colorLuminance,
    DEMO_PATH_PREFIX,
    dominantColor,
} from "../../core";
import type { GarmentColor, Item } from "../../core";
import { useAccount } from "../../app/AccountContext";
import { usePhotoUrl } from "../../data/photoUrls";
import styles from "./GarmentImage.module.css";

/**
 * A cutout (from the app or the website) is a transparent PNG; a piece that
 * kept its photo's background, a JPEG.
 */
export function isCutout(path: string): boolean {
    return path.toLowerCase().endsWith(".png");
}

/**
 * A garment's photo: the cutout for flat lays, the original for detail.
 * Sample-closet pieces (no photo) and failed loads draw a fabric swatch; a
 * loading piece is a quiet linen block, so the layout never jumps.
 */
export function GarmentImage({
    item,
    variant = "cutout",
    className,
    onAspectRatio,
}: {
    readonly item: Item;
    readonly variant?: "cutout" | "original";
    readonly className?: string;
    /** The loaded picture's width ÷ height. */
    readonly onAspectRatio?: (ratio: number) => void;
}) {
    const { photos } = useAccount();
    const path = variant === "cutout" ? item.cutoutPath : item.imagePath;
    const placeholder = path.startsWith(DEMO_PATH_PREFIX);
    const url = usePhotoUrl(photos, placeholder ? null : path);
    // A failed load retries once with a fresh signed URL (it may have expired
    // while the page sat open), then settles on the swatch.
    const [failure, setFailure] = useState<{ readonly path: string; readonly count: number }>({
        path,
        count: 0,
    });
    const failures = failure.path === path ? failure.count : 0;
    const failed = failures >= 2;

    if (placeholder || failed) {
        return (
            <Swatch
                color={dominantColor(item)}
                label={item.subcategory ?? categoryLabel(item.category).toLowerCase()}
                className={className}
            />
        );
    }
    if (!url) return <div className={`${styles.loading} ${className ?? ""}`} aria-hidden />;
    const framed = variant === "original" || !isCutout(path);
    return (
        <img
            src={url}
            alt=""
            draggable={false}
            decoding="async"
            className={`${styles.image} ${framed ? styles.framed : ""} ${className ?? ""}`}
            onLoad={(event) => {
                const image = event.currentTarget;
                const ratio = image.naturalWidth / image.naturalHeight;
                photos.learnAspectRatio(path, ratio);
                onAspectRatio?.(ratio);
            }}
            onError={() => {
                setFailure({ path, count: failures + 1 });
                if (failures === 0) photos.forget(path);
            }}
        />
    );
}

/**
 * Stand-in for a photo that hasn't loaded or doesn't exist: a fabric swatch
 * in the garment's dominant color, honest about being a placeholder instead
 * of a fake drawing of clothes.
 */
export function Swatch({
    color,
    label,
    className,
}: {
    readonly color: GarmentColor | null;
    readonly label?: string | null;
    readonly className?: string;
}) {
    const base = color ? colorHexString(color) : "var(--linen-mid)";
    const light = (color ? colorLuminance(color) : 0.8) > 0.55;
    return (
        <div
            className={`${styles.swatch} ${light ? styles.light : styles.dark} ${className ?? ""}`}
            style={{ "--swatch": base } as CSSProperties}
            aria-hidden
        >
            {label ? <span className={styles.label}>{label}</span> : null}
        </div>
    );
}
