import { Chip, ChipRow } from "../../ui/Chip";
import { upperKinds, type UpperKind } from "../../core/looks/layering";
export function KindFilter({
    kinds,
    value,
    select,
}: {
    readonly kinds: readonly UpperKind[];
    readonly value: UpperKind | undefined;
    readonly select: (kind: UpperKind | undefined) => void;
}) {
    if (kinds.length < 2) return null;
    return (
        <ChipRow label="Garment type">
            <Chip
                selected={!value}
                onClick={() => {
                    select(undefined);
                }}
            >
                All types
            </Chip>
            {kinds.map((kind) => (
                <Chip
                    key={kind}
                    selected={value === kind}
                    onClick={() => {
                        select(value === kind ? undefined : kind);
                    }}
                >
                    {upperKinds[kind].title}
                </Chip>
            ))}
        </ChipRow>
    );
}
