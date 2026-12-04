<script setup lang="ts">
import UiButton from '../../components/UiButton.vue';
import { computed } from 'vue';
import { describeDeadline, describePeriod } from '../../snapshotQueries';
import {
    describeTaskChoice,
    inspectionTaskStatusLabels,
    taskTypeLabel,
    type InspectionTask,
} from './inspection';

const props = defineProps<{
    task: InspectionTask | null;
    inspectedTick: number;
}>();

// Only reports the intent; the owner opens the form and sends the edit (#37).
const emit = defineEmits<{ edit: [] }>();

function statusLabel(status: InspectionTask['status']): string {
    return inspectionTaskStatusLabels[status];
}

const ticks = (text: string): string =>
    /^\d+$/.test(text) ? `${text} ticks` : text;

// Budget lines of a server: what the state holds, with "—" where the type has
// no such thing (a BS has no capacity or period; an SS replenishes by its rule).
const serverRows = computed(() => {
    const server = props.task?.server ?? null;
    if (server === null) return [];
    const none = '—';
    const sporadic = server.sporadic;
    const rows = [
        {
            label: 'Capacidade',
            value:
                server.capacity === null
                    ? 'sem limite próprio (usa a CPU livre)'
                    : `${server.capacity} de ${server.maxCapacity} ticks`,
        },
        {
            label: 'Início do período',
            value:
                server.periodStart === null
                    ? server.capacity === null
                        ? none
                        : 'aguardando o primeiro período'
                    : `tick ${server.periodStart}`,
        },
        {
            label: 'Próxima reposição',
            value:
                server.nextReplenishment === null
                    ? none
                    : `tick ${server.nextReplenishment}`,
        },
    ];
    if (sporadic === null) return rows;
    // Sporadic Server: capacity comes back by what each active interval spent.
    return [
        ...rows,
        {
            label: 'Intervalo ativo',
            value:
                sporadic.activeSince === null
                    ? 'inativo'
                    : `desde o tick ${sporadic.activeSince}, consumiu ${sporadic.activeConsumed} ${sporadic.activeConsumed === 1 ? 'tick' : 'ticks'}`,
        },
        {
            label: 'Reposições pendentes',
            value:
                sporadic.replenishments.length === 0
                    ? 'nenhuma'
                    : sporadic.replenishments
                          .map(
                              ({ time, amount }) =>
                                  `${amount} ${amount === 1 ? 'tick' : 'ticks'} no tick ${time}`,
                          )
                          .join('; '),
        },
    ];
});
</script>

<template>
    <section class="inspection-section" aria-live="polite">
        <h2>Detalhes da tarefa</h2>
        <p v-if="task === null" class="empty-state">
            Nenhuma tarefa selecionada.
        </p>
        <dl v-else class="task-details">
            <div>
                <dt>ID</dt>
                <dd>{{ task.definition.id }}</dd>
            </div>
            <div>
                <dt>Tipo</dt>
                <dd>{{ taskTypeLabel(task.definition) }}</dd>
            </div>
            <div>
                <dt>Estado</dt>
                <dd>{{ statusLabel(task.status) }}</dd>
            </div>
            <div>
                <dt>Estado escolhido</dt>
                <dd>{{ describeTaskChoice(task) }}</dd>
            </div>
            <div>
                <dt>Próxima ativação</dt>
                <dd>
                    {{
                        task.nextActivation === null
                            ? 'Nenhuma restante'
                            : `tick ${task.nextActivation}`
                    }}
                </dd>
            </div>
            <div>
                <dt>Ingresso</dt>
                <dd>{{ task.definition.arrival }}</dd>
            </div>
            <div>
                <dt>Duração</dt>
                <dd>{{ task.definition.duration }} ticks</dd>
            </div>
            <div>
                <dt>Período</dt>
                <dd>{{ ticks(describePeriod(task.definition)) }}</dd>
            </div>
            <div>
                <dt>Prazo</dt>
                <dd>{{ ticks(describeDeadline(task.definition)) }}</dd>
            </div>
            <div v-for="row in serverRows" :key="row.label">
                <dt>{{ row.label }}</dt>
                <dd>{{ row.value }}</dd>
            </div>
            <div>
                <dt>Tick inspecionado</dt>
                <dd>{{ inspectedTick }}</dd>
            </div>
        </dl>
        <UiButton
            v-if="task !== null"
            class="task-details__edit"
            variant="secondary"
            @click="emit('edit')"
        >
            Editar tarefa
        </UiButton>
    </section>
</template>

<style scoped>
.inspection-section {
    min-width: 0;
}

h2 {
    margin: 0 0 var(--spacing-sm);
    font: var(--font-heading-md);
}

.task-details {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--spacing-sm);
    margin: 0;
}

.task-details div {
    min-width: 0;
}

dt {
    color: var(--color-text-secondary);
    font: var(--font-label-sm);
}

dd {
    margin: var(--spacing-2xs) 0 0;
    color: var(--color-text-primary);
}

.task-details__edit {
    margin-top: var(--spacing-sm);
}

.empty-state {
    margin: 0;
    color: var(--color-text-secondary);
}
</style>
