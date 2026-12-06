/**
 * Gantt of Project B (B.4, DEC-58): server lane with its CPUs, requests served
 * by a server versus competing directly, capacity markers and their legend.
 */
import { assert, describe, expect, it } from 'vitest';
import { createSimulator } from '../../../core/createSimulator';
import { loadConfig } from '../../../core/loadConfig';
import {
    buildGanttModel,
    serverRunTitle,
    sliceLabels,
    sliceTitle,
} from './ganttModel';

function simulate(text: string, ticks = 40) {
    const loaded = loadConfig(text);
    assert(loaded.ok, JSON.stringify(loaded));
    const sim = createSimulator(loaded.config);
    for (let i = 0; i < ticks && sim.getProgress().kind !== 'finished'; i++) {
        sim.tick();
    }
    return sim.getLatestSnapshot();
}

// Two CPUs: the PS (capacity 3 per 6) serves both requests at once, so its
// bar uses two CPUs at the same time; "P1" keeps CPU 1 busy meanwhile.
const WITH_SERVER = `RM;5;2
P1;0000FF;0;4;10;10;
PS1;005500;0;3;6;6;
A1;000099;1;2;0;0;
A2;990000;1;2;0;5;`;

const WITHOUT_SERVER = `RM;5;1
P1;0000FF;0;2;10;10;
A1;000099;1;2;0;0;`;

describe('buildGanttModel with servers', () => {
    const model = buildGanttModel(simulate(WITH_SERVER));
    const lane = (id: string) => model.taskLanes.find((l) => l.id === id)!;

    it('gives the server a lane with execution segments, in ID order', () => {
        expect(model.taskLanes.map((l) => l.id)).toEqual([
            'PS1',
            'P1',
            'A2',
            'A1',
        ]);
        expect(lane('PS1').kind).toBe('server');
        expect(lane('PS1').serverKind).toBe('PS');
        expect(lane('PS1').running).toEqual([]);
        expect(lane('PS1').serverRuns.length).toBeGreaterThan(0);
    });

    it('lists every CPU a server uses at the same time', () => {
        const both = lane('PS1').serverRuns.find((run) => run.cpus.length > 1);
        expect(both).toBeDefined();
        expect(both!.jobs).toHaveLength(both!.cpus.length);
        expect(serverRunTitle('PS1', both!)).toMatch(/CPUs \d, \d/);
    });

    it('marks served requests with the server and names it in the label', () => {
        const slices = [...lane('A1').running, ...lane('A2').running];
        expect(slices.length).toBeGreaterThan(0);
        expect(slices.every((slice) => slice.server === 'PS1')).toBe(true);
        expect(sliceLabels(slices[0])[0]).toContain('PS1');
        expect(sliceTitle(slices[0])).toContain('servida pelo servidor PS1');
    });

    it('draws server markers on the server lane', () => {
        const kinds = lane('PS1').markers.map((m) => m.kind);
        expect(kinds).toContain('capacity-replenished');
        expect(kinds).toContain('capacity-exhausted');
        expect(lane('PS1').markers[0].description).toContain('PS1');
    });

    it('lists the server entries in the legend only when used', () => {
        expect(model.extraLegend).toEqual(
            expect.arrayContaining([
                'server-run',
                'served',
                'capacity-replenished',
                'capacity-exhausted',
            ]),
        );
        const plain = buildGanttModel(simulate(WITHOUT_SERVER));
        expect(plain.extraLegend).toEqual([]);
    });

    it('keeps a request that competes directly without server', () => {
        const plain = buildGanttModel(simulate(WITHOUT_SERVER));
        const request = plain.taskLanes.find((l) => l.id === 'A1')!;
        expect(request.running.length).toBeGreaterThan(0);
        expect(request.running.every((slice) => slice.server === null)).toBe(
            true,
        );
        expect(sliceLabels(request.running[0])).toHaveLength(2);
    });

    it('tells apart capacity spent from capacity discarded', () => {
        const idle = buildGanttModel(
            simulate(`RM;5;1\nPS1;005500;0;3;6;6;\nP1;0000FF;0;1;10;10;`, 8),
        );
        const kinds = idle.taskLanes
            .find((l) => l.id === 'PS1')!
            .markers.map((m) => m.kind);
        expect(kinds).toContain('capacity-discarded');
        expect(kinds).not.toContain('capacity-exhausted');
        expect(idle.extraLegend).toContain('capacity-discarded');
    });

    it('does not break for a server that never served anything', () => {
        const none = buildGanttModel(
            simulate(`RM;5;1\nBS1;005500;0;3;6;6;\nP1;0000FF;0;1;10;10;`, 5),
        );
        const server = none.taskLanes.find((l) => l.id === 'BS1')!;
        expect(server.serverRuns).toEqual([]);
        expect(server.ready).toEqual([]);
        expect(none.extraLegend).not.toContain('server-run');
    });
});

describe('final result with servers (REQ-13, DEC-53)', () => {
    // The server never emits `task-finished`, so it cannot hold the end.
    it('counts a finished simulation with a server as final', () => {
        expect(buildGanttModel(simulate(WITH_SERVER, 200)).final).toBe(true);
    });

    it('keeps a simulation stopped midway as partial', () => {
        expect(buildGanttModel(simulate(WITH_SERVER, 2)).final).toBe(false);
    });

    // At tick 20 A1 and A2 are done and PS1 is idle; only P1 is still going.
    it('stays partial while a non-server task is unfinished', () => {
        expect(buildGanttModel(simulate(WITH_SERVER, 20)).final).toBe(false);
    });

    it('is not final while only servers exist', () => {
        const only = `RM;5;1\nPS1;005500;0;3;6;6;`;
        expect(buildGanttModel(simulate(only, 0)).final).toBe(false);
    });
});
