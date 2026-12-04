import type { CpuOffSummary } from '../../../core/cpuOff';
import { cpuOffSummary, eligibleJobs } from '../../snapshotQueries';
import {
    maxJobs,
    type DeepReadonly,
    type JobRef,
    type JobState,
    type ServerKind,
    type SimulationSnapshot,
    type TaskDefinition,
    type TaskId,
    type TaskKind,
    type TaskStatus,
} from '../../../core/domain';
import { hasServers } from '../../../core/servers';

export type { JobRef, TaskId } from '../../../core/domain';

export type InspectionTaskStatus =
    | 'awaiting-activation'
    | 'active'
    | 'awaiting-next-activation'
    | 'completed'
    | 'server-background'
    | 'server-available'
    | 'server-exhausted';

export const inspectionTaskStatusLabels: Readonly<
    Record<InspectionTaskStatus, string>
> = {
    'awaiting-activation': 'Aguardando ativação',
    active: 'Ativa',
    'awaiting-next-activation': 'Aguardando próxima ativação',
    completed: 'Terminada',
    'server-background': 'Servidor de background',
    'server-available': 'Servidor com capacidade',
    'server-exhausted': 'Servidor sem capacidade',
};

export interface InspectionTaskDefinition {
    readonly id: TaskId;
    readonly color: string;
    readonly arrival: number;
    readonly duration: number;
    readonly period: number;
    readonly deadline: number;
    readonly rawEvents: string;
    readonly kind: TaskKind;
    /** Server type when `kind` is `server`, else null. */
    readonly serverKind: ServerKind | null;
}

/**
 * Budget of a server as the state holds it (B.2). Nothing here is derived:
 * the numbers come from the server's own TCB, so the panel cannot disagree
 * with the engine about when the capacity returns.
 */
export interface InspectionServer {
    /** Units left in the current period; null for BS, which has no capacity. */
    readonly capacity: number | null;
    /** Capacity restored at each period (the configured duration); null for BS. */
    readonly maxCapacity: number | null;
    /** Start of the current period; null before the first one and for BS. */
    readonly periodStart: number | null;
    /** Start of the next period, which restores the capacity; null for BS and SS. */
    readonly nextReplenishment: number | null;
    /** Sporadic Server only (DEC-57): active interval and pending replenishments; null for the other types. */
    readonly sporadic: InspectionSporadicState | null;
}

/**
 * Sporadic Server bookkeeping as the state keeps it: since when the server is
 * active and what it spent there, and the capacity still to come back. The
 * capacity returns at those instants, not at the period start.
 */
export interface InspectionSporadicState {
    /** Tick the active interval began; null while the server is idle. */
    readonly activeSince: number | null;
    /** Ticks spent in the active interval so far. */
    readonly activeConsumed: number;
    /** Capacity to return, in time order. */
    readonly replenishments: readonly { time: number; amount: number }[];
}

export interface CurrentInspectionJob {
    readonly availability: 'current';
    readonly ref: JobRef;
    readonly activation: number;
    readonly absoluteDeadline: number;
    /** Ticks this job needs, fixed at activation; later edits do not reach it (DEC-37). */
    readonly duration: number;
    readonly executed: number;
    readonly state: JobState;
    readonly completedAt: number | null;
    readonly deadlineMissed: boolean;
    readonly eligible: boolean;
    /** Server that serves this request, once one has taken it (B.1.1). */
    readonly servedBy: TaskId | null;
    /**
     * The task is suspended and this is its oldest incomplete job, the one the
     * state applies to (DEC-37). The core never stores a suspended job state,
     * so this is read from the task's choice; it is independent of
     * `deadlineMissed` (FE-09).
     */
    readonly suspended: boolean;
}

interface CurrentJobFacts {
    readonly ref: JobRef;
    readonly activation: number;
    readonly absoluteDeadline: number;
    readonly duration: number;
    readonly executed: number;
    readonly state: JobState;
    readonly completedAt: number | null;
    readonly deadlineMissed: boolean;
    readonly servedBy: TaskId | null;
}

