/**
 * Edits made during the simulation (REQ-05, DEC-37, DEC-39, DEC-40). Owns the item
 * kinds, their validation in order over the state of the edit stage, and the
 * net change of a tick: items are folded onto an `EditTarget` (what the user
 * asked for), not onto the state, because only the end result of the tick's
 * edits counts (DEC-37 item 5). The engine then applies the difference
 * between the target before and after the edits, so edits that cancel out
 * leave no trace.
 *
 * Adding a kind means adding a member to `EditItem`, a field to `EditTarget`
 * (system fields also enter `TARGET_FIELDS`) and a handler to `HANDLERS`.
 * A task-level kind (`taskState`, DEC-43; `taskColor`, `taskDuration`,
 * `taskDeadline`, `taskArrival`, `taskPeriod`, DEC-44) also needs its slice of
 * the target filled by `readTarget` and applied by `applyNetChange`, which the
 * compiler does not check: statuses live in `EditTarget.taskStates` and
 * characteristics in `EditTarget.definitions` (replaced, never mutated).
 * A task is included (`addTask`, DEC-46) by adding its entry to both records,
 * and excluded (`removeTask`, DEC-47) by dropping its entry from both.
 * A `cpuCount` change also edits the CPU list: `applyNetChange` appends or
 * removes the highest IDs and records `cpu-added`/`cpu-removed` (DEC-40).
 */
import {
    duplicateColorMessage,
    validateConfig,
    type ConfigField,
    type ConfigInput,
} from './config';
import { activateTask, rescheduleNextActivation } from './activation';
import { defaultTaskColor } from './defaultColor';
import { maxJobs } from './domain';
import type {
    AlgorithmId,
    DeepReadonly,
    JobRef,
    SimulationState,
    SystemConfig,
    TaskControlBlock,
    TaskDefinition,
    TaskId,
    TaskInput,
    TaskStatus,
} from './domain';
import type { EditItemRefusal } from './refusal';
import {
    judgeChange,
    schedulabilityEditRefusalMessage,
    schedulabilityRefusalMessage,
    type SchedulabilityVerdict,
    type TestedSystem,
} from './schedulability';
import { createTcb } from './snapshot';
import { sameTaskId, suggestTaskId, validateTaskId } from './taskId';
import { serverKindOf, withDerivedShape } from './taskKind';

/**
 * Period of an included task that came without one. 0 = aperiodic, as in the
 * file (REQ-06, DEC-53). DEC-60 is a proposal: if the user chooses the
 * alternative, set this to `DEFAULT_TASK_PERIOD` and revert the hint in
 * `editing/forms.ts` (the dialog already starts at that value).
 */
const OMITTED_PERIOD = 0;

/**
 * A task to include: a `TaskDefinition` derived from `TaskInput` so a new
 * definition field cannot be forgotten here (DEC-46). A missing period means
 * aperiodic, as in the file (DEC-60, proposal), a missing color is picked by the engine, and a missing
 * ID is the suggested one: the highest number ever used plus one (DEC-48). A
 * typed ID must be valid text and never used before, even by a removed task.
 * Period 0 includes an aperiodic task and a negative one a sporadic task,
 * whose `rawEvents` lists the arrival instants as in the file (DEC-59).
 */
export type NewTask = Readonly<
    Omit<TaskInput, 'id' | 'period' | 'color' | 'rawEvents'> &
        Partial<Pick<TaskInput, 'id' | 'period' | 'color' | 'rawEvents'>>
>;

/** One change the user asks for. */
export type EditItem =
    | { readonly kind: 'algorithm'; readonly algorithm: AlgorithmId }
    | { readonly kind: 'quantum'; readonly quantum: number }
    | { readonly kind: 'cpuCount'; readonly cpuCount: number }
    | {
          readonly kind: 'taskState';
          readonly taskId: TaskId;
          readonly state: TaskStatus;
      }
    | {
          readonly kind: 'taskColor';
          readonly taskId: TaskId;
          readonly color: string;
      }
    | {
          readonly kind: 'taskDuration';
          readonly taskId: TaskId;
          readonly duration: number;
      }
    | {
          readonly kind: 'taskDeadline';
          readonly taskId: TaskId;
          readonly deadline: number;
      }
    | {
          readonly kind: 'taskArrival';
          readonly taskId: TaskId;
          readonly arrival: number;
      }
    | {
          readonly kind: 'taskPeriod';
          readonly taskId: TaskId;
          readonly period: number;
      }
    | { readonly kind: 'addTask'; readonly task: NewTask }
    | { readonly kind: 'removeTask'; readonly taskId: TaskId };

/** One edit (one form submission): its items, in order. */
export type Edit = readonly EditItem[];

/**
 * What the user asked for at the edit stage: the editable subset of the
 * configuration (tied to `SystemConfig` so a field cannot drift from it) plus
 * the chosen status of each task (`taskStates`) and the wanted definition of
 * each task (`definitions`, DEC-44). Only the system fields are in
 * `TARGET_FIELDS`; task states are applied per task by `applyNetChange` and
 * must never be copied into the configuration.
 */
export type EditTarget = Readonly<
    Pick<SystemConfig, 'algorithm' | 'quantum' | 'cpuCount'>
> & {
    readonly taskStates: Readonly<Record<TaskId, TaskStatus>>;
    /**
     * The definition each task is wanted to have. Replaced by a new frozen
     * object on each edit, never mutated, because snapshots share definitions.
     */
    readonly definitions: Readonly<Record<TaskId, TaskDefinition>>;
    /**
     * Every task ID ever used, so IDs are never reused (DEC-46, DEC-48).
     */
    readonly usedTaskIds: readonly TaskId[];
};

/** System fields of the target; task states must never leak into configuration. */
const TARGET_FIELDS: Readonly<
    Record<
        keyof Omit<EditTarget, 'taskStates' | 'definitions' | 'usedTaskIds'>,
        true
    >
> = {
    algorithm: true,
    quantum: true,
    cpuCount: true,
};

