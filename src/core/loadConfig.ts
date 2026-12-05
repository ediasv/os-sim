/**
 * Loads configuration text: syntax by the parser, then semantics by the core
 * validator (DEC-19). The semantic rules stay in `validateConfig`; this module
 * places its problems on the file. It no longer changes any task: period 0
 * stays 0 and the task is aperiodic (DEC-53, revokes DEC-29).
 */
import { FILE_LABELS, validateConfig, type ConfigIssue } from './config';
import type { SystemConfig, TaskId } from './domain';
import {
    analyzeConfig,
    type ConfigDiagnosticValueKind,
    type ConfigDraft,
    type ConfigParseIssue,
    type ConfigSourceLines,
} from './parser';

/** A task the loader changed; it never blocks loading. None exists today. */
export type ConfigLoadWarning = ConfigParseIssue & { readonly taskId: TaskId };

export type ConfigLoadResult =
    | {
          readonly ok: true;
          /** Validated copy, as `validateConfig` returns it. */
          readonly config: SystemConfig;
          readonly lines: ConfigSourceLines;
          /** Always empty for now: the loader changes nothing. */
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
 * type.
 */
export function loadConfig(text: string): ConfigLoadResult {
    const analysis = analyzeConfig(text);
    if (!analysis.ok) return { ...analysis, warnings: [] };

    const { draft } = analysis;
    const validation = validateConfig(draft.config);
    if (validation.ok) {
        return {
            ok: true,
            config: validation.config,
            lines: draft.lines,
            warnings: [],
        };
    }
    return {
        ok: false,
        issues: validation.issues.map((issue) => placeOnFile(issue, draft)),
        warnings: [],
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
