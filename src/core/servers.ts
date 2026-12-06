/**
 * Servers BS, PS and DS of Project B (B.2, DEC-55, DEC-56). A server never
 * becomes a job: it is a budget that lends its priority to the requests it
 * offers, so the one-job-per-CPU invariant and the interchangeable policies
 * stay untouched. This module holds the budget rules (replenishing, spending,
 * discarding) and the offer; the engine calls it at fixed points of a step and
 * the policies only see the resulting `PolicyCandidate.server`.
 *
 * SS (DEC-57) offers like the others, but it gets its capacity back only
 * through replenishments scheduled from its active intervals.
 */
import type {
    DeepReadonly,
    Job,
    JobRef,
    ServerState,
    SimulationState,
    TaskControlBlock,
    TaskDefinition,
    TaskId,
} from './domain';
import { findEligibleJobs } from './eligibility';
import { ascending } from './helpers/ascending';
import { freezeCopy } from './helpers/freezeCopy';
import { key } from './helpers/key';
import type { SchedulingPolicy, ServerPriority } from './policy';

type ServerTcb = DeepReadonly<TaskControlBlock>;

/**
 * Initial budget of a server TCB, null for any other kind. PS and DS wait for
 * their first period at the arrival; BS has no period. SS starts full and has
 * a period only for its priority (DEC-57).
 */
export function createServerState(
    definition: DeepReadonly<TaskDefinition>,
): ServerState | null {
    if (definition.kind !== 'server') return null;
    const hasPeriod = definition.serverKind !== 'BS';
    return {
        capacity: definition.serverKind === 'SS' ? definition.duration : 0,
        periodStart: null,
        periodDeadline: null,
        nextReplenishment: hasPeriod ? definition.arrival : null,
        replenishments: [],
        activeSince: null,
        activeConsumed: 0,
    };
}

/** Aperiodic and sporadic tasks: the jobs that servers serve (B.1). */
export function isRequestTask(
    definition: Pick<TaskDefinition, 'kind'>,
): boolean {
    return definition.kind === 'aperiodic' || definition.kind === 'sporadic';
}

/**
 * Whether the configuration has a server. With one, requests run only through
 * servers; without, they compete directly with the periodic tasks (DEC-55).
 * Servers cannot be added or removed during a simulation, so this is stable.
 */
export function hasServers(state: DeepReadonly<SimulationState>): boolean {
    return state.tasks.some((tcb) => tcb.definition.kind === 'server');
}

/**
 * Whether some server can ever offer a request: BS, PS or DS that is not
 * suspended or concluded. An SS waiting for a replenishment still counts: the
 * capacity comes back by itself (DEC-57).
 */
export function canServeRequests(
    state: DeepReadonly<SimulationState>,
): boolean {
    return state.tasks.some(canOfferRequests);
}

/**
 * Whether one task is a server that can still offer requests: a BS, PS, DS or
 * SS that is not suspended or concluded. A request bound to it can run only
 * then. An SS waiting for a replenishment still counts (DEC-57).
 */
export function canOfferRequests(tcb: DeepReadonly<TaskControlBlock>): boolean {
    return (
        tcb.definition.kind === 'server' &&
        tcb.status !== 'suspended' &&
        tcb.status !== 'concluded'
    );
}

/**
 * Starts every server period due at the clock, setting the period's deadline
 * from its start. In a PS or DS the capacity also returns to the duration (it
 * never accumulates); in an SS it does not, and instead the replenishments due
 * at the clock are added back, never above the duration (DEC-57). The loop
 * covers a late reading, though one tick moves at most one period. Servers
 * have no job limit, so periods go on while the run lasts.
 */
export function replenishServers(state: SimulationState): void {
    for (const tcb of state.tasks) {
        const budget = tcb.server;
        if (budget === null) continue;
        const { definition } = tcb;
        while (
            budget.nextReplenishment !== null &&
            budget.nextReplenishment <= state.clock
        ) {
            const start = budget.nextReplenishment;
            budget.periodStart = start;
            budget.periodDeadline = start + definition.deadline;
            budget.nextReplenishment = start + definition.period;
            if (definition.serverKind === 'SS') continue;
            budget.capacity = definition.duration;
            state.events.push({
                kind: 'capacity-replenished',
                time: start,
                taskId: definition.id,
                capacity: definition.duration,
            });
        }
        if (definition.serverKind === 'SS') {
            returnSporadicCapacity(state, tcb);
        }
    }
}