/** What validation may read: the edit-stage state and the known policies. */
export interface EditContext {
    /**
     * The state each submission is judged against: for the first submission
     * of a tick it is `baseline`; for later ones, a copy of `baseline` with
     * the net change of the earlier submissions applied (DEC-45).
     */
    readonly state: DeepReadonly<SimulationState>;
    /** The state of the tick before any of its edits. */
    readonly baseline: DeepReadonly<SimulationState>;
    readonly hasPolicy: (algorithm: AlgorithmId) => boolean;
}

type ItemResult =
    | { readonly ok: true; readonly target: EditTarget }
    | { readonly ok: false; readonly reason: string };

type Handlers = {
    readonly [K in EditItem['kind']]: (
        target: EditTarget,
        item: Extract<EditItem, { kind: K }>,
        context: EditContext,
    ) => ItemResult;
};

/**
 * Checks one system field with `validateConfig`, the single source of its
 * rule and wording (DEC-28; reason chosen by the user in #115), over the
 * configuration as the earlier items left it. On success returns the
 * normalized value (the algorithm in uppercase).
 */
function checkSystemField<F extends 'algorithm' | 'quantum' | 'cpuCount'>(
    target: EditTarget,
    field: F & ConfigField,
    value: unknown,
    context: EditContext,
): { ok: true; value: SystemConfig[F] } | { ok: false; reason: string } {
    const result = validateConfig({
        ...context.state.config,
        ...target,
        [field]: value,
    } as Parameters<typeof validateConfig>[0]);
    if (!result.ok) {
        const issues = result.issues.filter((issue) => issue.field === field);
        if (issues.length > 0) {
            return {
                ok: false,
                reason: issues.map((issue) => issue.message).join(' '),
            };
        }
        throw new Error(
            `The configuration at the edit stage is invalid:\n${result.issues.map((issue) => issue.message).join('\n')}`,
        );
    }
    return { ok: true, value: result.config[field] };
}

/** Definition fields a task-level edit can change. */
type TaskField = 'color' | 'arrival' | 'duration' | 'period' | 'deadline';

/**
 * Every task's wanted definition: the live tasks still wanted, in their order,
 * then the ones included earlier in this tick, which have no control block yet.
 * A task excluded in this tick is no longer wanted, so its color is free.
 */
function liveDefinitions(
    target: EditTarget,
    context: EditContext,
): TaskDefinition[] {
    const live = context.state.tasks
        .filter((tcb) => Object.hasOwn(target.definitions, tcb.definition.id))
        .map((tcb) => target.definitions[tcb.definition.id]);
    const known = new Set(live.map((definition) => definition.id));
    return [
        ...live,
        ...Object.values(target.definitions).filter(
            (definition) => !known.has(definition.id),
        ),
    ];
}

/**
 * Checks one task field with `validateConfig`, the single source of its rule
 * and wording (DEC-28), over the live definitions (concluded tasks included,
 * so their colors stay taken) with the target's wanted definitions on top.
 * Only the issues of this task and field are reported: the others were
 * already valid, and `combined` ones are replaced by the specific checks of
 * each characteristic. The edited task is validated last because
 * `validateConfig` blames the later of two duplicates, and the blame must
 * fall on the task being edited. That reordering shifts the ordinals in the
 * duplicate-color message, so it is rebuilt with the wording of config.ts and
 * the owner's real position.
 */
function checkTaskField(
    target: EditTarget,
    context: EditContext,
    taskId: TaskId,
    field: TaskField,
    value: unknown,
): { ok: true; definition: TaskDefinition } | { ok: false; reason: string } {
    const live = liveDefinitions(target, context);
    const edited = { ...target.definitions[taskId], [field]: value };
    const tasks = [...live.filter((d) => d.id !== taskId), edited];
    const result = validateConfig({
        ...context.state.config,
        ...target,
        tasks,
    } as unknown as ConfigInput);
    if (!result.ok) {
        const editedIndex = tasks.length - 1;
        const own = result.issues.filter(
            (issue) => issue.taskIndex === editedIndex && issue.field === field,
        );
        const stray = result.issues.filter(
            (issue) => issue.combined !== true && !own.includes(issue),
        );
        if (stray.length > 0) {
            throw new Error(
                `The configuration at the edit stage is invalid:\n${stray.map((issue) => issue.message).join('\n')}`,
            );
        }
        const reported = own.filter((issue) => issue.combined !== true);
        if (reported.length > 0) {
            const owner =
                typeof value === 'string'
                    ? live.findIndex(
                          (d) =>
                              d.id !== taskId &&
                              d.color.toUpperCase() === value.toUpperCase(),
                      )
                    : -1;
            if (field === 'color' && owner >= 0) {
                return {
                    ok: false,
                    reason: duplicateColorMessage(
                        String(value).toUpperCase(),
                        owner,
                    ),
                };
            }
            return {
                ok: false,
                reason: reported.map((issue) => issue.message).join(' '),
            };
        }
    }
    // The type is derived again because a period edit can change it (DEC-53).
    const definition = Object.freeze(
        withDerivedShape({
            ...edited,
            ...(field === 'color'
                ? { color: String(value).toUpperCase() }
                : {}),
        }),
    );
    return { ok: true, definition };
}

/**
 * Concluded tasks keep only their color editable (DEC-43); handlers of the
 * other characteristics call this first (through `editableTask`). DEC-37 judges
 * the net state, so when the edit in progress is given, a `taskState` item
 * that concluded the task earlier in the same submission counts too.
 */
export function refuseIfConcluded(
    context: EditContext,
    taskId: TaskId,
    target?: EditTarget,
): { ok: false; reason: string } | undefined {
    const tcb = context.state.tasks.find((t) => t.definition.id === taskId);
    const concluded =
        tcb?.status === 'concluded' ||
        target?.taskStates[taskId] === 'concluded';
    if (!concluded) return undefined;
    return {
        ok: false,
        reason: `A tarefa ${taskId} está concluída; só a cor pode ser alterada.`,
    };
}

/** Activations the task still has to receive, ten at most (DEC-09). */
export function remainingActivations(
    tcb: DeepReadonly<TaskControlBlock>,
): number {
    return maxJobs(tcb.definition) - tcb.jobs.length;
}

/**
 * A new duration, deadline, arrival or period only reaches the activations not
 * yet made, so only those bound the value (DEC-10): the last of them has the absolute
 * deadline `nextActivation + (remaining - 1) * period + deadline`, which must
 * stay an exact integer. Returns the reason, or null when it does.
 */
