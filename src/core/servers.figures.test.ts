/**
 * Acceptance: figures 2.14 (BS), 2.15 (PS) and 2.16 (DS) of the chapter on
 * real-time scheduling, section 2.8.1, checked tick by tick (DEC-55, DEC-56).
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

/** Slices that start before `until`, as `[task, job, start, end, server]`. */
function schedule(lines: Line[], until: number) {
    const sim = createSimulator(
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

describe('figure 2.17: sporadic server', () => {
    it.todo(
        'refills the consumed capacity at the start of the active interval plus the period (DEC-57, next slice)',
    );
});
