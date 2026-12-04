/**
 * Acceptance of the professor's Project B example (A.3.3.7: a valid file that
 * does not load is a grave failure). The reference copy in `docs/references/`
 * and the demonstration copy in `demoConfigs/` must stay identical and load
 * with no error and no refusal in the schedulability test.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assert, describe, expect, it } from 'vitest';
import { findInconsistencies } from '../core/consistency';
import { createSimulator } from '../core/createSimulator';
import { loadConfig } from '../core/loadConfig';
import { utilizationCeiling, utilizationOf } from '../core/schedulability';

const read = (relative: string) =>
    readFileSync(
        fileURLToPath(new URL(`../../${relative}`, import.meta.url)),
        'utf8',
    );

const REFERENCE = 'docs/references/caso-teste-rt-b-exemplo.txt';
const DEMO = 'demoConfigs/11-projeto-b-exemplo-professor.txt';

function loaded() {
    const result = loadConfig(read(REFERENCE));
    assert(result.ok, `the example must load: ${JSON.stringify(result)}`);
    return result;
}

describe("professor's Project B example", () => {
    it('is the same file as the demonstration copy', () => {
        expect(read(DEMO)).toBe(read(REFERENCE));
    });

    it('loads with the system line and all nine tasks, no refusal and no warning', () => {
        const { config, warnings } = loaded();

        expect(config).toMatchObject({
            algorithm: 'RM',
            quantum: 2,
            cpuCount: 1,
        });
        expect(config.tasks.map((task) => task.id)).toEqual([
            't01',
            't02',
            'sS1',
            'Ps02',
            'A01',
            'a2',
            'a003',
            '15',
            'esp02',
        ]);
        expect(warnings).toEqual([]);
    });

    it('classifies each task: periodic, servers by prefix ignoring case, aperiodic, sporadic', () => {
        const kinds = loaded().config.tasks.map((task) => [
            task.id,
            task.kind,
            task.serverKind,
        ]);

        expect(kinds).toEqual([
            ['t01', 'periodic', null],
            ['t02', 'periodic', null],
            ['sS1', 'server', 'SS'],
            ['Ps02', 'server', 'PS'],
            ['A01', 'aperiodic', null],
            ['a2', 'aperiodic', null],
            ['a003', 'aperiodic', null],
            ['15', 'sporadic', null],
            ['esp02', 'sporadic', null],
        ]);
    });

    it('reads the sporadic instants and the minimum intervals', () => {
        const [fifteen, esp02] = loaded().config.tasks.slice(-2);

        expect(fifteen).toMatchObject({
            period: -10,
            events: [0, 11, 21, 47],
            deadline: 5,
        });
        expect(esp02).toMatchObject({
            period: -3,
            events: [7, 10, 13, 30, 37, 41],
            deadline: 2,
        });
    });

    it('keeps the aperiodic deadlines and arrivals as written', () => {
        const aperiodic = loaded().config.tasks.filter(
            (task) => task.kind === 'aperiodic',
        );

        expect(
            aperiodic.map((t) => [t.id, t.arrival, t.duration, t.deadline]),
        ).toEqual([
            ['A01', 3, 1, 3],
            ['a2', 10, 5, 5],
            ['a003', 5, 1, 2],
        ]);
    });

    it('passes the schedulability test with U = 0.667 under the RM ceiling 0.757', () => {
        const { config } = loaded();
        const { value, terms } = utilizationOf(config.tasks);

        // Periodic 2/10 and 1/15, servers 2/10 and 3/15. The two sporadic
        // tasks are covered by the servers, so they add no term.
        expect(terms).toBe(4);
        expect(value).toBeCloseTo(2 / 10 + 1 / 15 + 2 / 10 + 3 / 15, 10);
        expect(value).toBeCloseTo(0.667, 3);
        expect(utilizationCeiling('RM', 1, terms)).toBeCloseTo(0.757, 3);
        expect(value).toBeLessThanOrEqual(utilizationCeiling('RM', 1, terms));
    });

    it('runs to the end without an inconsistency', () => {
        const sim = createSimulator(loaded().config);

        expect(sim.runAll().kind).toBe('completed');
        const snapshot = sim.getLatestSnapshot();
        expect(findInconsistencies(snapshot)).toEqual([]);
        const jobs = (id: string) =>
            snapshot.tasks.find((t) => t.definition.id === id)?.jobs.length;
        expect(jobs('15')).toBe(4);
        expect(jobs('esp02')).toBe(6);
        expect(jobs('sS1')).toBe(0);
    });
    it('serves every request through Ps02, since sS1 (SS) does not run yet (DEC-56, DEC-57)', () => {
        const sim = createSimulator(loaded().config);
        sim.runAll();
        const snapshot = sim.getLatestSnapshot();
        const run = (id: string, index = 0) =>
            snapshot.executions
                .filter((s) => s.job.taskId === id && s.job.index === index)
                .map((s) => [s.start, s.end, s.server]);

        // Ps02 (capacity 3, period 15) starts at 5: the queue by deadline is
        // "15" #0, A01 and a003, and t01 (period 10) outranks the server.
        expect(run('15', 0)).toEqual([[5, 7, 'Ps02']]);
        expect(run('A01')).toEqual([[7, 8, 'Ps02']]);
        expect(run('a003')).toEqual([[22, 23, 'Ps02']]);
        expect(run('a2')).toEqual([
            [23, 25, 'Ps02'],
            [35, 38, 'Ps02'],
        ]);
        for (const tcb of snapshot.tasks) {
            if (tcb.definition.kind === 'periodic') continue;
            for (const job of tcb.jobs) {
                expect(job.state).toBe('completed');
                expect(job.servedBy).toBe('Ps02');
            }
        }
        expect(snapshot.executions.some((s) => s.server === 'sS1')).toBe(false);
    });
});
