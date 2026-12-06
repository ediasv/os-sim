/**
 * Exported SVG of Project B (B.4, DEC-58): the hatched server bar, the dashed
 * border of served requests, the capacity markers and their legend entries.
 */
import { assert, describe, expect, it } from 'vitest';
import { createSimulator } from '../../../core/createSimulator';
import { loadConfig } from '../../../core/loadConfig';
import { buildGanttSvg } from './ganttSvg';

function simulate(text: string, ticks = 40) {
    const loaded = loadConfig(text);
    assert(loaded.ok, JSON.stringify(loaded));
    const sim = createSimulator(loaded.config);
    for (let i = 0; i < ticks && sim.getProgress().kind !== 'finished'; i++) {
        sim.tick();
    }
    return sim.getLatestSnapshot();
}

const count = (svg: string, pattern: string) => svg.split(pattern).length - 1;

const WITH_SERVER = `RM;5;2
P1;0000FF;0;4;10;10;
PS1;005500;0;3;6;6;
A1;000099;1;2;0;0;
A2;990000;1;2;0;5;`;

describe('buildGanttSvg with servers', () => {
    const svg = buildGanttSvg(simulate(WITH_SERVER));

    it('is well formed and shows the server bar hatched in its color', () => {
        expect(svg.startsWith('<?xml')).toBe(true);
        expect(svg.endsWith('</svg>')).toBe(true);
        // A request without deadline never leaks the internal value.
        expect(svg).not.toContain('Infinity');
        expect(svg).toContain('data-state="server-run"');
        expect(svg).toContain('<pattern id="server-hatch-0"');
        expect(svg).toContain('fill="url(#server-hatch-0)"');
        expect(svg).toMatch(/<title>Servidor PS1 executando:[^<]*CPUs 1, 2/);
    });

    it('draws a dashed border on every served slice, citing the server', () => {
        const served = count(svg, 'data-served-by="PS1"');
        expect(served).toBeGreaterThan(0);
        // Each served slice is a running bar of a request lane.
        expect(count(svg, 'servida pelo servidor PS1')).toBe(served);
        expect(svg).toContain('stroke-dasharray="5 3"');
    });

    it('draws the capacity markers and their legend entries', () => {
        expect(svg).toContain('data-event="capacity-replenished"');
        expect(svg).toContain('data-event="capacity-exhausted"');
        // Lane marker plus the legend sample.
        for (const kind of ['capacity-replenished', 'capacity-exhausted']) {
            expect(count(svg, `data-event="${kind}"`)).toBeGreaterThanOrEqual(
                2,
            );
        }
        expect(svg).toContain('Servidor executando (hachura)');
        expect(svg).toContain('Requisição servida (borda tracejada)');
        expect(svg).toContain('Capacidade reposta (servidor)');
        expect(svg).toContain('Capacidade esgotada (servidor)');
    });

    it('keeps the legend free of server entries when there is no server', () => {
        const plain = buildGanttSvg(
            simulate(`RM;5;1\nP1;0000FF;0;2;10;10;\nA1;000099;1;2;0;0;`),
        );
        expect(plain).not.toContain('server-hatch');
        expect(plain).not.toContain('Servidor executando');
        expect(plain).not.toContain('data-served-by');
    });

    it('has no time ceiling: a long run still exports every tick', () => {
        const long = buildGanttSvg(
            simulate(
                `RM;5;1\nPS1;005500;0;2;5;5;\nA1;000099;1;2;0;0;\nA2;990000;40;2;0;0;`,
                120,
            ),
        );
        expect(long).toMatch(/width="\d{4,}"/);
        expect(long).toContain('data-served-by="PS1"');
    });
});

describe('buildGanttSvg final label with servers (REQ-09, REQ-13)', () => {
    it('exports a finished simulation without "resultado parcial"', () => {
        const svg = buildGanttSvg(simulate(WITH_SERVER, 200));
        expect(svg).not.toContain('resultado parcial');
        expect(svg).toContain('(final)');
    });

    it('exports a simulation stopped midway as partial', () => {
        const svg = buildGanttSvg(simulate(WITH_SERVER, 2));
        expect(svg).toContain('resultado parcial');
        expect(svg).toContain('(parcial)');
    });
});
