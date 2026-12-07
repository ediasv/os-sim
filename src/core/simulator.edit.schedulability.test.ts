/**
 * Edits of the running simulation under Project B (DEC-59): the schedulability
 * test judges inclusions and the edits that change the utilization or the
 * ceiling, aperiodic and sporadic tasks can be included, and the edits that
 * would change a task's type stay refused with their reason.
 */
import { describe, expect, it } from 'vitest';
import { requireValidConfig } from './config';
import { findInconsistencies } from './consistency';
import { createSimulator } from './createSimulator';
import { DEFAULT_CONFIG, type AlgorithmId, type TaskInput } from './domain';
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
    rawEvents = '',
): TaskInput => ({
    id,
    color,
    arrival,
    duration,
    period,
    deadline,
    rawEvents,
});

function make(
    tasks: TaskInput[],
    algorithm: AlgorithmId = 'RM',
    cpuCount = 1,
): Simulator {
    return createSimulator(
        requireValidConfig({
            ...DEFAULT_CONFIG,
            algorithm,
            quantum: 100,
            cpuCount,
            tasks,
        }),
    );
}

function refusal(sim: Simulator, ...items: EditItem[]): EditRefusal {
    try {
        sim.edit(items);
    } catch (error) {
        expect(error).toBeInstanceOf(EditRefusal);
        return error as EditRefusal;
    }
    throw new Error('the edit should have been refused');
}

function edit(sim: Simulator, ...items: EditItem[]) {
    sim.edit(items);
    expect(findInconsistencies(sim.getCurrentSnapshot())).toEqual([]);
}

const reason = (sim: Simulator, ...items: EditItem[]) =>
    refusal(sim, ...items).items[0].reason;

const add = (task: Partial<Extract<EditItem, { kind: 'addTask' }>['task']>) =>
    ({
        kind: 'addTask',
        task: { arrival: 0, duration: 1, deadline: 10, period: 10, ...task },
    }) as EditItem;

const ids = (sim: Simulator) =>
    sim.getCurrentSnapshot().tasks.map((tcb) => tcb.definition.id);

describe('inclusion with harmonic periods in RM (DEC-67)', () => {
    // U = 0.5 + 0.3 = 0.8, periods 10 and 20; the new task takes U to 1.
    const base = () =>
        make([
            line('1', 'AA0001', 0, 5, 10, 10),
            line('2', 'AA0002', 0, 6, 20, 20),
        ]);

    it('accepts a harmonic task up to U = 1 and refuses past it', () => {
        const sim = base();
        expect(
            reason(
                sim,
                add({ duration: 9, period: 40, deadline: 40, color: 'AA0003' }),
            ),
        ).toContain('teto 1,000 (RM, períodos harmônicos, 1 CPU)');
        edit(
            sim,
            add({ duration: 8, period: 40, deadline: 40, color: 'AA0003' }),
        );
        expect(ids(sim)).toEqual(['1', '2', '3']);
    });

    it('refuses a non harmonic task with the same utilization', () => {
        const sim = base();
        const message = reason(
            sim,
            add({ duration: 6, period: 30, deadline: 30, color: 'AA0003' }),
        );
        expect(message).toContain('com a tarefa 1,000; teto 0,780 (RM, 1 CPU)');
        expect(ids(sim)).toEqual(['1', '2']);
    });
});

