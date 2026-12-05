import { describe, expect, it } from 'vitest';
import {
    deriveTaskShape,
    parseSporadicEvents,
    serverKindOf,
    withDerivedShape,
} from './taskKind';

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

describe('parseSporadicEvents', () => {
    it('reads integers relative to the arrival', () => {
        expect(parseSporadicEvents('0,11,21,47', -10)).toEqual({
            ok: true,
            events: [0, 11, 21, 47],
        });
        expect(parseSporadicEvents(' 7 , 10 ,13', -3)).toEqual({
            ok: true,
            events: [7, 10, 13],
        });
    });

    it('accepts a gap exactly equal to the minimum interval', () => {
        expect(parseSporadicEvents('0,3,6', -3).ok).toBe(true);
    });

    it.each([
        ['', /vazia/],
        ['  ', /vazia/],
        ['1,,3', /"" não é um inteiro/],
        ['1,x', /"x" não é um inteiro/],
        ['1.5', /"1.5" não é um inteiro/],
        ['-2,5', /-2 é negativo/],
        ['5,5', /estritamente crescentes; 5 vem depois de 5/],
        ['9,4', /estritamente crescentes; 4 vem depois de 9/],
        ['0,2', /distam 2, menos que o intervalo mínimo 3/],
        ['0,99999999999999999999', /não é um inteiro/],
    ])('refuses %j', (raw, reason) => {
        const result = parseSporadicEvents(raw, -3);
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.reason).toMatch(reason);
    });

    it('accepts 100 instants and refuses 101', () => {
        const list = (n: number) =>
            Array.from({ length: n }, (_, i) => i * 3).join(',');
        expect(parseSporadicEvents(list(100), -3).ok).toBe(true);
        const result = parseSporadicEvents(list(101), -3);
        expect(result).toMatchObject({ ok: false });
        if (!result.ok) expect(result.reason).toMatch(/101 instantes.*100/);
    });
});