export interface FutureInspectionJob {
    readonly availability: 'future';
    readonly ref: JobRef;
    readonly activation: number;
    readonly absoluteDeadline: number;
    readonly executed: null;
    readonly state: null;
    readonly completedAt: null;
    readonly deadlineMissed: false;
    readonly eligible: false;
}

export type InspectionJob = CurrentInspectionJob | FutureInspectionJob;

export interface InspectionTask {
    readonly definition: InspectionTaskDefinition;
    readonly status: InspectionTaskStatus;
    /** State the user chose for the task (DEC-37), not what its job is doing. */
    readonly choice: TaskStatus;
    /** Tick of the next due activation; null once the task reached its last job. */
    readonly nextActivation: number | null;
    readonly jobs: readonly CurrentInspectionJob[];
    /** Budget of a server task; null for every other kind. */
    readonly server: InspectionServer | null;
}

/** Type of a task as a person names it (B.1, B.2). */
export function taskTypeLabel(
    definition: Pick<InspectionTaskDefinition, 'kind' | 'serverKind'>,
): string {
    switch (definition.kind) {
        case 'periodic':
            return 'Periódica';
        case 'aperiodic':
            return 'Aperiódica';
        case 'sporadic':
            return 'Esporádica';
        case 'server':
            return `Servidor ${definition.serverKind ?? ''}`.trim();
    }
}

/**
 * Who runs a request: its server once one took it, the shared queue while
 * none did, or the CPU directly when the system has no server (DEC-55). Jobs
 * of periodic tasks are never served.
 */
export function describeService(
    job: Pick<CurrentInspectionJob, 'servedBy' | 'state'>,
    kind: TaskKind,
    systemHasServers: boolean,
): string {
    if (kind === 'periodic' || kind === 'server') return '—';
    if (job.servedBy !== null) return `Servidor ${job.servedBy}`;
    if (job.state === 'completed' || job.state === 'interrupted') return '—';
    return systemHasServers ? 'Fila compartilhada' : 'Direta (sem servidor)';
}

/**
 * Label of the chosen state. A ready task whose job holds a CPU is running by
 * priority, which must not read as forced (FE-09, DEC-37 item 1).
 */
export function describeTaskChoice(task: InspectionTask): string {
    switch (task.choice) {
        case 'forced':
            return 'Forçada';
        case 'suspended':
            return 'Suspensa';
        case 'concluded':
            return 'Concluída';
        case 'ready':
            return task.jobs.some((job) => job.state === 'running')
                ? 'Pronta, executando por prioridade'
                : 'Pronta';
    }
}

export interface InspectionData {
    readonly inspectedTick: number;
    readonly tasks: readonly InspectionTask[];
    readonly futureJobs: readonly FutureInspectionJob[];
    readonly cpuOff: readonly CpuOffSummary[];
    /** Whether the system has a server, so requests go through the queue (DEC-55). */
    readonly hasServers: boolean;
}

export interface FutureJobInput {
    readonly taskId: TaskId;
    readonly index: number;
    readonly activation: number;
    readonly absoluteDeadline: number;
}

function copyDefinition(
    definition: DeepReadonly<TaskDefinition>,
): InspectionTaskDefinition {
    return {
        id: definition.id,
        color: definition.color,
        arrival: definition.arrival,
        duration: definition.duration,
        period: definition.period,
        deadline: definition.deadline,
        rawEvents: definition.rawEvents,
        kind: definition.kind,
        serverKind: definition.serverKind,
    };
}

function taskStatus(
    definition: DeepReadonly<TaskDefinition>,
    status: TaskStatus,
    jobs: readonly CurrentInspectionJob[],
    clock: number,
    server: InspectionServer | null,
): InspectionTaskStatus {
    // A concluded task never activates again, whatever its jobs say (DEC-43).
    if (status === 'concluded') {
        return 'completed';
    }
    // A server has no jobs of its own: its status reads from its budget, the
    // same one the task details show, so no rule is made up here.
    if (server !== null) {
        if (definition.arrival > clock) return 'awaiting-activation';
        if (server.capacity === null) return 'server-background';
        if (server.periodStart === null) return 'awaiting-activation';
        return server.capacity > 0 ? 'server-available' : 'server-exhausted';
    }
    if (jobs.length === 0) {
        return definition.arrival > clock
            ? 'awaiting-activation'
            : 'awaiting-next-activation';
    }

    const hasIncompleteJob = jobs.some(
        (job) => job.state !== 'completed' && job.state !== 'interrupted',
    );
    if (hasIncompleteJob) {
        return 'active';
    }

    return jobs.length >= maxJobs(definition)
        ? 'completed'
        : 'awaiting-next-activation';
}