export function checkRemainingLimit(
    tcb: DeepReadonly<TaskControlBlock>,
    definition: TaskDefinition,
): string | null {
    if (tcb.nextActivation === null) {
        throw new Error(
            `Task ${tcb.definition.id} has no next activation to check.`,
        );
    }
    const remaining = remainingActivations(tcb);
    // A sporadic task follows its listed instants, not its period (B.1.3).
    const last =
        definition.kind === 'sporadic'
            ? definition.arrival +
              definition.events[definition.events.length - 1]
            : tcb.nextActivation +
              (remaining > 1 ? (remaining - 1) * definition.period : 0);
    if (Number.isSafeInteger(last + definition.deadline)) return null;
    return `O prazo da última das ${remaining} ${remaining === 1 ? 'ativação restante' : 'ativações restantes'} da tarefa ${definition.id} ultrapassa o maior inteiro exato suportado (${Number.MAX_SAFE_INTEGER}).`;
}

/**
 * The task as the net target would schedule it, so limit checks do not depend
 * on the order of the items in one submission. The next activation is the one
 * `applyNetChange` will set: the pending arrival before the first activation
 * (an earlier item may have moved it), or the rescheduled one when a pending
 * period differs from the live one. The target definition replaces the live
 * one for the same reason.
 */
function asNetScheduled(
    tcb: DeepReadonly<TaskControlBlock>,
    target: EditTarget,
    clock: number,
): DeepReadonly<TaskControlBlock> {
    const wanted = target.definitions[tcb.definition.id];
    const pending = { ...tcb, definition: wanted };
    return wanted.period === tcb.definition.period && tcb.jobs.length > 0
        ? tcb
        : {
              ...pending,
              nextActivation: rescheduleNextActivation(
                  pending,
                  clock,
                  wanted.period,
              ),
          };
}

/**
 * Why servers are not edited during a simulation (DEC-56): the budget, the
 * periods and the requests bound to it depend on the values the run started
 * with, and the assignment accepts a justified refusal (A.3.4). Only the color
 * stays editable.
 */
const SERVER_REFUSAL =
    'não suportado durante a simulação; altere o arquivo e recarregue';

/** Refuses an edit of a server's schedule, state, inclusion or exclusion. */
function refuseIfServer(
    target: EditTarget,
    taskId: TaskId,
    what: string,
): { ok: false; reason: string } | undefined {
    if (target.definitions[taskId]?.kind !== 'server') return undefined;
    return {
        ok: false,
        reason: `A tarefa ${taskId} é um servidor: ${what} ${SERVER_REFUSAL}. Só a cor, a suspensão e a retomada podem ser alteradas.`,
    };
}

/**
 * The tasks the schedulability test counts at the edit stage (B.3, DEC-59):
 * the ones in the target that were not concluded. A concluded task never asks
 * for the CPU again, so it leaves the sum; a task that finished its jobs but
 * was not concluded still counts, which is the simplest reading and the safe
 * one (it overstates the load, never understates it).
 */
function testedSystem(target: EditTarget): TestedSystem {
    return {
        algorithm: target.algorithm,
        cpuCount: target.cpuCount,
        tasks: Object.values(target.definitions).filter(
            (definition) => target.taskStates[definition.id] !== 'concluded',
        ),
    };
}

/**
 * Judges an edit of the running set by the schedulability test (B.3: before
 * any task is accepted, including the ones created during the execution).
 * `describe` words the refusal with the numbers of the test. Nothing is
 * applied when it refuses, because the whole edit is refused (atomicity).
 */
function refuseIfUnschedulable(
    before: EditTarget,
    after: EditTarget,
    describe: (
        verdict: SchedulabilityVerdict,
        algorithm: AlgorithmId,
        cpuCount: number,
    ) => string,
): { ok: false; reason: string } | undefined {
    const verdict = judgeChange(testedSystem(before), testedSystem(after));
    if (verdict.accepted) return undefined;
    const text = describe(verdict, after.algorithm, after.cpuCount);
    return { ok: false, reason: text.charAt(0).toUpperCase() + text.slice(1) };
}

/** Refuses an identifier that is not an integer or names no task. */
function refuseUnknownTask(
    target: EditTarget,
    taskId: TaskId,
): { ok: false; reason: string } | undefined {
    // hasOwn coerces its key, so 1 or ['1'] would silently name task '1'.
    if (typeof taskId !== 'string') {
        return {
            ok: false,
            reason: `O identificador da tarefa deve ser um texto; valor recebido: ${JSON.stringify(taskId) ?? String(taskId)}.`,
        };
    }
    if (!Object.hasOwn(target.definitions, taskId)) {
        return { ok: false, reason: `Não existe a tarefa ${taskId}.` };
    }
    return undefined;
}

/**
 * Guards shared by every handler that edits a characteristic, in DEC-37
 * order: the task exists, it is not concluded in the net state. On success
 * returns the live control block, which the handlers need for their own
 * limit checks.
 */
function editableTask(
    target: EditTarget,
    context: EditContext,
    taskId: TaskId,
):
    | { ok: false; reason: string }
    | { ok: true; tcb: DeepReadonly<TaskControlBlock> } {
    const unknown = refuseUnknownTask(target, taskId);
    if (unknown !== undefined) return unknown;
    const server = refuseIfServer(
        target,
        taskId,
        'alterar ingresso, duração, período ou prazo é',
    );
    if (server !== undefined) return server;
    const concluded = refuseIfConcluded(context, taskId, target);
    if (concluded !== undefined) return concluded;
    const live = context.state.tasks.find((t) => t.definition.id === taskId);
    if (live !== undefined) return { ok: true, tcb: live };
    // A task included earlier in this tick has no control block yet; until
    // it is applied it behaves as one never activated (DEC-46). Included IDs
    // are never among the state's used IDs, so any other definition without a
    // control block is a corrupted target, not a new task.
    if (context.state.usedTaskIds.some((used) => sameTaskId(used, taskId))) {
        throw new Error(
            `Task ${taskId} has a definition but no control block.`,
        );
    }
    return { ok: true, tcb: createTcb(target.definitions[taskId]) };
}

