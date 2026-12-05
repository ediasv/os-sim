/**
 * Servers BS, PS and DS in the engine (DEC-55, DEC-56): the offer limited by
 * capacity, requests bound to their server, the budget rules of each type, the
 * priority a server lends and the shared queue order. The figures of the
 * chapter live in `servers.figures.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { requireValidConfig } from './config';
import { findInconsistencies } from './consistency';
import { createSimulator } from './createSimulator';
import { DEFAULT_CONFIG, type AlgorithmId } from './domain';
import type { Simulator } from './simulator';
import { EditRefusal } from './refusal';

type Line = [
    id: string,
    arrival: number,
    duration: number,
    period: number,
    deadline: number,
];

interface Options {
    cpuCount?: number;
    quantum?: number;
}

function build(
    algorithm: AlgorithmId,
    lines: Line[],
    { cpuCount = 1, quantum = 100 }: Options = {},
): Simulator {
    return createSimulator(
        requireValidConfig({
            ...DEFAULT_CONFIG,
            algorithm,
            quantum,
            cpuCount,
            tasks: lines.map(
                ([id, arrival, duration, period, deadline], i) => ({
                    id,
                    color: (i + 1).toString(16).padStart(6, '0'),
                    arrival,
                    duration,
                    period,
                    deadline,
                    rawEvents: '',
                }),
            ),
        }),
    );
}

function simulate(algorithm: AlgorithmId, lines: Line[], options?: Options) {
    const sim = build(algorithm, lines, options);
    const result = sim.runAll();
    return { sim, result, snapshot: sim.getLatestSnapshot() };
}

type Snapshot = ReturnType<Simulator['getLatestSnapshot']>;

/** Slices as `[task, job, cpu, start, end, server]`, in the order recorded. */
const slices = (snapshot: Snapshot) =>
    snapshot.executions.map((s) => [
        s.job.taskId,
        s.job.index,
        s.cpuId,
        s.start,
        s.end,
        s.server,
    ]);

/** Ticks in which a task executed, one entry per CPU running it. */
function ticksOf(snapshot: Snapshot, taskId: string): number[] {
    return snapshot.executions
        .filter((s) => s.job.taskId === taskId)
        .flatMap((s) =>
            Array.from({ length: s.end - s.start }, (_, i) => s.start + i),
        )
        .sort((a, b) => a - b);
}

const eventsOf = (snapshot: Snapshot, ...kinds: string[]) =>
    snapshot.events
        .filter((e) => kinds.includes(e.kind))
        .map((e) => [
            e.kind,
            e.time,
            'taskId' in e ? e.taskId : '',
            'reason' in e ? e.reason : '',
        ]);

describe('the offer is limited by the remaining capacity', () => {
    it('offers as many requests as the capacity allows and runs them in parallel on two CPUs', () => {
        const { snapshot, result } = simulate(
            'RM',
            [
                ['DS1', 0, 2, 10, 10],
                ['a', 0, 1, 0, 0],
                ['b', 0, 1, 0, 0],
                ['c', 0, 1, 0, 0],
            ],
            { cpuCount: 2 },
        );
        expect(result.kind).toBe('completed');
        // Capacity 2 per period: a and b together, c waits for the next one.
        expect(ticksOf(snapshot, 'a')).toEqual([0]);
        expect(ticksOf(snapshot, 'b')).toEqual([0]);
        expect(ticksOf(snapshot, 'c')).toEqual([10]);
        expect(slices(snapshot)).toEqual([
            ['a', 0, 1, 0, 1, 'DS1'],
            ['b', 0, 2, 0, 1, 'DS1'],
            ['c', 0, 1, 10, 11, 'DS1'],
        ]);
    });

    it('never exceeds one unit of capacity with two requests and two CPUs', () => {
        const { snapshot } = simulate(
            'RM',
            [
                ['DS1', 0, 1, 10, 10],
                ['a', 0, 2, 0, 0],
                ['b', 0, 2, 0, 0],
            ],
            { cpuCount: 2 },
        );
        // One tick of service per period, a (bound) before b.
        expect(ticksOf(snapshot, 'a')).toEqual([0, 10]);
        expect(ticksOf(snapshot, 'b')).toEqual([20, 30]);
        expect(findInconsistencies(snapshot)).toEqual([]);
    });

    it('spends the capacity per tick executed, not per request', () => {
        const { snapshot } = simulate('RM', [
            ['DS1', 0, 3, 10, 10],
            ['a', 0, 5, 0, 0],
        ]);
        expect(ticksOf(snapshot, 'a')).toEqual([0, 1, 2, 10, 11]);
    });

    it('holds a request until the server period begins', () => {
        const { snapshot } = simulate('RM', [
            ['DS1', 5, 1, 10, 10],
            ['a', 0, 1, 0, 0],
        ]);
        expect(ticksOf(snapshot, 'a')).toEqual([5]);
    });
});

