import { describe, expect, it } from 'vitest';
import { requireValidConfig } from './config';
import { createSimulator } from './createSimulator';
import { DEFAULT_CONFIG } from './domain';
import { withDerivedShape } from './taskKind';
import {
    admitTask,
    judgeChange,
    schedulabilityEditRefusalMessage,
    schedulabilityRefusalMessage,
    utilizationCeiling,
    utilizationOf,
} from './schedulability';

function task(id: string, duration: number, period: number, events = '') {
    return withDerivedShape({
        id,
        color: '000000',
        arrival: 0,
        duration,
        period,
        deadline: Math.max(period, 1),
        rawEvents: events,
    });
}

describe('utilizationOf', () => {
    it('sums C/P for periodic tasks and PS, DS and SS servers', () => {
        const result = utilizationOf([
            task('a', 1, 4),
            task('PS1', 2, 10),
            task('DS1', 1, 5),
            task('SS1', 1, 10),
        ]);
        expect(result.terms).toBe(4);
        expect(result.value).toBeCloseTo(0.25 + 0.2 + 0.2 + 0.1);
    });

    it('gives BS and aperiodic tasks no term', () => {
        const result = utilizationOf([task('BS1', 3, 7), task('x', 2, 0)]);
        expect(result).toMatchObject({ value: 0, terms: 0 });
    });

    it('counts a sporadic task as C/|period| only while no server exists', () => {
        const sporadic = task('s', 2, -10, '0,10');
        expect(utilizationOf([sporadic]).value).toBeCloseTo(0.2);
        expect(utilizationOf([sporadic, task('SS1', 1, 10)])).toMatchObject({
            value: expect.closeTo(0.1),
            terms: 1,
        });
        // A BS is a server too, so it covers the sporadic task.
        expect(utilizationOf([sporadic, task('BS1', 1, 1)])).toMatchObject({
            value: 0,
            terms: 0,
        });
    });
});

describe('systemHasServer', () => {
    it('releases a sporadic task for a server that is not in the tested set', () => {
        const sporadic = task('s', 2, -10, '0,10');
        expect(utilizationOf([sporadic], true)).toMatchObject({
            value: 0,
            terms: 0,
        });
        expect(
            admitTask([], task('s', 20, -10, '0,10'), 'EDF', 1, true).accepted,
        ).toBe(true);
        expect(
            admitTask([], task('s', 20, -10, '0,10'), 'EDF', 1).accepted,
        ).toBe(false);
    });
});

describe('utilizationCeiling', () => {
    it('is m for EDF', () => {
        expect(utilizationCeiling('EDF', 3, 5)).toBe(3);
    });

    it('is m * n * (2^(1/n) - 1) for RM, and m with no terms', () => {
        expect(utilizationCeiling('RM', 1, 4)).toBeCloseTo(0.7568, 4);
        expect(utilizationCeiling('RM', 2, 1)).toBeCloseTo(2);
        expect(utilizationCeiling('RM', 2, 3)).toBeCloseTo(2 * 0.77976, 4);
        expect(utilizationCeiling('RM', 2, 0)).toBe(2);
    });
});

describe('admitTask', () => {
    it('accepts a task that keeps the set under the ceiling', () => {
        const verdict = admitTask([task('a', 2, 8)], task('b', 3, 12), 'RM', 1);
        expect(verdict.accepted).toBe(true);
        expect(verdict.before).toBeCloseTo(0.25);
        expect(verdict.after).toBeCloseTo(0.5);
        expect(verdict.ceiling).toBeCloseTo(0.8284, 4);
    });

    it('accepts exactly at the ceiling despite rounding (EDF, U = m)', () => {
        const set = [task('a', 1, 3), task('b', 1, 3)];
        expect(admitTask(set, task('c', 1, 3), 'EDF', 1).accepted).toBe(true);
    });

    it('refuses a task that would pass the ceiling', () => {
        const verdict = admitTask([task('a', 6, 8)], task('b', 3, 12), 'RM', 1);
        expect(verdict.accepted).toBe(false);
    });

    it('always accepts a task that adds no term', () => {
        const verdict = admitTask([task('a', 1, 1)], task('x', 5, 0), 'RM', 1);
        expect(verdict.accepted).toBe(true);
    });

    it('scales the ceiling by the number of CPUs', () => {
        const set = [task('a', 3, 4)];
        expect(admitTask(set, task('b', 3, 4), 'EDF', 2).accepted).toBe(true);
        expect(admitTask(set, task('b', 3, 4), 'EDF', 1).accepted).toBe(false);
    });

    it('lets a server release a sporadic task already counted', () => {
        const set = [task('s', 5, -10, '0,10')];
        const verdict = admitTask(set, task('SS1', 1, 10), 'EDF', 1);
        expect(verdict.before).toBeCloseTo(0.5);
        expect(verdict.after).toBeCloseTo(0.1);
    });
});