/**
 * Whether the target changes any characteristic other than the color of a
 * task, against the definition in force in the judged state (DEC-45).
 */
function changesCharacteristics(
    target: EditTarget,
    context: EditContext,
    taskId: TaskId,
): boolean {
    const current = context.state.tasks.find(
        (t) => t.definition.id === taskId,
    )?.definition;
    const wanted = target.definitions[taskId];
    if (current === undefined) return false;
    return (
        current.arrival !== wanted.arrival ||
        current.duration !== wanted.duration ||
        current.period !== wanted.period ||
        current.deadline !== wanted.deadline
    );
}

/**
 * A characteristic edit must not rewrite a job that an earlier submission of
 * the same tick created: the net definition would reach back into it (DEC-45).
 * Re-sending the value already in force changes nothing and is accepted.
 */
function refuseIfActivatedByEarlierEdit(
    context: EditContext,
    taskId: TaskId,
    unchanged: boolean,
    consequence = 'esta característica não pode mais ser alterada neste tick',
): { ok: false; reason: string } | undefined {
    if (unchanged) return undefined;
    const jobsNow = context.state.tasks.find((t) => t.definition.id === taskId)
        ?.jobs.length;
    const jobsBefore = context.baseline.tasks.find(
        (t) => t.definition.id === taskId,
    )?.jobs.length;
    if (jobsNow === undefined || jobsBefore === undefined) return undefined;
    if (jobsNow <= jobsBefore) return undefined;
    return {
        ok: false,
        reason: `A tarefa ${taskId} já recebeu uma ativação por edição anterior deste tick; ${consequence}.`,
    };
}

/** The target with one task's definition replaced; nothing is mutated. */
function withDefinition(
    target: EditTarget,
    taskId: TaskId,
    definition: TaskDefinition,
): EditTarget {
    return {
        ...target,
        definitions: { ...target.definitions, [taskId]: definition },
    };
}

/**
 * Shared handler of the characteristics that only shape future activations
 * (duration, relative deadline). Checks follow DEC-37: task exists, not
 * concluded in the net state, still has an activation to receive, value
 * valid, last remaining deadline exact. Definitions are replaced, never
 * mutated; jobs already activated keep the values they copied.
 */
function editCharacteristic(
    target: EditTarget,
    context: EditContext,
    taskId: TaskId,
    field: 'duration' | 'deadline',
    value: unknown,
): ItemResult {
    const editable = editableTask(target, context, taskId);
    if (!editable.ok) return editable;
    const { tcb } = editable;
    const earlier = refuseIfActivatedByEarlierEdit(
        context,
        taskId,
        value === target.definitions[taskId][field],
    );
    if (earlier !== undefined) return earlier;
    if (remainingActivations(tcb) <= 0) {
        return {
            ok: false,
            reason: `A tarefa ${taskId} já teve todas as suas ativações; não há próxima ativação para receber o novo valor.`,
        };
    }
    const checked = checkTaskField(target, context, taskId, field, value);
    if (!checked.ok) return checked;
    const tooFar = checkRemainingLimit(
        asNetScheduled(tcb, target, context.state.clock),
        checked.definition,
    );
    if (tooFar !== null) return { ok: false, reason: tooFar };
    const next = withDefinition(target, taskId, checked.definition);
    // Only the duration enters the utilization; the deadline does not (DEC-54).
    if (field === 'duration') {
        const unschedulable = refuseIfUnschedulable(
            target,
            next,
            (verdict, algorithm, cpuCount) =>
                schedulabilityEditRefusalMessage(
                    `a mudança da duração da tarefa ${taskId}`,
                    verdict,
                    algorithm,
                    cpuCount,
                ),
        );
        if (unschedulable !== undefined) return unschedulable;
    }
    return { ok: true, target: next };
}

/** Accepted transitions, including identity edits, from DEC-37. */
const TRANSITIONS: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
    ready: ['ready', 'forced', 'suspended', 'concluded'],
    forced: ['ready', 'forced', 'suspended', 'concluded'],
    suspended: ['ready', 'forced', 'suspended', 'concluded'],
    concluded: ['concluded'],
};

/**
 * Forced tasks reserve capacity even before their next activation, but not
 * once they have finished: they can never use a CPU again (DEC-43).
 */
function forcedCount(
    target: EditTarget,
    state: DeepReadonly<SimulationState>,
): number {
    return Object.entries(target.taskStates).filter(
        ([id, status]) => status === 'forced' && !hasFinished(state, id),
    ).length;
}

/**
 * Whether the task ran every activation it will ever have (DEC-09). Forcing
 * it would reserve a CPU it can never use, so the edit is refused (DEC-43).
 * Concluded tasks are already refused by the transition table.
 */
function hasFinished(
    state: DeepReadonly<SimulationState>,
    taskId: TaskId,
): boolean {
    const tcb = state.tasks.find((t) => t.definition.id === taskId);
    return (
        tcb !== undefined &&
        tcb.jobs.length === maxJobs(tcb.definition) &&
        tcb.jobs.every((job) => job.state === 'completed')
    );
}

/**
 * Includes a task (DEC-46): the arrival must not be in the past, the period
 * defaults to 15, 0 makes it aperiodic and a negative one sporadic with its
 * list of instants (DEC-59), a missing color is picked by the engine, and every
 * other rule of DEC-10 is judged by `validateConfig` over the tasks as the
 * earlier items left them, so the new task is checked against all others,
 * concluded ones included. A server ID is refused (DEC-56), and the new task
 * must pass the schedulability test over the set in force (B.3, DEC-59).
 */
