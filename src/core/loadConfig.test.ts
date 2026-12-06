import { describe, expect, it } from 'vitest';
import { validateConfig } from './config';
import { createSimulator } from './createSimulator';
import { loadConfig } from './loadConfig';
import { parseConfig } from './parser';

function issuesOf(text: string) {
    const result = loadConfig(text);
    if (result.ok) throw new Error('expected diagnostics');
    return result.issues;
}

const where = ({
    line,
    field,
    value,
}: ReturnType<typeof issuesOf>[number]) => ({
    line,
    field,
    value,
});

describe('loadConfig', () => {
    it('returns the validated, normalized configuration and the line map', () => {
        const result = loadConfig('RM;5;2\n\n1;abcdef;0;2;5;7;ML1:3;MU1:4\n');

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.config.tasks[0].color).toBe('ABCDEF');
        expect(Object.isFrozen(result.config)).toBe(true);
        expect(result.lines).toEqual({ header: 1, tasks: [3] });
    });

    it.each([
        [
            'an unknown algorithm',
            'XX;5;1\n1;FFFFFF;0;1;0;1',
            { line: 1, field: 'algoritmo_escalonamento', value: 'XX' },
            'O campo algoritmo_escalonamento deve ser RM ou EDF; valor recebido: "XX".',
        ],
        [
            'a quantum below 1',
            'RM;0;1\n1;FFFFFF;0;1;0;1',
            { line: 1, field: 'quantum', value: '0' },
            'O campo quantum deve ser um número inteiro maior ou igual a 1; valor recebido: 0.',
        ],
        [
            'a fractional CPU count',
            'RM;5;1.5\n1;FFFFFF;0;1;0;1',
            { line: 1, field: 'qtde_cpus', value: '1.5' },
            'O campo qtde_cpus deve ser um número inteiro maior ou igual a 1; valor recebido: 1.5.',
        ],
        [
            'an id longer than 32 characters',
            `RM;5;1\n${'x'.repeat(33)};FFFFFF;0;1;0;1`,
            { line: 2, field: 'id', value: 'x'.repeat(33) },
            `O campo id é inválido (valor recebido: "${'x'.repeat(33)}"): o id pode ter no máximo 32 caracteres; recebidos 33.`,
        ],
        [
            'the reserved id __proto__',
            'RM;5;1\n__proto__;FFFFFF;0;1;0;1',
            { line: 2, field: 'id', value: '__proto__' },
            'O campo id é inválido (valor recebido: "__proto__"): o id "__proto__" é reservado.',
        ],
        [
            'an id repeated with another case',
            'RM;5;1\n1A;FFFFFF;0;1;0;1\n1a;000000;0;1;0;1',
            { line: 3, field: 'id', value: '1a' },
            'O id 1a já foi usado pela 1ª tarefa (id 1A; maiúsculas e minúsculas não diferenciam ids); cada tarefa precisa de um id único.',
        ],
        [
            'a repeated id',
            'RM;5;1\n1;FFFFFF;0;1;0;1\n\n1;000000;0;1;0;1',
            { line: 4, field: 'id', value: '1' },
            'O id 1 já foi usado pela 1ª tarefa; cada tarefa precisa de um id único.',
        ],
        [
            'a color that is not six hex digits',
            'RM;5;1\n1;#FFFFFF;0;1;0;1',
            { line: 2, field: 'cor', value: '#FFFFFF' },
            'O campo cor deve ter 6 dígitos hexadecimais RGB, sem "#" (por exemplo F0E0D0); valor recebido: "#FFFFFF".',
        ],
        [
            'a color repeated with another case',
            'RM;5;1\n1;abcdef;0;1;0;1\n2;ABCDEF;0;1;0;1',
            { line: 3, field: 'cor', value: 'ABCDEF' },
            'A cor ABCDEF já foi usada pela 1ª tarefa; cada tarefa precisa de uma cor diferente.',
        ],
        [
            'a lowercase color that is not six hex digits',
            'RM;5;1\n1;#ffffff;0;1;0;1',
            { line: 2, field: 'cor', value: '#ffffff' },
            'O campo cor deve ter 6 dígitos hexadecimais RGB, sem "#" (por exemplo F0E0D0); valor recebido: "#ffffff".',
        ],
        [
            'a lowercase color repeating an uppercase one',
            'RM;5;1\n1;ABCDEF;0;1;0;1\n2;abcdef;0;1;0;1',
            { line: 3, field: 'cor', value: 'abcdef' },
            'A cor ABCDEF já foi usada pela 1ª tarefa; cada tarefa precisa de uma cor diferente.',
        ],
        [
            'a negative arrival',
            'RM;5;1\n1;FFFFFF;-1;1;0;1',
            { line: 2, field: 'ingresso', value: '-1' },
            'O campo ingresso deve ser um número inteiro maior ou igual a 0; valor recebido: -1.',
        ],
        [
            'a duration below 1',
            'RM;5;1\n1;FFFFFF;0;0;0;1',
            { line: 2, field: 'duracao', value: '0' },
            'O campo duracao deve ser um número inteiro maior ou igual a 1; valor recebido: 0.',
        ],
        [
            'a fractional period',
            'RM;5;1\n1;FFFFFF;0;1;2.5;1',
            { line: 2, field: 'periodo', value: '2.5' },
            'O campo periodo deve ser um número inteiro; valor recebido: 2.5.',
        ],
        [
            'a deadline below 1 on a periodic task',
            'RM;5;1\n1;FFFFFF;0;1;5;0',
            { line: 2, field: 'prazo', value: '0' },
            'O campo prazo deve ser um número inteiro maior ou igual a 1; valor recebido: 0.',
        ],
        [
            'a non-integer value written with decimals',
            'RM;5;1\n1;FFFFFF;0;2.50;0;1',
            { line: 2, field: 'duracao', value: '2.50' },
            'O campo duracao deve ser um número inteiro maior ou igual a 1; valor recebido: 2.5.',
        ],
    ])('reports %s', (_name, text, expected, coreMessage) => {
        const issues = issuesOf(text);

        expect(issues.map(where)).toEqual([expected]);
        expect(issues[0].message).toBe(
            `Linha ${expected.line}, campo ${expected.field}: ${coreMessage}`,
        );
    });

    it('reports only the syntax issue when the algorithm is also invalid', () => {
        expect(issuesOf('XX;5;1\n1;FFFFFF;x;1;0;1').map(where)).toEqual([
            { line: 2, field: 'ingresso', value: 'x' },
        ]);
    });

    it.each([
        [
            'a periodic',
            'RM;5;1\n1;FFFFFF;0;1;2000000000000000;1',
            'ingresso + 9 × periodo + prazo',
        ],
        [
            'an aperiodic',
            'RM;5;1\n1;FFFFFF;9007199254740990;1;0;5',
            'ingresso + prazo',
        ],
    ])(
        'shows no single received value for %s last deadline beyond the exact range',
        (_name, text, formula) => {
            const issues = issuesOf(text);

            expect(issues.map(where)).toEqual([
                { line: 2, field: 'prazo', value: null },
            ]);
            expect(issues[0].message).toBe(
                `Linha 2, campo prazo: O prazo da última ativação (${formula}) ultrapassa o maior inteiro exato suportado (9007199254740991).`,
            );
        },
    );

    it('distinguishes missing syntax values from combined core values', () => {
        const missing = issuesOf('RM;5;1\n1;FFFFFF;0;1;;');
        const combined = issuesOf('RM;5;1\n1;FFFFFF;9007199254740990;1;0;5');

        expect(missing[0]).toMatchObject({
            value: null,
            valueKind: 'missing',
            origin: 'syntax',
        });
        expect(combined[0]).toMatchObject({
            value: null,
            valueKind: 'combined',
            origin: 'core',
        });
    });

    it('reports every problem of several lines, in file order', () => {
        const issues = issuesOf(
            [
                'RM;0;1',
                '',
                '1;FFFFFF;0;0;0;1',
                '2;FFFFFF;-1;1;0;1',
                '1;000000;0;1;5;0',
            ].join('\n'),
        );

        expect(issues.map(where)).toEqual([
            { line: 1, field: 'quantum', value: '0' },
            { line: 3, field: 'duracao', value: '0' },
            { line: 4, field: 'ingresso', value: '-1' },
            { line: 4, field: 'cor', value: 'FFFFFF' },
            { line: 5, field: 'prazo', value: '0' },
            { line: 5, field: 'id', value: '1' },
        ]);
        expect(issues[5].message).toBe(
            'Linha 5, campo id: O id 1 já foi usado pela 1ª tarefa; cada tarefa precisa de um id único.',
        );
    });

    it('reports only the missing task line for a file with a header alone', () => {
        const issues = issuesOf('RM;5;1');

        expect(issues.map(where)).toEqual([
            { line: 2, field: 'tarefa', value: null },
        ]);
        expect(issues[0].message).toBe(
            'Linha 2, campo tarefa, valor ausente: nenhuma linha de tarefa encontrada; esperada pelo menos uma (formato: id;cor;ingresso;duracao;periodo;prazo;lista_eventos).',
        );
    });

    it('reports only syntax errors while a task line is broken', () => {
        const issues = issuesOf(
            [
                'RM;5;1',
                '1;FFFFFF;x;1;0;1',
                '2;FFFFFF;0;1;0;1',
                '3;FFFFFF;0;1;0;1',
                '4;GGG;0;1;0;1',
            ].join('\n'),
        );

        expect(issues.map(where)).toEqual([
            { line: 2, field: 'ingresso', value: 'x' },
        ]);
        expect(issues[0].message).toBe(
            'Linha 2, campo ingresso, valor "x": esperado um número.',
        );
    });

    it('reports core problems with file ordinals once the syntax is fixed', () => {
        const issues = issuesOf(
            [
                'RM;5;1',
                '1;FFFFFF;0;1;0;1',
                '2;FFFFFF;0;1;0;1',
                '3;FFFFFF;0;1;0;1',
                '4;GGG;0;1;0;1',
            ].join('\n'),
        );

        expect(issues.map(where)).toEqual([
            { line: 3, field: 'cor', value: 'FFFFFF' },
            { line: 4, field: 'cor', value: 'FFFFFF' },
            { line: 5, field: 'cor', value: 'GGG' },
        ]);
        expect(issues[0].message).toMatch(
            /já foi usada pela 1ª tarefa; cada tarefa precisa de uma cor diferente\.$/,
        );
    });

    it('reports a conflict with a previously broken line only after it is fixed', () => {
        const broken = issuesOf('RM;5;1\n1;FFFFFF;x;1;0;1\n1;FFFFFF;0;1;0;1');
        expect(broken.map(where)).toEqual([
            { line: 2, field: 'ingresso', value: 'x' },
        ]);

        const fixed = issuesOf('RM;5;1\n1;FFFFFF;0;1;0;1\n1;FFFFFF;0;1;0;1');
        expect(fixed.map(where)).toEqual([
            { line: 3, field: 'id', value: '1' },
            { line: 3, field: 'cor', value: 'FFFFFF' },
        ]);
        for (const { message } of fixed) {
            expect(message).toContain('pela 1ª tarefa');
        }
    });

    it('does not invent semantic diagnostics when the header cannot be formed', () => {
        expect(issuesOf('RM;bad;1\n0;FFFFFF;0;1;0;1').map(where)).toEqual([
            { line: 1, field: 'quantum', value: 'bad' },
        ]);
        expect(issuesOf('0;FFFFFF;0;1;0;1').map(where)).toEqual([
            { line: 1, field: 'cabecalho', value: null },
        ]);
    });

    it('adds no diagnostics of its own to the core messages', () => {
        const text = 'RM;0;1\n0;abcdef;-1;0;-2;0\n0;ABCDEF;0;1;0;1';
        const parsed = parseConfig(text);
        if (!parsed.ok) throw new Error('expected a parsed file');
        const core = validateConfig(parsed.config);
        if (core.ok) throw new Error('expected core issues');

        const issues = issuesOf(text);

        expect(issues).toHaveLength(core.issues.length);
        issues.forEach(({ message }, index) => {
            expect(message.endsWith(`: ${core.issues[index].message}`)).toBe(
                true,
            );
        });
    });

    it('loads every case variant of a file as the same configuration', () => {
        const standardFile = 'RM;5;2\n1;abcdef;0;2;5;7;ML1:3;MU1:4';
        const variant = [
            '  rM ; 5 ; 2 ; ',
            '',
            ' 1 ; AbCdEf ; 0 ; 2 ; 5 ; 7 ; ML1:3;MU1:4 ; ',
            ' ',
        ].join('\r\n');

        const loaded = loadConfig(variant);
        const standard = loadConfig(standardFile);

        expect(loaded.ok && standard.ok).toBe(true);
        if (!loaded.ok || !standard.ok) return;
        expect(loaded.config).toEqual(standard.config);
        expect(loaded.config.tasks[0].color).toBe('ABCDEF');
    });

    it('returns the configuration the core validated for a valid file', () => {
        const text = 'edf;3;4\n1;00000a;0;2;6;3;\n2;000002;1;1;4;2;A;B';
        const parsed = parseConfig(text);
        const core = parsed.ok ? validateConfig(parsed.config) : null;
        const loaded = loadConfig(text);

        expect(core?.ok && loaded.ok).toBe(true);
        if (!core?.ok || !loaded.ok) return;
        expect(loaded.config).toEqual(core.config);
    });

    it('loads an empty period as the same configuration as an explicit zero', () => {
        const empty = loadConfig('RM;5;1\n1;F0E0D0;0;5;;10');
        const zero = loadConfig('RM;5;1\n1;F0E0D0;0;5;0;10');

        expect(empty.ok && zero.ok).toBe(true);
        if (!empty.ok || !zero.ok) return;
        expect(empty.config).toEqual(zero.config);
        expect(empty.config.tasks[0].period).toBe(0);
    });

    it('keeps a long event list exactly as written', () => {
        const rawEvents = Array.from(
            { length: 5000 },
            (_, i) => `ML${i}:${i} ; mu${i}:1`,
        ).join(';');
        const loaded = loadConfig(`RM;5;1\n1;F0E0D0;0;5;10;10;${rawEvents}`);

        expect(loaded.ok && loaded.config.tasks[0].rawEvents).toBe(rawEvents);
    });

    it('simulates the same schedule with and without event lists', () => {
        // Everything the engine produced; the configuration itself differs
        // only in rawEvents, which the core never reads (A.3.3.5).
        const run = (text: string) => {
            const loaded = loadConfig(text);
            if (!loaded.ok) throw new Error('expected a valid file');
            const sim = createSimulator(loaded.config);
            for (let step = 0; step < 30; step++) sim.tick();
            const { clock, cpus, executions, events, drawState, tasks } =
                sim.getLatestSnapshot();
            return {
                clock,
                cpus,
                executions,
                events,
                drawState,
                jobs: tasks.map((task) => task.jobs),
            };
        };
        const tasks = (events: string) =>
            [
                'RM;2;2',
                '1;F00000;0;3;6;6',
                `2;00F000;1;2;4;4${events}`,
                '3;0000F0;0;2;;5',
            ].join('\n');

        expect(run(tasks(';ML1:3;MU1:4'))).toEqual(run(tasks('')));
    });
});