/**
 * Adds back the SS replenishments due at the clock, one event per
 * replenishment. The event is stamped with the clock, not the scheduled time:
 * an interval longer than the period closes after its time has passed, and the
 * capacity can only return once the amount is known (DEC-57).
 */
function returnSporadicCapacity(
    state: SimulationState,
    tcb: SimulationState['tasks'][number],
): void {
    const budget = tcb.server!;
    while (
        budget.replenishments.length > 0 &&
        budget.replenishments[0].time <= state.clock
    ) {
        const { amount } = budget.replenishments.shift()!;
        budget.capacity = Math.min(
            tcb.definition.duration,
            budget.capacity + amount,
        );
        state.events.push({
            kind: 'capacity-replenished',
            time: state.clock,
            taskId: tcb.definition.id,
            capacity: budget.capacity,
        });
    }
}

/**
 * Whether an SS has a request to serve right now: a live request bound to it
 * or a free one it could take (DEC-57). A suspended or concluded SS has none.
 * Whether another server will win the free request is not asked: an interval
 * that spends nothing schedules nothing.
 */
function hasPendingRequest(
    state: DeepReadonly<SimulationState>,
    tcb: ServerTcb,
): boolean {
    if (tcb.status === 'suspended' || tcb.status === 'concluded') return false;
    return findEligibleJobs(state).some((ref) => {
        const task = state.tasks.find(
            (other) => other.definition.id === ref.taskId,
        )!;
        if (!isRequestTask(task.definition)) return false;
        const { servedBy } = task.jobs[ref.index];
        return servedBy === null || servedBy === tcb.definition.id;
    });
}

/**
 * Opens and closes the active interval of every SS (DEC-57). It opens when the
 * SS has a pending request and capacity above zero, stamped with the clock;
 * it closes when either is gone, and what it spent is then scheduled to return
 * at `activeSince + period` (nothing is scheduled when nothing was spent).
 * Idempotent: the engine calls it after the activations, before the
 * replenishments, so an exhaustion closes the interval before capacity comes
 * back and the next interval starts from the new tick; and again at dispatch,
 * after the edit stage, which can add or remove requests.
 */
export function updateActiveIntervals(state: SimulationState): void {
    for (const tcb of state.tasks) {
        const budget = tcb.server;
        if (budget === null || tcb.definition.serverKind !== 'SS') continue;
        // An interval that reaches start+period is cut there: what it spent
        // returns at that tick, and the interval goes on from it (DEC-57).
        if (
            budget.activeSince !== null &&
            state.clock - budget.activeSince >= tcb.definition.period
        ) {
            if (budget.activeConsumed > 0) {
                budget.replenishments.push({
                    time: budget.activeSince + tcb.definition.period,
                    amount: budget.activeConsumed,
                });
                budget.replenishments.sort((a, b) => a.time - b.time);
            }
            budget.activeSince = state.clock;
            budget.activeConsumed = 0;
        }
        const wanted =
            budget.periodStart !== null &&
            budget.capacity > 0 &&
            hasPendingRequest(state, tcb);
        if (wanted && budget.activeSince === null) {
            budget.activeSince = state.clock;
            budget.activeConsumed = 0;
        } else if (!wanted && budget.activeSince !== null) {
            if (budget.activeConsumed > 0) {
                budget.replenishments.push({
                    time: budget.activeSince + tcb.definition.period,
                    amount: budget.activeConsumed,
                });
                budget.replenishments.sort((a, b) => a.time - b.time);
            }
            budget.activeSince = null;
            budget.activeConsumed = 0;
        }
    }
}

/**
 * Debits one unit per request that executed the tick that is ending, from the
 * server that served it (global capacity: requests of one server may run on
 * several CPUs at once). Returns the servers that reached zero so the caller
 * logs them after the boundary's completions (DEC-22). A negative capacity
 * would mean the offer exceeded it, so it is a defect.
 */