function includeTask(
    target: EditTarget,
    item: Extract<EditItem, { kind: 'addTask' }>,
    context: EditContext,
): ItemResult {
    const given: unknown = item.task;
    if (given === null || typeof given !== 'object' || Array.isArray(given)) {
        return { ok: false, reason: 'Faltam os dados da tarefa a incluir.' };
    }
    const input = given as Partial<NewTask>;
    const clock = context.state.clock;
    const reasons: string[] = [];
    if (typeof input.arrival === 'number' && input.arrival < clock) {
        reasons.push(
            `O ingresso deve ser maior ou igual ao instante atual (${clock}); valor recebido: ${input.arrival}.`,
        );
    }
    if (typeof input.id === 'string' && serverKindOf(input.id) !== null) {
        reasons.push(
            `O id ${input.id} é de um servidor (BS, PS, DS ou SS seguido de número); incluir servidor é ${SERVER_REFUSAL}.`,
        );
    }
    const listedPeriod =
        input.period === undefined ? OMITTED_PERIOD : input.period;
    if (
        (input.rawEvents ?? '') !== '' &&
        !(typeof listedPeriod === 'number' && listedPeriod < 0)
    ) {
        reasons.push(
            `A lista de instantes só vale para tarefa esporádica (período negativo); valor recebido: ${String(input.rawEvents)}.`,
        );
    }
    // A typed ID that is not valid text still goes to `validateConfig` below,
    // which refuses it with the reason; only a valid one can be a reuse.
    const typedId: unknown = input.id;
    const typed = typeof typedId === 'string' ? validateTaskId(typedId) : null;
    const id =
        typedId === undefined
            ? suggestTaskId(target.usedTaskIds)
            : typed?.ok
              ? typed.id
              : (typedId as string);
    // `validateConfig` only sees live tasks; the used set also holds the IDs
    // of removed ones, which must stay spent (DEC-48).
    const reused =
        typed?.ok === true &&
        target.usedTaskIds.some((used) => sameTaskId(used, id));
    if (reused) {
        reasons.push(
            `O id ${id} já foi usado nesta simulação (por uma tarefa existente ou excluída); escolha outro.`,
        );
    }
    const known = liveDefinitions(target, context);
    const definition: TaskInput = {
        id,
        color:
            input.color === undefined
                ? defaultTaskColor(
                      String(id),
                      new Set(known.map((t) => t.color.toUpperCase())),
                  )
                : input.color,
        arrival: input.arrival as number,
        duration: input.duration as number,
        period: input.period === undefined ? OMITTED_PERIOD : input.period,
        deadline: input.deadline as number,
        rawEvents: input.rawEvents ?? '',
    };
    const tasks = [...known, definition];
    const result = validateConfig({
        ...context.state.config,
        algorithm: target.algorithm,
        quantum: target.quantum,
        cpuCount: target.cpuCount,
        tasks,
    } as unknown as ConfigInput);
    if (!result.ok) {
        reasons.push(
            ...result.issues
                .filter(
                    (issue) =>
                        issue.taskIndex === tasks.length - 1 &&
                        !(reused && issue.field === 'id'),
                )
                .map((issue) => issue.message),
        );
    }
    if (reasons.length > 0) {
        return { ok: false, reason: reasons.join(' ') };
    }
    if (!result.ok) {
        throw new Error(
            `The configuration at the edit stage is invalid:\n${result.issues.map((issue) => issue.message).join('\n')}`,
        );
    }
    const included = result.config.tasks[tasks.length - 1];
    const next: EditTarget = {
        ...target,
        usedTaskIds: [...target.usedTaskIds, included.id],
        definitions: { ...target.definitions, [included.id]: included },
        taskStates: { ...target.taskStates, [included.id]: 'ready' },
    };
    const unschedulable = refuseIfUnschedulable(
        target,
        next,
        (verdict, algorithm, cpuCount) =>
            schedulabilityRefusalMessage(
                included.id,
                verdict,
                algorithm,
                cpuCount,
            ),
    );
    if (unschedulable !== undefined) return unschedulable;
    return { ok: true, target: next };
}

/**
 * Excludes a task (DEC-47) only while it is still a task never activated: a
 * task with a job, including one the clock activated earlier in this tick,
 * keeps its history in the Gantt, so the user is pointed to concluding it
 * instead. The check reads the state before this edit, so an activation made
 * by the edit itself does not block the exclusion. A task included earlier in this tick has no job and is simply
 * dropped from the target, leaving no trace; its ID stays spent.
 */
function excludeTask(
    target: EditTarget,
    item: Extract<EditItem, { kind: 'removeTask' }>,
    context: EditContext,
): ItemResult {
    const unknown = refuseUnknownTask(target, item.taskId);
    if (unknown !== undefined) return unknown;
    const server = refuseIfServer(target, item.taskId, 'excluir servidor é');
    if (server !== undefined) return server;
    const tcb = context.state.tasks.find(
        (t) => t.definition.id === item.taskId,
    );
    if (tcb !== undefined && tcb.jobs.length > 0) {
        return {
            ok: false,
            reason: `A tarefa ${item.taskId} já foi ativada e não pode ser excluída; encerre-a (estado concluída) para manter o histórico dela.`,
        };
    }
    const { [item.taskId]: _definition, ...definitions } = target.definitions;
    const { [item.taskId]: _status, ...taskStates } = target.taskStates;
    return {
        ok: true,
        target: { ...target, definitions, taskStates },
    };
}

