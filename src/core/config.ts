/**
 * Semantic validation of a whole configuration (DEC-10). The core validates
 * before anything is applied, so a rejected configuration never leaves partial
 * changes behind (REQ-05). The file loader (`loadConfig`) only places issues on
 * lines, by `taskIndex`.
 */
import {
    MAX_PERIODIC_JOBS,
    type AlgorithmId,
    type SystemConfig,
    type TaskDefinition,
    type TaskInput,
} from './domain';
import { freezeCopy } from './helpers/freezeCopy';
import { taskIdKey, validateTaskId } from './taskId';
import { deriveTaskShape, parseSporadicEvents } from './taskKind';

/** Configuration field an issue refers to, in the core's vocabulary. */
export type ConfigField =
    | 'algorithm'
    | 'quantum'
    | 'cpuCount'
    | keyof Omit<TaskInput, 'rawEvents'>
    | 'events';

/** One reason the configuration was rejected; `message` is shown to the user. */
export interface ConfigIssue {
    readonly field: ConfigField;
    /** Position of the task in `tasks`; absent for system fields. */
    readonly taskIndex?: number;
    /**
     * Set when several fields together cause the problem (named in `message`),
     * so no single received text explains it; `field` is where it shows.
     */
    readonly combined?: true;
    readonly message: string;
}

/**
 * What `validateConfig` checks: a configuration whose algorithm is still the
 * text as written, so the core alone decides if it names a policy (DEC-19).
 */
export type ConfigInput = Omit<SystemConfig, 'algorithm' | 'tasks'> & {
    readonly algorithm: string;
    /** Task lines; the validator derives their type, so none is needed here (DEC-53). */
    readonly tasks: readonly TaskInput[];
};

export type ConfigResult =
    | { readonly ok: true; readonly config: SystemConfig }
    | { readonly ok: false; readonly issues: readonly ConfigIssue[] };

/**
 * Rejection of a whole configuration (DEC-15). Keeps every issue with its
 * field and task index, the same issues `validateConfig` returns and the file
 * loader places on lines; `message` joins the issue messages for plain display.
 */
export class ConfigValidationError extends Error {
    readonly issues: readonly ConfigIssue[];

    constructor(issues: readonly ConfigIssue[]) {
        super(issues.map((issue) => issue.message).join('\n'));
        this.name = 'ConfigValidationError';
        this.issues = freezeCopy(issues);
    }
}

const ALGORITHMS: readonly AlgorithmId[] = ['RM', 'EDF'];

/**
 * Field names as written in the configuration file, so messages match what the
 * user typed. Shared with the file parser, which reports issues by these names.
 */
export const FILE_LABELS = {
    algorithm: 'algoritmo_escalonamento',
    quantum: 'quantum',
    cpuCount: 'qtde_cpus',
    id: 'id',
    color: 'cor',
    arrival: 'ingresso',
    duration: 'duracao',
    period: 'periodo',
    deadline: 'prazo',
    events: 'lista_eventos',
} as const satisfies Record<ConfigField, string>;

/** A configuration field as the file names it. */
export type FileFieldLabel = (typeof FILE_LABELS)[ConfigField];

/** Six hex digits without `#`, the format given by the assignment (A.3.3). */
const COLOR_PATTERN = /^[0-9A-F]{6}$/i;

/**
 * Lower bound of each integer field; no field has an upper bound (DEC-05,
 * DEC-10). The period has none: a negative one declares a sporadic task and is
 * checked on its own (DEC-53). The deadline's bound of 1 drops to 0 for
 * aperiodic and sporadic tasks, where 0 means "no deadline".
 */
const MINIMUMS = {
    quantum: 1,
    cpuCount: 1,
    arrival: 0,
    duration: 1,
    deadline: 1,
} as const;

/**
 * Checks every rule of DEC-10 and reports all issues at once, so the user can
 * fix a file in one pass. Algorithm and colors are compared regardless of
 * case; on success returns a frozen copy with both in uppercase. The input is
 * never mutated.
 */