describe('schedulabilityRefusalMessage', () => {
    it('names the task, both utilizations and the ceiling in Portuguese', () => {
        const verdict = admitTask([task('a', 6, 8)], task('b', 3, 12), 'RM', 1);
        expect(schedulabilityRefusalMessage('b', verdict, 'RM', 1)).toBe(
            'a tarefa b foi recusada no teste de escalonabilidade: utilização antes 0,750; com a tarefa 1,000; teto 0,828 (RM, 1 CPU). O teste é suficiente, não exato.',
        );
    });

    it('says a refused server leaves the requests competing directly with the periodic tasks', () => {
        const set = [task('a', 4, 10), task('b', 10, 25)];
        const verdict = admitTask(set, task('PS1', 2, 10), 'RM', 1);
        expect(verdict.accepted).toBe(false);

        const message = schedulabilityRefusalMessage(
            'PS1',
            verdict,
            'RM',
            1,
            true,
        );

        expect(message).toBe(
            'a tarefa PS1 foi recusada no teste de escalonabilidade: utilização antes 0,800; com a tarefa 1,000; teto 0,780 (RM, 1 CPU). O teste é suficiente, não exato. Sem o servidor, as tarefas aperiódicas e esporádicas passam a concorrer direto com as periódicas.',
        );
        expect(
            schedulabilityRefusalMessage('PS1', verdict, 'RM', 1),
        ).not.toContain('concorrer direto');
    });
});

