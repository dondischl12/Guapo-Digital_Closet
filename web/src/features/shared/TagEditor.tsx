import { kindKeys, upperKinds, upperKind, type UpperKind } from "../../core/looks/layering";
import {
    useState,
    useId,
    useLayoutEffect,
    useRef,
    type KeyboardEvent,
    type ReactNode,
    type RefObject,
} from "react";
import {
    categoryLabel,
    colorHexString,
    colorLabel,
    colorLuminance,
    DRAFT_MAX_COLORS,
    DRAFT_MAX_VIBES,
    draftIssueMessage,
    draftIssues,
    fitLabel,
    FORMALITY_RANGE,
    formalityLabel,
    GARMENT_CATEGORIES,
    GARMENT_COLORS,
    GARMENT_FITS,
    GARMENT_PATTERNS,
    patternLabel,
    seasonLabel,
    SEASONS,
    suggestedSubcategories,
    toggleDraftColor,
    toggleDraftSeason,
    toggleDraftVibe,
    vibeLabel,
    VIBES,
    warmthLabel,
} from "../../core";
import type { GarmentCategory, GarmentColor, IntRange, ItemDraft } from "../../core";
import { Chip, ChipRow } from "../../ui/Chip";
import { AccentDot, Kicker } from "../../ui/Text";
import styles from "./TagEditor.module.css";

/**
 * Grows a textarea with its text, up to its CSS max-height. Browsers with
 * `field-sizing: content` do this themselves.
 */
export function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string): void {
    useLayoutEffect(() => {
        const field = ref.current;
        if (!field || CSS.supports("field-sizing", "content")) return;
        field.style.height = "auto";
        field.style.height = `${String(field.scrollHeight)}px`;
    }, [ref, value]);
}

/** The database's limits on the free-text fields (`items` CHECKs, in characters). */
const usage: Record<UpperKind, string> = {
    base: "Under a shirt, knit or hoodie",
    tee: "On its own or under a layer",
    shirt: "On its own, over an undershirt or under a knit",
    hood: "On its own or over a lighter top",
    over: "On its own or over a lighter top",
    knit: "On its own or over a lighter top",
    jacket: "Outside a shirt or mid-layer",
    coat: "Outside a shirt or mid-layer",
};
const MAX_SHORT_TEXT = 40;
const MAX_FIT_NOTES = 1000;

/**
 * Every editable fact about a piece, prefilled by the tagger (Add a piece)
 * or from the saved item (Edit details). Validation lives in core's
 * ItemDraft; this shows its messages once `showsIssues` is set, after the
 * first save attempt. A port of the iOS TagEditor.
 */