describe('loadConfig: integer rule in every numeric field (DEC-10)', () => {
    // Each builder puts `v` in that field of an otherwise valid file.
    const at = {
        quantum: (v: string) => `RM;${v};1\n1;FFFFFF;0;1;0;1`,
        qtde_cpus: (v: string) => `RM;5;${v}\n1;FFFFFF;0;1;0;1`,
        ingresso: (v: string) => `RM;5;1\n1;FFFFFF;${v};1;0;1`,
        duracao: (v: string) => `RM;5;1\n1;FFFFFF;0;${v};0;1`,
        periodo: (v: string) => `RM;5;1\n1;FFFFFF;0;1;${v};1`,
        prazo: (v: string) => `RM;5;1\n1;FFFFFF;0;1;0;${v}`,
    } as const;
    const minimum = {
        quantum: 1,
        qtde_cpus: 1,
        ingresso: 0,
        duracao: 1,
        periodo: null,
        // The templates below use an aperiodic task, where 0 means no deadline.
        prazo: 0,
    } as const;
    const fields = Object.keys(at) as (keyof typeof at)[];
    const lineOf = (field: keyof typeof at) =>
        field === 'quantum' || field === 'qtde_cpus' ? 1 : 2;

    function expectRejected(
        field: keyof typeof at,
        value: string,
        shown: string,
    ) {
        const issues = issuesOf(at[field](value));
        const line = lineOf(field);
        expect(issues).toHaveLength(1);
        expect(where(issues[0])).toEqual({ line, field, value });
        expect(issues[0].origin).toBe('core');
        expect(issues[0].message).toBe(
            `Linha ${line}, campo ${field}: O campo ${field} deve ser um número inteiro${minimum[field] === null ? '' : ` maior ou igual a ${minimum[field]}`}; valor recebido: ${shown}.`,
        );
    }

    it.each(fields)('rejects a fractional %s', (field) => {
        expectRejected(field, '1.5', '1.5');
    });

    it.each(fields)('rejects %s beyond the exact-integer range', (field) => {
        expectRejected(field, '99999999999999999999', '100000000000000000000');
    });

    it('rejects zero CPUs', () => {
        expectRejected('qtde_cpus', '0', '0');
    });
});

