import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, DEFAULT_TASK_PERIOD } from '../../../core/domain';
import type { SystemConfig, TaskDefinition } from '../../../core/domain';
import {
    applySystem,
    newTaskValues,
    nextTaskId,
    removeTask,
    saveTask,
    suggestColor,
} from './draft';
import { withDerivedShape } from '../../../core/taskKind';

function task(id: string, color: string, extra = {}): TaskDefinition {
    return withDerivedShape({
        id,
        color,
        arrival: 0,
        duration: 2,
        period: 10,
        deadline: 10,
        rawEvents: '',
        ...extra,
    });
}

const withTasks = (...tasks: TaskDefinition[]): SystemConfig => ({
    ...DEFAULT_CONFIG,
    tasks,
});

describe('new task values', () => {
    it('starts at id 1 with the default period when the draft is empty', () => {
        const values = newTaskValues(DEFAULT_CONFIG);

        expect(values.id).toBe('1');
        expect(values.period).toBe(DEFAULT_TASK_PERIOD);
        expect(values.color).toMatch(/^[0-9A-F]{6}$/);
    });

    it('takes the largest id in use plus one, not the count', () => {
        expect(
            nextTaskId(withTasks(task('2', 'AAAAAA'), task('7', 'BBBBBB'))),
        ).toBe('8');
    });

    it('suggests a color no task uses, whatever its letter case', () => {
        const first = suggestColor(DEFAULT_CONFIG);
        const next = suggestColor(withTasks(task('1', first.toLowerCase())));

        expect(next).not.toBe(first);
        expect(next).toMatch(/^[0-9A-F]{6}$/);
    });
});

describe('applySystem', () => {
    it('replaces algorithm, quantum and CPUs and keeps the tasks', () => {
        const base = withTasks(task('1', 'AAAAAA'));

        const result = applySystem(base, {
            algorithm: 'edf',
            quantum: 3,
            cpuCount: 4,
        });

        expect(result).toMatchObject({
            ok: true,
            config: { algorithm: 'EDF', quantum: 3, cpuCount: 4 },
        });
        expect(result.ok && result.config.tasks).toEqual(base.tasks);
    });

    it('returns the core reasons for invalid values and builds no config', () => {
        const result = applySystem(DEFAULT_CONFIG, {
            algorithm: 'RM',
            quantum: 0,
            cpuCount: 1.5,
        });

        expect(result.ok).toBe(false);
        expect(!result.ok && result.issues.map((i) => i.field)).toEqual([
            'quantum',
            'cpuCount',
        ]);
        expect(!result.ok && result.issues[0].message).toContain('quantum');
    });
});

