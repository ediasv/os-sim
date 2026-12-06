/**
 * Sporadic Server in the engine (DEC-57): the active interval, the
 * replenishment at `start + period` in the amount spent, several replenishments
 * pending at once, parallel consumption on two CPUs and stepping back and
 * forth. The figure of the chapter lives in `servers.figures.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { requireValidConfig } from './config';
import { findInconsistencies } from './consistency';
import { createSimulator } from './createSimulator';
import { DEFAULT_CONFIG, type AlgorithmId } from './domain';
import type { Simulator } from './simulator';

type Line = [
    id: string,
    arrival: number,
    duration: number,
    period: number,
    deadline: number,
];

function build(algorithm: AlgorithmId, lines: Line[], cpuCount = 1): Simulator {
    return createSimulator(
        requireValidConfig({
            ...DEFAULT_CONFIG,
            algorithm,
            quantum: 100,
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

/** Runs to the end and checks every recorded step for inconsistencies. */
function simulate(algorithm: AlgorithmId, lines: Line[], cpuCount = 1) {
    const sim = build(algorithm, lines, cpuCount);
    const result = sim.runAll();
    const last = sim.getCursor();
    for (let step = 0; step <= last; step++) {
        sim.restore(step);
        expect(findInconsistencies(sim.getCurrentSnapshot())).toEqual([]);
    }
    sim.restore(last);
    return { sim, result, snapshot: sim.getLatestSnapshot() };
}

type Snapshot = ReturnType<Simulator['getLatestSnapshot']>;

const ticksOf = (snapshot: Snapshot, taskId: string) =>
    snapshot.executions
        .filter((s) => s.job.taskId === taskId)
        .flatMap((s) =>
            Array.from({ length: s.end - s.start }, (_, i) => s.start + i),
        )
        .sort((a, b) => a - b);

const replenished = (snapshot: Snapshot) =>
    snapshot.events
        .filter((e) => e.kind === 'capacity-replenished')
        .map((e) => [e.time, 'capacity' in e ? e.capacity : -1]);

/** Budget of the first server after `step` ticks. */
function budgetAt(sim: Simulator, step: number) {
    sim.restore(step);
    return sim.getCurrentSnapshot().tasks.find((t) => t.server !== null)!
        .server!;
}

/**
 * A periodic task that keeps the run going past the last request, so the
 * replenishments after it are recorded (servers do not keep a run open).
 */
const KEEP_RUNNING: Line = ['z', 0, 1, 50, 50];

describe('active interval and replenishment', () => {
    it('starts full, so a request arriving late runs at once', () => {
        const { snapshot } = simulate('RM', [
            ['SS1', 0, 3, 10, 10],
            ['a', 4, 2, 0, 0],
        ]);
        expect(ticksOf(snapshot, 'a')).toEqual([4, 5]);
        expect(snapshot.executions[0].server).toBe('SS1');
    });

    it('replenishes the amount spent at the interval start plus the period', () => {
        const { sim } = simulate('RM', [
            ['SS1', 0, 3, 10, 10],
            ['a', 4, 2, 0, 0],
            KEEP_RUNNING,
        ]);
        // Interval opens at 4 (the request arrives) and closes at 6.
        expect(budgetAt(sim, 4)).toMatchObject({
            capacity: 3,
            activeSince: 4,
            activeConsumed: 0,
        });
        expect(budgetAt(sim, 5)).toMatchObject({
            capacity: 2,
            activeSince: 4,
            activeConsumed: 1,
        });
        expect(budgetAt(sim, 6)).toMatchObject({
            capacity: 1,
            activeSince: null,
            activeConsumed: 0,
            replenishments: [{ time: 14, amount: 2 }],
        });
        expect(budgetAt(sim, 14)).toMatchObject({
            capacity: 3,
            replenishments: [],
        });
        sim.restore(sim.getCursor());
        expect(replenished(sim.getLatestSnapshot())).toEqual([[14, 3]]);
    });

    it('counts the interval from the pending request, even while a periodic task outranks it', () => {
        // t1 (period 5) outranks the SS (period 20): a waits from 0, runs at 4.
        const { sim, snapshot } = simulate('RM', [
            ['t1', 0, 4, 5, 5],
            ['SS1', 0, 2, 20, 20],
            ['a', 0, 1, 0, 0],
        ]);
        expect(ticksOf(snapshot, 'a')).toEqual([4]);
        expect(budgetAt(sim, 5).replenishments).toEqual([
            { time: 20, amount: 1 },
        ]);
    });

    it('keeps one interval while requests follow each other without a gap', () => {
        const { sim } = simulate('RM', [
            ['SS1', 0, 4, 10, 10],
            ['a', 0, 2, 0, 0],
            ['b', 2, 1, 0, 0],
        ]);
        // b arrives at the tick a completes: same interval, one replenishment.
        expect(budgetAt(sim, 3).replenishments).toEqual([
            { time: 10, amount: 3 },
        ]);
    });

    it('opens a new interval after a gap and keeps several replenishments pending', () => {
        const { sim, snapshot } = simulate('RM', [
            ['SS1', 0, 4, 10, 10],
            ['x', 0, 1, 0, 0],
            ['y', 3, 2, 0, 0],
            KEEP_RUNNING,
        ]);
        expect(budgetAt(sim, 5)).toMatchObject({
            capacity: 1,
            replenishments: [
                { time: 10, amount: 1 },
                { time: 13, amount: 2 },
            ],
        });
        expect(replenished(snapshot)).toEqual([
            [10, 2],
            [13, 4],
        ]);
    });

    it('cuts an interval that reaches start+period: what it spent returns then (DEC-57)', () => {
        const { sim, snapshot } = simulate('RM', [
            ['SS1', 0, 4, 3, 3],
            ['a', 0, 4, 0, 0],
            KEEP_RUNNING,
        ]);
        // Ticks 0-2 spend 3 units, returned at 3; the tick-3 unit starts the
        // next interval at 3 and comes back at 6.
        expect(budgetAt(sim, 3)).toMatchObject({
            capacity: 4,
            activeSince: 3,
            activeConsumed: 0,
        });
        expect(budgetAt(sim, 4)).toMatchObject({
            capacity: 3,
            activeSince: null,
            replenishments: [{ time: 6, amount: 1 }],
        });
        expect(replenished(snapshot)).toEqual([
            [3, 4],
            [6, 4],
        ]);
    });

    it('never raises the capacity above the duration', () => {
        const { sim } = simulate('RM', [
            ['SS1', 0, 2, 5, 5],
            ['a', 0, 1, 0, 0],
            ['b', 1, 1, 0, 0],
            ['c', 7, 1, 0, 0],
        ]);
        for (let step = 0; step <= sim.getCursor(); step++) {
            const { capacity } = budgetAt(sim, step);
            expect(capacity).toBeLessThanOrEqual(2);
        }
    });

    it('lets a request wait for the replenishment without a block', () => {
        const { result, snapshot } = simulate('RM', [
            ['SS1', 0, 1, 10, 10],
            ['a', 0, 3, 0, 0],
        ]);
        expect(result.kind).toBe('completed');
        // Each unit is spent at the start of an interval and returns 10 later.
        expect(ticksOf(snapshot, 'a')).toEqual([0, 10, 20]);
    });
});