describe('a request stays bound to the server that started it (B.1.1)', () => {
    it('does not move to another server with capacity left', () => {
        const { snapshot } = simulate('RM', [
            ['DS1', 0, 1, 10, 10],
            ['DS2', 0, 5, 20, 20],
            ['a', 0, 3, 0, 0],
        ]);
        expect(ticksOf(snapshot, 'a')).toEqual([0, 10, 20]);
        expect(snapshot.tasks[2].jobs[0].servedBy).toBe('DS1');
        expect(slices(snapshot).every((s) => s[5] === 'DS1')).toBe(true);
    });

    it('is offered first by its server, before free requests of the queue', () => {
        const { snapshot } = simulate('RM', [
            ['DS1', 0, 1, 10, 10],
            ['a', 0, 2, 0, 0],
            ['b', 1, 1, 0, 0],
        ]);
        // a starts at 0 and is bound; b arrives at 1 but a goes first at 10.
        expect(ticksOf(snapshot, 'a')).toEqual([0, 10]);
        expect(ticksOf(snapshot, 'b')).toEqual([20]);
    });

    it('records the server only on requests that executed through one', () => {
        const { snapshot } = simulate('RM', [
            ['p', 0, 1, 10, 10],
            ['BS1', 0, 1, 1, 1],
            ['a', 0, 1, 0, 0],
        ]);
        expect(snapshot.tasks[0].jobs[0].servedBy).toBeNull();
        expect(snapshot.tasks[2].jobs[0].servedBy).toBe('BS1');
        expect(slices(snapshot)[0]).toEqual(['p', 0, 1, 0, 1, null]);
    });
});

describe('server priority', () => {
    it('RM: a request runs at the period of its server', () => {
        const high = simulate('RM', [
            ['p', 0, 3, 5, 5],
            ['DS1', 0, 2, 4, 4],
            ['a', 0, 2, 0, 0],
        ]).snapshot;
        // Server period 4 beats p (5): the request goes first.
        expect(slices(high).slice(0, 2)).toEqual([
            ['a', 0, 1, 0, 2, 'DS1'],
            ['p', 0, 1, 2, 5, null],
        ]);
        const low = simulate('RM', [
            ['p', 0, 3, 5, 5],
            ['DS1', 0, 2, 8, 8],
            ['a', 0, 2, 0, 0],
        ]).snapshot;
        expect(slices(low).slice(0, 2)).toEqual([
            ['p', 0, 1, 0, 3, null],
            ['a', 0, 1, 3, 5, 'DS1'],
        ]);
    });

    it('EDF: a request runs at the deadline of the server period, not its own', () => {
        const { snapshot } = simulate('EDF', [
            ['p', 0, 3, 10, 10],
            ['DS1', 0, 2, 20, 20],
            // Its own deadline (1) would win; the server deadline (20) does not.
            ['a', 0, 1, 0, 1],
        ]);
        expect(slices(snapshot).slice(0, 2)).toEqual([
            ['p', 0, 1, 0, 3, null],
            ['a', 0, 1, 3, 4, 'DS1'],
        ]);
    });

    it('EDF: the deadline of the current period moves at each replenishment', () => {
        const { snapshot } = simulate('EDF', [
            ['p', 0, 14, 30, 30],
            ['DS1', 0, 1, 10, 10],
            ['a', 12, 1, 0, 0],
        ]);
        // At 12 the DS period [10, 20) has deadline 20 < 30 of p.
        expect(slices(snapshot).slice(0, 3)).toEqual([
            ['p', 0, 1, 0, 12, null],
            ['a', 0, 1, 12, 13, 'DS1'],
            ['p', 0, 1, 13, 15, null],
        ]);
    });

    it('serves free requests through servers in priority order, BS last', () => {
        const { snapshot } = simulate('RM', [
            ['BS1', 0, 1, 1, 1],
            ['DS2', 0, 1, 10, 10],
            ['DS1', 0, 1, 5, 5],
            ['a', 0, 1, 0, 0],
            ['b', 0, 1, 0, 0],
            ['c', 0, 1, 0, 0],
        ]);
        // Queue a, b, c: DS1 (period 5) takes a, DS2 takes b, BS1 takes c.
        const servedBy = (id: string) =>
            snapshot.tasks.find((t) => t.definition.id === id)!.jobs[0]
                .servedBy;
        expect([servedBy('a'), servedBy('b'), servedBy('c')]).toEqual([
            'DS1',
            'DS2',
            'BS1',
        ]);
        expect(ticksOf(snapshot, 'a')).toEqual([0]);
        expect(ticksOf(snapshot, 'b')).toEqual([1]);
        expect(ticksOf(snapshot, 'c')).toEqual([2]);
    });
});