describe('loadConfig: only the period may be missing (DEC-10, DEC-31)', () => {
    it.each([
        ['algoritmo_escalonamento', ';5;1\n1;FFFFFF;0;1;0;1', 1],
        ['quantum', 'RM;;1\n1;FFFFFF;0;1;0;1', 1],
        // `RM;5;` would lose its final `;` (DEC-20) and report a count.
        ['qtde_cpus', 'RM;5; ;\n1;FFFFFF;0;1;0;1', 1],
        ['id', 'RM;5;1\n;FFFFFF;0;1;0;1', 2],
        ['cor', 'RM;5;1\n1;;0;1;0;1', 2],
        ['ingresso', 'RM;5;1\n1;FFFFFF;;1;0;1', 2],
        ['duracao', 'RM;5;1\n1;FFFFFF;0;;0;1', 2],
        ['prazo', 'RM;5;1\n1;FFFFFF;0;1;0;;', 2],
    ])('rejects an empty %s', (field, text, line) => {
        const issues = issuesOf(text);
        expect(issues).toHaveLength(1);
        expect(where(issues[0])).toEqual({ line, field, value: null });
        expect(issues[0].origin).toBe('syntax');
        expect(issues[0].message).toBe(
            `Linha ${line}, campo ${field}, valor ausente: campo obrigatório ausente.`,
        );
    });
});

