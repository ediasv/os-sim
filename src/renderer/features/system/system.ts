import type { CpuOffInterval } from '../../../core/cpuOff';
import { cpuOffSummary, eligibleJobs } from '../../snapshotQueries';
import type {
    AlgorithmId,
    DeepReadonly,
    JobRef,
    JobState,
    ServerKind,
    SimulationSnapshot,
    TaskId,
} from '../../../core/domain';
import { key } from '../../../core/helpers/key';
import {
    utilizationCeiling,
    utilizationOf,
} from '../../../core/schedulability';
import { hasServers, isRequestTask } from '../../../core/servers';

/**
 * Projection of a snapshot for the system panel (FE-09). Reads the core
 * queries (`findEligibleJobs`, `summarizeCpuOff`, via `snapshotQueries`) and only groups their
 * results; it never decides eligibility, dispatch or CPU intervals. The
 * "desde t" of a running CPU is read from the execution slices, not computed
 * by a rule of its own.
 */

/**
 * A CPU is either running a job or off (FE-DEC-15). An on CPU without a job
 * does not survive a tick boundary: dispatch switches it off (DEC-21).
 */
export type SystemCpuCondition = 'running' | 'off';

export interface SystemJob {
    readonly ref: JobRef;
    readonly activation: number;
    readonly absoluteDeadline: number;
    /** Ticks of progress of this job (REQ-01), not of the current slice. */
    readonly executed: number;
    /**
     * Duration this job runs, copied at activation (DEC-44). It can differ from
     * the task duration after an edit, which only reaches later jobs.
     */
    readonly duration: number;
    /** Task color without `#`, as the Gantt paints the job. */
    readonly color: string;
    readonly state: JobState;
    readonly deadlineMissed: boolean;
    /** Server that took this request, or null (B.1.1). */
    readonly servedBy: TaskId | null;
}

/** Budget of one server, as its TCB holds it (B.2). */
export interface SystemServer {
    readonly id: TaskId;
    readonly color: string;
    readonly kind: ServerKind;
    /** Units left in the period; null for BS, which has no capacity. */
    readonly capacity: number | null;
    readonly maxCapacity: number | null;
    readonly nextReplenishment: number | null;
    /** Requests of this server running right now, one per CPU in use. */
    readonly serving: readonly SystemJob[];
}

/**
 * Utilization test in force for the tasks of the snapshot (B.3). The test is
 * sufficient, not exact: passing guarantees nothing about an exact analysis and
 * a value above the ceiling is not proof of a miss.
 */
export interface SystemSchedulability {
    readonly utilization: number;
    readonly ceiling: number;
    readonly algorithm: AlgorithmId;
    readonly cpuCount: number;
}

export interface SystemCpu {
    readonly id: number;
    readonly condition: SystemCpuCondition;
    /**
     * Tick since which the CPU has its condition ("desde t"): the switch-off
     * tick when off; when running, the start of the unbroken run of the
     * current job on this CPU, taken from the execution slices.
     */
    readonly since: number;
    /** Job owning the CPU at the inspected tick; null when the CPU is off. */
    readonly job: SystemJob | null;
    /** Ticks of the current slice already used (DEC-03), not job progress. */
    readonly sliceElapsed: number;
    readonly quantum: number;
    /** Off intervals in [start, end) form; `end` is null while still off. */
    readonly offIntervals: readonly CpuOffInterval[];
    readonly totalOff: number;
}

export interface SystemData {
    readonly inspectedTick: number;
    /** One row per CPU, in the order the snapshot gives them. */
    readonly cpus: readonly SystemCpu[];
    /**
     * Eligible jobs waiting for a CPU, in snapshot order (task configuration
     * order, then activation). This order is not a ranking of the policy.
     */
    readonly ready: readonly SystemJob[];
    /** Incomplete jobs that are not eligible (DEC-02), in snapshot order. */
    readonly pending: readonly SystemJob[];
    /** Whether the system has a server: requests then wait in the shared queue (DEC-55). */
    readonly hasServers: boolean;
    /** Servers in task order; empty when the system has none. */
    readonly servers: readonly SystemServer[];
    /**
     * Shared queue of the servers, in service order: the requests that are
     * eligible and not yet bound to a server (see `queueOrder`). Always empty
     * without servers, where requests wait in the ready list.
     */
    readonly queue: readonly SystemJob[];
    readonly schedulability: SystemSchedulability;
}

/**
 * Order of the shared queue (B.2.2), the same the core uses to decide which
 * request a server takes first: finite deadlines first, by deadline, then the
 * ones without; then by arrival; then the shorter job. `servers.ts` keeps its
 * comparator private, so this mirrors it; a change there must change here.
 */
function queueOrder(a: SystemJob, b: SystemJob): number {
    const ascending = (x: number, y: number) => (x < y ? -1 : x > y ? 1 : 0);
    return (
        ascending(a.absoluteDeadline, b.absoluteDeadline) ||
        ascending(a.activation, b.activation) ||
        ascending(a.duration, b.duration)
    );
}

