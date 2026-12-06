import { describe, expect, it } from 'vitest';
import { withDerivedShape } from './taskKind';
import {
    admitTask,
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
        expect(result).toEqual({ value: 0, terms: 0 });
    });

    it('counts a sporadic task as C/|period| only while no server exists', () => {
        const sporadic = task('s', 2, -10, '0,10');
        expect(utilizationOf([sporadic]).value).toBeCloseTo(0.2);
        expect(utilizationOf([sporadic, task('SS1', 1, 10)])).toEqual({
            value: expect.closeTo(0.1),
            terms: 1,
        });
        // A BS is a server too, so it covers the sporadic task.
        expect(utilizationOf([sporadic, task('BS1', 1, 1)])).toEqual({
            value: 0,
            terms: 0,
        });
    });
});

describe('systemHasServer', () => {
    it('releases a sporadic task for a server that is not in the tested set', () => {
        const sporadic = task('s', 2, -10, '0,10');
        expect(utilizationOf([sporadic], true)).toEqual({ value: 0, terms: 0 });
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
        const verdict = admitTask([task('a', 1, 4)], task('b', 1, 4), 'RM', 1);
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
        const verdict = admitTask([task('a', 3, 4)], task('b', 1, 4), 'RM', 1);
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
        const verdict = admitTask([task('a', 3, 4)], task('b', 1, 4), 'RM', 1);
        expect(schedulabilityRefusalMessage('b', verdict, 'RM', 1)).toBe(
            'a tarefa b foi recusada no teste de escalonabilidade: utilização antes 0,750; com a tarefa 1,000; teto 0,828 (RM, 1 CPU). O teste é suficiente, não exato.',
        );
    });

    it('says a refused server leaves the requests competing directly with the periodic tasks', () => {
        const set = [task('a', 4, 10), task('b', 8, 20)];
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
