/**
 * Task types of Project B (DEC-53): how a configuration line is classified.
 * Pure functions over plain values, used by the validator and by the edit
 * stage so the type is derived in one place and never reinterpreted from the
 * ID or the period later.
 */
import type { ServerKind, TaskDefinition, TaskInput } from './domain';

/**
 * A server ID is a server prefix followed by at least one digit, ignoring case
 * (B.2). The digit requirement keeps `PS`, `PSa` and `PS1x` ordinary tasks.
 */
const SERVER_ID = /^(BS|PS|DS|SS)[0-9]+$/i;

/** The derived part of a definition. */
export type TaskShape = Pick<TaskDefinition, 'kind' | 'serverKind' | 'events'>;

/** Server type declared by an ID, or null when the ID is not a server's. */
export function serverKindOf(id: string): ServerKind | null {
    // Not a string only in a rejected input; the validator reports the ID.
    if (typeof id !== 'string') return null;
    const match = SERVER_ID.exec(id.trim());
    return match === null ? null : (match[1].toUpperCase() as ServerKind);
}

/**
 * Classifies a task line. The ID decides servers; otherwise the period decides,
 * checking that it is an integer first. A period that is not a safe integer
 * (fraction, Infinity, NaN, out of range) or is 0 is aperiodic, so the
 * validator reports only the period, not a second issue about the deadline
 * that a periodic task would add. A positive integer is periodic and a
 * negative integer is sporadic.
 */
export function deriveTaskShape(task: TaskInput): TaskShape {
    const serverKind = serverKindOf(task.id);
    if (serverKind !== null) return { kind: 'server', serverKind, events: [] };
    if (!Number.isSafeInteger(task.period) || task.period === 0) {
        return { kind: 'aperiodic', serverKind, events: [] };
    }
    if (task.period > 0) return { kind: 'periodic', serverKind, events: [] };
    return { kind: 'sporadic', serverKind, events: [] };
}

/** Returns the definition with `kind`, `serverKind` and `events` recomputed. */
export function withDerivedShape(task: TaskInput): TaskDefinition {
    return { ...task, ...deriveTaskShape(task) };
}
