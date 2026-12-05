/**
 * Editing during a simulation with servers (DEC-56): the editor refuses what
 * would break a server's budget, with the reason in Portuguese, and keeps the
 * color editable; a suspended request leaves the offer without freeing its
 * server.
 */
import { describe, expect, it } from 'vitest';
import { requireValidConfig } from './config';
import { findInconsistencies } from './consistency';
import { createSimulator } from './createSimulator';
import { DEFAULT_CONFIG, type TaskInput } from './domain';
import type { EditItem } from './edit';
import { EditRefusal } from './refusal';
import type { Simulator } from './simulator';

const line = (
    id: string,
    color: string,
    arrival: number,
    duration: number,
    period: number,
    deadline: number,
): TaskInput => ({
    id,
    color,
    arrival,
    duration,
    period,
    deadline,
    rawEvents: '',
});

function make(tasks: TaskInput[], cpuCount = 1): Simulator {
    return createSimulator(
        requireValidConfig({
            ...DEFAULT_CONFIG,
            quantum: 100,
            cpuCount,
            tasks,
        }),
    );
}

const withServer = () =>
    make([
        line('p', '000001', 0, 2, 10, 10),
        line('DS1', '000002', 0, 3, 8, 8),
        line('a', '000003', 0, 4, 0, 0),
        line('b', '000004', 2, 1, 0, 0),
    ]);

function refusal(sim: Simulator, ...items: EditItem[]): EditRefusal {
    try {
        sim.edit(items);
    } catch (error) {
        expect(error).toBeInstanceOf(EditRefusal);
        return error as EditRefusal;
    }
    throw new Error('the edit should have been refused');
}

describe('editing a server is refused with a reason', () => {
    it.each([
        ['duration', { kind: 'taskDuration', taskId: 'DS1', duration: 2 }],
        ['period', { kind: 'taskPeriod', taskId: 'DS1', period: 20 }],
        ['deadline', { kind: 'taskDeadline', taskId: 'DS1', deadline: 8 }],
        ['arrival', { kind: 'taskArrival', taskId: 'DS1', arrival: 3 }],
    ] as const)('refuses to change the %s', (_name, item) => {
        const sim = withServer();
        const { items } = refusal(sim, item);
        expect(items[0].reason).toContain('A tarefa DS1 é um servidor');
        expect(items[0].reason).toContain('altere o arquivo e recarregue');
    });

    it('refuses to exclude a server, even before its first period', () => {
        const sim = make([
            line('DS1', '000002', 5, 3, 10, 10),
            line('a', '000003', 0, 1, 0, 0),
        ]);
        const { items } = refusal(sim, { kind: 'removeTask', taskId: 'DS1' });
        expect(items[0].reason).toContain('excluir servidor');
    });

    it.each(['PS7', 'bs1', 'Ds10', 'SS2'])(
        'refuses to include a task with the server ID %s',
        (id) => {
            const sim = withServer();
            const { items } = refusal(sim, {
                kind: 'addTask',
                task: { id, arrival: 0, duration: 1, period: 5, deadline: 5 },
            });
            expect(items[0].reason).toContain('incluir servidor');
        },
    );

    it('still includes a task whose ID only starts like a server', () => {
        const sim = withServer();
        sim.edit([
            {
                kind: 'addTask',
                task: {
                    id: 'PSa',
                    arrival: 0,
                    duration: 1,
                    period: 20,
                    deadline: 20,
                },
            },
        ]);
        expect(sim.getCurrentSnapshot().tasks.at(-1)!.definition.kind).toBe(
            'periodic',
        );
    });

    it('refuses to include a sporadic task (negative period)', () => {
        const sim = withServer();
        const { items } = refusal(sim, {
            kind: 'addTask',
            task: { arrival: 0, duration: 1, period: -5, deadline: 5 },
        });
        expect(items[0].reason).toContain('esporádica');
    });

    it('refuses to force or conclude a server, and accepts suspending and resuming it (#184)', () => {
        const sim = withServer();
        for (const state of ['forced', 'concluded'] as const) {
            const { items } = refusal(sim, {
                kind: 'taskState',
                taskId: 'DS1',
                state,
            });
            expect(items[0].reason).toContain('forçar ou concluir servidor');
        }
        expect(() =>
            sim.edit([
                { kind: 'taskState', taskId: 'DS1', state: 'suspended' },
            ]),
        ).not.toThrow();
        expect(() =>
            sim.edit([{ kind: 'taskState', taskId: 'DS1', state: 'ready' }]),
        ).not.toThrow();
    });

    it('keeps the color editable', () => {
        const sim = withServer();
        sim.edit([{ kind: 'taskColor', taskId: 'DS1', color: 'ABCDEF' }]);
        expect(sim.getCurrentSnapshot().tasks[1].definition.color).toBe(
            'ABCDEF',
        );
    });
});

describe('editing requests when the system has servers', () => {
    it('accepts forcing a request next to a server: the server offers it (#184)', () => {
        const sim = withServer();
        sim.edit([{ kind: 'taskState', taskId: 'a', state: 'forced' }]);
        expect(sim.getCurrentSnapshot().tasks[2].status).toBe('forced');
    });

    it('still forces a periodic task', () => {
        const sim = withServer();
        sim.edit([{ kind: 'taskState', taskId: 'p', state: 'forced' }]);
        expect(sim.getCurrentSnapshot().tasks[0].status).toBe('forced');
    });

    it('still forces an aperiodic task when the system has no server', () => {
        const sim = make([
            line('p', '000001', 0, 2, 10, 10),
            line('a', '000003', 0, 4, 0, 0),
        ]);
        sim.edit([{ kind: 'taskState', taskId: 'a', state: 'forced' }]);
        expect(sim.getCurrentSnapshot().tasks[1].status).toBe('forced');
    });

    it('takes a suspended request out of the offer without freeing its server', () => {
        const sim = withServer();
        sim.tick();
        sim.tick();
        // a (4 ticks) ran 2 of the 3 units of DS1 and is bound to it.
        expect(sim.getCurrentSnapshot().tasks[2].jobs[0].servedBy).toBe('DS1');
        sim.edit([{ kind: 'taskState', taskId: 'a', state: 'suspended' }]);
        const snapshot = sim.getCurrentSnapshot();
        expect(snapshot.tasks[2].jobs[0].servedBy).toBe('DS1');
        // The last unit goes to b, offered in a's place.
        expect(findInconsistencies(snapshot)).toEqual([]);
        sim.tick();
        const ran = (id: string) =>
            sim
                .getCurrentSnapshot()
                .executions.filter((s) => s.job.taskId === id)
                .map((s) => [s.start, s.end]);
        expect(ran('b')).toEqual([[2, 3]]);
        expect(ran('a')).toEqual([[0, 2]]);
        sim.edit([{ kind: 'taskState', taskId: 'a', state: 'ready' }]);
        expect(sim.getCurrentSnapshot().tasks[2].jobs[0].servedBy).toBe('DS1');
    });
});