const HANDLERS: Handlers = {
    removeTask: excludeTask,
    addTask: includeTask,
    taskPeriod: (target, item, context) => {
        const editable = editableTask(target, context, item.taskId);
        if (!editable.ok) return editable;
        const { tcb } = editable;
        const earlier = refuseIfActivatedByEarlierEdit(
            context,
            item.taskId,
            item.period === target.definitions[item.taskId].period,
        );
        if (earlier !== undefined) return earlier;
        // The sign of the period is the task's type (DEC-53), and the engine
        // does not turn a periodic task into an aperiodic or sporadic one, or
        // the reverse, while running; the period of a non-periodic task has no
        // meaning to edit. Such a change is refused with the reason (DEC-59).
        const current = target.definitions[item.taskId];
        if (
            Number.isSafeInteger(item.period) &&
            item.period !== current.period
        ) {
            if (current.kind !== 'periodic') {
                const sporadicInterval =
                    current.kind === 'sporadic' && item.period < 0;
                return {
                    ok: false,
                    reason: sporadicInterval
                        ? `A tarefa ${item.taskId} é esporádica: o intervalo mínimo define os instantes dela; alterá-lo é ${SERVER_REFUSAL}.`
                        : `A tarefa ${item.taskId} é ${current.kind === 'sporadic' ? 'esporádica' : 'aperiódica'}: o período dela define o tipo e mudar o tipo da tarefa é ${SERVER_REFUSAL}.`,
                };
            }
            if (item.period < 1) {
                return {
                    ok: false,
                    reason: `O campo periodo deve ser um número inteiro maior ou igual a 1; valor recebido: ${item.period}. Período 0 ou negativo mudaria a tarefa para aperiódica ou esporádica, e mudar o tipo da tarefa é ${SERVER_REFUSAL}.`,
                };
            }
        }
        const checked = checkTaskField(
            target,
            context,
            item.taskId,
            'period',
            item.period,
        );
        if (!checked.ok) return checked;
        const next = withDefinition(target, item.taskId, checked.definition);
        // The new period only reaches activations not yet made; with none left
        // it changes the RM priority alone, so there is nothing to bound.
        if (remainingActivations(tcb) > 0) {
            const tooFar = checkRemainingLimit(
                asNetScheduled(tcb, next, context.state.clock),
                checked.definition,
            );
            if (tooFar !== null) return { ok: false, reason: tooFar };
        }
        const unschedulable = refuseIfUnschedulable(
            target,
            next,
            (verdict, algorithm, cpuCount) =>
                schedulabilityEditRefusalMessage(
                    `a mudança do período da tarefa ${item.taskId}`,
                    verdict,
                    algorithm,
                    cpuCount,
                ),
        );
        if (unschedulable !== undefined) return unschedulable;
        return { ok: true, target: next };
    },
    taskArrival: (target, item, context) => {
        const editable = editableTask(target, context, item.taskId);
        if (!editable.ok) return editable;
        const { tcb } = editable;
        if (tcb.jobs.length > 0) {
            // Re-sending the arrival in force changes nothing (DEC-45).
            if (item.arrival === target.definitions[item.taskId].arrival) {
                return { ok: true, target };
            }
            return {
                ok: false,
                reason: 'O ingresso não pode ser alterado pois a tarefa já ingressou.',
            };
        }
        const checked = checkTaskField(
            target,
            context,
            item.taskId,
            'arrival',
            item.arrival,
        );
        if (!checked.ok) return checked;
        if (checked.definition.arrival < context.state.clock) {
            return {
                ok: false,
                reason: `O ingresso deve ser maior ou igual ao tick atual (${context.state.clock}).`,
            };
        }
        // checkTaskField drops the combined last-deadline issue, so the bound
        // is checked here against the schedule the new arrival would start.
        const tooFar = checkRemainingLimit(
            { ...tcb, nextActivation: checked.definition.arrival },
            checked.definition,
        );
        if (tooFar !== null) return { ok: false, reason: tooFar };
        return {
            ok: true,
            target: withDefinition(target, item.taskId, checked.definition),
        };
    },
    taskDuration: (target, item, context) =>
        editCharacteristic(
            target,
            context,
            item.taskId,
            'duration',
            item.duration,
        ),
    taskDeadline: (target, item, context) =>
        editCharacteristic(
            target,
            context,
            item.taskId,
            'deadline',
            item.deadline,
        ),
    taskColor: (target, item, context) => {
        const unknown = refuseUnknownTask(target, item.taskId);
        if (unknown !== undefined) return unknown;
        const checked = checkTaskField(
            target,
            context,
            item.taskId,
            'color',
            item.color,
        );
        if (!checked.ok) return checked;
        return {
            ok: true,
            target: {
                ...target,
                definitions: {
                    ...target.definitions,
                    [item.taskId]: checked.definition,
                },
            },
        };
    },
    taskState: (target, item, context) => {
        // hasOwn coerces its key, so 1 or ['1'] would silently name task '1'.
        if (typeof item.taskId !== 'string') {
            return {
                ok: false,
                reason: `O identificador da tarefa deve ser um texto; valor recebido: ${JSON.stringify(item.taskId) ?? String(item.taskId)}.`,
            };
        }
        if (!Object.hasOwn(target.taskStates, item.taskId)) {
            return { ok: false, reason: `Não existe a tarefa ${item.taskId}.` };
        }
        if (
            typeof item.state !== 'string' ||
            !Object.hasOwn(TRANSITIONS, item.state)
        ) {
            return {
                ok: false,
                reason: `Estado de tarefa inválido: ${JSON.stringify(item.state)}.`,
            };
        }
        const previous = target.taskStates[item.taskId];
        // A server may be suspended or resumed like a task (#184), but forcing
        // or concluding it would end its budget and strand its requests, so
        // those two are refused (DEC-56). Re-sending the state in force is a
        // no-op either way.
        if (
            (item.state === 'forced' || item.state === 'concluded') &&
            item.state !== previous
        ) {
            const server = refuseIfServer(
                target,
                item.taskId,
                'forçar ou concluir servidor é',
            );
            if (server !== undefined) return server;
        }
        if (!TRANSITIONS[previous].includes(item.state)) {
            return {
                ok: false,
                reason: `A tarefa ${item.taskId} está concluída e não pode mudar de estado.`,
            };
        }
        // A concluded task keeps only its color (DEC-43); concluding after a
        // characteristic in the same submission would end up the same way
        // whatever the order of the items (DEC-45).
        if (item.state === 'concluded' && previous !== 'concluded') {
            // Concluding would cancel a job that an earlier submission of the
            // tick already made visible (DEC-45).
            const earlier = refuseIfActivatedByEarlierEdit(
                context,
                item.taskId,
                false,
                'ela não pode ser concluída neste tick',
            );
            if (earlier !== undefined) return earlier;
        }
        if (
            item.state === 'concluded' &&
            changesCharacteristics(target, context, item.taskId)
        ) {
            return {
                ok: false,
                reason: `A tarefa ${item.taskId} está concluída; só a cor pode ser alterada.`,
            };
        }
        if (
            item.state === 'forced' &&
            previous !== 'forced' &&
            hasFinished(context.state, item.taskId)
        ) {
            return {
                ok: false,
                reason: `A tarefa ${item.taskId} já terminou e não pode ser forçada.`,
            };
        }
        const count = forcedCount(target, context.state);
        if (
            item.state === 'forced' &&
            previous !== 'forced' &&
            count >= target.cpuCount
        ) {
            return {
                ok: false,
                reason: `Não há CPUs para forçar a tarefa ${item.taskId}: já há ${count} ${count === 1 ? 'tarefa forçada' : 'tarefas forçadas'} para ${target.cpuCount} ${target.cpuCount === 1 ? 'CPU' : 'CPUs'}.`,
            };
        }
        return {
            ok: true,
            target: {
                ...target,
                taskStates: { ...target.taskStates, [item.taskId]: item.state },
            },
        };
    },
    cpuCount: (target, item, context) => {
        const checked = checkSystemField(
            target,
            'cpuCount',
            item.cpuCount,
            context,
        );
        if (!checked.ok) return checked;
        const count = forcedCount(target, context.state);
        if (checked.value < count) {
            return {
                ok: false,
                reason: `Não é possível reduzir para ${checked.value} ${checked.value === 1 ? 'CPU' : 'CPUs'}: há ${count} tarefas forçadas.`,
            };
        }
        const next = { ...target, cpuCount: checked.value };
        const unschedulable = refuseIfUnschedulable(
            target,
            next,
            (verdict, algorithm, cpus) =>
                schedulabilityEditRefusalMessage(
                    'a mudança do número de CPUs',
                    verdict,
                    algorithm,
                    cpus,
                ),
        );
        if (unschedulable !== undefined) return unschedulable;
        return { ok: true, target: next };
    },
    algorithm: (target, item, context) => {
        const checked = checkSystemField(
            target,
            'algorithm',
            item.algorithm,
            context,
        );
        if (!checked.ok) return checked;
        if (!context.hasPolicy(checked.value)) {
            return {
                ok: false,
                reason: `Nenhuma política de escalonamento está registrada para o algoritmo ${checked.value}.`,
            };
        }
        const next = { ...target, algorithm: checked.value };
        const unschedulable = refuseIfUnschedulable(
            target,
            next,
            (verdict, algorithm, cpuCount) =>
                schedulabilityEditRefusalMessage(
                    'a troca do algoritmo',
                    verdict,
                    algorithm,
                    cpuCount,
                ),
        );
        if (unschedulable !== undefined) return unschedulable;
        return { ok: true, target: next };
    },
    quantum: (target, item, context) => {
        const checked = checkSystemField(
            target,
            'quantum',
            item.quantum,
            context,
        );
        if (!checked.ok) return checked;
        return { ok: true, target: { ...target, quantum: checked.value } };
    },
};

