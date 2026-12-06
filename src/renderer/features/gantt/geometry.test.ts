import { describe, expect, it } from 'vitest';
import { laneLabel } from './geometry';

describe('laneLabel', () => {
    it.each(['1', '100', 'Ps02', 'a003', 'esp02', 'abcdef'])(
        'shows the bare ID %s, with no prefix and no tooltip',
        (id) => {
            expect(laneLabel(id)).toEqual({ text: id, full: null });
        },
    );

    it('cuts an ID that does not fit even without the prefix (DEC-48)', () => {
        const id = 'x'.repeat(32);
        const { text, full } = laneLabel(id);

        expect(text).toMatch(/^x{1,9}…$/);
        expect(full).toBe(`Tarefa ${id}`);
    });
});
