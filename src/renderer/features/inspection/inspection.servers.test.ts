// @vitest-environment jsdom

/**
 * Inspection and system panels of Project B (B.4, DEC-58): task type, server
 * budget, who serves each request, the shared queue, the utilization test and
 * "sem prazo" wherever a request has no deadline.
 */
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, assert, describe, expect, it } from 'vitest';
import { createSimulator } from '../../../core/createSimulator';
import { loadConfig } from '../../../core/loadConfig';
import SystemInspector from '../system/SystemInspector.vue';
import { projectSystem } from '../system/system';
import InspectionPanel from './InspectionPanel.vue';
import {
    describeService,
    inspectionTaskStatusLabels,
    projectInspection,
    taskTypeLabel,
} from './inspection';

enableAutoUnmount(afterEach);

function simulate(text: string, ticks: number) {
    const loaded = loadConfig(text);
    assert(loaded.ok, JSON.stringify(loaded));
    const sim = createSimulator(loaded.config);
    for (let i = 0; i < ticks && sim.getProgress().kind !== 'finished'; i++) {
        sim.tick();
    }
    return sim.getLatestSnapshot();
}

// One PS with capacity 1 per 6 ticks and three requests: A3 is taken first
// (earliest deadline), A2 and A1 (no deadline) stay in the shared queue.
const QUEUED = `EDF;5;1
PS1;005500;0;1;6;6;
A1;000099;0;2;0;0;
A2;990000;0;2;0;9;
A3;999900;0;2;0;5;`;

describe('projectInspection with servers', () => {
    const data = projectInspection(simulate(QUEUED, 1));
    const task = (id: string) =>
        data.tasks.find((candidate) => candidate.definition.id === id)!;

    it('names the type of each task', () => {
        expect(data.tasks.map((t) => taskTypeLabel(t.definition))).toEqual([
            'Servidor PS',
            'Aperiódica',
            'Aperiódica',
            'Aperiódica',
        ]);
    });

    it('reads the server budget from its state', () => {
        expect(task('PS1').server).toEqual({
            capacity: 0,
            maxCapacity: 1,
            periodStart: 0,
            nextReplenishment: 6,
            sporadic: null,
        });
        expect(task('A1').server).toBeNull();
    });

    it('gives a server a status of its own, not a wait for a next activation', () => {
        const label = (d: typeof data, id: string) =>
            inspectionTaskStatusLabels[
                d.tasks.find((t) => t.definition.id === id)!.status
            ];
        // PS1 spent its only unit on A3 and has none left until tick 6.
        expect(label(data, 'PS1')).toBe('Servidor sem capacidade');
        const fresh = projectInspection(simulate(SPORADIC, 1));
        expect(label(fresh, 'SS1')).toBe('Servidor com capacidade');
        const background = projectInspection(
            simulate(
                `RM;5;1
BS1;005500;0;3;6;6;
A1;000099;0;2;0;0;`,
                1,
            ),
        );
        expect(label(background, 'BS1')).toBe('Servidor de background');
        // Requests keep the statuses of any other task.
        expect(label(data, 'A1')).not.toMatch(/Servidor/);
    });

    it('tells who serves each request, or the queue', () => {
        expect(data.hasServers).toBe(true);
        const service = (id: string) =>
            describeService(
                task(id).jobs[0],
                task(id).definition.kind,
                data.hasServers,
            );
        expect(service('A3')).toBe('Servidor PS1');
        expect(service('A2')).toBe('Fila compartilhada');
        expect(service('A1')).toBe('Fila compartilhada');
    });

    it('says a request competes directly when the system has no server', () => {
        const plain = projectInspection(
            simulate(`RM;5;1\nP1;0000FF;0;2;10;10;\nA1;000099;0;2;0;0;`, 1),
        );
        const request = plain.tasks.find((t) => t.definition.id === 'A1')!;
        expect(
            describeService(request.jobs[0], 'aperiodic', plain.hasServers),
        ).toBe('Direta (sem servidor)');
    });

    it('keeps a BS free of a capacity it does not have', () => {
        const background = projectInspection(
            simulate(`RM;5;1\nBS1;005500;0;3;6;6;\nA1;000099;0;2;0;0;`, 1),
        );
        expect(background.tasks[0].server?.capacity).toBeNull();
        expect(taskTypeLabel(background.tasks[0].definition)).toBe(
            'Servidor BS',
        );
    });
});

describe('InspectionPanel with servers', () => {
    const data = projectInspection(simulate(QUEUED, 1));

    it('shows the server budget and its type', () => {
        const wrapper = mount(InspectionPanel, { props: { data } });
        const text = wrapper.text();
        expect(text).toContain('Servidor PS');
        expect(text).toContain('Capacidade');
        expect(text).toContain('0 de 1 ticks');
        expect(text).toContain('Próxima reposição');
        expect(text).toContain('tick 6');
    });

    it('shows "sem prazo" and who serves each request in the job table', async () => {
        const wrapper = mount(InspectionPanel, { props: { data } });
        await wrapper.findAll('.task-list__item')[1]?.trigger('click');
        const row = wrapper.get('tbody tr').text();
        expect(row).toContain('sem prazo');
        expect(row).not.toContain('Infinity');
        expect(row).toContain('Fila compartilhada');
        expect(wrapper.text()).toContain('Atendida por');
        expect(wrapper.text()).toContain('sem período');
        // Relative deadline 0 reads as no deadline in the task details.
        expect(wrapper.text()).not.toMatch(/Prazo\s*0 ticks/);
    });

    it('shows the server of a served request', async () => {
        const wrapper = mount(InspectionPanel, { props: { data } });
        await wrapper.findAll('.task-list__item')[3]?.trigger('click');
        expect(wrapper.get('tbody tr').text()).toContain('Servidor PS1');
    });
});