/** The parameters in force at the edit stage, before this tick's edits. */
export function readTarget(state: DeepReadonly<SimulationState>): EditTarget {
    return {
        algorithm: state.config.algorithm,
        quantum: state.config.quantum,
        cpuCount: state.config.cpuCount,
        taskStates: Object.fromEntries(
            state.tasks.map((tcb) => [tcb.definition.id, tcb.status]),
        ),
        definitions: Object.fromEntries(
            state.tasks.map((tcb) => [tcb.definition.id, tcb.definition]),
        ),
        usedTaskIds: [...state.usedTaskIds],
    };
}

/**
 * Folds the items of one edit onto `target`, in order, each validated after
 * the earlier ones (DEC-37 item 4). A refused item is not folded, and the
 * items after it are judged without it, so every refused item gets its
 * reason in one pass (DEC-39). Any refusal refuses the whole edit.
 */
export function foldEdit(
    target: EditTarget,
    edit: Edit,
    context: EditContext,
):
    | { readonly ok: true; readonly target: EditTarget }
    | { readonly ok: false; readonly refusals: readonly EditItemRefusal[] } {
    const refusals: EditItemRefusal[] = [];
    let current = target;
    edit.forEach((item, index) => {
        const kind: unknown = (item as { kind?: unknown } | null)?.kind;
        // A malformed item must be refused, never crash on String().
        const label = typeof kind === 'string' ? kind : JSON.stringify(kind);
        const handler =
            typeof kind === 'string' && Object.hasOwn(HANDLERS, kind)
                ? (HANDLERS[kind as EditItem['kind']] as (
                      target: EditTarget,
                      item: EditItem,
                      context: EditContext,
                  ) => ItemResult)
                : undefined;
        if (handler === undefined) {
            refusals.push({
                index,
                kind: label ?? 'undefined',
                reason: `Tipo de item de edição desconhecido ${JSON.stringify(kind)}.`,
            });
            return;
        }
        const result = handler(current, item, context);
        if (result.ok) {
            current = result.target;
        } else {
            refusals.push({ index, kind: item.kind, reason: result.reason });
        }
    });
    return refusals.length > 0
        ? { ok: false, refusals }
        : { ok: true, target: current };
}

/**
 * Applies only the difference between the target before and after the
 * tick's edits (DEC-37 item 5). Task status changes come first, in task-list
 * order, with their events (`suspension`, `resumption`, `forced`, `unforced`,
 * `task-finished`; DEC-43); CPU events come after (DEC-22). The configuration
 * is replaced, never mutated, because snapshots and restored states share it
 * (DEC-35); task definitions are replaced by the net ones, never mutated
 * (DEC-44), and a changed arrival or period reschedules `nextActivation` and
 * activates what is due at the clock. Algorithm and quantum record no event (DEC-37). A `cpuCount` change removes
 * the highest IDs or appends the next ones, recording `cpu-removed` or
 * `cpu-added` in ascending ID order (DEC-40).
 */
