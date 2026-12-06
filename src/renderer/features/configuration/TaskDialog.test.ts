// @vitest-environment jsdom

import { enableAutoUnmount, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConfigIssue } from '../../../core/config';
import TaskDialog from './TaskDialog.vue';

enableAutoUnmount(afterEach);

const initial = {
    id: '2',
    color: 'F28C59',
    arrival: 0,
    duration: 4,
    period: 15,
    deadline: 12,
};
const base = { initial, editing: false, taskIndex: 1 };

function field(wrapper: ReturnType<typeof mount>, label: string) {
    const label_ = wrapper.findAll('label').find((l) => l.text() === label)!;
    return wrapper.get<HTMLInputElement>(`#${label_.attributes('for')}`);
}

const button = (wrapper: ReturnType<typeof mount>, text: string) =>
    wrapper.findAll('button').find((b) => b.text() === text);

describe('TaskDialog', () => {
    it('adds: titled as new, with the suggested id editable and the default period', () => {
        const wrapper = mount(TaskDialog, { props: base });

        expect(wrapper.get('[role="dialog"]').text()).toContain(
            'Adicionar tarefa',
        );
        expect(field(wrapper, 'ID').element.value).toBe('2');
        expect(field(wrapper, 'ID').element.disabled).toBe(false);
        expect(field(wrapper, 'Período').element.value).toBe('15');
        expect(button(wrapper, 'Remover tarefa')).toBeUndefined();
    });

    it('edits: titled with the task and offering removal', async () => {
        const wrapper = mount(TaskDialog, {
            props: { ...base, editing: true },
        });

        expect(wrapper.get('[role="dialog"]').text()).toContain(
            'Editar Tarefa 2',
        );
        expect(field(wrapper, 'ID').element.disabled).toBe(true);
        await button(wrapper, 'Remover tarefa')!.trigger('click');
        expect(wrapper.emitted('remove')).toHaveLength(1);
    });

    it('applies the typed values, trimming the color and reading numbers', async () => {
        const wrapper = mount(TaskDialog, { props: base });

        await field(wrapper, 'Cor').setValue(' 112233 ');
        await field(wrapper, 'Ingresso').setValue('2');
        await field(wrapper, 'Duração').setValue('3');
        await field(wrapper, 'Período').setValue('20');
        await field(wrapper, 'Prazo relativo').setValue('9');
        await button(wrapper, 'Aplicar')!.trigger('click');

        expect(wrapper.emitted('apply')).toEqual([
            [
                {
                    id: '2',
                    color: '112233',
                    arrival: 2,
                    duration: 3,
                    period: 20,
                    deadline: 9,
                    rawEvents: '',
                },
            ],
        ]);
    });

    it('sends the typed id, trimmed, when adding, and keeps the id when editing', async () => {
        const adding = mount(TaskDialog, { props: base });
        await field(adding, 'ID').setValue(' PS1 ');
        await button(adding, 'Aplicar')!.trigger('click');
        expect(adding.emitted('apply')![0][0]).toMatchObject({ id: 'PS1' });

        const editing = mount(TaskDialog, {
            props: { ...base, editing: true },
        });
        await button(editing, 'Aplicar')!.trigger('click');
        expect(editing.emitted('apply')![0][0]).toMatchObject({ id: '2' });
    });

    it('shows the reason about the id at the id field', () => {
        const wrapper = mount(TaskDialog, {
            props: {
                ...base,
                issues: [
                    {
                        field: 'id',
                        taskIndex: 1,
                        message: 'O id 2 já está em uso.',
                    },
                ],
            },
        });

        expect(field(wrapper, 'ID').attributes('aria-invalid')).toBe('true');
        expect(wrapper.text()).toContain('O id 2 já está em uso.');
    });

    it('shows the list of instants only while the period is negative and sends it then', async () => {
        const wrapper = mount(TaskDialog, { props: base });
        expect(wrapper.text()).not.toContain('Instantes de chegada');

        await field(wrapper, 'Período').setValue('-4');
        await field(wrapper, 'Prazo relativo').setValue('0');
        await field(wrapper, 'Instantes de chegada').setValue(' 0, 5 ');
        await button(wrapper, 'Aplicar')!.trigger('click');

        const [[values]] = wrapper.emitted('apply') as [
            [{ period: number; deadline: number; rawEvents: string }],
        ];
        expect(values).toMatchObject({
            period: -4,
            deadline: 0,
            rawEvents: '0, 5',
        });

        await field(wrapper, 'Período').setValue('0');
        expect(wrapper.text()).not.toContain('Instantes de chegada');
        await button(wrapper, 'Aplicar')!.trigger('click');
        expect(wrapper.emitted('apply')![1][0]).toMatchObject({
            period: 0,
            rawEvents: '',
        });
    });

    it('shows the reason of the list of instants at its field', () => {
        const issues: ConfigIssue[] = [
            { field: 'events', taskIndex: 1, message: 'A lista é inválida.' },
        ];
        const wrapper = mount(TaskDialog, {
            props: {
                ...base,
                initial: { ...initial, period: -4, rawEvents: '0,1' },
                issues,
            },
        });
        expect(
            field(wrapper, 'Instantes de chegada').attributes('aria-invalid'),
        ).toBe('true');
        expect(field(wrapper, 'Instantes de chegada').element.value).toBe(
            '0,1',
        );
    });

    it('explains no deadline and the period types', () => {
        const wrapper = mount(TaskDialog, { props: base });
        expect(wrapper.text()).toContain('sem prazo');
        expect(wrapper.text()).toContain('aperiódica');
        expect(wrapper.text()).toContain('esporádica');
    });

    it('does not decide validity: zero and blank go to the owner as typed', async () => {
        const wrapper = mount(TaskDialog, { props: base });

        await field(wrapper, 'Período').setValue('0');
        await field(wrapper, 'Duração').setValue('');
        await button(wrapper, 'Aplicar')!.trigger('click');

        const [[values]] = wrapper.emitted('apply') as [
            [{ period: number; duration: number }],
        ];
        expect(values.period).toBe(0);
        expect(values.duration).toBeNaN();
    });

    it('shows the reasons of this task at their fields and the others apart', () => {
        const issues: ConfigIssue[] = [
            {
                field: 'period',
                taskIndex: 1,
                message: 'Período deve ser maior que zero.',
            },
            {
                field: 'color',
                taskIndex: 0,
                message: 'Cor repetida na 1ª tarefa.',
            },
            { field: 'quantum', message: 'Quantum inválido.' },
        ];
        const wrapper = mount(TaskDialog, { props: { ...base, issues } });

        expect(field(wrapper, 'Período').attributes('aria-invalid')).toBe(
            'true',
        );
        expect(
            field(wrapper, 'Cor').attributes('aria-invalid'),
        ).toBeUndefined();
        expect(wrapper.text()).toContain('Período deve ser maior que zero.');
        const alerts = wrapper.findAll('[role="alert"]').map((a) => a.text());
        expect(alerts).toEqual([
            expect.stringContaining('Cor repetida na 1ª tarefa.'),
            expect.stringContaining('Quantum inválido.'),
        ]);
        expect(field(wrapper, 'Período').element.value).toBe('15');
    });

    it('shows the chosen color as a swatch only when it is a valid color', async () => {
        const wrapper = mount(TaskDialog, { props: base });
        expect(wrapper.find('.task-dialog__swatch').exists()).toBe(true);

        await field(wrapper, 'Cor').setValue('zzz');

        expect(wrapper.find('.task-dialog__swatch').exists()).toBe(false);
    });

    it('cancels with the button, the close button and Escape, applying nothing', async () => {
        const wrapper = mount(TaskDialog, { props: base });

        await button(wrapper, 'Cancelar')!.trigger('click');
        await wrapper.get('button[aria-label="Fechar"]').trigger('click');
        await wrapper
            .get('[role="dialog"]')
            .trigger('keydown', { key: 'Escape' });

        expect(wrapper.emitted('cancel')).toHaveLength(3);
        expect(wrapper.emitted('apply')).toBeUndefined();
    });
});
