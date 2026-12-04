/**
 * Painel do sistema com servidores: a fila compartilhada aparece na mesma
 * ordem em que o nucleo a serve (B.2.2), sem comparador proprio na interface.
 */
import { assert, expect, it } from 'vitest';
import { createSimulator } from '../../../core/createSimulator';
import { loadConfig } from '../../../core/loadConfig';
import { queueOrder } from '../../../core/servers';
import { projectSystem } from './system';

// O servidor so tem capacidade 1 por periodo de 20: os pedidos esperam na fila.
const TEXT = `RM;5;1
P1;0000FF;0;1;20;20;
PS1;005500;0;1;20;20;
A1;000099;1;2;0;9;
A2;990000;1;2;0;4;
A3;aa0000;1;1;0;4;`;

it('lists the shared queue in the order the core serves it', () => {
    const loaded = loadConfig(TEXT);
    assert(loaded.ok, JSON.stringify(loaded));
    const sim = createSimulator(loaded.config);
    for (let i = 0; i < 3; i++) {
        sim.tick();
    }
    const { queue } = projectSystem(sim.getCurrentSnapshot());

    expect(queue.length).toBeGreaterThan(1);
    expect(queue).toEqual([...queue].sort(queueOrder));
    // Prazo menor primeiro, depois chegada, depois o job mais curto.
    expect(queue.map((job) => job.absoluteDeadline)).toEqual(
        [...queue.map((job) => job.absoluteDeadline)].sort((a, b) => a - b),
    );
});