function projectCurrentJob(
    job: CurrentJobFacts,
    eligibleKeys: ReadonlySet<string>,
): CurrentInspectionJob {
    const ref = { taskId: job.ref.taskId, index: job.ref.index };
    return {
        availability: 'current',
        ref,
        activation: job.activation,
        absoluteDeadline: job.absoluteDeadline,
        duration: job.duration,
        executed: job.executed,
        state: job.state,
        completedAt: job.completedAt,
        deadlineMissed: job.deadlineMissed,
        eligible: eligibleKeys.has(jobKey(ref)),
        servedBy: job.servedBy,
        suspended: false,
    };
}

function jobKey(ref: JobRef): string {
    return `${ref.taskId}:${ref.index}`;
}

export function projectFutureJob(input: FutureJobInput): FutureInspectionJob {
    return {
        availability: 'future',
        ref: { taskId: input.taskId, index: input.index },
        activation: input.activation,
        absoluteDeadline: input.absoluteDeadline,
        executed: null,
        state: null,
        completedAt: null,
        deadlineMissed: false,
        eligible: false,
    };
}

function projectServer(
    tcb: DeepReadonly<SimulationSnapshot>['tasks'][number],
): InspectionServer | null {
    if (tcb.server === null) return null;
    // A BS has no budget: the state keeps 0, which would read as "exhausted".
    const background = tcb.definition.serverKind === 'BS';
    return {
        capacity: background ? null : tcb.server.capacity,
        maxCapacity: background ? null : tcb.definition.duration,
        periodStart: background ? null : tcb.server.periodStart,
        nextReplenishment: tcb.server.nextReplenishment,
        sporadic:
            tcb.definition.serverKind === 'SS'
                ? {
                      activeSince: tcb.server.activeSince,
                      activeConsumed: tcb.server.activeConsumed,
                      replenishments: tcb.server.replenishments.map(
                          ({ time, amount }) => ({ time, amount }),
                      ),
                  }
                : null,
    };
}

export function projectInspection(
    snapshot: DeepReadonly<SimulationSnapshot>,
): InspectionData {
    const eligibleKeys = new Set(
        eligibleJobs(snapshot).map((ref) => jobKey(ref)),
    );
    const tasks = snapshot.tasks.map((tcb) => {
        const definition = copyDefinition(tcb.definition);
        const projected = tcb.jobs.map((job) =>
            projectCurrentJob(
                {
                    ref: { taskId: job.taskId, index: job.index },
                    activation: job.activation,
                    absoluteDeadline: job.absoluteDeadline,
                    duration: job.duration,
                    executed: job.executed,
                    state: job.state,
                    completedAt: job.completedAt,
                    deadlineMissed: job.deadlineMissed,
                    servedBy: job.servedBy,
                },
                eligibleKeys,
            ),
        );
        const current = projected.findIndex(
            (job) => job.state !== 'completed' && job.state !== 'interrupted',
        );
        const server = projectServer(tcb);
        const jobs =
            tcb.status === 'suspended' && current !== -1
                ? projected.map((job, i) =>
                      i === current ? { ...job, suspended: true } : job,
                  )
                : projected;

        return {
            definition,
            status: taskStatus(
                tcb.definition,
                tcb.status,
                jobs,
                snapshot.clock,
                server,
            ),
            choice: tcb.status,
            nextActivation: tcb.nextActivation,
            jobs,
            server,
        };
    });

    return {
        inspectedTick: snapshot.clock,
        tasks,
        futureJobs: [],
        cpuOff: cpuOffSummary(snapshot),
        hasServers: hasServers(snapshot),
    };
}