describe('inclusion judged by the schedulability test (B.3)', () => {
    it('accepts under the RM ceiling and refuses over it, with the numbers', () => {
        // 1 term: ceiling 1; 2 terms: 0.828. U = 0.5 + 0.3 = 0.8 passes.
        // Periods 12 and 10 are not harmonic (DEC-67).
        const sim = make([line('1', 'AA0001', 0, 6, 12, 12)]);
        edit(sim, add({ duration: 3, color: 'AA0002' }));
        expect(ids(sim)).toEqual(['1', '2']);

        const message = reason(sim, add({ duration: 1, color: 'AA0003' }));
        expect(message).toBe(
            'A tarefa 3 foi recusada no teste de escalonabilidade: utilização antes 0,800; com a tarefa 0,900; teto 0,780 (RM, 1 CPU). O teste é suficiente, não exato.',
        );
        expect(ids(sim)).toEqual(['1', '2']);
    });

    it('accepts up to U = 1 in EDF and refuses past it', () => {
        const sim = make([line('1', 'AA0001', 0, 5, 10, 10)], 'EDF');
        edit(sim, add({ duration: 5, color: 'AA0002' }));
        expect(reason(sim, add({ duration: 1, color: 'AA0003' }))).toContain(
            'teto 1,000 (EDF, 1 CPU)',
        );
    });

    it('scales the ceiling with the number of CPUs', () => {
        const tasks = [line('1', 'AA0001', 0, 9, 10, 10)];
        const one = make(tasks, 'EDF', 1);
        refusal(one, add({ duration: 5, color: 'AA0002' }));
        const two = make(tasks, 'EDF', 2);
        edit(two, add({ duration: 5, color: 'AA0002' }));
        expect(ids(two)).toEqual(['1', '2']);
    });

    it('refuses a whole edit when one inclusion fails and applies nothing', () => {
        const sim = make([line('1', 'AA0001', 0, 5, 10, 10)], 'EDF');
        const before = sim.getCurrentSnapshot();
        const refused = refusal(
            sim,
            { kind: 'taskColor', taskId: '1', color: 'BB0001' },
            add({ duration: 9, color: 'AA0002' }),
        );
        expect(refused.items.map((item) => item.index)).toEqual([1]);
        expect(sim.getCurrentSnapshot()).toBe(before);
        expect(sim.getLatestSnapshot().clock).toBe(0);
    });

    it('does not count a concluded task', () => {
        const sim = make([line('1', 'AA0001', 0, 8, 10, 10)], 'EDF');
        refusal(sim, add({ duration: 5, color: 'AA0002' }));
        edit(sim, { kind: 'taskState', taskId: '1', state: 'concluded' });
        edit(sim, add({ duration: 5, color: 'AA0002' }));
        expect(ids(sim)).toEqual(['1', '2']);
    });

    it('counts the tasks included earlier in the same edit', () => {
        const sim = make([line('1', 'AA0001', 0, 5, 10, 10)], 'EDF');
        const refused = refusal(
            sim,
            add({ duration: 3, color: 'AA0002' }),
            add({ duration: 3, color: 'AA0003' }),
        );
        expect(refused.items).toHaveLength(1);
        expect(refused.items[0].index).toBe(1);
        expect(ids(sim)).toEqual(['1']);
    });

    it('lets an aperiodic task in whatever the load', () => {
        const sim = make([line('1', 'AA0001', 0, 10, 10, 10)], 'EDF');
        edit(
            sim,
            add({ period: 0, deadline: 0, duration: 4, color: 'AA0002' }),
        );
        expect(ids(sim)).toEqual(['1', '2']);
    });
});