describe('BS', () => {
    it.each(['RM', 'EDF'] as const)(
        'runs requests only below every periodic task (%s)',
        (algorithm) => {
            const { snapshot } = simulate(algorithm, [
                ['p', 0, 5, 50, 50],
                ['BS1', 0, 1, 1, 1],
                ['a', 0, 1, 0, 1],
            ]);
            expect(slices(snapshot).slice(0, 2)).toEqual([
                ['p', 0, 1, 0, 5, null],
                ['a', 0, 1, 5, 6, 'BS1'],
            ]);
        },
    );

    it('has no capacity: it serves any number of requests, in parallel when CPUs are free', () => {
        const { snapshot } = simulate(
            'RM',
            [
                ['BS1', 0, 1, 1, 1],
                ['a', 0, 2, 0, 0],
                ['b', 0, 2, 0, 0],
                ['c', 0, 2, 0, 0],
            ],
            { cpuCount: 3 },
        );
        expect(ticksOf(snapshot, 'a')).toEqual([0, 1]);
        expect(ticksOf(snapshot, 'b')).toEqual([0, 1]);
        expect(ticksOf(snapshot, 'c')).toEqual([0, 1]);
        expect(snapshot.tasks[0].server).toEqual({
            capacity: 0,
            periodStart: null,
            periodDeadline: null,
            nextReplenishment: null,
            replenishments: [],
            activeSince: null,
            activeConsumed: 0,
        });
        expect(eventsOf(snapshot, 'capacity-replenished')).toEqual([]);
    });
});

describe('PS discards its capacity when idle', () => {
    it('serves a request only at the next period if it arrives after the idle dispatch', () => {
        const { snapshot } = simulate('RM', [
            ['PS1', 0, 2, 10, 10],
            ['a', 3, 1, 0, 0],
        ]);
        expect(ticksOf(snapshot, 'a')).toEqual([10]);
        expect(eventsOf(snapshot, 'capacity-exhausted').slice(0, 1)).toEqual([
            ['capacity-exhausted', 0, 'PS1', 'discarded'],
        ]);
    });

    it('serves a request that is already pending when the period starts', () => {
        const { snapshot } = simulate('RM', [
            ['PS1', 5, 2, 10, 10],
            ['a', 3, 2, 0, 0],
        ]);
        expect(ticksOf(snapshot, 'a')).toEqual([5, 6]);
        expect(
            eventsOf(snapshot, 'capacity-exhausted').filter(
                (e) => e[3] === 'discarded',
            ),
        ).toEqual([]);
    });

    it('keeps the capacity while a bound request is waiting, but gives it up once nothing is offered', () => {
        // The request runs, finishes with capacity left, and the rest is
        // discarded at the dispatch that finds the queue empty.
        const { snapshot } = simulate('RM', [
            ['PS1', 0, 3, 10, 10],
            ['a', 0, 1, 0, 0],
            ['b', 2, 1, 0, 0],
        ]);
        expect(ticksOf(snapshot, 'a')).toEqual([0]);
        expect(ticksOf(snapshot, 'b')).toEqual([10]);
        expect(eventsOf(snapshot, 'capacity-exhausted').slice(0, 1)).toEqual([
            ['capacity-exhausted', 1, 'PS1', 'discarded'],
        ]);
    });

    it('discards when a higher-priority server took the only request', () => {
        const { snapshot } = simulate('RM', [
            ['DS1', 0, 2, 5, 5],
            ['PS2', 0, 2, 10, 10],
            ['a', 0, 1, 0, 0],
        ]);
        expect(snapshot.tasks[2].jobs[0].servedBy).toBe('DS1');
        expect(
            eventsOf(snapshot, 'capacity-exhausted').filter(
                (e) => e[2] === 'PS2',
            )[0],
        ).toEqual(['capacity-exhausted', 0, 'PS2', 'discarded']);
    });
});

