/**
 * Cenario publicado pelo professor na defesa do Projeto A (EDF preemptivo,
 * quantum 2, 1 CPU, utilizacao ~1,02): o arquivo real de `demoConfigs/` e
 * analisado e simulado. A escala esperada foi calculada fora do motor, tick a
 * tick, pelas regras do enunciado e das decisoes (EDF pelo prazo absoluto do
 * job; desempate de A.4.3 conforme DEC-16/DEC-18; so o job mais antigo
 * incompleto de cada tarefa e elegivel, DEC-02; no maximo dez jobs por
 * tarefa, DEC-09), nunca copiada da saida do nucleo.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assert, describe, expect, it } from 'vitest';
import { findInconsistencies } from '../core/consistency';
import { createSimulator } from '../core/createSimulator';
import type { JobRef, SimulationEvent } from '../core/domain';
import { requireValidConfig } from '../core/config';
import { parseConfig } from '../core/parser';

const FILE = fileURLToPath(
    new URL('../../demoConfigs/12-edf-prazos-professor.txt', import.meta.url),
);

const ref = (taskId: string, index: number): JobRef => ({ taskId, index });
const slice = (taskId: string, index: number, start: number, end: number) => ({
    cpuId: 1,
    job: ref(taskId, index),
    server: null,
    start,
    end,
});
const done = (
    time: number,
    taskId: string,
    index: number,
): SimulationEvent => ({
    kind: 'completion',
    time,
    job: ref(taskId, index),
});

describe('professor: EDF, quantum 2, 1 CPU, U ~ 1,02', () => {
    // Sem o teste de escalonabilidade do carregador (DEC-54): com U ~ 1,02 ele
    // recusaria t05, e o que se confere aqui e o motor sob essa sobrecarga.
    const parsed = parseConfig(readFileSync(FILE, 'utf8'));
    assert(parsed.ok, `deve analisar: ${JSON.stringify(parsed)}`);
    const config = requireValidConfig(parsed.config);
    const sim = createSimulator(config);
    while (
        sim.getLatestSnapshot().events.filter((e) => e.kind === 'task-finished')
            .length < config.tasks.length
    ) {
        expect(sim.getLatestSnapshot().clock).toBeLessThan(2000);
        sim.tick();
    }
    const s = sim.getLatestSnapshot();
    const of = (kind: SimulationEvent['kind']) =>
        s.events.filter((e) => e.kind === kind);

    it('executa a escala calculada a mao ate o fim dos dez jobs de cada tarefa', () => {
        expect(s.clock).toBe(870);
        expect(s.executions).toEqual([
            slice('t01', 0, 0, 12),
            slice('t02', 0, 12, 21),
            slice('t03', 0, 21, 34),
            slice('t04', 0, 34, 35),
            slice('t01', 1, 35, 47),
            slice('t04', 0, 47, 56),
            slice('t02', 1, 56, 65),
            slice('t05', 0, 65, 80),
            slice('t01', 2, 80, 92),
            slice('t03', 1, 92, 105),
            slice('t02', 2, 105, 114),
            slice('t01', 3, 114, 126),
            slice('t04', 1, 126, 136),
            slice('t02', 3, 136, 140),
            slice('t01', 4, 140, 152),
            slice('t02', 3, 152, 157),
            slice('t05', 1, 157, 172),
            slice('t03', 2, 172, 185),
            slice('t01', 5, 185, 197),
            slice('t02', 4, 197, 206),
            slice('t04', 2, 206, 210),
            slice('t01', 6, 210, 222),
            slice('t04', 2, 222, 228),
            slice('t03', 3, 228, 241),
            slice('t02', 5, 241, 250),
            slice('t01', 7, 250, 262),
            slice('t05', 2, 262, 277),
            slice('t02', 6, 277, 286),
            slice('t01', 8, 286, 298),
            slice('t03', 4, 298, 311),
            slice('t04', 3, 311, 321),
            slice('t01', 9, 321, 333),
            slice('t02', 7, 333, 342),
            slice('t05', 3, 342, 357),
            slice('t03', 5, 357, 370),
            slice('t02', 8, 370, 379),
            slice('t04', 4, 379, 389),
            slice('t05', 4, 389, 390),
            slice('t03', 6, 390, 403),
            slice('t05', 4, 403, 405),
            slice('t02', 9, 405, 414),
            slice('t05', 4, 414, 426),
            slice('t04', 5, 426, 436),
            slice('t03', 7, 455, 468),
            slice('t05', 5, 475, 490),
            slice('t04', 6, 510, 520),
            slice('t03', 8, 520, 533),
            slice('t05', 6, 570, 585),
            slice('t03', 9, 585, 598),
            slice('t04', 7, 598, 608),
            slice('t05', 7, 665, 680),
            slice('t04', 8, 680, 690),
            slice('t05', 8, 760, 765),
            slice('t04', 9, 765, 775),
            slice('t05', 8, 775, 785),
            slice('t05', 9, 855, 870),
        ]);
    });

    it('conclui cada job nos instantes calculados', () => {
        expect(of('completion')).toEqual([
            done(12, 't01', 0),
            done(21, 't02', 0),
            done(34, 't03', 0),
            done(47, 't01', 1),
            done(56, 't04', 0),
            done(65, 't02', 1),
            done(80, 't05', 0),
            done(92, 't01', 2),
            done(105, 't03', 1),
            done(114, 't02', 2),
            done(126, 't01', 3),
            done(136, 't04', 1),
            done(152, 't01', 4),
            done(157, 't02', 3),
            done(172, 't05', 1),
            done(185, 't03', 2),
            done(197, 't01', 5),
            done(206, 't02', 4),
            done(222, 't01', 6),
            done(228, 't04', 2),
            done(241, 't03', 3),
            done(250, 't02', 5),
            done(262, 't01', 7),
            done(277, 't05', 2),
            done(286, 't02', 6),
            done(298, 't01', 8),
            done(311, 't03', 4),
            done(321, 't04', 3),
            done(333, 't01', 9),
            done(342, 't02', 7),
            done(357, 't05', 3),
            done(370, 't03', 5),
            done(379, 't02', 8),
            done(389, 't04', 4),
            done(403, 't03', 6),
            done(414, 't02', 9),
            done(426, 't05', 4),
            done(436, 't04', 5),
            done(468, 't03', 7),
            done(490, 't05', 5),
            done(520, 't04', 6),
            done(533, 't03', 8),
            done(585, 't05', 6),
            done(598, 't03', 9),
            done(608, 't04', 7),
            done(680, 't05', 7),
            done(690, 't04', 8),
            done(775, 't04', 9),
            done(785, 't05', 8),
            done(870, 't05', 9),
        ]);
    });

    it('nao perde prazo nos dez jobs; o unico empate de prazo (t=280) vai a quem executava', () => {
        // Com U > 1 a perda so aparece depois do decimo job (em simulacao
        // ilimitada a primeira seria J(t01,16) em 595); com dez jobs a folga
        // inicial basta. J(t01,8) ativa em 280 com o mesmo prazo (315) de
        // J(t02,6), que ja executava: DEC-16 (1) o mantem, sem sorteio.
        expect(of('deadline-miss')).toEqual([]);
        expect(of('tie-break')).toEqual([]);
        // O job que ja executava segue em [277, 286); o recem-ativado so
        // comeca depois dele.
        const starts = (taskId: string, index: number) =>
            s.executions
                .filter((e) => e.job.taskId === taskId && e.job.index === index)
                .map((e) => e.start);
        expect(starts('t02', 6)).toContain(277);
        expect(starts('t01', 8)).toEqual([286]);
        expect(findInconsistencies(s)).toEqual([]);
    });
});