export function chargeServers(state: SimulationState): TaskId[] {
    const spent = new Map<TaskId, number>();
    for (const cpu of state.cpus) {
        if (cpu.running === null) continue;
        const job = state.tasks.find(
            (tcb) => tcb.definition.id === cpu.running!.taskId,
        )?.jobs[cpu.running.index];
        if (job?.servedBy === null || job === undefined) continue;
        spent.set(job.servedBy, (spent.get(job.servedBy) ?? 0) + 1);
    }
    const exhausted: TaskId[] = [];
    for (const tcb of state.tasks) {
        const used = spent.get(tcb.definition.id);
        if (used === undefined || tcb.server === null) continue;
        if (tcb.definition.serverKind === 'BS') continue;
        if (used > tcb.server.capacity) {
            throw new Error(
                `Server ${tcb.definition.id} served ${used} requests with ${tcb.server.capacity} units of capacity.`,
            );
        }
        tcb.server.capacity -= used;
        if (tcb.definition.serverKind === 'SS') {
            tcb.server.activeConsumed += used;
        }
        if (tcb.server.capacity === 0) exhausted.push(tcb.definition.id);
    }
    return exhausted;
}

/** Records the servers that ran out of capacity (see `chargeServers`). */
export function recordExhausted(
    state: SimulationState,
    taskIds: readonly TaskId[],
): void {
    for (const taskId of taskIds) {
        state.events.push({
            kind: 'capacity-exhausted',
            time: state.clock,
            taskId,
            reason: 'spent',
        });
    }
}

/**
 * Order of the shared queue (B.2.2): requests with a finite absolute deadline
 * first, by deadline (EDF), then the ones without; then by arrival (FIFO);
 * then the shorter job, as A.4.3. What is left keeps the task order of the
 * input, since the sort is stable. Exported so the interface lists the queue
 * in the same order the core serves it, without a copy.
 */
export function queueOrder(
    a: DeepReadonly<Pick<Job, 'absoluteDeadline' | 'activation' | 'duration'>>,
    b: DeepReadonly<Pick<Job, 'absoluteDeadline' | 'activation' | 'duration'>>,
): number {
    return (
        ascending(a.absoluteDeadline, b.absoluteDeadline) ||
        ascending(a.activation, b.activation) ||
        ascending(a.duration, b.duration)
    );
}

export interface RequestOffer {
    readonly ref: JobRef;
    readonly server: ServerPriority;
}

export interface OfferResult {
    /** Requests that become candidates, with the priority of the server offering each. */
    readonly offers: readonly RequestOffer[];
    /** Polling servers that had capacity and nothing to serve (DEC-56). */
    readonly discards: readonly TaskId[];
}

function budgetOf(tcb: ServerTcb): number {
    return tcb.definition.serverKind === 'BS'
        ? Number.POSITIVE_INFINITY
        : tcb.server!.capacity;
}

/**
 * Priority a server lends: its period and the absolute deadline of its
 * current period; a background server lends the lowest of both, so its
 * requests rank below every periodic task under RM and EDF.
 */
function priorityOf(tcb: ServerTcb): ServerPriority {
    if (tcb.definition.serverKind === 'BS') {
        return {
            taskId: tcb.definition.id,
            period: Number.POSITIVE_INFINITY,
            absoluteDeadline: Number.POSITIVE_INFINITY,
        };
    }
    return {
        taskId: tcb.definition.id,
        period: tcb.definition.period,
        absoluteDeadline: tcb.server!.periodDeadline!,
    };
}

/** Servers that can offer now: BS always, the others with a running period and capacity. */
function activeServers(state: DeepReadonly<SimulationState>): ServerTcb[] {
    return state.tasks.filter((tcb) => {
        const { definition, server } = tcb;
        if (definition.kind !== 'server' || server === null) return false;
        if (tcb.status === 'suspended' || tcb.status === 'concluded')
            return false;
        if (definition.serverKind === 'BS') return true;
        return server.periodStart !== null && server.capacity > 0;
    });
}