describe('loadConfig: many tasks', () => {
    it('loads many tasks through the whole pipeline', () => {
        const count = 300;
        const rows = Array.from(
            { length: count },
            (_, i) =>
                `${i + 1};${(i + 1).toString(16).padStart(6, '0')};${i % 7};1;${1000 + i};${1000 + i}`,
        );
        const result = loadConfig(['RM;1;4', ...rows].join('\n'));

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.config.tasks).toHaveLength(count);
        expect(result.warnings).toEqual([]);
        expect(result.lines.tasks).toEqual(
            Array.from({ length: count }, (_, i) => i + 2),
        );
        for (const task of result.config.tasks) {
            expect(task.color).toBe(task.color.toUpperCase());
        }
    });
});

describe('period 0 is aperiodic (DEC-53)', () => {
    function loaded(text: string) {
        const result = loadConfig(text);
        if (!result.ok) throw new Error('expected a valid file');
        return result;
    }

    it('keeps a missing or zero period as 0, aperiodic, with no warning', () => {
        const result = loaded('RM;5;1\n1;F0E0D0;0;5;;10\n\n2;0A0B0C;0;2;0;8');

        expect(result.config.tasks.map((task) => task.period)).toEqual([0, 0]);
        expect(result.config.tasks.map((task) => task.kind)).toEqual([
            'aperiodic',
            'aperiodic',
        ]);
        expect(result.warnings).toEqual([]);
    });

    it('returns no warnings when every period is positive', () => {
        const result = loaded('RM;5;1\n1;F0E0D0;0;5;10;10');

        expect(result.warnings).toEqual([]);
        expect(result.config.tasks[0].period).toBe(10);
    });

    it('simulates an aperiodic task as a single job at its arrival', () => {
        const sim = createSimulator(loaded('RM;5;1\n1;F0E0D0;3;2;0;4').config);
        sim.runAll();
        const jobs = sim.getLatestSnapshot().tasks[0].jobs;

        expect(jobs.map((job) => job.activation)).toEqual([3]);
    });

    it('reports another invalid field of an aperiodic task alone', () => {
        expect(issuesOf('RM;5;1\n1;F0E0D0;0;0;0;10').map(where)).toEqual([
            { line: 2, field: 'duracao', value: '0' },
        ]);
    });

    it('validates the last deadline of an aperiodic task from its arrival', () => {
        const arrival = Number.MAX_SAFE_INTEGER - 100;

        expect(loadConfig(`RM;5;1\n1;F0E0D0;${arrival};1;0;10`).ok).toBe(true);
        expect(
            issuesOf(`RM;5;1\n1;F0E0D0;${arrival};1;0;1000`).map(where),
        ).toEqual([{ line: 2, field: 'prazo', value: null }]);
    });

    it.each(['-0', '+0', '0.0'])(
        'reads a period written as %s as 0',
        (text) => {
            const result = loaded(`RM;5;1\n1;F0E0D0;0;5;${text};10`);

            expect(result.config.tasks[0].period).toBe(0);
            expect(result.warnings).toEqual([]);
        },
    );
});