function projectJob(
    definition: DeepReadonly<{ color: string }>,
    job: DeepReadonly<{
        taskId: TaskId;
        index: number;
        activation: number;
        absoluteDeadline: number;
        duration: number;
        executed: number;
        state: JobState;
        deadlineMissed: boolean;
        servedBy: TaskId | null;
    }>,
): SystemJob {
    return {
        ref: { taskId: job.taskId, index: job.index },
        activation: job.activation,
        absoluteDeadline: job.absoluteDeadline,
        executed: job.executed,
        duration: job.duration,
        color: definition.color,
        state: job.state,
        deadlineMissed: job.deadlineMissed,
        servedBy: job.servedBy,
    };
}

/**
 * Start of the run that keeps `ref` on `cpuId` up to the clock. Executions
 * merge unbroken ticks of the same job, so only the last slice of the CPU can
 * continue the run; any other case starts the run at the clock.
 */
function runSince(
    snapshot: DeepReadonly<SimulationSnapshot>,
    cpuId: number,
    ref: JobRef,
): number {
    for (let index = snapshot.executions.length - 1; index >= 0; index--) {
        const slice = snapshot.executions[index];
        if (slice === undefined || slice.cpuId !== cpuId) {
            continue;
        }
        const continues =
            key(slice.job) === key(ref) && slice.end === snapshot.clock;
        return continues ? slice.start : snapshot.clock;
    }
    return snapshot.clock;
}

export function projectSystem(
    snapshot: DeepReadonly<SimulationSnapshot>,
): SystemData {
    const eligibleKeys = new Set(eligibleJobs(snapshot).map((ref) => key(ref)));
    const jobs: SystemJob[] = [];
    const jobsByKey = new Map<string, SystemJob>();
    for (const tcb of snapshot.tasks) {
        for (const job of tcb.jobs) {
            const projected = projectJob(tcb.definition, job);
            jobs.push(projected);
            jobsByKey.set(key(job), projected);
        }
    }

    const offByCpu = new Map(
        cpuOffSummary(snapshot).map((summary) => [summary.cpuId, summary]),
    );
    const ownedKeys = new Set<string>();
    const cpus = snapshot.cpus.map((cpu): SystemCpu => {
        const off = offByCpu.get(cpu.id);
        if (off === undefined) {
            throw new Error(`CPU ${cpu.id} has no off summary.`);
        }

        let job: SystemJob | null = null;
        let since: number;
        if (cpu.running !== null) {
            const owned = jobsByKey.get(key(cpu.running));
            if (owned === undefined) {
                throw new Error(
                    `CPU ${cpu.id} runs ${key(cpu.running)}, which is not in the snapshot.`,
                );
            }
            job = owned;
            ownedKeys.add(key(cpu.running));
            since = runSince(snapshot, cpu.id, cpu.running);
        } else if (cpu.offSince !== null) {
            since = cpu.offSince;
        } else {
            throw new Error(
                `CPU ${cpu.id} is on without a job at tick ${snapshot.clock}.`,
            );
        }

        return {
            id: cpu.id,
            condition: job !== null ? 'running' : 'off',
            since,
            job,
            sliceElapsed: cpu.sliceElapsed,
            quantum: snapshot.config.quantum,
            offIntervals: off.intervals,
            totalOff: off.totalOff,
        };
    });

    const ready: SystemJob[] = [];
    const pending: SystemJob[] = [];
    for (const job of jobs) {
        const jobKey = key(job.ref);
        if (
            job.state === 'completed' ||
            job.state === 'interrupted' ||
            ownedKeys.has(jobKey)
        ) {
            continue;
        }
        if (job.state === 'running') {
            throw new Error(
                `Job ${jobKey} is running but no CPU owns it in the snapshot.`,
            );
        }
        if (!eligibleKeys.has(jobKey)) {
            pending.push(job);
        } else if (job.state === 'ready') {
            ready.push(job);
        } else {
            throw new Error(
                `Job ${jobKey} is eligible in state ${job.state} outside a CPU.`,
            );
        }
    }

    const withServers = hasServers(snapshot);
    const requestTasks = new Set(
        snapshot.tasks
            .filter((tcb) => isRequestTask(tcb.definition))
            .map((tcb) => tcb.definition.id),
    );
    const queue = withServers
        ? ready
              .filter(
                  (job) =>
                      requestTasks.has(job.ref.taskId) && job.servedBy === null,
              )
              .sort(queueOrder)
        : [];
    const servers = snapshot.tasks
        .filter((tcb) => tcb.definition.kind === 'server')
        .map((tcb): SystemServer => {
            const background = tcb.definition.serverKind === 'BS';
            return {
                id: tcb.definition.id,
                color: tcb.definition.color,
                kind: tcb.definition.serverKind!,
                capacity: background ? null : tcb.server!.capacity,
                maxCapacity: background ? null : tcb.definition.duration,
                nextReplenishment: tcb.server!.nextReplenishment,
                serving: cpus
                    .map((cpu) => cpu.job)
                    .filter(
                        (job): job is SystemJob =>
                            job !== null && job.servedBy === tcb.definition.id,
                    ),
            };
        });
    const { value, terms } = utilizationOf(
        snapshot.tasks.map((tcb) => tcb.definition),
    );

    return {
        inspectedTick: snapshot.clock,
        cpus,
        ready,
        pending,
        hasServers: withServers,
        servers,
        queue,
        schedulability: {
            utilization: value,
            ceiling: utilizationCeiling(
                snapshot.config.algorithm,
                snapshot.config.cpuCount,
                terms,
            ),
            algorithm: snapshot.config.algorithm,
            cpuCount: snapshot.config.cpuCount,
        },
    };
}