export function TagEditor({
    draft,
    onChange,
    showsFitNotes = true,
    showsIssues = false,
    disabled = false,
}: {
    readonly draft: ItemDraft;
    readonly onChange: (draft: ItemDraft) => void;
    readonly showsFitNotes?: boolean;
    readonly showsIssues?: boolean;
    /** While saving: every control is disabled, nothing is hidden. */
    readonly disabled?: boolean;
}) {
    const id = useId();
    const notes = useRef<HTMLTextAreaElement>(null);
    useAutoGrow(notes, draft.fitNotes);
    const [changingType, setChangingType] = useState(!draft.subcategory);
    const kind = upperKind(draft.category, draft.subcategory, draft.name);
    const issues = showsIssues ? draftIssues(draft) : [];
    const set = (patch: Partial<ItemDraft>) => {
        onChange({ ...draft, ...patch });
    };

    return (
        <fieldset className={styles.fieldset} disabled={disabled}>
            <div className={styles.editor}>
                <Section title="Name" htmlFor={`${id}-name`}>
                    <TextField
                        id={`${id}-name`}
                        className={styles.nameInput}
                        value={draft.name}
                        placeholder="Brown quarter-zip"
                        autoCapitalize="sentences"
                        invalid={issues.includes("nameMissing") || issues.includes("nameTooLong")}
                        onChange={(name) => {
                            set({ name });
                        }}
                    />
                </Section>

                <details
                    className={styles.more}
                    open={changingType}
                    onToggle={(event) => {
                        setChangingType(event.currentTarget.open);
                    }}
                >
                    <summary>
                        <Kicker>Garment · Change</Kicker>
                        <strong>{draft.subcategory || categoryLabel(draft.category)}</strong>
                        {kind && <span>{usage[kind]}</span>}
                    </summary>
                    <Section title="Garment group" groupId={id + "-category"}>
                        <ChoiceGroup labelledBy={id + "-category"}>
                            {kindKeys.map((k) => (
                                <Chip
                                    key={k}
                                    selected={kind === k}
                                    onClick={() => {
                                        if (kind === k && draft.subcategory) return;
                                        const group = upperKinds[k];
                                        set({
                                            category:
                                                group.slot === "outerwear" ? "outerwear" : "top",
                                            subcategory: group.types[0],
                                            warmth: group.warmth,
                                            fabric:
                                                draft.subcategory === draft.fabric + " jacket" &&
                                                ["denim", "leather", "suede"].includes(draft.fabric)
                                                    ? ""
                                                    : draft.fabric,
                                            singleShoe: false,
                                        });
                                    }}
                                >
                                    {upperKinds[k].title}
                                </Chip>
                            ))}
                            {GARMENT_CATEGORIES.filter((c) => c !== "top" && c !== "outerwear").map(
                                (category) => (
                                    <Chip
                                        key={category}
                                        selected={draft.category === category}
                                        onClick={() => {
                                            if (draft.category !== category)
                                                set({
                                                    category,
                                                    subcategory: "",
                                                    singleShoe: false,
                                                    warmth: null,
                                                });
                                        }}
                                    >
                                        {categoryLabel(category)}
                                    </Chip>
                                ),
                            )}
                        </ChoiceGroup>
                    </Section>
                    <Section title="Type" htmlFor={`${id}-type`}>
                        <TextField
                            id={`${id}-type`}
                            value={draft.subcategory}
                            placeholder={suggestedSubcategories(draft.category)[0] ?? "type"}
                            autoCapitalize="none"
                            maxLength={MAX_SHORT_TEXT}
                            onChange={(subcategory) => {
                                set({ subcategory });
                            }}
                        />
                        <Suggestions
                            kind={kind}
                            category={draft.category}
                            value={draft.subcategory}
                            onPick={(subcategory) => {
                                if (subcategory === draft.subcategory) return;
                                const warmth = ["rain shell", "windbreaker"].includes(subcategory)
                                    ? 2
                                    : ["parka", "puffer"].includes(subcategory)
                                      ? 5
                                      : kind
                                        ? upperKinds[kind].warmth
                                        : draft.warmth;
                                const material = [
                                    "suede jacket",
                                    "denim jacket",
                                    "leather jacket",
                                ].includes(subcategory)
                                    ? subcategory.split(" ")[0]
                                    : undefined;
                                set({
                                    subcategory,
                                    warmth,
                                    fabric:
                                        material ??
                                        (draft.subcategory === draft.fabric + " jacket" &&
                                        ["denim", "leather", "suede"].includes(draft.fabric)
                                            ? ""
                                            : draft.fabric),
                                });
                            }}
                        />
                    </Section>
                </details>
                {draft.category === "shoes" ? (
                    <Section
                        title="The photo shows"
                        groupId={`${id}-shoes`}
                        note="One shoe is drawn as a pair in your looks."
                    >
                        <ChoiceGroup labelledBy={`${id}-shoes`}>
                            <Chip
                                selected={!draft.singleShoe}
                                onClick={() => {
                                    set({ singleShoe: false });
                                }}
                            >
                                A pair
                            </Chip>
                            <Chip
                                selected={draft.singleShoe}
                                onClick={() => {
                                    set({ singleShoe: true });
                                }}
                            >
                                One shoe
                            </Chip>
                        </ChoiceGroup>
                    </Section>
                ) : null}

                <Section title="Warmth" groupId={id + "-warmth"}>
                    <ChoiceGroup labelledBy={id + "-warmth"}>
                        {[1, 2, 3, 4, 5].map((level) => (
                            <Chip
                                key={level}
                                selected={draft.warmth === level}
                                onClick={() => {
                                    set({ warmth: draft.warmth === level ? null : level });
                                }}
                            >
                                {warmthLabel(level)}
                            </Chip>
                        ))}
                    </ChoiceGroup>
                </Section>
                <Section
                    title="Colors"
                    groupId={`${id}-colors`}
                    note={`Up to ${DRAFT_MAX_COLORS}. Pick the main color first.`}
                >
                    <div className={styles.swatches} role="group" aria-labelledby={`${id}-colors`}>
                        {GARMENT_COLORS.map((color) => (
                            <ColorButton
                                key={color}
                                color={color}
                                position={draft.colors.indexOf(color)}
                                full={draft.colors.length >= DRAFT_MAX_COLORS}
                                onToggle={() => {
                                    onChange(toggleDraftColor(draft, color));
                                }}
                            />
                        ))}
                    </div>
                    {draft.colors.length > 0 ? (
                        <p className={styles.picked}>{draft.colors.map(colorLabel).join(" · ")}</p>
                    ) : null}
                </Section>

                <details className={styles.more}>
                    <summary>Fit, fabric &amp; other details</summary>
                    <div className={styles.editor}>
                        <Section title="Pattern" groupId={`${id}-pattern`}>
                            <ChoiceGroup labelledBy={`${id}-pattern`}>
                                {GARMENT_PATTERNS.map((pattern) => (
                                    <Chip
                                        key={pattern}
                                        selected={draft.pattern === pattern}
                                        onClick={() => {
                                            set({
                                                pattern: draft.pattern === pattern ? null : pattern,
                                            });
                                        }}
                                    >
                                        {patternLabel(pattern)}
                                    </Chip>
                                ))}
                            </ChoiceGroup>
                        </Section>

                        <Section title="Fit" groupId={`${id}-fit`}>
                            <ChoiceGroup labelledBy={`${id}-fit`}>
                                {GARMENT_FITS.map((fit) => (
                                    <Chip
                                        key={fit}
                                        selected={draft.fit === fit}
                                        onClick={() => {
                                            set({ fit: draft.fit === fit ? null : fit });
                                        }}
                                    >
                                        {fitLabel(fit)}
                                    </Chip>
                                ))}
                            </ChoiceGroup>
                        </Section>

                        <Section
                            title="Formality"
                            groupId={`${id}-formality`}
                            note={
                                draft.formality === null
                                    ? undefined
                                    : formalityLabel(draft.formality)
                            }
                        >
                            <Scale
                                labelledBy={`${id}-formality`}
                                name="Formality"
                                range={FORMALITY_RANGE}
                                value={draft.formality}
                                describe={formalityLabel}
                                onChange={(formality) => {
                                    set({ formality });
                                }}
                            />
                        </Section>

                        <Section title="Seasons" groupId={`${id}-seasons`}>
                            <ChoiceGroup labelledBy={`${id}-seasons`}>
                                {SEASONS.map((season) => (
                                    <Chip
                                        key={season}
                                        selected={draft.seasons.includes(season)}
                                        onClick={() => {
                                            onChange(toggleDraftSeason(draft, season));
                                        }}
                                    >
                                        {seasonLabel(season)}
                                    </Chip>
                                ))}
                            </ChoiceGroup>
                        </Section>

                        <Section
                            title="Vibe"
                            groupId={`${id}-vibe`}
                            note={`Up to ${DRAFT_MAX_VIBES}.`}
                        >
                            <ChoiceGroup labelledBy={`${id}-vibe`}>
                                {VIBES.map((vibe) => {
                                    const selected = draft.vibes.includes(vibe);
                                    return (
                                        <Chip
                                            key={vibe}
                                            selected={selected}
                                            disabled={
                                                !selected && draft.vibes.length >= DRAFT_MAX_VIBES
                                            }
                                            onClick={() => {
                                                onChange(toggleDraftVibe(draft, vibe));
                                            }}
                                        >
                                            {vibeLabel(vibe)}
                                        </Chip>
                                    );
                                })}
                            </ChoiceGroup>
                        </Section>

                        <div className={styles.pair}>
                            <Section title="Fabric" htmlFor={`${id}-fabric`}>
                                <TextField
                                    id={`${id}-fabric`}
                                    value={draft.fabric}
                                    placeholder="cotton"
                                    autoCapitalize="none"
                                    maxLength={MAX_SHORT_TEXT}
                                    onChange={(fabric) => {
                                        set({ fabric });
                                    }}
                                />
                            </Section>
                            <Section title="Brand" htmlFor={`${id}-brand`}>
                                <TextField
                                    id={`${id}-brand`}
                                    value={draft.brand}
                                    placeholder="Optional"
                                    autoCapitalize="words"
                                    maxLength={MAX_SHORT_TEXT}
                                    onChange={(brand) => {
                                        set({ brand });
                                    }}
                                />
                            </Section>
                        </div>

                        {showsFitNotes ? (
                            <Section
                                title="Fit notes"
                                htmlFor={`${id}-notes`}
                                note="How it fits you, in your words."
                            >
                                <div className={styles.field}>
                                    <textarea
                                        ref={notes}
                                        id={`${id}-notes`}
                                        className={`${styles.input} ${styles.notes}`}
                                        value={draft.fitNotes}
                                        placeholder="Hem sits high on me; best with high-rise bottoms."
                                        rows={2}
                                        maxLength={MAX_FIT_NOTES}
                                        onChange={(event) => {
                                            set({ fitNotes: event.target.value });
                                        }}
                                    />
                                    <span className={styles.rule} aria-hidden />
                                </div>
                            </Section>
                        ) : null}
                    </div>
                </details>
                {/* Always rendered, so the first messages are announced as they appear. */}
                <ul className={styles.issues} aria-live="polite">
                    {issues.map((issue) => (
                        <li key={issue} className={styles.issue}>
                            <AccentDot />
                            <span>{draftIssueMessage(issue)}</span>
                        </li>
                    ))}
                </ul>
            </div>
        </fieldset>
    );
}