describe('BS servers (DEC-53)', () => {
    it('warns once per ignored field and keeps the task', () => {
        const result = loadConfig(
            'RM;5;1\n1;F0E0D0;0;2;10;10\nbs1;0A0B0C;0;3;7;7',
        );
        if (!result.ok) throw new Error('expected a valid file');

        expect(result.config.tasks.map((t) => t.id)).toEqual(['1', 'bs1']);
        expect(result.warnings).toEqual([
            {
                line: 3,
                field: 'duracao',
                value: '3',
                valueKind: 'received',
                origin: 'bs-ignored-field',
                taskId: 'bs1',
                message:
                    'Linha 3, campo duracao (valor 3): o servidor bs1 é do tipo BS, que não tem capacidade nem período próprios; o campo é ignorado.',
            },
            {
                line: 3,
                field: 'periodo',
                value: '7',
                valueKind: 'received',
                origin: 'bs-ignored-field',
                taskId: 'bs1',
                message:
                    'Linha 3, campo periodo (valor 7): o servidor bs1 é do tipo BS, que não tem capacidade nem período próprios; o campo é ignorado.',
            },
        ]);
    });

    it('still validates the ignored fields', () => {
        expect(issuesOf('RM;5;1\nBS1;F0E0D0;0;0;7;7').map(where)).toEqual([
            { line: 2, field: 'duracao', value: '0' },
        ]);
    });

    it('warns nothing for PS, DS and SS', () => {
        const result = loadConfig('RM;5;1\nPS1;F0E0D0;0;2;10;10');
        expect(result.ok && result.warnings).toEqual([]);
    });

    it('refuses a server with a period below 1 as an error on the period', () => {
        expect(issuesOf('RM;5;1\nSS1;F0E0D0;0;2;0;10').map(where)).toEqual([
            { line: 2, field: 'periodo', value: '0' },
        ]);
    });
});

