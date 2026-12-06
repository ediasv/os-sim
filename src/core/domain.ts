/**
 * Domain model of the simulator (DEC-12): plain data shared by the engine,
 * the history and the UI snapshots. Records hold no behavior so a snapshot can
 * be copied and frozen without losing anything, and so restoring a snapshot
 * (DEC-06) is just reusing its data.
 */

/** Scheduling policies required by Project A (A.4). */
export type AlgorithmId = 'RM' | 'EDF';

/**
 * Unique task identifier from the configuration: free text, unique ignoring
 * case, shown as typed (DEC-48). Rules live in `taskId.ts`.
 */
export type TaskId = string;

/**
 * What a task line is, derived once at loading (DEC-53) so the core never
 * reinterprets the ID or the period afterwards: a server (B.2), a periodic
 * task (period > 0), an aperiodic one (period 0, B.1.2) or a sporadic one
 * (period < 0, B.1.3).
 */
export type TaskKind = 'periodic' | 'aperiodic' | 'sporadic' | 'server';

/** Server types of Project B (B.2); BS is the background server. */
export type ServerKind = 'BS' | 'PS' | 'DS' | 'SS';

/** One task line of the configuration file (A.3.3), after validation. */
export interface TaskDefinition {
    readonly id: TaskId;
    /** RGB as six hex digits without `#`, as in the assignment ("F0E0D0"); uppercase after validation. */
    readonly color: string;
    /** Tick of the first activation. */
    readonly arrival: number;
    /** Ticks of execution each job needs. */
    readonly duration: number;
    /**
     * Ticks between activations. 0 means aperiodic, activated once at arrival
     * (DEC-09); a negative value means sporadic and its absolute value is the
     * minimum interval between arrivals (B.1.3, DEC-53).
     */
    readonly period: number;
    /**
     * Relative deadline, counted from each activation (REQ-08). 0 is accepted
     * only for aperiodic and sporadic tasks and means "no deadline": their
     * jobs get an infinite absolute deadline (DEC-53).
     */
    readonly deadline: number;
    /** Event list as written (A.3.3.5); only sporadic tasks run it, through `events`. */
    readonly rawEvents: string;
    /** Derived from `id` and `period` by `deriveTaskShape` (DEC-53). */
    readonly kind: TaskKind;
    /** Server type when `kind` is `server`, else null. */
    readonly serverKind: ServerKind | null;
    /** Arrival instants of a sporadic task, relative to `arrival`; empty for the other kinds. */
    readonly events: readonly number[];
}

/**
 * A task line before the loader derives `kind`, `serverKind` and `events`:
 * what the parser produces and what callers hand to `validateConfig`, which
 * derives the rest so no caller can store a stale kind.
 */
export type TaskInput = Omit<TaskDefinition, 'kind' | 'serverKind' | 'events'>;

/** System line of the configuration file plus its tasks. */
export interface SystemConfig {
    readonly algorithm: AlgorithmId;
    /** Maximum ticks of one slice before the job returns to selection (DEC-03). */
    readonly quantum: number;
    /** Number of logical CPUs, with no arbitrary ceiling (DEC-05). */
    readonly cpuCount: number;
    readonly tasks: readonly TaskDefinition[];
}

/** Defaults used when no file is loaded (DEC-10). */
export const DEFAULT_CONFIG: SystemConfig = Object.freeze({
    algorithm: 'RM',
    quantum: 5,
    cpuCount: 1,
    tasks: Object.freeze([]),
});

/**
 * Period a task created on the screen starts from (DEC-29). Neither the file
 * loader nor an inclusion without period applies it: absent or 0 stays 0 and
 * the task is aperiodic (DEC-53; DEC-60, proposal, for the inclusion).
 */
export const DEFAULT_TASK_PERIOD = 15;

/** A periodic task stops after this many jobs so the simulation ends (A.4.4, DEC-09). */
export const MAX_PERIODIC_JOBS = 10;

/**
 * How many jobs a task generates in total: 10 if periodic, 1 if aperiodic
 * (DEC-09), one per listed instant if sporadic and none if a server, whose
 * budget is spent by the requests it serves (DEC-53).
 */
export function maxJobs(
    definition: Pick<TaskDefinition, 'kind' | 'events'>,
): number {
    switch (definition.kind) {
        case 'periodic':
            return MAX_PERIODIC_JOBS;
        case 'aperiodic':
            return 1;
        case 'sporadic':
            return definition.events.length;
        case 'server':
            return 0;
    }
}

