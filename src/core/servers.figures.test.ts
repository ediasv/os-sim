/**
 * Acceptance: figures 2.14 (BS), 2.15 (PS), 2.16 (DS) and 2.17 (SS) of the
 * chapter on real-time scheduling, section 2.8.1, checked tick by tick
 * (DEC-55, DEC-56, DEC-57).
 * The chapter is supporting material, not a requirement (see the assignment
 * for the normative rules).
 *
 * Adaptation to whole ticks (1 tick = 1 unit, the user's decision): figure
 * 2.14 is already integer and is used as is. Figures 2.15 and 2.16 have a
 * request D of 0,5 unit, so every time value of those two figures is doubled
 * (A: C=8, P=20; B: C=16, P=40; server: C=2, P=10; C arrives at 10 with
 * duration 2; D arrives at 24 with duration 1). The schedule keeps the shape
 * of the figures at twice the scale. The figures give the servers no relative
 * deadline ("-"): the period is used. Priorities are RM, one CPU.
 *
 * Figure 2.17 has an SS capacity of 2,5 and the request C arriving at 4,5, so
 * it is doubled as well (A: C=2, P=10; B: C=12, P=28; SS: C=5, P=20; C
 * arrives at 9 and D at 16, each with duration 2). Replenishments are at
 * 9 + 20 = 29 and 16 + 20 = 36, the figure's 14,5 and 18 doubled. The figure
 * gives no relative deadline for the SS: the period is used.
 */
import { describe, expect, it } from 'vitest';
import { requireValidConfig } from './config';
import { findInconsistencies } from './consistency';
import { createSimulator } from './createSimulator';
import { DEFAULT_CONFIG } from './domain';

type Line = [
    id: string,
    arrival: number,
    duration: number,
    period: number,
    deadline: number,
];