describe('sporadic tasks in a file (DEC-53)', () => {
    it('loads the instants and sets maxJobs to their count', () => {
        const result = loadConfig('RM;5;1\nesp;F0E0D0;4;1;-3;2;0,3,10');
        if (!result.ok) throw new Error('expected a valid file');

        expect(result.config.tasks[0]).toMatchObject({
            kind: 'sporadic',
            events: [0, 3, 10],
            rawEvents: '0,3,10',
        });
    });

    it.each([
        ['an empty list', 'esp;F0E0D0;0;1;-3;2;', null, 'não pode ser vazia'],
        ['a negative instant', 'esp;F0E0D0;0;1;-3;2;-1,5', '-1,5', 'negativo'],
        ['an invalid value', 'esp;F0E0D0;0;1;-3;2;1,a', '1,a', '"a" não é'],
        [
            'an unordered list',
            'esp;F0E0D0;0;1;-3;2;9,4',
            '9,4',
            'estritamente crescentes',
        ],
        [
            'instants closer than the period',
            'esp;F0E0D0;0;1;-3;2;0,2',
            '0,2',
            'intervalo mínimo 3',
        ],
    ])(
        'refuses %s with line, field, value and reason',
        (_n, task, value, reason) => {
            const issues = issuesOf(`RM;5;1\n${task}`);

            expect(issues).toHaveLength(1);
            expect(where(issues[0])).toEqual({
                line: 2,
                field: 'lista_eventos',
                value,
            });
            expect(issues[0].origin).toBe('core');
            expect(issues[0].message).toContain(reason);
        },
    );

    it('refuses more than 100 instants', () => {
        const list = Array.from({ length: 101 }, (_, i) => i * 3).join(',');
        const issues = issuesOf(`RM;5;1\nesp;F0E0D0;0;1;-3;2;${list}`);
        expect(issues[0].message).toContain('101 instantes');
    });
});