/** Identifies one job: its task and its activation index (0-based). */
export interface JobRef {
    readonly taskId: TaskId;
    readonly index: number;
}

/**
 * Lifecycle of a job. Eligibility (only the oldest incomplete job of a task
 * may run, DEC-02) is derived by the engine, not stored, so a later job can be
 * `ready` and still wait for an older one. `interrupted` means the job was cut
 * short by concluding its task and never completed (DEC-43). `suspended` is
 * kept for compatibility: edits suspend the task (`TaskStatus`), never a job.
 */
export type JobState =
    | 'ready'
    | 'running'
    | 'suspended'
    | 'completed'
    | 'interrupted';

/** One activation of a task, with its own progress and deadline (REQ-03). */
export interface Job extends JobRef {
    /** Tick at which this job was activated. */
    activation: number;
    /**
     * activation + relative deadline; waiting or suspension never pauses it
     * (REQ-08). `Infinity` when the task has no deadline (deadline 0, DEC-53).
     */
    absoluteDeadline: number;
    /** Ticks this job needs, copied from the definition at activation (DEC-37). */
    duration: number;
    /** Ticks already executed; preemption keeps it (REQ-01). */
    executed: number;
    state: JobState;
    /** Boundary tick at which the job completed, or null while incomplete. */
    completedAt: number | null;
    /** Set once when the deadline passes with work left; the job keeps running (DEC-04). */
    deadlineMissed: boolean;
    /**
     * Server that serves this request, set the first time a server offers it
     * and the policy runs it; it stays until the job ends (B.1.1, DEC-56).
     * Always null for jobs of periodic tasks and when no server exists.
     */
    servedBy: TaskId | null;
}

/** User-selected task state; independent from the current job (DEC-37, DEC-43). */
export type TaskStatus = 'ready' | 'forced' | 'suspended' | 'concluded';

/**
 * Budget state of a server (A.1.3: it lives in the server's own TCB, DEC-56).
 * BS keeps `capacity` 0 and no period: it has neither (B.2). PS and DS start
 * with no period running, `nextReplenishment` at the arrival, and at each
 * period start the capacity returns to the duration. SS starts with a full
 * capacity and gets back what it spent through `replenishments` (DEC-57).
 */
export interface ServerState {
    /** Units still available in the current period; one is spent per tick a request of this server executes. */
    capacity: number;
    /** Start of the current period, or null before the first one. */
    periodStart: number | null;
    /** `periodStart` plus the relative deadline: the priority EDF reads (DEC-56). */
    periodDeadline: number | null;
    /**
     * Start of the next period; null for BS. PS and DS get the capacity back
     * then; in an SS it only moves the priority period (DEC-57).
     */
    nextReplenishment: number | null;
    /** SS only: capacity still to come back, in time order; empty for the other servers (DEC-57). */
    replenishments: PendingReplenishment[];
    /** SS only: tick the active interval began, or null when none is active (DEC-57). */
    activeSince: number | null;
    /** SS only: units spent in the active interval, scheduled when it ends (DEC-57). */
    activeConsumed: number;
}

/** Capacity an SS gets back at `time`, the consumption of one active interval (DEC-57). */
export interface PendingReplenishment {
    time: number;
    amount: number;
}

/**
 * Task Control Block: the single structure holding a task's characteristics,
 * the state the user chose for it (`status`, DEC-43) and every activation it
 * generated (A.1.3). `jobs.length` is the number of activations so far; the
 * task has finished when its last job completes, or when an edit concludes it.
 */
export interface TaskControlBlock {
    status: TaskStatus;
    definition: TaskDefinition;
    jobs: Job[];
    /** Tick of the next due activation; null once the task reached `maxJobs` (DEC-37). */
    nextActivation: number | null;
    /** Budget of a server task (DEC-56); null for every other kind. */
    server: ServerState | null;
}

/** One logical CPU. Ids run from 1 to cpuCount so they read naturally in the UI. */
export interface CpuState {
    readonly id: number;
    /** Job owning this CPU during the current tick, or null when the CPU is off. */
    running: JobRef | null;
    /** Ticks already used of the current slice (DEC-03). */
    sliceElapsed: number;
    /** Tick at which the CPU was switched off; null while it is on, and before the first dispatch (DEC-05, DEC-11). */
    offSince: number | null;
}