function build(lines: Line[]) {
    return createSimulator(
        requireValidConfig({
            ...DEFAULT_CONFIG,
            algorithm: 'RM',
            quantum: 100,
            cpuCount: 1,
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

/** Slices that start before `until`, as `[task, job, start, end, server]`. */
function schedule(lines: Line[], until: number) {
    const sim = build(lines);
    expect(sim.runAll().kind).toBe('completed');
    const snapshot = sim.getLatestSnapshot();
    expect(findInconsistencies(snapshot)).toEqual([]);
    return {
        snapshot,
        slices: snapshot.executions
            .filter((s) => s.start < until)
            .map((s) => [s.job.taskId, s.job.index, s.start, s.end, s.server]),
    };
}

describe('figure 2.14: background server (RM)', () => {
    it('runs C and D only after the periodic load, at 16 and 17', () => {
        const { slices } = schedule(
            [
                ['A', 0, 4, 10, 10],
                ['B', 0, 8, 20, 20],
                ['BS1', 0, 1, 1, 1],
                ['C', 5, 1, 0, 0],
                ['D', 12, 1, 0, 0],
            ],
            20,
        );
        expect(slices).toEqual([
            ['A', 0, 0, 4, null],
            ['B', 0, 4, 10, null],
            ['A', 1, 10, 14, null],
            ['B', 0, 14, 16, null],
            ['C', 0, 16, 17, 'BS1'],
            ['D', 0, 17, 18, 'BS1'],
        ]);
    });
});

const doubled: Line[] = [
    ['A', 0, 8, 20, 20],
    ['B', 0, 16, 40, 40],
];
const requests: Line[] = [
    ['C', 10, 2, 0, 0],
    ['D', 24, 1, 0, 0],
];

describe('figure 2.15: polling server (doubled)', () => {
    it('discards the idle capacity at 0 and 20, serves C at 10 and D only at 30', () => {
        const { slices, snapshot } = schedule(
            [...doubled, ['PS1', 0, 2, 10, 10], ...requests],
            40,
        );
        expect(slices).toEqual([
            ['A', 0, 0, 8, null],
            ['B', 0, 8, 10, null],
            ['C', 0, 10, 12, 'PS1'],
            ['B', 0, 12, 20, null],
            ['A', 1, 20, 28, null],
            ['B', 0, 28, 30, null],
            ['D', 0, 30, 31, 'PS1'],
            ['B', 0, 31, 35, null],
        ]);
        const events = snapshot.events
            .filter(
                (e) => e.kind === 'capacity-exhausted' && e.taskId === 'PS1',
            )
            .filter((e) => e.time <= 31)
            .map((e) => [e.time, 'reason' in e ? e.reason : '']);
        expect(events).toEqual([
            [0, 'discarded'],
            [12, 'spent'],
            [20, 'discarded'],
            // D uses 1 of the 2 units; the rest is given up once the queue is empty.
            [31, 'discarded'],
        ]);
    });
});

describe('figure 2.16: deferrable server (doubled)', () => {
    it('preserves the capacity, so D runs at 24 as soon as it arrives', () => {
        const { slices, snapshot } = schedule(
            [...doubled, ['DS1', 0, 2, 10, 10], ...requests],
            40,
        );
        expect(slices).toEqual([
            ['A', 0, 0, 8, null],
            ['B', 0, 8, 10, null],
            ['C', 0, 10, 12, 'DS1'],
            ['B', 0, 12, 20, null],
            ['A', 1, 20, 24, null],
            ['D', 0, 24, 25, 'DS1'],
            ['A', 1, 25, 29, null],
            ['B', 0, 29, 35, null],
        ]);
        expect(
            snapshot.events.filter(
                (e) =>
                    e.kind === 'capacity-exhausted' && e.reason === 'discarded',
            ),
        ).toEqual([]);
    });
});

describe('figure 2.17: sporadic server (doubled)', () => {
    const lines: Line[] = [
        ['A', 0, 2, 10, 10],
        ['B', 0, 12, 28, 28],
        ['SS1', 0, 5, 20, 20],
        ['C', 9, 2, 0, 0],
        ['D', 16, 2, 0, 0],
    ];

    it('serves C and D ahead of B, A preempts C without splitting its interval', () => {
        const { slices } = schedule(lines, 28);
        expect(slices).toEqual([
            ['A', 0, 0, 2, null],
            ['B', 0, 2, 9, null],
            ['C', 0, 9, 10, 'SS1'],
            ['A', 1, 10, 12, null],
            ['C', 0, 12, 13, 'SS1'],
            ['B', 0, 13, 16, null],
            ['D', 0, 16, 18, 'SS1'],
            ['B', 0, 18, 20, null],
            ['A', 2, 20, 22, null],
        ]);
    });

    it('refills what C spent at 29 and what D spent at 36', () => {
        const { snapshot } = schedule(lines, 28);
        const events = snapshot.events
            .filter(
                (e) =>
                    e.kind === 'capacity-replenished' ||
                    e.kind === 'capacity-exhausted',
            )
            .filter((e) => e.time <= 36);
        // Capacity 5, minus 2 (C) and 2 (D) leaves 1; back to 3 at 29 and 5 at 36.
        expect(
            events.map((e) => [
                e.kind,
                e.time,
                'capacity' in e ? e.capacity : null,
            ]),
        ).toEqual([
            ['capacity-replenished', 29, 3],
            ['capacity-replenished', 36, 5],
        ]);
    });

    it('opens the interval at the arrival of each request and ends it when the queue empties', () => {
        const sim = build(lines);
        sim.runAll();
        const budget = (step: number) => {
            sim.restore(step);
            return sim.getCurrentSnapshot().tasks[2].server!;
        };
        expect(budget(8).activeSince).toBeNull();
        expect(budget(9)).toMatchObject({ activeSince: 9, capacity: 5 });
        // A runs from 10 to 12 and the interval stays open (C is still pending).
        expect(budget(12)).toMatchObject({ activeSince: 9, activeConsumed: 1 });
        expect(budget(13)).toMatchObject({
            activeSince: null,
            capacity: 3,
            replenishments: [{ time: 29, amount: 2 }],
        });
        expect(budget(16)).toMatchObject({ activeSince: 16 });
        expect(budget(18)).toMatchObject({
            activeSince: null,
            capacity: 1,
            replenishments: [
                { time: 29, amount: 2 },
                { time: 36, amount: 2 },
            ],
        });
    });
});