describe('saveTask', () => {
    const values = {
        id: '1',
        color: 'f0e0d0',
        arrival: 0,
        duration: 3,
        period: 15,
        deadline: 10,
    };

    it('adds a task, keeping the order and uppercasing the color', () => {
        const result = saveTask(withTasks(task('2', 'AAAAAA')), values, null);

        expect(result.ok && result.config.tasks.map((t) => t.id)).toEqual([
            '2',
            '1',
        ]);
        expect(result.ok && result.config.tasks[1]).toMatchObject({
            color: 'F0E0D0',
            period: 15,
            rawEvents: '',
        });
    });

    it('edits in place, keeping the position and the stored events', () => {
        const base = withTasks(
            task('1', 'AAAAAA', { rawEvents: 'x' }),
            task('2', 'BBBBBB'),
        );

        const result = saveTask(
            base,
            { ...values, duration: 9, color: 'AAAAAA' },
            '1',
        );

        expect(result.ok && result.config.tasks[0]).toMatchObject({
            id: '1',
            duration: 9,
            rawEvents: 'x',
        });
        expect(result.ok && result.config.tasks).toHaveLength(2);
    });

    it('accepts period 0 as an aperiodic task, with no deadline', () => {
        const result = saveTask(
            withTasks(task('2', 'AAAAAA')),
            { ...values, period: 0, deadline: 0 },
            null,
        );

        expect(result.ok && result.config.tasks[1]).toMatchObject({
            kind: 'aperiodic',
            period: 0,
            deadline: 0,
        });
    });

    it('accepts a negative period with its list as a sporadic task', () => {
        const result = saveTask(
            withTasks(task('2', 'AAAAAA')),
            {
                ...values,
                duration: 1,
                period: -4,
                deadline: 0,
                rawEvents: '0,5,10',
            },
            null,
        );

        expect(result.ok && result.config.tasks[1]).toMatchObject({
            kind: 'sporadic',
            events: [0, 5, 10],
            rawEvents: '0,5,10',
        });
    });

    it('relays the reason of an invalid list of instants at its field', () => {
        const result = saveTask(
            DEFAULT_CONFIG,
            { ...values, period: -4, deadline: 0, rawEvents: '0,2' },
            null,
        );

        expect(!result.ok && result.issues[0]).toMatchObject({
            field: 'events',
            message: expect.stringContaining('intervalo mínimo'),
        });
    });

    it('refuses a deadline of 0 for a periodic task', () => {
        const result = saveTask(
            DEFAULT_CONFIG,
            { ...values, deadline: 0 },
            null,
        );

        expect(result.ok).toBe(false);
        expect(!result.ok && result.issues[0].field).toBe('deadline');
    });

    it('refuses a task that fails the schedulability test, with the numbers, and changes nothing', () => {
        // Periods 15 and 10 are not harmonic (DEC-67).
        const base = withTasks(
            task('2', 'AAAAAA', { duration: 9, period: 15, deadline: 15 }),
        );

        const result = saveTask(
            base,
            { ...values, duration: 3, period: 10, deadline: 10 },
            null,
        );

        expect(!result.ok && result.issues).toEqual([
            expect.objectContaining({
                field: 'duration',
                taskIndex: 1,
                message: expect.stringContaining(
                    'utilização antes 0,600; com a tarefa 0,900; teto 0,828',
                ),
            }),
        ]);
        expect(base.tasks).toHaveLength(1);
    });

    it('says a refused server leaves the requests competing with the periodic tasks, and a periodic task does not', () => {
        const base = withTasks(
            task('2', 'AAAAAA', { duration: 9, period: 15, deadline: 15 }),
        );
        const refuse = (id: string) => {
            const result = saveTask(
                base,
                { ...values, id, duration: 3, period: 10, deadline: 10 },
                null,
            );
            return !result.ok ? result.issues[0].message : '';
        };
        const consequence = 'concorrer direto com as periódicas';

        expect(refuse('PS1')).toContain(consequence);
        expect(refuse('3')).not.toContain(consequence);
    });

    it('refuses a typed id that another task already uses, at the id field', () => {
        const base = withTasks(task('PS1', 'AAAAAA'));

        const result = saveTask(
            base,
            { ...values, id: 'ps1', color: 'BBBBBB' },
            null,
        );

        expect(!result.ok && result.issues[0]).toMatchObject({
            field: 'id',
            taskIndex: 1,
        });
        expect(base.tasks).toHaveLength(1);
    });

    it('judges an edited task against the others, not against itself', () => {
        const base = withTasks(
            task('1', 'AAAAAA', { duration: 4 }),
            task('2', 'BBBBBB', { duration: 4 }),
        );

        const result = saveTask(
            base,
            { ...values, id: '1', color: 'AAAAAA', duration: 4, period: 10 },
            '1',
        );

        expect(result.ok).toBe(true);
    });

    it('relays the core reasons, such as a color already used', () => {
        const base = withTasks(task('1', 'AAAAAA'));

        const result = saveTask(
            base,
            { ...values, id: '2', color: 'aaaaaa' },
            null,
        );

        expect(result.ok).toBe(false);
        expect(!result.ok && result.issues[0]).toMatchObject({
            field: 'color',
            taskIndex: 1,
        });
    });

    it('treats a blank number (NaN) as invalid input, not as zero', () => {
        const result = saveTask(
            DEFAULT_CONFIG,
            { ...values, duration: NaN },
            null,
        );

        expect(result.ok).toBe(false);
        expect(!result.ok && result.issues[0].field).toBe('duration');
    });
});

describe('applySystem and the schedulability test', () => {
    it('refuses a change that no longer fits, at the field changed', () => {
        const base = {
            ...withTasks(
                task('1', 'AAAAAA', { duration: 9 }),
                task('2', 'BBBBBB', { duration: 9 }),
            ),
            algorithm: 'EDF' as const,
            cpuCount: 2,
        };

        const result = applySystem(base, {
            algorithm: 'EDF',
            quantum: 5,
            cpuCount: 1,
        });

        expect(!result.ok && result.issues).toEqual([
            expect.objectContaining({
                field: 'cpuCount',
                message: expect.stringContaining('teto 1,000 (EDF, 1 CPU)'),
            }),
        ]);
    });
});

describe('removeTask', () => {
    it('drops only the chosen task', () => {
        const base = withTasks(task('1', 'AAAAAA'), task('2', 'BBBBBB'));

        const config = removeTask(base, '1');

        expect(config.tasks.map((t) => t.id)).toEqual(['2']);
        expect(base.tasks).toHaveLength(2);
    });
});
