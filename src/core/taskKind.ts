/**
 * Task types of Project B (DEC-53): how a configuration line is classified and
 * how a sporadic task's `lista_eventos` is read. Pure functions over plain
 * values, used by the validator and by the edit stage so the type is derived in
 * one place and never reinterpreted from the ID or the period later.
 */
import type { ServerKind, TaskDefinition, TaskInput } from './domain';

/** Most arrival instants a sporadic task may list (B.1.3, professor). */
export const MAX_SPORADIC_EVENTS = 100;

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
 * negative integer is sporadic. The event list is read only for sporadic
 * tasks, and only when it is valid: an invalid list is reported by the
 * validator, so here it yields no events instead of throwing.
 */
export function deriveTaskShape(task: TaskInput): TaskShape {
    const serverKind = serverKindOf(task.id);
    if (serverKind !== null) return { kind: 'server', serverKind, events: [] };
    if (!Number.isSafeInteger(task.period) || task.period === 0) {
        return { kind: 'aperiodic', serverKind, events: [] };
    }
    if (task.period > 0) return { kind: 'periodic', serverKind, events: [] };
    const parsed = parseSporadicEvents(task.rawEvents, task.period);
    return {
        kind: 'sporadic',
        serverKind,
        events: parsed.ok ? parsed.events : [],
    };
}

/** Returns the definition with `kind`, `serverKind` and `events` recomputed. */
export function withDerivedShape(task: TaskInput): TaskDefinition {
    return { ...task, ...deriveTaskShape(task) };
}

export type SporadicEventsResult =
    | { readonly ok: true; readonly events: readonly number[] }
    | { readonly ok: false; readonly reason: string };

/**
 * Reads `instante01,instante02,...`: integers at or above 0, relative to the
 * arrival, strictly increasing, at most 100, and at least `|period|` apart
 * (B.1.3). Reports the first problem found, in Portuguese for the user.
 * Violating the minimum interval is an error, not a warning: a task that
 * breaks it is not sporadic (proposal DEC-53, open with the professor).
 */
export function parseSporadicEvents(
    raw: string,
    period: number,
): SporadicEventsResult {
    if (raw.trim() === '') {
        return {
            ok: false,
            reason: 'a lista de uma tarefa esporádica não pode ser vazia; informe ao menos um instante.',
        };
    }
    const events: number[] = [];
    for (const piece of raw.split(',')) {
        const text = piece.trim();
        if (/^-\d+$/.test(text)) {
            return {
                ok: false,
                reason: `o instante ${text} é negativo; esperado um inteiro maior ou igual a 0.`,
            };
        }
        const value = /^\d+$/.test(text) ? Number(text) : Number.NaN;
        if (!Number.isSafeInteger(value)) {
            return {
                ok: false,
                reason: `o instante "${text}" não é um inteiro maior ou igual a 0.`,
            };
        }
        events.push(value);
    }
    if (events.length > MAX_SPORADIC_EVENTS) {
        return {
            ok: false,
            reason: `a lista tem ${events.length} instantes; o máximo é ${MAX_SPORADIC_EVENTS}.`,
        };
    }
    const minimum = Math.abs(period);
    for (let i = 1; i < events.length; i++) {
        const previous = events[i - 1];
        const current = events[i];
        if (current <= previous) {
            return {
                ok: false,
                reason: `os instantes devem ser estritamente crescentes; ${current} vem depois de ${previous}.`,
            };
        }
        if (current - previous < minimum) {
            return {
                ok: false,
                reason: `os instantes ${previous} e ${current} distam ${current - previous}, menos que o intervalo mínimo ${minimum} (valor absoluto do período).`,
            };
        }
    }
    return { ok: true, events };
}