describe('harmonic periods in RM (DEC-67)', () => {
    it('are harmonic only when each sorted period divides the next', () => {
        const harmonic = (...periods: number[]) =>
            utilizationOf(periods.map((p, i) => task(`t${i}`, 1, p))).harmonic;
        expect(harmonic(40, 10, 20)).toBe(true);
        expect(harmonic(5, 5, 10)).toBe(true);
        expect(harmonic(10, 20, 30)).toBe(false);
        // All multiples of the smallest, but 8 does not divide 12.
        expect(harmonic(4, 8, 12)).toBe(false);
    });

    it('look only at the periods of the summed terms', () => {
        const chain = [task('a', 1, 10), task('b', 1, 20)];
        const odd = [task('x', 1, 0), task('BS1', 1, 7)];
        expect(utilizationOf([...chain, ...odd]).harmonic).toBe(true);
        expect(utilizationOf([...chain, task('PS1', 1, 7)]).harmonic).toBe(
            false,
        );
        const sporadic = task('s', 1, -7, '0,10');
        expect(utilizationOf([...chain, sporadic]).harmonic).toBe(false);
        expect(utilizationOf([...chain, sporadic], true).harmonic).toBe(true);
        expect(
            utilizationOf([...chain, task('s2', 1, -40, '0,40')]).harmonic,
        ).toBe(true);
    });

    it('raise the RM ceiling to m and leave EDF alone', () => {
        expect(utilizationCeiling('RM', 1, 3, true)).toBe(1);
        expect(utilizationCeiling('RM', 3, 3, true)).toBe(3);
        expect(utilizationCeiling('EDF', 2, 3, true)).toBe(2);
        expect(utilizationCeiling('EDF', 2, 3, false)).toBe(2);
    });

    it('accept up to U = m and refuse past it', () => {
        const set = [task('a', 8, 20), task('b', 16, 40)];
        const verdict = admitTask(set, task('PS1', 2, 10), 'RM', 1);
        expect(verdict).toMatchObject({ accepted: true, harmonic: true });
        expect(verdict.after).toBeCloseTo(1);
        expect(verdict.ceiling).toBe(1);
        expect(admitTask(set, task('PS1', 3, 10), 'RM', 1).accepted).toBe(
            false,
        );
    });

    it('accept up to U = m on several CPUs', () => {
        const set = [task('a', 10, 10), task('b', 10, 20)];
        expect(admitTask(set, task('c', 20, 40), 'RM', 2).accepted).toBe(true);
        expect(admitTask(set, task('c', 21, 40), 'RM', 2).accepted).toBe(false);
    });

    it('keep Liu & Layland for 10, 20, 30', () => {
        const set = [task('a', 4, 10), task('b', 8, 20)];
        const verdict = admitTask(set, task('c', 6, 30), 'RM', 1);
        expect(verdict).toMatchObject({ accepted: false, harmonic: false });
        expect(verdict.ceiling).toBeCloseTo(0.7798, 4);
    });

    // The literal reading of the chapter ("all multiples of the smallest")
    // would accept this set, and C misses its deadline (see the DEC).
    it('refuse the third task of (2,4), (2,8), (3,12), with U = 1', () => {
        const set = [task('A', 2, 4), task('B', 2, 8)];
        const verdict = admitTask(set, task('C', 3, 12), 'RM', 1);
        expect(verdict).toMatchObject({ accepted: false, harmonic: false });
        expect(verdict.after).toBeCloseTo(1);
        expect(verdict.ceiling).toBeCloseTo(0.7798, 4);
    });

    it('shows that C of that set really misses at 12 and 36 under RM', () => {
        const sim = createSimulator(
            requireValidConfig({
                ...DEFAULT_CONFIG,
                algorithm: 'RM',
                quantum: 10,
                cpuCount: 1,
                tasks: [
                    task('A', 2, 4),
                    { ...task('B', 2, 8), color: '000001' },
                    { ...task('C', 3, 12), color: '000002' },
                ],
            }),
        );
        for (let i = 0; i < 37; i++) sim.tick();
        const misses = sim
            .getCurrentSnapshot()
            .events.flatMap((event) =>
                event.kind === 'deadline-miss' ? [event.time] : [],
            );
        expect(misses).toEqual([12, 36]);
    });

    it('say in the refusal that the ceiling is the harmonic one', () => {
        const set = [task('a', 8, 20), task('b', 16, 40)];
        const verdict = admitTask(set, task('c', 3, 10), 'RM', 1);
        expect(schedulabilityRefusalMessage('c', verdict, 'RM', 1)).toContain(
            'teto 1,000 (RM, períodos harmônicos, 1 CPU). O teste é suficiente, não exato.',
        );
        expect(
            schedulabilityEditRefusalMessage('a mudança', verdict, 'RM', 1),
        ).toContain('(RM, períodos harmônicos, 1 CPU)');
    });

    it('do not name harmony where it does not change the ceiling', () => {
        // One term: Liu & Layland is already m. EDF: always m.
        expect(admitTask([], task('a', 1, 4), 'RM', 1).harmonic).toBe(false);
        expect(
            admitTask([task('a', 1, 4)], task('b', 1, 8), 'EDF', 1).harmonic,
        ).toBe(false);
    });

    it('refuse an edit that breaks the harmony of a set over L&L', () => {
        const system = (period: number) => ({
            tasks: [task('a', 5, 10), task('b', 10, period)],
            algorithm: 'RM' as const,
            cpuCount: 1,
        });
        // U falls from 1 to 0.9, but the ceiling falls to 0.828.
        const verdict = judgeChange(system(20), system(25));
        expect(verdict).toMatchObject({ accepted: false, harmonic: false });
        expect(judgeChange(system(20), system(40)).accepted).toBe(true);
    });
});
