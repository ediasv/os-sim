/**
 * How the engine treats the Project B task types (DEC-53): sporadic
 * activation, "no deadline", and servers that never hold a run open. Servers
 * BS, PS and DS are tested in `servers.simulation.test.ts`; without any server,
 * aperiodic and sporadic tasks compete directly (DEC-55).
 */
import { describe, expect, it } from 'vitest';
import { findInconsistencies } from './consistency';
import { createSimulator } from './createSimulator';
import { DEFAULT_CONFIG, type AlgorithmId } from './domain';
import { classifyProgress } from './progress';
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

describe('sporadic tasks', () => {
    it('run one job per listed instant, after the arrival', () => {
        const { snapshot, result } = simulate('RM', [
            ['esp', 2, 1, -3, 2, '0,3,10'],
        ]);

        expect(result.kind).toBe('completed');
        expect(snapshot.tasks[0].jobs.map((j) => j.activation)).toEqual([
            2, 5, 12,
        ]);
        expect(slices(snapshot)).toEqual([
            ['esp', 0, 2, 3],
            ['esp', 1, 5, 6],
            ['esp', 2, 12, 13],
        ]);
        expect(snapshot.tasks[0].nextActivation).toBeNull();
        expect(findInconsistencies(snapshot)).toEqual([]);
    });

    it('count the deadline from each arrival', () => {
        const { snapshot } = simulate('RM', [['esp', 0, 3, -5, 2, '0,5']]);
        expect(snapshot.tasks[0].jobs.map((j) => j.absoluteDeadline)).toEqual([
            2, 7,
        ]);
        expect(
            snapshot.events.filter((e) => e.kind === 'deadline-miss'),
        ).toHaveLength(2);
    });

    it('rank below every periodic task under RM, like aperiodic ones (DEC-17)', () => {
        const { snapshot } = simulate('RM', [
            ['p', 0, 3, 50, 50],
            ['esp', 0, 2, -1000, 100, '0'],
        ]);
        expect(slices(snapshot).slice(0, 2)).toEqual([
            ['p', 0, 0, 3],
            ['esp', 0, 3, 5],
        ]);
    });
});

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

describe('servers hold no job and no run open (DEC-53)', () => {
    it('create no job and do not keep the simulation open', () => {
        const { snapshot, result } = simulate('RM', [
            ['t1', 0, 1, 5, 5],
            ['PS1', 0, 2, 10, 10],
            ['bs2', 0, 3, 0, 1],
        ]);

        expect(result.kind).toBe('completed');
        expect(snapshot.tasks[1].jobs).toEqual([]);
        expect(snapshot.tasks[2].jobs).toEqual([]);
        expect(snapshot.tasks[1].definition.kind).toBe('server');
        expect(snapshot.clock).toBeLessThanOrEqual(46);
        expect(classifyProgress(snapshot)).toEqual({ kind: 'finished' });
        expect(findInconsistencies(snapshot)).toEqual([]);
    });

    it('finish immediately when the file has only servers', () => {
        const { result } = simulate('EDF', [['SS1', 0, 1, 5, 5]]);
        expect(result.kind).toBe('completed');
    });

    it('let aperiodic tasks compete directly with the periodic ones when no server exists (DEC-55)', () => {
        const { snapshot } = simulate('RM', [
            ['t1', 0, 2, 10, 10],
            ['a', 0, 1, 0, 5],
        ]);
        expect(slices(snapshot).slice(0, 2)).toEqual([
            ['t1', 0, 0, 2],
            ['a', 0, 2, 3],
        ]);
    });

    it('leave requests waiting behind an SS, which does not run yet (DEC-57), and report the block', () => {
        const { snapshot, result } = simulate('RM', [
            ['t1', 0, 2, 10, 10],
            ['SS1', 0, 1, 10, 10],
            ['a', 0, 1, 0, 5],
        ]);
        expect(result.kind).toBe('blocked');
        expect(slices(snapshot).every(([id]) => id === 't1')).toBe(true);
    });

    it.todo('serve requests through an SS (DEC-57, next slice)');
});