// MARK: Pieces

/** A caps title (a label for a field, or a group's name), an optional note, the control. */
function Section({
    title,
    htmlFor,
    groupId,
    note,
    children,
}: {
    readonly title: string;
    /** For a text field: the title becomes its <label>. */
    readonly htmlFor?: string;
    /** For a group of choices: the title's id, which the group points at. */
    readonly groupId?: string;
    readonly note?: string | undefined;
    readonly children: ReactNode;
}) {
    return (
        <div className={styles.section}>
            <div className={styles.sectionHeader}>
                {htmlFor ? (
                    <label htmlFor={htmlFor} className={styles.sectionTitle}>
                        <Kicker as="span">{title}</Kicker>
                    </label>
                ) : (
                    <span id={groupId} className={styles.sectionTitle}>
                        <Kicker as="span">{title}</Kicker>
                    </span>
                )}
                {note ? <span className={styles.note}>{note}</span> : null}
            </div>
            {children}
        </div>
    );
}

function ChoiceGroup({
    labelledBy,
    children,
}: {
    readonly labelledBy: string;
    readonly children: ReactNode;
}) {
    return (
        <div className={styles.choices} role="group" aria-labelledby={labelledBy}>
            {children}
        </div>
    );
}

/** Return closes the keyboard, like the app's Done: it never submits half a form. */
function blurOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && !event.nativeEvent.isComposing) {
        event.preventDefault();
        event.currentTarget.blur();
    }
}

