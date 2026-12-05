/** Orders lower values first; compares instead of subtracting, so Infinity - Infinity never yields NaN. */
export function ascending(a: number, b: number): number {
    return a < b ? -1 : a > b ? 1 : 0;
}