export function validateConfig(input: ConfigInput): ConfigResult {
    const issues: ConfigIssue[] = [];

    const algorithm =
        typeof input.algorithm === 'string'
            ? ALGORITHMS.find((name) => name === input.algorithm.toUpperCase())
            : undefined;
    if (algorithm === undefined) {
        issues.push({
            field: 'algorithm',
            message: `O campo ${FILE_LABELS.algorithm} deve ser RM ou EDF; valor recebido: ${describe(input.algorithm)}.`,
        });
    }
    checkInteger(issues, 'quantum', input.quantum);
    checkInteger(issues, 'cpuCount', input.cpuCount);

    const firstIndexById = new Map<string, number>();
    const firstIndexByColor = new Map<string, number>();

    input.tasks.forEach((task, taskIndex) => {
        const periodValid = checkPeriod(issues, task.period, taskIndex);
        const shape = deriveTaskShape(task);
        const noDeadlineAllowed =
            periodValid &&
            (shape.kind === 'aperiodic' || shape.kind === 'sporadic');
        const numbersValid = [
            checkInteger(issues, 'arrival', task.arrival, taskIndex),
            checkInteger(issues, 'duration', task.duration, taskIndex),
            periodValid,
            checkInteger(
                issues,
                'deadline',
                task.deadline,
                taskIndex,
                noDeadlineAllowed ? 0 : MINIMUMS.deadline,
            ),
        ].every(Boolean);
        const shapeValid = checkShape(
            issues,
            task,
            shape.kind,
            shape.serverKind,
            taskIndex,
        );
        const fieldsValid = numbersValid && shapeValid;

        const idValid = checkTaskId(issues, firstIndexById, input, taskIndex);

        if (typeof task.color === 'string' && COLOR_PATTERN.test(task.color)) {
            const color = task.color.toUpperCase();
            const previous = firstIndexByColor.get(color);
            if (previous === undefined) {
                firstIndexByColor.set(color, taskIndex);
            } else {
                issues.push({
                    field: 'color',
                    taskIndex,
                    message: duplicateColorMessage(color, previous),
                });
            }
        } else {
            issues.push({
                field: 'color',
                taskIndex,
                message: `O campo ${FILE_LABELS.color} deve ter 6 dígitos hexadecimais RGB, sem "#" (por exemplo F0E0D0); valor recebido: ${describe(task.color)}.`,
            });
        }

        if (fieldsValid && idValid) {
            checkLastDeadline(issues, task, taskIndex);
        }
    });

    if (issues.length > 0 || algorithm === undefined) {
        return { ok: false, issues };
    }

    return {
        ok: true,
        config: Object.freeze({
            algorithm,
            quantum: input.quantum,
            cpuCount: input.cpuCount,
            tasks: Object.freeze(
                input.tasks.map((task) => {
                    const normalized = {
                        ...task,
                        id: task.id.trim(),
                        color: task.color.toUpperCase(),
                    };
                    const shape = deriveTaskShape(normalized);
                    return Object.freeze({
                        ...normalized,
                        ...shape,
                        events: Object.freeze(shape.events),
                    });
                }),
            ),
        }),
    };
}

/**
 * Returns the validated copy or throws `ConfigValidationError` with every
 * issue. It is the only place a rejected configuration becomes that error, so
 * the Simulator constructor and the factory report the same error before any
 * policy error (DEC-15, DEC-28).
 */
export function requireValidConfig(input: ConfigInput): SystemConfig {
    const result = validateConfig(input);
    if (!result.ok) {
        throw new ConfigValidationError(result.issues);
    }
    return result.config;
}

/**
 * Checks the ID of one task (DEC-48): valid text, and not the same as an
 * earlier task's ID ignoring case. Returns whether the ID text is valid; a duplicate is reported but its text is valid, so the other checks still run.
 */
function checkTaskId(
    issues: ConfigIssue[],
    firstIndexById: Map<string, number>,
    input: ConfigInput,
    taskIndex: number,
): boolean {
    const id: unknown = input.tasks[taskIndex].id;
    const checked = typeof id === 'string' ? validateTaskId(id) : null;
    if (checked === null || !checked.ok) {
        const reason =
            checked === null ? 'o id deve ser um texto.' : checked.reason;
        issues.push({
            field: 'id',
            taskIndex,
            message: `O campo ${FILE_LABELS.id} é inválido (valor recebido: ${describe(id)}): ${reason}`,
        });
        return false;
    }
    const key = taskIdKey(checked.id);
    const previous = firstIndexById.get(key);
    if (previous === undefined) {
        firstIndexById.set(key, taskIndex);
        return true;
    }
    const previousId = input.tasks[previous].id.trim();
    const sameCase =
        previousId === checked.id
            ? ''
            : ` (${FILE_LABELS.id} ${previousId}; maiúsculas e minúsculas não diferenciam ids)`;
    issues.push({
        field: 'id',
        taskIndex,
        message: `O ${FILE_LABELS.id} ${checked.id} já foi usado pela ${ordinalTask(previous)}${sameCase}; cada tarefa precisa de um id único.`,
    });
    return true;
}