describe('DS preserves its capacity', () => {
    it('serves at once a request that arrives later in the period', () => {
        const { snapshot } = simulate('RM', [
            ['DS1', 0, 2, 10, 10],
            ['a', 3, 1, 0, 0],
        ]);
        expect(ticksOf(snapshot, 'a')).toEqual([3]);
        expect(
            eventsOf(snapshot, 'capacity-exhausted').filter(
                (e) => e[3] === 'discarded',
            ),
        ).toEqual([]);
    });

    it('restores the capacity at each period without accumulating', () => {
        const { snapshot } = simulate('RM', [
            ['DS1', 0, 2, 5, 5],
            // Three periods pass with the capacity unused; it stays at 2.
            ['a', 12, 4, 0, 0],
        ]);
        expect(ticksOf(snapshot, 'a')).toEqual([12, 13, 15, 16]);
    });
});

describe('shared queue order (B.2.2)', () => {
    it('puts finite deadlines first by deadline, then requests without one by arrival', () => {
        const { snapshot } = simulate('RM', [
            ['DS1', 5, 1, 10, 10],
            ['w', 1, 1, 0, 0],
            ['u', 2, 1, 0, 0],
            ['x', 3, 1, 0, 30],
            ['y', 4, 1, 0, 20],
        ]);
        // At 5 the queue is y (deadline 24), x (33), w (no deadline, first
        // arrival), u; one unit per period.
        expect(ticksOf(snapshot, 'y')).toEqual([5]);
        expect(ticksOf(snapshot, 'x')).toEqual([15]);
        expect(ticksOf(snapshot, 'w')).toEqual([25]);
        expect(ticksOf(snapshot, 'u')).toEqual([35]);
    });

    it('breaks a remaining tie by the shorter job, then by task order', () => {
        const { snapshot } = simulate('RM', [
            ['DS1', 5, 1, 10, 10],
            ['long', 0, 1, 0, 0],
            ['short', 0, 1, 0, 0],
        ]);
        // Equal on everything the queue reads: task order decides.
        expect(ticksOf(snapshot, 'long')).toEqual([5]);
        expect(ticksOf(snapshot, 'short')).toEqual([15]);
        const durations = simulate('RM', [
            ['DS1', 5, 1, 10, 10],
            ['long', 0, 3, 0, 0],
            ['short', 0, 1, 0, 0],
        ]).snapshot;
        expect(ticksOf(durations, 'short')).toEqual([5]);
    });
});

describe('quantum', () => {
    it('renews the slice of a request like any job', () => {
        const { snapshot } = simulate(
            'RM',
            [
                ['BS1', 0, 1, 1, 1],
                ['a', 0, 5, 0, 0],
            ],
            { quantum: 2 },
        );
        expect(
            snapshot.events
                .filter((e) => e.kind === 'quantum-expired')
                .map((e) => e.time),
        ).toEqual([2, 4]);
    });
});

describe('events (DEC-22, DEC-56)', () => {
    it('logs replenishment, exhaustion after completions, and discards in order', () => {
        const { snapshot } = simulate('RM', [
            ['DS1', 0, 1, 2, 2],
            ['a', 0, 2, 0, 0],
        ]);
        const kinds = snapshot.events
            .filter((e) =>
                [
                    'capacity-replenished',
                    'capacity-exhausted',
                    'completion',
                ].includes(e.kind),
            )
            .map((e) => [e.kind, e.time]);
        expect(kinds).toEqual([
            ['capacity-replenished', 0],
            ['capacity-exhausted', 1],
            ['capacity-replenished', 2],
            ['completion', 3],
            ['capacity-exhausted', 3],
        ]);
    });
});

describe('without a server able to serve', () => {
    it('lets a request wait for the replenishment without calling it a block', () => {
        const { result, snapshot } = simulate('RM', [
            ['PS1', 0, 1, 20, 20],
            ['a', 0, 3, 0, 0],
        ]);
        expect(result.kind).toBe('completed');
        expect(ticksOf(snapshot, 'a')).toEqual([0, 20, 40]);
    });

    it('servers hold their budget in the TCB and count for no job', () => {
        const { snapshot } = simulate('RM', [
            ['DS1', 0, 2, 10, 8],
            ['a', 0, 1, 0, 0],
        ]);
        expect(snapshot.tasks[0].jobs).toEqual([]);
        expect(snapshot.tasks[0].server).toEqual({
            capacity: 1,
            periodStart: 0,
            periodDeadline: 8,
            nextReplenishment: 10,
            replenishments: [],
            activeSince: null,
            activeConsumed: 0,
        });
    });
});

