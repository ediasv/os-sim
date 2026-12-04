// @vitest-environment jsdom

import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, assert, describe, expect, it } from 'vitest';
import { createSimulator } from '../../../core/createSimulator';
import { loadConfig } from '../../../core/loadConfig';
import GanttChart from './GanttChart.vue';

enableAutoUnmount(afterEach);

function simulate(text: string, ticks = 40) {
    const loaded = loadConfig(text);
    assert(loaded.ok, JSON.stringify(loaded));
    const sim = createSimulator(loaded.config);
    for (let i = 0; i < ticks && sim.getProgress().kind !== 'finished'; i++) {
        sim.tick();
    }
    return sim.getLatestSnapshot();
}

const WITH_SERVER = `RM;5;2
P1;0000FF;0;4;10;10;
PS1;005500;0;3;6;6;
A1;000099;1;2;0;0;
A2;990000;1;2;0;5;`;

describe('GanttChart with servers', () => {
    const snapshot = simulate(WITH_SERVER);
    const wrapper = () =>
        mount(GanttChart, { props: { snapshot, cursor: snapshot.clock } });

    it('draws the server bar hatched, with its CPUs in the tooltip', () => {
        const chart = wrapper();
        const lane = chart.get('[data-task="PS1"]');
        const runs = lane.findAll('[data-state="server-run"]');
        expect(runs.length).toBeGreaterThan(0);
        expect(runs[0].get('rect').attributes('fill')).toBe(
            'url(#gantt-server-hatch-0)',
        );
        expect(chart.find('#gantt-server-hatch-0').exists()).toBe(true);
        expect(lane.text()).toContain('CPU');
        expect(
            lane
                .findAll('title')
                .some((title) => /CPUs 1, 2/.test(title.text())),
        ).toBe(true);
    });

    it('gives served requests a dashed border and leaves the server lane solid-free', () => {
        const chart = wrapper();
        expect(
            chart.get('[data-task="A1"]').findAll('[data-served-by="PS1"]')
                .length,
        ).toBeGreaterThan(0);
        expect(
            chart.get('[data-task="P1"]').findAll('[data-served-by]'),
        ).toHaveLength(0);
        expect(
            chart.get('[data-task="PS1"]').findAll('[data-state="running"]'),
        ).toHaveLength(0);
    });

    it('places the capacity markers on the server lane and lists them in the legend', () => {
        const chart = wrapper();
        const lane = chart.get('[data-task="PS1"]');
        expect(
            lane.findAll('[data-event="capacity-replenished"]').length,
        ).toBeGreaterThan(0);
        expect(
            lane.findAll('[data-event="capacity-exhausted"]').length,
        ).toBeGreaterThan(0);
        const legend = chart.get('[aria-label="Legenda"]').text();
        expect(legend).toContain('Servidor executando (hachura)');
        expect(legend).toContain('Requisição servida (borda tracejada)');
        expect(legend).toContain('Capacidade reposta (servidor)');
        expect(legend).toContain('Capacidade esgotada (servidor)');
    });

    it('shows no server entry in the legend without servers', () => {
        const plain = simulate(`RM;5;1\nP1;0000FF;0;2;10;10;`, 4);
        const chart = mount(GanttChart, {
            props: { snapshot: plain, cursor: plain.clock },
        });
        expect(chart.get('[aria-label="Legenda"]').text()).not.toContain(
            'Servidor',
        );
    });
});