/** Pushes an issue unless `value` is an exact integer at or above the field's minimum. */
function checkInteger(
    issues: ConfigIssue[],
    field: keyof typeof MINIMUMS,
    value: number,
    taskIndex?: number,
    minimum: number = MINIMUMS[field],
): boolean {
    if (Number.isSafeInteger(value) && value >= minimum) {
        return true;
    }
    issues.push({
        field,
        ...(taskIndex === undefined ? {} : { taskIndex }),
        message: `O campo ${FILE_LABELS[field]} deve ser um número inteiro maior ou igual a ${minimum}; valor recebido: ${describe(value)}.`,
    });
    return false;
}

/** The period only has to be an exact integer: its sign declares the task type (DEC-53). */
function checkPeriod(
    issues: ConfigIssue[],
    value: number,
    taskIndex: number,
): boolean {
    if (Number.isSafeInteger(value)) return true;
    issues.push({
        field: 'period',
        taskIndex,
        message: `O campo ${FILE_LABELS.period} deve ser um número inteiro; valor recebido: ${describe(value)}.`,
    });
    return false;
}

/**
 * Rules that depend on the task type (DEC-53): a server other than BS needs a
 * period of at least 1, since its budget is replenished each period (B.2); a
 * sporadic task needs a valid event list (B.1.3). BS keeps its capacity and
 * period fields but the loader warns they are ignored. Returns whether the
 * task is valid, so the last-deadline check only runs on sound values.
 */
function checkShape(
    issues: ConfigIssue[],
    task: TaskInput,
    kind: TaskDefinition['kind'],
    serverKind: TaskDefinition['serverKind'],
    taskIndex: number,
): boolean {
    if (kind === 'server' && serverKind !== 'BS' && task.period < 1) {
        issues.push({
            field: 'period',
            taskIndex,
            message: `O campo ${FILE_LABELS.period} de um servidor ${serverKind} deve ser um número inteiro maior ou igual a 1; valor recebido: ${describe(task.period)}.`,
        });
        return false;
    }
    if (kind === 'sporadic') {
        const parsed = parseSporadicEvents(task.rawEvents, task.period);
        if (!parsed.ok) {
            issues.push({
                field: 'events',
                taskIndex,
                message: `O campo ${FILE_LABELS.events} é inválido${task.rawEvents === '' ? '' : ` (valor recebido: ${describe(task.rawEvents)})`}: ${parsed.reason}`,
            });
            return false;
        }
    }
    return true;
}

/**
 * The engine computes absolute deadlines up to the last activation; rejecting
 * values beyond the exact-integer range keeps every derived time exact (DEC-10).
 */
function checkLastDeadline(
    issues: ConfigIssue[],
    task: TaskInput,
    taskIndex: number,
): void {
    const { kind, events } = deriveTaskShape(task);
    const lastActivation =
        kind === 'sporadic'
            ? task.arrival + events[events.length - 1]
            : task.period > 0
              ? task.arrival + (MAX_PERIODIC_JOBS - 1) * task.period
              : task.arrival;
    if (Number.isSafeInteger(lastActivation + task.deadline)) {
        return;
    }
    const formula =
        kind === 'sporadic'
            ? `${FILE_LABELS.arrival} + último instante de ${FILE_LABELS.events} + ${FILE_LABELS.deadline}`
            : task.period > 0
              ? `${FILE_LABELS.arrival} + ${MAX_PERIODIC_JOBS - 1} × ${FILE_LABELS.period} + ${FILE_LABELS.deadline}`
              : `${FILE_LABELS.arrival} + ${FILE_LABELS.deadline}`;
    issues.push({
        field: 'deadline',
        taskIndex,
        combined: true,
        message: `O prazo da última ativação (${formula}) ultrapassa o maior inteiro exato suportado (${Number.MAX_SAFE_INTEGER}).`,
    });
}

/**
 * Wording of the duplicate-color refusal, shared with the edit stage, which
 * knows the real position of the task that already owns the color (DEC-28).
 */
export function duplicateColorMessage(
    color: string,
    previousIndex: number,
): string {
    return `A ${FILE_LABELS.color} ${color} já foi usada pela ${ordinalTask(previousIndex)}; cada tarefa precisa de uma cor diferente.`;
}

function ordinalTask(taskIndex: number): string {
    return `${taskIndex + 1}ª tarefa`;
}

function describe(value: unknown): string {
    return typeof value === 'string' ? `"${value}"` : String(value);
}