/**
 * Orders PS and DS servers by priority, asking the same policy that ranks the
 * jobs: each server becomes a one-candidate-per-server view with the CPU count
 * equal to the number of servers, so the decision lists all of them in
 * priority order. The engine never reads the algorithm itself (DEC-01,
 * A.4.2). Equal servers keep the task order.
 */
function rankServers(
    state: DeepReadonly<SimulationState>,
    servers: readonly ServerTcb[],
    policy: SchedulingPolicy,
): ServerTcb[] {
    if (servers.length < 2) return [...servers];
    const view = freezeCopy({
        clock: state.clock,
        cpuCount: servers.length,
        candidates: servers.map((tcb) => ({
            job: {
                taskId: tcb.definition.id,
                index: 0,
                activation: tcb.server!.periodStart!,
                absoluteDeadline: tcb.server!.periodDeadline!,
                duration: tcb.definition.duration,
                executed: 0,
                state: 'ready' as const,
                completedAt: null,
                deadlineMissed: false,
                servedBy: null,
            },
            task: tcb.definition,
            previousCpu: null,
            wasRunning: false,
            server: priorityOf(tcb),
        })),
    });
    const order = policy.select(view).selected.map((ref) => ref.taskId);
    const ranked = order.map((id) =>
        servers.find((tcb) => tcb.definition.id === id),
    );
    if (
        ranked.length !== servers.length ||
        ranked.some((tcb) => tcb === undefined) ||
        new Set(order).size !== servers.length
    ) {
        throw new Error(
            'The scheduling policy did not rank every server exactly once.',
        );
    }
    return ranked as ServerTcb[];
}

/**
 * Decides which requests each server offers to the policy at this dispatch
 * (DEC-56). Every server with capacity offers at most its remaining capacity:
 * first the requests already bound to it, then free ones from the shared
 * queue, servers taking free requests in priority order and BS last. A request
 * taken by one server is out of the queue for the others. A polling server
 * that has capacity and ends up offering nothing discards it. Pure: the
 * engine applies the result.
 */
export function offerRequests(
    state: DeepReadonly<SimulationState>,
    requests: readonly JobRef[],
    policy: SchedulingPolicy,
): OfferResult {
    const servers = activeServers(state);
    const polling = servers.filter((tcb) => tcb.definition.serverKind === 'PS');
    if (requests.length === 0) {
        return {
            offers: [],
            discards: polling.map((tcb) => tcb.definition.id),
        };
    }
    const queue = requests
        .map((ref) => ({
            ref,
            job: state.tasks.find((tcb) => tcb.definition.id === ref.taskId)!
                .jobs[ref.index],
        }))
        .sort((a, b) => queueOrder(a.job, b.job));
    const ranked = [
        ...rankServers(
            state,
            servers.filter((tcb) => tcb.definition.serverKind !== 'BS'),
            policy,
        ),
        ...servers.filter((tcb) => tcb.definition.serverKind === 'BS'),
    ];
    const taken = new Set<string>();
    const offers: RequestOffer[] = [];
    const idle: TaskId[] = [];
    for (const tcb of ranked) {
        const priority = priorityOf(tcb);
        let room = budgetOf(tcb);
        const offered = [
            ...queue.filter(({ job }) => job.servedBy === tcb.definition.id),
            ...queue.filter(({ job }) => job.servedBy === null),
        ].filter(({ ref }) => !taken.has(key(ref)));
        let count = 0;
        for (const { ref } of offered) {
            if (room <= 0) break;
            taken.add(key(ref));
            offers.push({ ref, server: priority });
            room--;
            count++;
        }
        if (count === 0 && tcb.definition.serverKind === 'PS') {
            idle.push(tcb.definition.id);
        }
    }
    return { offers, discards: idle };
}

/** Gives up the remaining capacity of the idle polling servers until their next period. */
export function discardCapacity(
    state: SimulationState,
    taskIds: readonly TaskId[],
): void {
    for (const taskId of taskIds) {
        const budget = state.tasks.find(
            (tcb) => tcb.definition.id === taskId,
        )?.server;
        if (budget === null || budget === undefined || budget.capacity === 0) {
            continue;
        }
        budget.capacity = 0;
        state.events.push({
            kind: 'capacity-exhausted',
            time: state.clock,
            taskId,
            reason: 'discarded',
        });
    }
}