/** A job running on a CPU during [start, end). */
export interface ExecutionSlice {
    readonly cpuId: number;
    readonly job: JobRef;
    readonly start: number;
    readonly end: number;
    /** Server that served the request during this slice, or null (Gantt, DEC-56). */
    readonly server: TaskId | null;
}

/**
 * Facts recorded at the exact tick they happen, for the Gantt markers and the
 * legend (REQ-09). Each kind gets a distinct graphic element.
 */
export type SimulationEvent =
    | {
          readonly kind: 'suspension';
          readonly time: number;
          readonly taskId: TaskId;
          /**
           * CPU that was running the task's job when it was suspended, even if
           * that job just completed at this tick; null when none was (DEC-43).
           */
          readonly cpuId: number | null;
      }
    | {
          /** Task state changes chosen by the user at an edit (DEC-43). */
          readonly kind: 'resumption' | 'forced' | 'unforced';
          readonly time: number;
          readonly taskId: TaskId;
      }
    | {
          readonly kind: 'activation';
          readonly time: number;
          readonly job: JobRef;
      }
    | {
          readonly kind: 'completion';
          readonly time: number;
          readonly job: JobRef;
      }
    | {
          readonly kind: 'deadline-miss';
          readonly time: number;
          readonly job: JobRef;
      }
    | {
          readonly kind: 'quantum-expired';
          readonly time: number;
          readonly cpuId: number;
          readonly job: JobRef;
      }
    | {
          readonly kind: 'preemption';
          readonly time: number;
          readonly cpuId: number;
          readonly preempted: JobRef;
          readonly by: JobRef;
      }
    | {
          /**
           * Residual tie resolved by a draw (A.4.3). Logged for every draw,
           * including when a winner was already running and keeps its CPU, so
           * it need not pair with a start (DEC-27).
           */
          readonly kind: 'tie-break';
          readonly time: number;
          readonly winner: JobRef;
          readonly candidates: readonly JobRef[];
      }
    | {
          readonly kind: 'task-finished';
          /** Jobs cut short by concluding the task; empty on a natural finish (DEC-43). */
          readonly interrupted: readonly JobRef[];
          readonly time: number;
          readonly taskId: TaskId;
      }
    | {
          /**
           * A PS or DS period began and its capacity returned to the duration,
           * or an SS got back what an active interval spent; `capacity` is
           * the value afterwards (DEC-56, DEC-57).
           */
          readonly kind: 'capacity-replenished';
          readonly time: number;
          readonly taskId: TaskId;
          readonly capacity: number;
      }
    | {
          /**
           * A server ran out of capacity: `spent` when requests used it up,
           * `discarded` when a polling server found nothing to serve and gave
           * the rest up until its next period (DEC-56).
           */
          readonly kind: 'capacity-exhausted';
          readonly time: number;
          readonly taskId: TaskId;
          readonly reason: 'spent' | 'discarded';
      }
    | {
          readonly kind: 'cpu-off';
          readonly time: number;
          readonly cpuId: number;
      }
    | {
          readonly kind: 'cpu-added';
          readonly time: number;
          readonly cpuId: number;
      }
    | {
          readonly kind: 'cpu-removed';
          readonly time: number;
          readonly cpuId: number;
      }
    | {
          readonly kind: 'cpu-on';
          readonly time: number;
          readonly cpuId: number;
      };

/**
 * Complete live state owned by the engine. Snapshot k shows instant k after
 * its boundary was processed and who runs during [k, k+1) (DEC-11).
 */
export interface SimulationState {
    clock: number;
    config: SystemConfig;
    /** One TCB per task, in configuration order; inclusions append (DEC-46). */
    tasks: TaskControlBlock[];
    cpus: CpuState[];
    executions: ExecutionSlice[];
    events: SimulationEvent[];
    /** State of the residual-tie draw generator, so snapshots replay the same draws (DEC-06, DEC-27). */
    drawState: number;
    /**
     * Every task ID ever used up to this snapshot, in the order they were
     * first used, including those of removed tasks, so no ID is reused and the
     * next suggestion is the highest number used plus one (DEC-46, DEC-48).
     * Kept in the state so discarding the future discards the IDs created in it.
     */
    usedTaskIds: TaskId[];
}

/** Recursively read-only view, used so snapshot consumers cannot mutate them. */
export type DeepReadonly<T> = T extends (infer U)[]
    ? readonly DeepReadonly<U>[]
    : T extends object
      ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
      : T;

/** Immutable copy of the state published to history and the UI. */
export type SimulationSnapshot = DeepReadonly<SimulationState>;
