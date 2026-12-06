/**
 * Loads configuration text: syntax by the parser, then semantics by the core
 * validator (DEC-19). The semantic rules stay in `validateConfig`; this module
 * places its problems on the file, warns about fields a BS server ignores and
 * applies the schedulability test to each task in file order (DEC-53, DEC-54).
 */
import { FILE_LABELS, validateConfig, type ConfigIssue } from './config';
import type { SystemConfig, TaskDefinition, TaskId } from './domain';
import { admitTask, schedulabilityRefusalMessage } from './schedulability';
import {
    analyzeConfig,
    type ConfigDiagnosticValueKind,
    type ConfigDraft,
    type ConfigParseIssue,
    type ConfigSourceLines,
} from './parser';

/** A task the loader changed or refused; it never blocks loading (DEC-53, DEC-54). */
export type ConfigLoadWarning = ConfigParseIssue & { readonly taskId: TaskId };

export type ConfigLoadResult =
    | {
          readonly ok: true;
          /** Validated copy, as `validateConfig` returns it. */
          readonly config: SystemConfig;
          readonly lines: ConfigSourceLines;
          /** BS ignored fields and schedulability refusals; refused tasks are not in `config`. */
          readonly warnings: readonly ConfigLoadWarning[];
      }
    | {
          readonly ok: false;
          readonly issues: readonly ConfigParseIssue[];
          /** Always empty: warnings exist only for a configuration that loads. */
          readonly warnings: readonly ConfigLoadWarning[];
      };

/**
 * Parses and validates the text. The core sees the file only when it has no
 * syntax issue: the core names other tasks by position ("1ª tarefa"), so a
 * dropped line would shift those ordinals and hide conflicts with it (DEC-19).
 * Period 0 stays 0 (aperiodic, DEC-53); the validator derives each task's
 * type, and a BS server's capacity and period are kept but warned as ignored.
 */
export function loadConfig(text: string): ConfigLoadResult {
    const analysis = analyzeConfig(text);
    if (!analysis.ok) return { ...analysis, warnings: [] };

    const { draft } = analysis;
    const validation = validateConfig(draft.config);
    if (validation.ok) {
        const admitted = admitTasks(validation.config, draft);
        return {
            ok: true,
            config: admitted.config,
            lines: admitted.lines,
            warnings: [
                ...ignoredFieldWarnings(validation.config, draft),
                ...admitted.warnings,
            ].sort((a, b) => a.line - b.line),
        };
    }
    return {
        ok: false,
        issues: validation.issues.map((issue) => placeOnFile(issue, draft)),
        warnings: [],
    };
}

/**
 * One warning per field a BS server ignores (B.2, DEC-53): it has no capacity
 * or period of its own, yet the line must still carry valid values.
 */
function ignoredFieldWarnings(
    config: SystemConfig,
    draft: ConfigDraft,
): ConfigLoadWarning[] {
    return config.tasks.flatMap((task, taskIndex) => {
        if (task.serverKind !== 'BS') return [];
        const line = draft.lines.tasks[taskIndex];
        return (['duration', 'period'] as const).map((key) => {
            const field = FILE_LABELS[key];
            const value = draft.taskTexts[taskIndex][key] ?? null;
            return {
                line,
                field,
                value,
                valueKind: value === null ? 'missing' : 'received',
                origin: 'bs-ignored-field',
                taskId: task.id,
                message: `Linha ${line}, campo ${field}${value === null ? '' : ` (valor ${value})`}: o servidor ${task.id} é do tipo BS, que não tem capacidade nem período próprios; o campo é ignorado.`,
            } satisfies ConfigLoadWarning;
        });
    });
}

/**
 * Applies the schedulability test task by task in file order (B.3, DEC-54): a
 * task that would push the set past the ceiling is refused and the later ones
 * are still tried, each against the tasks accepted so far. Refusals become
 * warnings carrying the numbers of the test. The line map is filtered along
 * with the tasks so it keeps describing the returned configuration.
 */
function admitTasks(
    config: SystemConfig,
    draft: ConfigDraft,
): {
    config: SystemConfig;
    lines: ConfigSourceLines;
    warnings: ConfigLoadWarning[];
} {
    // "Has a server" starts from the whole file, so a sporadic task listed before
    // its server is judged like one listed after it (DEC-54 item 4). That guess
    // holds only if a listed server is accepted: otherwise the exemption released
    // load for a server the set does not have. Then the sporadic tasks are
    // counted in a second pass, which is final. Repeating the pass with the flag
    // set from its result can cycle: the exemption accepts a sporadic task that
    // the count refuses, and the count then accepts the server the exemption
    // had refused.
    const listed = config.tasks.some((t) => t.kind === 'server');
    const optimistic = admitPass(config, draft, listed);
    if (!listed || optimistic.acceptsServer) return optimistic;
    return admitPass(config, draft, false);
}

/** Result of one admission pass in file order, with its server flag. */
type AdmissionPass = {
    config: SystemConfig;
    lines: ConfigSourceLines;
    warnings: ConfigLoadWarning[];
    /** Whether a server is among the accepted tasks. */
    acceptsServer: boolean;
};

/** One admission pass in file order, with "has a server" fixed to `systemHasServer`. */
function admitPass(
    config: SystemConfig,
    draft: ConfigDraft,
    systemHasServer: boolean,
): AdmissionPass {
    const accepted: TaskDefinition[] = [];
    const lines: number[] = [];
    const warnings: ConfigLoadWarning[] = [];
    config.tasks.forEach((task, taskIndex) => {
        const verdict = admitTask(
            accepted,
            task,
            config.algorithm,
            config.cpuCount,
            systemHasServer,
        );
        const line = draft.lines.tasks[taskIndex];
        if (verdict.accepted) {
            accepted.push(task);
            lines.push(line);
            return;
        }
        warnings.push({
            line,
            field: 'tarefa',
            value: null,
            valueKind: 'combined',
            origin: 'schedulability',
            taskId: task.id,
            message: `Linha ${line}, campo tarefa: ${schedulabilityRefusalMessage(task.id, verdict, config.algorithm, config.cpuCount, task.kind === 'server')}`,
        });
    });
    const acceptsServer = accepted.some((t) => t.kind === 'server');
    if (accepted.length === config.tasks.length) {
        return { config, lines: draft.lines, warnings, acceptsServer };
    }
    return {
        config: Object.freeze({ ...config, tasks: Object.freeze(accepted) }),
        lines: { header: draft.lines.header, tasks: lines },
        warnings,
        acceptsServer,
    };
}

/**
 * Adds the line and field to a core message without changing the message.
 * References to other tasks keep the core's ordinals (DEC-19). The received
 * text stays out of the prefix because every core message already names the
 * value, and showing it twice only repeats it (#93); it is still returned in
 * `value`. A combined issue has no `value`: the field's own text would point
 * at a value that may be valid.
 */
function placeOnFile(issue: ConfigIssue, draft: ConfigDraft): ConfigParseIssue {
    const { taskIndex } = issue;
    const line =
        taskIndex === undefined
            ? draft.lines.header
            : draft.lines.tasks[taskIndex];
    const texts =
        taskIndex === undefined
            ? draft.headerTexts
            : draft.taskTexts[taskIndex];
    const field = FILE_LABELS[issue.field];
    const value = issue.combined ? null : (texts[issue.field] ?? null);
    const valueKind: ConfigDiagnosticValueKind = issue.combined
        ? 'combined'
        : value === null
          ? 'missing'
          : 'received';

    return {
        line,
        field,
        value,
        valueKind,
        origin: 'core',
        message: `Linha ${line}, campo ${field}: ${issue.message}`,
    };
}
