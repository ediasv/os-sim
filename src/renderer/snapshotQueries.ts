import { summarizeCpuOff } from '../core/cpuOff';
import type {
    DeepReadonly,
    SimulationSnapshot,
    TaskKind,
} from '../core/domain';
import { findEligibleJobs } from '../core/eligibility';

/**
 * The core queries the panels share, memoized per snapshot. Snapshots are
 * immutable once published (DEC-23), so the object itself is a safe key: each
 * panel projects the same snapshot on every tick, and stepping back to a
 * recorded step hands over the same object again. The core stays the only
 * place that decides eligibility and CPU-off intervals; this only avoids
 * asking twice. A `WeakMap` does not keep discarded snapshots alive.
 */
type Snapshot = DeepReadonly<SimulationSnapshot>;

function memoize<R>(query: (snapshot: Snapshot) => R) {
    const cache = new WeakMap<Snapshot, R>();
    return (snapshot: Snapshot): R => {
        let result = cache.get(snapshot);
        if (result === undefined) {
            result = query(snapshot);
            cache.set(snapshot, result);
        }
        return result;
    };
}

export const eligibleJobs = memoize(findEligibleJobs);
export const cpuOffSummary = memoize(summarizeCpuOff);

/**
 * Text of an absolute deadline. A request without deadline has `Infinity`
 * (DEC-53), which must never reach the screen as a word of code.
 */
export function formatDeadline(deadline: number): string {
    return Number.isFinite(deadline) ? String(deadline) : 'sem prazo';
}

/**
 * Period of a task line as read by a person: an aperiodic task has none and a
 * sporadic one stores its minimum interval as a negative number (DEC-53), so
 * the raw value would mislead. Without a kind the value is shown as is.
 */
export function describePeriod(task: {
    readonly kind?: TaskKind;
    readonly period: number;
}): string {
    if (task.kind === 'aperiodic') return 'sem período';
    if (task.kind === 'sporadic') {
        return `intervalo mínimo ${Math.abs(task.period)}`;
    }
    return String(task.period);
}

/**
 * Period phrase of a task card: `describePeriod` alone read as "período sem
 * período" for an aperiodic task, so only a periodic task gets the noun.
 */
export function describePeriodPhrase(task: {
    readonly kind?: TaskKind;
    readonly period: number;
}): string {
    const text = describePeriod(task);
    return task.kind === 'aperiodic' || task.kind === 'sporadic'
        ? text
        : `período ${text}`;
}

/** Relative deadline of a task line; 0 means none for requests (DEC-53). */
export function describeDeadline(task: { readonly deadline: number }): string {
    return task.deadline === 0 ? 'sem prazo' : String(task.deadline);
}
