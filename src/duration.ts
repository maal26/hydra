const UNITS = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

type Unit = keyof typeof UNITS;

export type Duration = number | `${number}${Unit}`;

export function toMs(duration: Duration): number {
    if (typeof duration === 'number') {
        return duration;
    }

    const match = /^(\d+(?:\.\d+)?)(ms|s|m|h|d)$/.exec(duration);

    if (!match) {
        throw new TypeError(`Invalid duration: "${duration}"`);
    }

    return Math.round(Number(match[1]) * UNITS[match[2] as Unit]);
}