describe('projectSystem and SystemInspector with servers', () => {
    const snapshot = simulate(QUEUED, 1);
    const system = projectSystem(snapshot);

    it('orders the shared queue: finite deadline first, then none', () => {
        expect(system.queue.map((job) => job.ref.taskId)).toEqual(['A2', 'A1']);
    });

    it('leaves a request bound to its server out of the queue', () => {
        expect(system.queue.some((job) => job.ref.taskId === 'A3')).toBe(false);
    });

    it('summarizes each server', () => {
        expect(system.servers).toHaveLength(1);
        expect(system.servers[0]).toMatchObject({
            id: 'PS1',
            kind: 'PS',
            capacity: 0,
            maxCapacity: 1,
            nextReplenishment: 6,
        });
    });

    it('reports the utilization and ceiling in force', () => {
        // Only the server counts: 1 / 6 on one CPU; EDF ceiling is the CPU count.
        expect(system.schedulability.utilization).toBeCloseTo(1 / 6);
        expect(system.schedulability.ceiling).toBe(1);
        expect(system.schedulability.algorithm).toBe('EDF');
    });

    it('draws servers, queue, test notice and "sem prazo", never Infinity', () => {
        const wrapper = mount(SystemInspector, { props: { data: system } });
        expect(wrapper.get('[data-testid="server-row"]').text()).toContain(
            'capacidade 0 de 1',
        );
        const queue = wrapper.get('[data-testid="queue-list"]').text();
        expect(queue).toContain('1. Tarefa A2');
        expect(queue).toContain('2. Tarefa A1');
        expect(queue).toContain('sem prazo');
        expect(wrapper.get('[data-testid="schedulability"]').text()).toContain(
            'suficiente, não exato',
        );
        expect(wrapper.get('[data-testid="schedulability"]').text()).toContain(
            '0,167',
        );
        expect(wrapper.text()).not.toContain('Infinity');
    });

    it('omits the server sections when the system has no server', () => {
        const plain = projectSystem(
            simulate(`RM;5;1\nP1;0000FF;0;2;10;10;`, 1),
        );
        const wrapper = mount(SystemInspector, { props: { data: plain } });
        expect(plain.queue).toEqual([]);
        expect(wrapper.find('[data-testid="server-list"]').exists()).toBe(
            false,
        );
        expect(wrapper.find('[data-testid="queue-list"]').exists()).toBe(false);
        expect(wrapper.find('[data-testid="schedulability"]').exists()).toBe(
            true,
        );
    });
});

// SS with capacity 3 per 6: the request of 2 makes it active from tick 0, and
// the capacity it spends comes back later through replenishments.
const SPORADIC = `RM;5;1
SS1;005500;0;3;6;6;
A1;000099;0;2;0;0;
A2;990000;4;2;0;0;`;

describe('Sporadic Server inspection', () => {
    function panel(ticks: number) {
        const data = projectInspection(simulate(SPORADIC, ticks));
        return { data, wrapper: mount(InspectionPanel, { props: { data } }) };
    }

    it('projects the active interval and the pending replenishments', () => {
        const { data } = panel(1);
        const ss = data.tasks[0].server!;
        expect(ss.sporadic).toEqual({
            activeSince: 0,
            activeConsumed: 1,
            replenishments: [],
        });
        const after = panel(3).data.tasks[0].server!.sporadic!;
        expect(after.activeSince).toBeNull();
        expect(after.replenishments.length).toBeGreaterThan(0);
    });

    it('leaves the other server types without sporadic state', () => {
        const data = projectInspection(simulate(QUEUED, 1));
        expect(data.tasks[0].server!.sporadic).toBeNull();
    });

    it('shows the active interval while the server serves', () => {
        const text = panel(1).wrapper.text();
        expect(text).toContain('Intervalo ativo');
        expect(text).toContain('desde o tick 0, consumiu 1 tick');
        expect(text).toContain('Reposições pendentes');
        expect(text).toContain('nenhuma');
    });

    it('shows each pending replenishment with instant and amount', () => {
        const text = panel(3).wrapper.text();
        expect(text).toContain('inativo');
        expect(text).toMatch(/2 ticks no tick \d+/);
    });

    it('does not show sporadic rows for a PS', () => {
        const wrapper = mount(InspectionPanel, {
            props: { data: projectInspection(simulate(QUEUED, 1)) },
        });
        expect(wrapper.text()).not.toContain('Intervalo ativo');
    });
});
