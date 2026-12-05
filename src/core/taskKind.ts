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
 * Classifies a task line. The ID decides servers; otherwise the sign of the
 * period decides. Only an exact negative integer declares a sporadic task; any
 * other non-positive or non-numeric period is reported by the validator, and
 * here it falls to aperiodic so it raises no second, misleading issue.
 */
export function deriveTaskShape(task: TaskInput): TaskShape {
    const serverKind = serverKindOf(task.id);
    if (serverKind !== null) return { kind: 'server', serverKind, events: [] };
    if (task.period > 0) return { kind: 'periodic', serverKind, events: [] };
    if (!(Number.isSafeInteger(task.period) && task.period < 0)) {
        return { kind: 'aperiodic', serverKind, events: [] };
    }
    return { kind: 'sporadic', serverKind, events: [] };
}

/** Returns the definition with `kind`, `serverKind` and `events` recomputed. */
export function withDerivedShape(task: TaskInput): TaskDefinition {
    return { ...task, ...deriveTaskShape(task) };
}
