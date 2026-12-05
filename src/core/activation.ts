/**
 * Job activation (DEC-09, DEC-37). Each task keeps `nextActivation`, the tick
 * of its next due activation, instead of deriving it from `arrival` and the
 * job count, so later edits to period or arrival can move the schedule
 * without rewriting jobs that already exist. Each job copies the duration at
 * activation, so changing the definition later does not alter past jobs.
 */
import {
    maxJobs,
    type DeepReadonly,
    type TaskDefinition,
    type Job,
    type SimulationState,
    type TaskControlBlock,
} from './domain';

/**
 * Tick of the first activation: the arrival, moved by the first listed instant
 * for a sporadic task (B.1.3); null for a server, which never activates a job
 * itself (DEC-53).
 */
export function firstActivation(
    definition: Pick<
        DeepReadonly<TaskDefinition>,
        'kind' | 'events' | 'arrival'
    >,
): number | null {
    if (maxJobs(definition) === 0) return null;
    return definition.kind === 'sporadic'
        ? definition.arrival + definition.events[0]
        : definition.arrival;
}

/** Adds every activation due at the current clock, for all tasks. */
export function activateDueJobs(state: SimulationState): void {
    for (const tcb of state.tasks) {
        activateTask(state, tcb);
    }
}

/**
 * Activates the due jobs of one task. A concluded task never activates again
 * (DEC-43); `nextActivation` becomes null once the task reached its job limit.
 */
export function activateTask(
    state: SimulationState,
    tcb: TaskControlBlock,
): void {
    const { definition } = tcb;
    while (
        tcb.status !== 'concluded' &&
        tcb.nextActivation !== null &&
        tcb.jobs.length < maxJobs(definition) &&
        tcb.nextActivation <= state.clock
    ) {
        const activation = tcb.nextActivation;
        const job: Job = {
            taskId: definition.id,
            index: tcb.jobs.length,
            activation,
            // Deadline 0 means "no deadline" (DEC-53): an infinite deadline
            // never counts as missed and sorts after every finite one in EDF.
            absoluteDeadline:
                definition.deadline === 0
                    ? Number.POSITIVE_INFINITY
                    : activation + definition.deadline,
            duration: definition.duration,
            executed: 0,
            state: 'ready',
            completedAt: null,
            deadlineMissed: false,
            servedBy: null,
        };
        tcb.jobs.push(job);
        state.events.push({
            kind: 'activation',
            time: activation,
            job: { taskId: job.taskId, index: job.index },
        });
        // A sporadic task follows its listed instants; the others, the period.
        tcb.nextActivation =
            tcb.jobs.length === maxJobs(definition)
                ? null
                : definition.kind === 'sporadic'
                  ? definition.arrival + definition.events[tcb.jobs.length]
                  : activation + definition.period;
    }
}

/**
 * The next activation after the period of a periodic task changes (DEC-37).
 * Only periodic tasks reach it: the edit stage refuses a period that would
 * change the task's type (DEC-53). Before the
 * first activation the calendar still starts at the arrival of the definition;
 * afterwards it continues one new period after the last activation, but never
 * in the past: an overdue value becomes `clock`, so the task gets one
 * activation at that tick and the later ones every period from it, without
 * accumulating overdue activations. Null once the task has all its jobs.
 */
export function rescheduleNextActivation(
    tcb: DeepReadonly<TaskControlBlock>,
    clock: number,
    newPeriod: number,
): number | null {
    if (tcb.jobs.length === 0) return firstActivation(tcb.definition);
    if (tcb.jobs.length >= maxJobs(tcb.definition)) return null;
    const lastActivation = tcb.jobs[tcb.jobs.length - 1].activation;
    return Math.max(lastActivation + newPeriod, clock);
}