describe('inclusion of aperiodic and sporadic tasks', () => {
    const withServer = () =>
        make([
            line('p', '000001', 0, 2, 10, 10),
            line('DS1', '000002', 0, 3, 8, 8),
        ]);

    it('includes an aperiodic task with no deadline, activated at its arrival', () => {
        const sim = withServer();
        sim.tick();
        edit(sim, add({ arrival: 1, period: 0, deadline: 0, color: 'AA0002' }));
        const tcb = sim.getCurrentSnapshot().tasks.at(-1)!;
        expect(tcb.definition).toMatchObject({
            kind: 'aperiodic',
            period: 0,
            deadline: 0,
        });
        expect(tcb.jobs).toHaveLength(1);
        expect(tcb.jobs[0].activation).toBe(1);
        expect(tcb.jobs[0].absoluteDeadline).toBe(Number.POSITIVE_INFINITY);
    });

    it('serves an included aperiodic task by the server', () => {
        const sim = withServer();
        edit(
            sim,
            add({
                arrival: 0,
                duration: 2,
                period: 0,
                deadline: 0,
                color: 'AA0002',
            }),
        );
        for (let i = 0; i < 6; i++) sim.tick();
        const job = sim.getCurrentSnapshot().tasks.at(-1)!.jobs[0];
        expect(job.servedBy).toBe('DS1');
        expect(job.executed).toBeGreaterThan(0);
    });

    it('includes a sporadic task that activates at the listed instants', () => {
        const sim = make([line('1', 'AA0001', 0, 1, 20, 20)]);
        sim.tick();
        sim.tick();
        edit(
            sim,
            add({
                arrival: 2,
                period: -3,
                deadline: 0,
                rawEvents: '0,4,9',
                color: 'AA0002',
            }),
        );
        const tcb = sim.getCurrentSnapshot().tasks.at(-1)!;
        expect(tcb.definition).toMatchObject({
            kind: 'sporadic',
            events: [0, 4, 9],
        });
        expect(tcb.jobs).toHaveLength(1);
        for (let i = 0; i < 10; i++) sim.tick();
        const activations = sim
            .getCurrentSnapshot()
            .tasks.at(-1)!
            .jobs.map((job) => job.activation);
        expect(activations).toEqual([2, 6, 11]);
        expect(findInconsistencies(sim.getCurrentSnapshot())).toEqual([]);
    });

    it('judges a sporadic task without server as C/|period|', () => {
        const sim = make([line('1', 'AA0001', 0, 5, 10, 10)], 'EDF');
        expect(
            reason(
                sim,
                add({
                    period: -4,
                    duration: 3,
                    deadline: 4,
                    rawEvents: '0,5',
                    color: 'AA0002',
                }),
            ),
        ).toContain('com a tarefa 1,250');
    });

    it('refuses an invalid or empty list of instants with the reason', () => {
        const sim = make([line('1', 'AA0001', 0, 1, 20, 20)]);
        const base = { period: -5, deadline: 5, color: 'AA0002' };
        expect(reason(sim, add({ ...base, rawEvents: '' }))).toContain(
            'esporádica',
        );
        expect(reason(sim, add({ ...base, rawEvents: '0,2' }))).toContain(
            'intervalo mínimo',
        );
        expect(reason(sim, add({ ...base, rawEvents: '3,1' }))).toContain(
            'crescentes',
        );
        expect(ids(sim)).toEqual(['1']);
    });

    it('refuses to include a server, with the reason', () => {
        const sim = withServer();
        expect(reason(sim, add({ id: 'PS9', period: 10 }))).toContain(
            'incluir servidor é não suportado durante a simulação; altere o arquivo e recarregue',
        );
    });

    it('refuses deadline 0 for a periodic task only', () => {
        const sim = make([line('1', 'AA0001', 0, 1, 20, 20)]);
        expect(
            refusal(sim, add({ deadline: 0, period: 10, color: 'AA0002' }))
                .items,
        ).toHaveLength(1);
        edit(sim, add({ deadline: 0, period: 0, color: 'AA0002' }));
        expect(ids(sim)).toEqual(['1', '2']);
    });
});

