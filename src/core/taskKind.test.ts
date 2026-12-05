import { describe, expect, it } from 'vitest';
import { deriveTaskShape, serverKindOf, withDerivedShape } from './taskKind';

const line = (id: string, period: number, rawEvents = '') => ({
    id,
    color: '000000',
    arrival: 0,
    duration: 1,
    period,
    deadline: 5,
    rawEvents,
});

describe('serverKindOf', () => {
    it.each([
        ['BS1', 'BS'],
        ['ps02', 'PS'],
        ['sS1', 'SS'],
        ['Ds10', 'DS'],
        [' SS3 ', 'SS'],
    ])('recognizes %s as a %s server, ignoring case', (id, kind) => {
        expect(serverKindOf(id)).toBe(kind);
    });

    it.each(['PS', 'PSa', 'PS1x', 'xPS1', 'PS-1', 'ES1', '15', ''])(
        'does not recognize %j as a server',
        (id) => {
            expect(serverKindOf(id)).toBeNull();
        },
    );

    it('is null for an id that is not text', () => {
        expect(serverKindOf(5 as unknown as string)).toBeNull();
    });
});

describe('deriveTaskShape', () => {
    it('is a server when the id says so, whatever the period', () => {
        expect(deriveTaskShape(line('PS1', 10))).toEqual({
            kind: 'server',
            serverKind: 'PS',
            events: [],
        });
        expect(deriveTaskShape(line('BS1', 0)).kind).toBe('server');
    });

    it('is periodic for a positive period and a plain id', () => {
        expect(deriveTaskShape(line('PSa', 10))).toEqual({
            kind: 'periodic',
            serverKind: null,
            events: [],
        });
    });

    it('is aperiodic for period 0', () => {
        expect(deriveTaskShape(line('1', 0)).kind).toBe('aperiodic');
    });

    it('is sporadic for a negative period', () => {
        expect(deriveTaskShape(line('esp', -3))).toEqual({
            kind: 'sporadic',
            serverKind: null,
            events: [],
        });
    });

    it('does not call a non-integer or non-numeric period sporadic', () => {
        expect(deriveTaskShape(line('x', -2.5)).kind).toBe('aperiodic');
        expect(deriveTaskShape(line('x', Number.NaN)).kind).toBe('aperiodic');
    });

    it.each([2.5, Number.POSITIVE_INFINITY, 1e300, Number.NaN, -0])(
        'is aperiodic, not periodic, for the non-integer or zero period %s',
        (period) => {
            expect(deriveTaskShape(line('x', period)).kind).toBe('aperiodic');
        },
    );
});

describe('withDerivedShape', () => {
    it('keeps the line and adds the derived part', () => {
        expect(withDerivedShape(line('ds1', 6))).toEqual({
            ...line('ds1', 6),
            kind: 'server',
            serverKind: 'DS',
            events: [],
        });
    });
});
