/**
 * How the engine treats the Project B task types (DEC-53): a deadline of 0
 * means "no deadline".
 */
import { describe, expect, it } from 'vitest';
import { createSimulator } from './createSimulator';
import { DEFAULT_CONFIG, type AlgorithmId } from './domain';
import { requireValidConfig } from './config';

type Line = [
    id: string,
    arrival: number,
    duration: number,
    period: number,
    deadline: number,
    events?: string,
];

function simulate(algorithm: AlgorithmId, lines: Line[], cpuCount = 1) {
    const config = requireValidConfig({
        ...DEFAULT_CONFIG,
        algorithm,
        quantum: 100,
        cpuCount,
        tasks: lines.map(
            ([id, arrival, duration, period, deadline, events = ''], i) => ({
                id,
                color: (i + 1).toString(16).padStart(6, '0'),
                arrival,
                duration,
                period,
                deadline,
                rawEvents: events,
            }),
        ),
    });
    const sim = createSimulator(config);
    const result = sim.runAll();
    return { sim, result, snapshot: sim.getLatestSnapshot() };
}

const slices = (snapshot: ReturnType<typeof simulate>['snapshot']) =>
    snapshot.executions.map((s) => [s.job.taskId, s.job.index, s.start, s.end]);

describe('deadline 0 means no deadline (DEC-53)', () => {
    it('never records a missed deadline, however late the job runs', () => {
        const { snapshot } = simulate('RM', [
            ['p', 0, 8, 100, 100],
            ['a', 0, 1, 0, 0],
        ]);

        const job = snapshot.tasks[1].jobs[0];
        expect(job.absoluteDeadline).toBe(Number.POSITIVE_INFINITY);
        expect(job.deadlineMissed).toBe(false);
        expect(job.completedAt).toBe(9);
        expect(
            snapshot.events.filter((e) => e.kind === 'deadline-miss'),
        ).toEqual([]);
    });

    it('sorts after every finite deadline under EDF', () => {
        const { snapshot } = simulate('EDF', [
            ['a', 0, 2, 0, 0],
            ['b', 0, 2, 0, 50],
        ]);
        expect(slices(snapshot)).toEqual([
            ['b', 0, 0, 2],
            ['a', 0, 2, 4],
        ]);
    });

    it('lets two jobs without deadline tie and resolves them by activation', () => {
        const { snapshot } = simulate('EDF', [
            ['a', 3, 1, 0, 0],
            ['b', 0, 1, 0, 0],
        ]);
        expect(slices(snapshot)).toEqual([
            ['b', 0, 0, 1],
            ['a', 0, 3, 4],
        ]);
    });
});
