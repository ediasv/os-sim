import { describe, expect, it } from 'vitest';
import { activateDueJobs } from './activation';
import { DEFAULT_CONFIG, type TaskDefinition } from './domain';
import { deepCopy } from './helpers/deepCopy';
import { createInitialState, restoreState, takeSnapshot } from './snapshot';
import { withDerivedShape } from './taskKind';

const definition: TaskDefinition = withDerivedShape({
    id: '1',
    color: 'F0E0D0',
    arrival: 0,
    duration: 3,
    period: 2,
    deadline: 4,
    rawEvents: '',
});

function stateFor(task: TaskDefinition) {
    return createInitialState({ ...DEFAULT_CONFIG, tasks: [task] });
}

describe('activateDueJobs', () => {
    it('stores the duration of the definition on each job', () => {
        const state = stateFor(definition);

        activateDueJobs(state);

        expect(state.tasks[0].jobs[0].duration).toBe(3);
    });

    it('advances nextActivation by the period and ends at null after ten jobs', () => {
        const state = stateFor(definition);

        state.clock = 2;
        activateDueJobs(state);
        expect(state.tasks[0].jobs).toHaveLength(2);
        expect(state.tasks[0].nextActivation).toBe(4);

        state.clock = 18;
        activateDueJobs(state);
        expect(state.tasks[0].jobs).toHaveLength(10);
        expect(state.tasks[0].nextActivation).toBeNull();
    });

    it('does not activate a concluded task', () => {
        const state = stateFor(definition);
        state.tasks[0].status = 'concluded';
        state.clock = 10;

        activateDueJobs(state);

        expect(state.tasks[0].jobs).toHaveLength(0);
    });
});

describe('activation by task type (DEC-53)', () => {
    const base = {
        id: 'x',
        color: '000000',
        arrival: 4,
        duration: 1,
        rawEvents: '',
    };

    it('activates a sporadic task at arrival plus each listed instant', () => {
        const state = stateFor(
            withDerivedShape({
                ...base,
                period: -3,
                deadline: 2,
                rawEvents: '1,5,9',
            }),
        );
        expect(state.tasks[0].nextActivation).toBe(5);

        for (const clock of [5, 9, 13]) {
            state.clock = clock;
            activateDueJobs(state);
        }

        expect(state.tasks[0].jobs.map((job) => job.activation)).toEqual([
            5, 9, 13,
        ]);
        expect(state.tasks[0].jobs.map((job) => job.absoluteDeadline)).toEqual([
            7, 11, 15,
        ]);
        expect(state.tasks[0].nextActivation).toBeNull();
    });

    it('activates a sporadic task at the arrival itself when the first instant is 0', () => {
        const state = stateFor(
            withDerivedShape({
                ...base,
                period: -3,
                deadline: 2,
                rawEvents: '0,3',
            }),
        );
        state.clock = 4;
        activateDueJobs(state);
        expect(state.tasks[0].jobs).toHaveLength(1);
        expect(state.tasks[0].nextActivation).toBe(7);
    });

    it('never activates a server and gives it no next activation', () => {
        const state = stateFor(
            withDerivedShape({ ...base, id: 'PS1', period: 5, deadline: 5 }),
        );
        expect(state.tasks[0].nextActivation).toBeNull();
        state.clock = 100;
        activateDueJobs(state);
        expect(state.tasks[0].jobs).toEqual([]);
    });

    it('gives a job of an aperiodic task with deadline 0 an infinite deadline', () => {
        const state = stateFor(
            withDerivedShape({ ...base, period: 0, deadline: 0 }),
        );
        state.clock = 4;
        activateDueJobs(state);
        expect(state.tasks[0].jobs[0].absoluteDeadline).toBe(
            Number.POSITIVE_INFINITY,
        );
    });

    it('keeps Infinity through the snapshot copy and freeze', () => {
        const state = stateFor(
            withDerivedShape({ ...base, period: 0, deadline: 0 }),
        );
        state.clock = 4;
        activateDueJobs(state);
        const snapshot = takeSnapshot(state);
        expect(snapshot.tasks[0].jobs[0].absoluteDeadline).toBe(
            Number.POSITIVE_INFINITY,
        );
        expect(restoreState(snapshot).tasks[0].jobs[0].absoluteDeadline).toBe(
            Number.POSITIVE_INFINITY,
        );
        expect(deepCopy(state).tasks[0].jobs[0].absoluteDeadline).toBe(
            Number.POSITIVE_INFINITY,
        );
    });
});
