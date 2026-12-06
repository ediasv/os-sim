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
    it('serves the requests through sS1 and Ps02, each by its own capacity (DEC-56, DEC-57)', () => {
        const sim = createSimulator(loaded().config);
        sim.runAll();
        const snapshot = sim.getLatestSnapshot();
        const run = (id: string, index = 0) =>
            snapshot.executions
                .filter((s) => s.job.taskId === id && s.job.index === index)
                .map((s) => [s.start, s.end, s.server]);

        // sS1 (capacity 2, period 10) starts full: it serves "15" #0 at once
        // and, with t01 outranking it, gets the capacity back at 10, the start
        // of its first active interval plus the period.
        expect(run('15', 0)).toEqual([[0, 2, 'sS1']]);
        // Ps02 (capacity 3, period 15) starts at 5 and serves what is in the
        // queue then, A01 and a003, before discarding the rest.
        expect(run('A01')).toEqual([[5, 6, 'Ps02']]);
        expect(run('a003')).toEqual([[6, 7, 'Ps02']]);
        // a2 (5 units) is bound to sS1 and spends 2 per replenishment.
        expect(run('a2')).toEqual([
            [10, 12, 'sS1'],
            [20, 22, 'sS1'],
            [30, 31, 'sS1'],
        ]);
        expect(run('15', 1)).toEqual([[24, 26, 'Ps02']]);
        expect(run('15', 2)).toEqual([[36, 38, 'Ps02']]);
        expect(run('15', 3)).toEqual([[53, 55, 'Ps02']]);
        expect([0, 1, 2, 3, 4, 5].map((k) => run('esp02', k))).toEqual([
            [[26, 27, 'Ps02']],
            [[31, 32, 'sS1']],
            [[35, 36, 'Ps02']],
            [[40, 41, 'sS1']],
            [[44, 45, 'sS1']],
            [[50, 51, 'sS1']],
        ]);
        for (const tcb of snapshot.tasks) {
            if (tcb.definition.kind === 'periodic') continue;
            for (const job of tcb.jobs) {
                expect(job.state).toBe('completed');
                expect(['sS1', 'Ps02']).toContain(job.servedBy);
            }
        }
    });

    // Characterization of DEC-56 item 3 on the example (REQ-07, REQ-13;
    // A.4.3). sS1 and t01 share period 10, so under RM they have the same
    // priority at 0 and at 10. The engine breaks the tie by the absolute
    // deadline of the request the server offers against the deadline of the
    // periodic job. A.4.3 does not say which deadline counts for a server
    // (DEC-63, proposal), so this pins today's behavior, not a confirmed rule.
    it('breaks the sS1 against t01 tie by the offered request deadline, with no draw (DEC-56 item 3, DEC-63)', () => {
        const sim = createSimulator(loaded().config);
        sim.runAll();
        const snapshot = sim.getLatestSnapshot();
        const deadlineOf = (taskId: string, index: number) =>
            snapshot.tasks.find((t) => t.definition.id === taskId)?.jobs[index]
                ?.absoluteDeadline;
        const runningAt = (time: number) =>
            snapshot.executions.find((s) => s.start <= time && time < s.end)
                ?.job;

        // t = 0: request "15" (absolute deadline 5) against t01 (10).
        expect([deadlineOf('15', 0), deadlineOf('t01', 0)]).toEqual([5, 10]);
        expect(runningAt(0)).toEqual({ taskId: '15', index: 0 });
        // t = 10: a2 (absolute deadline 15) against t01 job 1 (20).
        expect([deadlineOf('a2', 0), deadlineOf('t01', 1)]).toEqual([15, 20]);
        expect(runningAt(10)).toEqual({ taskId: 'a2', index: 0 });
        // Neither instant, nor any other in the run, needs a draw.
        expect(
            snapshot.events.filter((event) => event.kind === 'tie-break'),
        ).toEqual([]);
    });
});