describe('stepping back and forth (REQ-04)', () => {
    const lines: Line[] = [
        ['p', 0, 8, 20, 20],
        ['q', 0, 16, 40, 40],
        ['PS1', 0, 2, 10, 10],
        ['DS2', 0, 1, 15, 15],
        ['a', 10, 2, 0, 0],
        ['b', 24, 1, 0, 0],
    ];

    it('reproduces every recorded step when going back and forward', () => {
        const sim = build('RM', lines);
        sim.runAll();
        const last = sim.getCursor();
        const recorded = Array.from({ length: last + 1 }, (_, k) => {
            sim.restore(k);
            return sim.getCurrentSnapshot();
        });
        for (let k = last; k > 0; k--) sim.backward();
        for (let k = 0; k < last; k++) {
            sim.forward();
            expect(sim.getCurrentSnapshot()).toEqual(recorded[k + 1]);
        }
    });

    it('recomputes the same future from a restored step', () => {
        const sim = build('RM', lines);
        sim.runAll();
        const last = sim.getCursor();
        const recorded = Array.from({ length: last + 1 }, (_, k) => {
            sim.restore(k);
            return sim.getCurrentSnapshot();
        });
        // An edit with no net change discards the future and recomputes the
        // step from the restored server budgets.
        sim.restore(26);
        sim.edit([{ kind: 'quantum', quantum: 100 }]);
        sim.runAll();
        expect(sim.getCursor()).toBe(last);
        for (let k = 0; k <= last; k++) {
            sim.restore(k);
            expect(sim.getCurrentSnapshot()).toEqual(recorded[k]);
        }
    });
});

describe('the state stays consistent at every step', () => {
    it.each(['RM', 'EDF'] as const)(
        'holds with mixed servers on two CPUs (%s)',
        (algorithm) => {
            const sim = build(
                algorithm,
                [
                    ['p', 0, 3, 10, 10],
                    ['q', 0, 4, 20, 20],
                    ['PS1', 0, 2, 7, 7],
                    ['DS2', 1, 2, 9, 9],
                    ['BS3', 0, 1, 1, 1],
                    ['a', 2, 4, 0, 0],
                    ['b', 3, 2, 0, 6],
                    ['c', 8, 5, 0, 0],
                ],
                { cpuCount: 2, quantum: 2 },
            );
            while (sim.getProgress().kind === 'running') {
                sim.tick();
                expect(findInconsistencies(sim.getLatestSnapshot())).toEqual(
                    [],
                );
            }
            expect(sim.getProgress().kind).toBe('finished');
        },
    );
});

describe('forced requests next to a server (DEC-56)', () => {
    it('lets the server offer a forced request instead of throwing on dispatch', () => {
        const sim = build('RM', [
            ['DS1', 0, 2, 10, 10],
            ['a', 0, 1, 0, 0],
        ]);
        sim.edit([{ kind: 'taskState', taskId: 'a', state: 'forced' }]);
        expect(sim.runAll().kind).toBe('completed');
        const snapshot = sim.getLatestSnapshot();
        expect(findInconsistencies(snapshot)).toEqual([]);
        expect(ticksOf(snapshot, 'a')).toEqual([0]);
        expect(snapshot.tasks[1].jobs[0].servedBy).toBe('DS1');
    });
});

describe('a request bound to a suspended server (B.1.1)', () => {
    it('ends the run as blocked instead of running on while another server is active', () => {
        const sim = build('RM', [
            ['DS1', 0, 1, 5, 5],
            ['PS1', 0, 1, 10, 10],
            ['a', 0, 3, 0, 0],
        ]);
        sim.tick();
        sim.edit([{ kind: 'taskState', taskId: 'DS1', state: 'suspended' }]);
        const result = sim.runAll({ maxSteps: 50 });
        expect(result.kind).toBe('blocked');
    });
});

describe('server definitions are not edited yet', () => {
    it.each([
        { kind: 'taskPeriod', taskId: 'DS1', period: 7 },
        { kind: 'taskArrival', taskId: 'DS1', arrival: 2 },
    ] as const)(
        'refuses $kind on a server instead of leaving its budget stale',
        (item) => {
            const sim = build('RM', [
                ['DS1', 0, 3, 10, 10],
                ['a', 0, 1, 0, 0],
            ]);
            expect(() => sim.edit([item])).toThrow(EditRefusal);
            expect(sim.getCurrentSnapshot().tasks[0].definition).toMatchObject({
                period: 10,
                arrival: 0,
            });
        },
    );
});