function TextField({
    id,
    value,
    placeholder,
    onChange,
    className,
    autoCapitalize,
    maxLength,
    invalid = false,
}: {
    readonly id: string;
    readonly value: string;
    readonly placeholder: string;
    readonly onChange: (value: string) => void;
    readonly className?: string;
    readonly autoCapitalize: "none" | "sentences" | "words";
    readonly maxLength?: number;
    readonly invalid?: boolean;
}) {
    return (
        <div className={styles.field}>
            <input
                id={id}
                type="text"
                className={`${styles.input} ${className ?? ""}`}
                value={value}
                placeholder={placeholder}
                autoCapitalize={autoCapitalize}
                autoComplete="off"
                spellCheck={autoCapitalize !== "none"}
                enterKeyHint="done"
                maxLength={maxLength}
                aria-invalid={invalid || undefined}
                onKeyDown={blurOnEnter}
                onChange={(event) => {
                    onChange(event.target.value);
                }}
            />
            <span className={styles.rule} aria-hidden />
        </div>
    );
}

/**
 * The category's common types as one scrolling row (tops alone have 16).
 * Opens centered on the current type; a new category starts from its first.
 */
function Suggestions({
    kind,
    category,
    value,
    onPick,
}: {
    readonly kind: UpperKind | undefined;
    readonly category: GarmentCategory;
    readonly value: string;
    readonly onPick: (suggestion: string) => void;
}) {
    const wrapper = useRef<HTMLDivElement>(null);
    const shownCategory = useRef<GarmentCategory | null>(null);
    const current = value.trim().toLowerCase();

    useLayoutEffect(() => {
        const row = wrapper.current?.firstElementChild;
        if (!(row instanceof HTMLElement)) return;
        const previous = shownCategory.current;
        shownCategory.current = category;
        if (previous !== null && previous !== category) {
            row.scrollLeft = 0;
            return;
        }
        // Scrolls the row only: scrollIntoView would also scroll the sheet.
        const selected = row.querySelector<HTMLElement>('[aria-pressed="true"]');
        if (selected) {
            row.scrollLeft = selected.offsetLeft - (row.clientWidth - selected.offsetWidth) / 2;
        }
    }, [category, kind]);

    return (
        <div ref={wrapper} className={styles.suggestions}>
            <ChipRow label={`Common ${categoryLabel(category).toLowerCase()} types`}>
                {(kind ? upperKinds[kind].types : suggestedSubcategories(category)).map(
                    (suggestion) => (
                        <Chip
                            key={suggestion}
                            selected={current === suggestion}
                            onClick={() => {
                                onPick(suggestion);
                            }}
                        >
                            {suggestion}
                        </Chip>
                    ),
                )}
            </ChipRow>
        </div>
    );
}

