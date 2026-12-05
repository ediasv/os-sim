/**
 * Acceptance of the professor's Project B example (A.3.3.7: a valid file that
 * does not load is a grave failure). The reference copy in `docs/references/`
 * and the demonstration copy in `demoConfigs/` must stay identical and load
 * with no error and no warning.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assert, describe, expect, it } from 'vitest';
import { findInconsistencies } from '../core/consistency';
import { createSimulator } from '../core/createSimulator';
import { loadConfig } from '../core/loadConfig';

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

    it('loads with the system line and all nine tasks and no warning', () => {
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
});