describe('edits that change the utilization or the ceiling', () => {
    const rm = () =>
        make([
            line('1', 'AA0001', 0, 3, 10, 10),
            line('2', 'AA0002', 0, 3, 10, 10),
        ]);

    it('refuses a longer duration that passes the ceiling and accepts one that does not', () => {
        // Periods 20 and 30 are not harmonic (DEC-67).
        const sim = make([
            line('1', 'AA0001', 0, 6, 20, 20),
            line('2', 'AA0002', 0, 9, 30, 30),
        ]);
        const message = reason(sim, {
            kind: 'taskDuration',
            taskId: '1',
            duration: 12,
        });
        expect(message).toBe(
            'A mudança da duração da tarefa 1 foi recusada no teste de escalonabilidade: utilização antes 0,600; depois da alteração 0,900; teto 0,828 (RM, 1 CPU). O teste é suficiente, não exato.',
        );
        edit(sim, { kind: 'taskDuration', taskId: '1', duration: 10 });
        expect(sim.getCurrentSnapshot().tasks[0].definition.duration).toBe(10);
    });

    it('refuses a shorter period that passes the ceiling and accepts one that does not', () => {
        const sim = rm();
        expect(
            reason(sim, { kind: 'taskPeriod', taskId: '1', period: 4 }),
        ).toContain('A mudança do período da tarefa 1 foi recusada');
        edit(sim, { kind: 'taskPeriod', taskId: '1', period: 8 });
        expect(sim.getCurrentSnapshot().tasks[0].definition.period).toBe(8);
    });

    it('lets a duration be shortened', () => {
        const sim = rm();
        edit(sim, { kind: 'taskDuration', taskId: '1', duration: 1 });
        expect(sim.getCurrentSnapshot().tasks[0].definition.duration).toBe(1);
    });

    it('refuses fewer CPUs when the load no longer fits and accepts more', () => {
        const sim = make(
            [
                line('1', 'AA0001', 0, 9, 10, 10),
                line('2', 'AA0002', 0, 9, 10, 10),
            ],
            'EDF',
            2,
        );
        expect(reason(sim, { kind: 'cpuCount', cpuCount: 1 })).toContain(
            'A mudança do número de CPUs foi recusada',
        );
        edit(sim, { kind: 'cpuCount', cpuCount: 3 });
        expect(sim.getCurrentSnapshot().cpus).toHaveLength(3);
    });

    it('refuses a switch to RM that the load does not pass and accepts the way back', () => {
        const sim = make(
            [
                line('1', 'AA0001', 0, 4, 10, 10),
                line('2', 'AA0002', 0, 6, 12, 12),
            ],
            'EDF',
        );
        expect(reason(sim, { kind: 'algorithm', algorithm: 'RM' })).toContain(
            'A troca do algoritmo foi recusada',
        );
        expect(sim.getCurrentSnapshot().config.algorithm).toBe('EDF');
        const rmSim = rm();
        edit(rmSim, { kind: 'algorithm', algorithm: 'EDF' });
        edit(rmSim, { kind: 'algorithm', algorithm: 'RM' });
    });

    it('judges the edits of one submission in order', () => {
        const sim = make(
            [
                line('1', 'AA0001', 0, 9, 10, 10),
                line('2', 'AA0002', 0, 9, 10, 10),
            ],
            'EDF',
            2,
        );
        // Lowering the CPUs last would fail; raising the load after more CPUs passes.
        edit(
            sim,
            { kind: 'cpuCount', cpuCount: 4 },
            { kind: 'taskDuration', taskId: '1', duration: 10 },
        );
        expect(sim.getCurrentSnapshot().cpus).toHaveLength(4);
    });

    it('does not freeze a set that is already over the ceiling', () => {
        // Built without the loader, so the load starts at 1.4 in RM with 1 CPU.
        const sim = make([
            line('1', 'AA0001', 0, 7, 10, 10),
            line('2', 'AA0002', 0, 7, 10, 10),
        ]);
        edit(sim, { kind: 'taskDuration', taskId: '1', duration: 6 });
        refusal(sim, { kind: 'taskDuration', taskId: '1', duration: 8 });
    });
});

describe('changes of type stay refused, with the reason', () => {
    const mixed = () =>
        make([
            line('1', 'AA0001', 0, 2, 10, 10),
            line('2', 'AA0002', 5, 1, 0, 0),
            line('3', 'AA0003', 5, 1, -4, 0, '0,6'),
        ]);

    it.each([0, -3])('refuses period %i for a periodic task', (period) => {
        const message = reason(mixed(), {
            kind: 'taskPeriod',
            taskId: '1',
            period,
        });
        expect(message).toContain('mudar o tipo da tarefa');
        expect(message).toContain('altere o arquivo e recarregue');
    });

    it('refuses a period for an aperiodic or sporadic task', () => {
        const sim = mixed();
        expect(
            reason(sim, { kind: 'taskPeriod', taskId: '2', period: 5 }),
        ).toContain('A tarefa 2 é aperiódica');
        expect(
            reason(sim, { kind: 'taskPeriod', taskId: '3', period: -9 }),
        ).toContain('A tarefa 3 é esporádica');
    });

    it('still accepts the duration of an aperiodic task and re-sending its period', () => {
        const sim = mixed();
        edit(sim, { kind: 'taskDuration', taskId: '2', duration: 2 });
        edit(sim, { kind: 'taskPeriod', taskId: '2', period: 0 });
        expect(sim.getCurrentSnapshot().tasks[1].definition.duration).toBe(2);
    });
});
