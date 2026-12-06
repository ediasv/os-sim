/**
 * Utilization-based schedulability test of Project B (B.3, DEC-54): a pure
 * function of a set of tasks, the algorithm and the CPU count. The loader
 * applies it task by task; the edit stage uses the same functions so both
 * report the same numbers. The test is sufficient, not exact.
 */
import type { AlgorithmId, TaskDefinition } from './domain';

/** Fields of a definition the test reads. */
type TestedTask = Pick<
    TaskDefinition,
    'kind' | 'serverKind' | 'duration' | 'period'
>;

/**
 * Whether a sporadic task still counts as C/|period| when the system has a
 * server. Proposal (DEC-54): it does not, since the server's own C/P already
 * covers it. Open with the professor; flipping this one constant changes the
 * rule everywhere.
 */
export const SPORADIC_COUNTS_WITH_SERVER = false;

/** Tolerance so a sum that is exactly the ceiling is not refused by rounding. */
const EPSILON = 1e-9;

export interface Utilization {
    readonly value: number;
    /** Number of terms summed; the RM ceiling depends on it. */
    readonly terms: number;
}

/**
 * Sums the utilization terms: periodic C/P; PS, DS and SS servers C/P; BS none
 * (no capacity); sporadic C/|period| unless a server exists (see
 * `SPORADIC_COUNTS_WITH_SERVER`); aperiodic none (no period). A BS adds no
 * term, so it does not count in `terms` either. `systemHasServer` tells that a
 * server exists in the configuration even though it is not in `tasks`, so the
 * loader, which tests task by task, judges a sporadic task the same way whether
 * its server is listed before or after it.
 */
export function utilizationOf(
    tasks: readonly TestedTask[],
    systemHasServer = false,
): Utilization {
    const hasServer =
        systemHasServer || tasks.some((task) => task.kind === 'server');
    let value = 0;
    let terms = 0;
    for (const task of tasks) {
        const counts =
            task.kind === 'periodic' ||
            (task.kind === 'server' && task.serverKind !== 'BS') ||
            (task.kind === 'sporadic' &&
                (!hasServer || SPORADIC_COUNTS_WITH_SERVER));
        if (!counts) continue;
        value += task.duration / Math.abs(task.period);
        terms++;
    }
    return { value, terms };
}

/**
 * Ceiling for `terms` summed terms on `cpuCount` CPUs: EDF `m`; RM
 * `m * n * (2^(1/n) - 1)` (professor: the algorithm's ceiling times the number
 * of CPUs). With no terms the sum is 0, so the ceiling is `m` and anything
 * passes.
 */
export function utilizationCeiling(
    algorithm: AlgorithmId,
    cpuCount: number,
    terms: number,
): number {
    if (algorithm === 'EDF' || terms === 0) return cpuCount;
    return cpuCount * terms * (2 ** (1 / terms) - 1);
}

export interface SchedulabilityVerdict {
    readonly accepted: boolean;
    /** Utilization of the tasks already accepted. */
    readonly before: number;
    /** Utilization with the candidate included. */
    readonly after: number;
    /** Ceiling for the set with the candidate included. */
    readonly ceiling: number;
}

/**
 * Tests whether `candidate` may join `accepted` (garantia dinâmica: a task that
 * fails is refused and the accepted ones stay). Recomputes the sum over the
 * whole set so a server arriving after a sporadic task releases it.
 * `systemHasServer` is true when the configuration holds a server anywhere,
 * accepted or not yet reached (DEC-54 item 4).
 */
export function admitTask(
    accepted: readonly TestedTask[],
    candidate: TestedTask,
    algorithm: AlgorithmId,
    cpuCount: number,
    systemHasServer = false,
): SchedulabilityVerdict {
    const before = utilizationOf(accepted, systemHasServer).value;
    const { value: after, terms } = utilizationOf(
        [...accepted, candidate],
        systemHasServer,
    );
    const ceiling = utilizationCeiling(algorithm, cpuCount, terms);
    return { accepted: after <= ceiling + EPSILON, before, after, ceiling };
}

/** The parameters of a task set the test judges: the tasks and the system. */
export interface TestedSystem {
    readonly tasks: readonly TestedTask[];
    readonly algorithm: AlgorithmId;
    readonly cpuCount: number;
}

/**
 * Tests an edit of the running set (B.3, DEC-59): `before` is the set in force,
 * `after` the one the edit would leave. The edit is refused only when it makes
 * things worse (utilization rises or the ceiling falls) and the result is over
 * the ceiling, so a set that is already over, such as one built without the
 * loader, can still be repaired step by step instead of being frozen.
 */
export function judgeChange(
    before: TestedSystem,
    after: TestedSystem,
): SchedulabilityVerdict {
    const was = utilizationOf(before.tasks);
    const now = utilizationOf(after.tasks);
    const ceiling = utilizationCeiling(
        after.algorithm,
        after.cpuCount,
        now.terms,
    );
    const wasCeiling = utilizationCeiling(
        before.algorithm,
        before.cpuCount,
        was.terms,
    );
    const worse =
        now.value > was.value + EPSILON || ceiling < wasCeiling - EPSILON;
    return {
        accepted: !worse || now.value <= ceiling + EPSILON,
        before: was.value,
        after: now.value,
        ceiling,
    };
}

function decimal(value: number): string {
    return value.toFixed(3).replace('.', ',');
}

function systemLabel(algorithm: AlgorithmId, cpuCount: number): string {
    return `${algorithm}, ${cpuCount} ${cpuCount === 1 ? 'CPU' : 'CPUs'}`;
}

/**
 * Consequence added to the refusal of a server: without it nothing serves the
 * aperiodic and sporadic requests, so they compete directly with the periodic
 * tasks (DEC-55 item 5). The plain refusal only spoke of the refused task.
 */
const SERVER_REFUSAL_CONSEQUENCE =
    'Sem o servidor, as tarefas aperiódicas e esporádicas passam a concorrer direto com as periódicas.';

/**
 * Refusal text shared by the loader and the edit stage, with the numbers of the
 * test. `isServer` adds what the refusal of a server means for the requests.
 */
export function schedulabilityRefusalMessage(
    taskId: string,
    verdict: SchedulabilityVerdict,
    algorithm: AlgorithmId,
    cpuCount: number,
    isServer = false,
): string {
    const base = `a tarefa ${taskId} foi recusada no teste de escalonabilidade: utilização antes ${decimal(verdict.before)}; com a tarefa ${decimal(verdict.after)}; teto ${decimal(verdict.ceiling)} (${systemLabel(algorithm, cpuCount)}). O teste é suficiente, não exato.`;
    return isServer ? `${base} ${SERVER_REFUSAL_CONSEQUENCE}` : base;
}

/**
 * Refusal text of an edit that is not an inclusion (duration, period, CPUs,
 * algorithm); `change` says what was asked, such as "a alteração da duração da
 * tarefa 2".
 */
export function schedulabilityEditRefusalMessage(
    change: string,
    verdict: SchedulabilityVerdict,
    algorithm: AlgorithmId,
    cpuCount: number,
): string {
    return `${change} foi recusada no teste de escalonabilidade: utilização antes ${decimal(verdict.before)}; depois da alteração ${decimal(verdict.after)}; teto ${decimal(verdict.ceiling)} (${systemLabel(algorithm, cpuCount)}). O teste é suficiente, não exato.`;
}