describe('schedulability test on load (DEC-54)', () => {
    function loaded(text: string) {
        const result = loadConfig(text);
        if (!result.ok) throw new Error('expected a valid file');
        return result;
    }

    it('accepts a set under the ceiling with no warning', () => {
        const result = loaded('RM;5;1\n1;000001;0;1;4;4\n2;000002;0;1;4;4');
        expect(result.config.tasks).toHaveLength(2);
        expect(result.warnings).toEqual([]);
    });

    it('refuses the task that would pass the ceiling and keeps the others', () => {
        const result = loaded(
            [
                'RM;5;1',
                '1;000001;0;3;4;4',
                '2;000002;0;1;4;4',
                '3;000003;0;1;100;100',
            ].join('\n'),
        );

        // U = 0.75 with task 1; task 2 would reach 1.0 (> 0.828); task 3 adds 0.01.
        expect(result.config.tasks.map((t) => t.id)).toEqual(['1', '3']);
        expect(result.lines).toEqual({ header: 1, tasks: [2, 4] });
        expect(result.warnings).toEqual([
            {
                line: 3,
                field: 'tarefa',
                value: null,
                valueKind: 'combined',
                origin: 'schedulability',
                taskId: '2',
                message:
                    'Linha 3, campo tarefa: a tarefa 2 foi recusada no teste de escalonabilidade: utilização antes 0,750; com a tarefa 1,000; teto 0,828 (RM, 1 CPU). O teste é suficiente, não exato.',
            },
        ]);
    });

    it('warns that requests compete directly when a server is refused (figure 2.15 input under RM)', () => {
        const result = loaded(
            [
                'RM;100;1',
                'A;0000FF;0;8;20;20',
                'B;00AA00;0;16;40;40',
                'PS1;888888;0;2;10;10',
                'C;FF0000;10;2;0;0',
            ].join('\n'),
        );

        expect(result.config.tasks.map((t) => t.id)).toEqual(['A', 'B', 'C']);
        expect(result.warnings).toHaveLength(1);
        expect(result.warnings[0].taskId).toBe('PS1');
        expect(result.warnings[0].message).toBe(
            'Linha 4, campo tarefa: a tarefa PS1 foi recusada no teste de escalonabilidade: utilização antes 0,800; com a tarefa 1,000; teto 0,780 (RM, 1 CPU). O teste é suficiente, não exato. Sem o servidor, as tarefas aperiódicas e esporádicas passam a concorrer direto com as periódicas.',
        );
    });

    it('does not add the consequence to a refused periodic task', () => {
        const result = loaded('RM;5;1\n1;000001;0;3;4;4\n2;000002;0;1;4;4');
        expect(result.warnings[0].message).not.toContain('concorrer direto');
    });

    it('uses the EDF ceiling of m per CPU', () => {
        const text = (algorithm: string, cpus: number) =>
            `${algorithm};5;${cpus}\n1;000001;0;3;4;4\n2;000002;0;3;4;4\n3;000003;0;3;4;4`;
        expect(loaded(text('EDF', 2)).config.tasks).toHaveLength(2);
        expect(loaded(text('EDF', 3)).config.tasks).toHaveLength(3);
    });

    it('does not weigh aperiodic tasks', () => {
        const result = loaded(
            'RM;5;1\n1;000001;0;3;4;4\n2;000002;0;50;0;1\n3;000003;0;40;0;0',
        );
        expect(result.config.tasks).toHaveLength(3);
        expect(result.warnings).toEqual([]);
    });

    it('refuses a sporadic task when no server covers it, and accepts it with a server', () => {
        const sporadic = 'esp;000002;0;5;-10;10;0,10';
        const without = loaded(`EDF;5;1\n1;000001;0;7;10;10\n${sporadic}`);
        expect(without.config.tasks.map((t) => t.id)).toEqual(['1']);
        expect(without.warnings[0].origin).toBe('schedulability');

        const withServer = loaded(
            `EDF;5;1\n1;000001;0;7;10;10\nSS1;000003;0;1;10;10\n${sporadic}`,
        );
        expect(withServer.config.tasks.map((t) => t.id)).toEqual([
            '1',
            'SS1',
            'esp',
        ]);
    });

    it('counts a server anywhere in the file, even listed after the sporadic task', () => {
        // Without the server this sporadic task (U 0,7 + 0,7) would be refused.
        const result = loaded(
            'EDF;5;1\n1;000001;0;7;10;10\nesp;000002;0;7;-10;10;0,10\nSS1;000003;0;1;10;10',
        );
        expect(result.config.tasks.map((t) => t.id)).toEqual([
            '1',
            'esp',
            'SS1',
        ]);
        expect(result.warnings).toEqual([]);
    });

    it('does not exempt a sporadic task for a server that the test refuses', () => {
        // PS1 (U 0,9 with P1) is refused, so S1 must be counted: 0,5 + 0,4 > 0,828.
        const result = loaded(
            'RM;5;1\n1;000001;0;5;10;10\nS1;000003;0;4;-10;10;0,20\nPS1;000002;0;4;10;10',
        );
        expect(result.config.tasks.map((t) => t.id)).toEqual(['1']);
        expect(result.warnings.map((w) => w.taskId)).toEqual(['S1', 'PS1']);
    });

    it.each([
        [
            'before',
            'RM;5;1\n1;000001;0;5;10;10\nPS1;000002;0;4;10;10\nS1;000003;0;4;-10;10;0,20',
        ],
        [
            'after',
            'RM;5;1\n1;000001;0;5;10;10\nS1;000003;0;4;-10;10;0,20\nPS1;000002;0;4;10;10',
        ],
    ])(
        'gives the same verdict to a sporadic task with the server listed %s it',
        (_position, text) => {
            const result = loaded(text);
            expect(result.config.tasks.map((t) => t.id)).toEqual(['1']);
            expect(result.warnings.map((w) => w.taskId)).toEqual(
                expect.arrayContaining(['S1', 'PS1']),
            );
        },
    );

    it('ends with a valid verdict when the optimistic pass exempts a sporadic without a server', () => {
        // Pass with the exemption: S1 and 1 are accepted, SS1 is refused, so no
        // server is in the set. Counting S1 (0,35) then refuses 1 and accepts SS1.
        const result = loaded(
            'RM;20;1\nS1;000003;0;7;-20;20;0,20\n1;000001;0;10;20;20\nSS1;000002;0;8;20;20',
        );
        expect(result.config.tasks.map((t) => t.id)).toEqual(['S1', 'SS1']);
        expect(result.warnings.map((w) => w.taskId)).toEqual(['1']);
    });

    it('does not reload a refused task into the line map', () => {
        const result = loaded('EDF;5;1\n1;000001;0;3;2;2\n2;000002;0;1;4;4');
        expect(result.config.tasks.map((t) => t.id)).toEqual(['2']);
        expect(result.lines.tasks).toEqual([3]);
    });
});