export function applyNetChange(
    state: SimulationState,
    before: EditTarget,
    after: EditTarget,
): void {
    const fields = Object.keys(TARGET_FIELDS) as (keyof typeof TARGET_FIELDS)[];
    if (fields.some((field) => after[field] !== before[field])) {
        state.config = Object.freeze({
            ...state.config,
            ...Object.fromEntries(fields.map((f) => [f, after[f]])),
        });
    }

    // Excluded tasks were never activated (`excludeTask`), so they have no job
    // or CPU to release. Their events are dropped from this step's state only;
    // earlier snapshots keep them (DEC-47). A job here would mean the engine
    // let an exclusion through, so it is a defect, not a refusal.
    const excluded = new Set(
        Object.keys(before.definitions).filter(
            (id) => !Object.hasOwn(after.definitions, id),
        ),
    );
    for (const id of excluded) {
        const tcb = state.tasks.find((t) => t.definition.id === id);
        if (tcb !== undefined && tcb.jobs.length > 0) {
            throw new Error(
                `Task ${id} has jobs and cannot be excluded at the edit stage.`,
            );
        }
    }
    if (excluded.size > 0) {
        state.tasks = state.tasks.filter(
            (tcb) => !excluded.has(tcb.definition.id),
        );
        state.events = state.events.filter(
            (event) => !('taskId' in event && excluded.has(event.taskId)),
        );
    }

    // Included tasks are born ready and appended in ID order, and activate
    // below like a task whose arrival just moved (DEC-46). The configuration's
    // own task list is left as loaded, as for edited characteristics
    // (DEC-44): `tasks` is the source of truth.
    // The used IDs only grow, so the new ones are the tail, in inclusion order.
    const included = new Set(
        after.usedTaskIds
            .slice(before.usedTaskIds.length)
            .filter((id) => Object.hasOwn(after.definitions, id)),
    );
    for (const id of included) {
        state.tasks.push(createTcb(after.definitions[id]));
    }
    state.usedTaskIds = [...after.usedTaskIds];

    // Task order is observable in the event log; all task changes precede CPUs.
    for (const tcb of state.tasks) {
        const taskId = tcb.definition.id;
        const isNew = included.has(taskId);
        // A new task has no earlier definition or status to compare with.
        const was = isNew
            ? after.definitions[taskId]
            : before.definitions[taskId];
        if (after.definitions[taskId] !== was) {
            tcb.definition = after.definitions[taskId];
        }
        // Judged on the net definitions, so a period or arrival that returns
        // to its original value in the same tick reschedules nothing. The
        // first activation follows the arrival; later ones follow the period.
        const rescheduled =
            (tcb.jobs.length === 0 &&
                after.definitions[taskId].arrival !== was.arrival) ||
            after.definitions[taskId].period !== was.period;
        if (rescheduled) {
            tcb.nextActivation = rescheduleNextActivation(
                tcb,
                state.clock,
                after.definitions[taskId].period,
            );
        }
        applyStatusChange(
            state,
            tcb,
            isNew ? 'ready' : before.taskStates[taskId],
            after.taskStates[taskId],
        );
        // An arrival moved to the current tick, or a period whose new next
        // activation is already due, activates here, once, from the net
        // definition: after the task's status events and before any CPU
        // event (DEC-37, DEC-22, DEC-44). Included tasks activate here too.
        if (rescheduled || isNew) activateTask(state, tcb);
    }

    applyCpuChange(state, before, after);
}

/** Moves one task from `previous` to `next` status, with its events (DEC-43). */
function applyStatusChange(
    state: SimulationState,
    tcb: TaskControlBlock,
    previous: TaskStatus,
    next: TaskStatus,
): void {
    const taskId = tcb.definition.id;
    if (previous === next) return;
    tcb.status = next;
    const owner = state.cpus.find((cpu) => cpu.running?.taskId === taskId);
    if (next === 'concluded') {
        const interrupted: JobRef[] = [];
        for (const job of tcb.jobs) {
            if (job.state === 'completed' || job.state === 'interrupted')
                continue;
            job.state = 'interrupted';
            interrupted.push({ taskId, index: job.index });
        }
        if (owner !== undefined) {
            owner.running = null;
            owner.sliceElapsed = 0;
        }
        // A task that already finished naturally has its task-finished
        // event (possibly logged at this same tick, before the edit stage
        // per DEC-22); concluding it must not log a second one (DEC-43).
        if (
            !state.events.some(
                (event) =>
                    event.kind === 'task-finished' && event.taskId === taskId,
            )
        ) {
            state.events.push({
                kind: 'task-finished',
                time: state.clock,
                taskId,
                interrupted,
            });
        }
        return;
    }
    if (previous === 'forced') {
        state.events.push({ kind: 'unforced', time: state.clock, taskId });
        if (owner !== undefined) owner.sliceElapsed = 0;
    }
    if (next === 'suspended') {
        state.events.push({
            kind: 'suspension',
            time: state.clock,
            taskId,
            cpuId: owner?.id ?? null,
        });
        if (owner !== undefined && owner.running !== null) {
            const job = tcb.jobs[owner.running.index];
            if (job.state === 'running') job.state = 'ready';
            owner.running = null;
            owner.sliceElapsed = 0;
        }
    } else if (previous === 'suspended') {
        state.events.push({
            kind: 'resumption',
            time: state.clock,
            taskId,
        });
    }
    if (next === 'forced') {
        state.events.push({ kind: 'forced', time: state.clock, taskId });
    }
}

/** Materializes the CPU count of the final target, with its events. */
function applyCpuChange(
    state: SimulationState,
    before: EditTarget,
    after: EditTarget,
): void {
    // Only the final target is materialized. Surviving CPUs keep their
    // slice; removed owners lose it without a fictitious preemption (DEC-37).
    if (state.cpus.length !== before.cpuCount) {
        throw new Error(
            `Cannot change the CPU count: ${state.cpus.length} CPUs exist but the edit started from ${before.cpuCount}.`,
        );
    }
    if (after.cpuCount < before.cpuCount) {
        const removed = state.cpus.splice(after.cpuCount);
        for (const cpu of removed) {
            const ref = cpu.running;
            if (ref !== null) {
                const job = state.tasks.find(
                    (t) => t.definition.id === ref.taskId,
                )?.jobs[ref.index];
                if (job === undefined) {
                    throw new Error(
                        `CPU ${cpu.id} owns job ${ref.taskId}#${ref.index}, which does not exist.`,
                    );
                }
                // A job that just completed or missed its deadline keeps its
                // state; only a running one returns to contention.
                if (job.state === 'running') job.state = 'ready';
            }
            state.events.push({
                kind: 'cpu-removed',
                time: state.clock,
                cpuId: cpu.id,
            });
        }
    } else if (after.cpuCount > before.cpuCount) {
        for (let id = before.cpuCount + 1; id <= after.cpuCount; id++) {
            state.cpus.push({
                id,
                running: null,
                sliceElapsed: 0,
                offSince: null,
            });
            state.events.push({
                kind: 'cpu-added',
                time: state.clock,
                cpuId: id,
            });
        }
    }
}