describe('parallel consumption on two CPUs (professor example)', () => {
    const lines: Line[] = [
        ['SS1', 0, 5, 10, 10],
        ['a', 5, 3, 0, 0],
        ['b', 5, 3, 0, 0],
        KEEP_RUNNING,
    ];

    it('runs both at 5 and 6, only the first at 7, and finishes the other at 15', () => {
        const { snapshot, result } = simulate('RM', lines, 2);
        expect(result.kind).toBe('completed');
        expect(ticksOf(snapshot, 'a')).toEqual([5, 6, 7]);
        expect(ticksOf(snapshot, 'b')).toEqual([5, 6, 15]);
        expect(
            snapshot.events
                .filter((e) => e.kind === 'capacity-exhausted')
                .map((e) => [e.time, 'reason' in e ? e.reason : '']),
        ).toEqual([[8, 'spent']]);
    });

    it('replenishes 5 units at 15, then the one spent by the new interval', () => {
        const { snapshot, sim } = simulate('RM', lines, 2);
        expect(replenished(snapshot)).toEqual([
            [15, 5],
            [25, 5],
        ]);
        expect(budgetAt(sim, 8)).toMatchObject({
            capacity: 0,
            replenishments: [{ time: 15, amount: 5 }],
        });
        expect(budgetAt(sim, 15)).toMatchObject({
            capacity: 5,
            activeSince: 15,
        });
        // b ends at 16: the interval of 15 spent 1 unit, back at 25.
        expect(budgetAt(sim, 16)).toMatchObject({
            capacity: 4,
            activeSince: null,
            replenishments: [{ time: 25, amount: 1 }],
        });
    });
});

describe('priority and stepping', () => {
    it('lends the priority of its period under RM and of its period deadline under EDF', () => {
        // Under EDF the SS deadline 4 is the earliest, so a runs before t1.
        const edf = simulate('EDF', [
            ['t1', 0, 2, 20, 20],
            ['SS1', 0, 1, 10, 4],
            ['a', 0, 1, 0, 0],
        ]);
        expect(ticksOf(edf.snapshot, 'a')).toEqual([0]);
        // Under RM the SS (period 30) ranks below t1 (period 20).
        const rm = simulate('RM', [
            ['t1', 0, 2, 20, 20],
            ['SS1', 0, 1, 30, 30],
            ['a', 0, 1, 0, 0],
        ]);
        expect(ticksOf(rm.snapshot, 'a')).toEqual([2]);
    });

    it('reproduces every recorded step when going back and forward', () => {
        const sim = build(
            'RM',
            [
                ['t1', 0, 2, 10, 10],
                ['SS1', 0, 3, 10, 10],
                ['a', 1, 2, 0, 0],
                ['b', 1, 3, 0, 0],
            ],
            2,
        );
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

    it('recomputes the same future after restoring a step in the middle of an interval', () => {
        const sim = build('RM', [
            ['SS1', 0, 3, 10, 10],
            ['a', 4, 2, 0, 0],
            ['b', 12, 2, 0, 0],
        ]);
        sim.runAll();
        const last = sim.getCursor();
        const recorded = Array.from({ length: last + 1 }, (_, k) => {
            sim.restore(k);
            return sim.getCurrentSnapshot();
        });
        sim.restore(5);
        sim.edit([{ kind: 'quantum', quantum: 100 }]);
        sim.runAll();
        expect(sim.getCursor()).toBe(last);
        expect(sim.getCurrentSnapshot()).toEqual(recorded[last]);
    });
});
