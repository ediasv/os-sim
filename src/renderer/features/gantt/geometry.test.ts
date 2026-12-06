import { describe, expect, it } from 'vitest';
import { laneLabel } from './geometry';

describe('laneLabel', () => {
    it.each(['1', '10', '100'])('keeps the plain label of ID %s', (id) => {
        expect(laneLabel(id)).toEqual({ text: `Tarefa ${id}`, full: null });
    });

    it.each(['Ps02', 'a003', 'esp02', 'abcdef'])(
        'drops the prefix, not the ID, when %s alone fits',
        (id) => {
            expect(laneLabel(id)).toEqual({ text: id, full: `Tarefa ${id}` });
        },
    );

    it('cuts an ID that does not fit even without the prefix (DEC-48)', () => {
        const id = 'x'.repeat(32);
        const { text, full } = laneLabel(id);

        expect(text).toMatch(/^x{1,9}…$/);
        expect(full).toBe(`Tarefa ${id}`);
    });
});