function ColorButton({
    color,
    position,
    full,
    onToggle,
}: {
    readonly color: GarmentColor;
    /** Index in the draft's colors, or -1. */
    readonly position: number;
    readonly full: boolean;
    readonly onToggle: () => void;
}) {
    const selected = position >= 0;
    const role = position === 0 ? "main color" : `color ${position + 1}`;
    return (
        <button
            type="button"
            className={styles.colorButton}
            aria-pressed={selected}
            aria-label={selected ? `${colorLabel(color)}, ${role}` : colorLabel(color)}
            disabled={!selected && full}
            onClick={onToggle}
        >
            <span
                className={`${styles.colorFill} ${colorLuminance(color) > 0.8 ? styles.colorLight : ""}`}
                style={{ background: colorHexString(color) }}
            />
            {selected ? (
                <span className={styles.colorBadge} aria-hidden>
                    {position + 1}
                </span>
            ) : null}
        </button>
    );
}

/** 1 to 5 as a row of capsules; picking the current step clears it. */
function Scale({
    labelledBy,
    name,
    range,
    value,
    describe,
    onChange,
}: {
    readonly labelledBy: string;
    readonly name: string;
    readonly range: IntRange;
    readonly value: number | null;
    readonly describe: (step: number) => string;
    readonly onChange: (value: number | null) => void;
}) {
    const steps = Array.from({ length: range.max - range.min + 1 }, (_, i) => range.min + i);
    return (
        <div className={styles.scale} role="group" aria-labelledby={labelledBy}>
            {steps.map((step) => {
                const selected = value === step;
                return (
                    <button
                        key={step}
                        type="button"
                        className={styles.step}
                        aria-pressed={selected}
                        aria-label={`${name} ${step}: ${describe(step)}`}
                        onClick={() => {
                            onChange(selected ? null : step);
                        }}
                    >
                        {step}
                    </button>
                );
            })}
        </div>
    );
}
