<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { ConfigIssue } from '../core/config';
import EmptyWorkspace from './components/EmptyWorkspace.vue';
import GanttPanel from './components/GanttPanel.vue';
import PreparedWorkspace from './components/PreparedWorkspace.vue';
import SimulationToolbar from './components/SimulationToolbar.vue';
import TaskPanel from './components/TaskPanel.vue';
import UiAlert from './components/UiAlert.vue';
import EditDialog from './features/editing/EditDialog.vue';
import WorkspaceLayout from './components/WorkspaceLayout.vue';
import { useWorkspace } from './composables/useWorkspace';
import ConfirmDialog from './features/configuration/ConfirmDialog.vue';
import SystemDialog from './features/configuration/SystemDialog.vue';
import TaskDialog from './features/configuration/TaskDialog.vue';
import GanttChart from './features/gantt/GanttChart.vue';
import InspectionPanel from './features/inspection/InspectionPanel.vue';
import { projectInspection } from './features/inspection/inspection';
import SystemInspector from './features/system/SystemInspector.vue';
import { projectSystem } from './features/system/system';

// Composes the workspace (#36). The simulator does not exist while the user
// prepares a configuration (FE-DEC-14): useWorkspace creates it on the first
// "Avançar tick". The panels below receive projections of the published
// snapshot and never hold simulator objects.
const {
    snapshot,
    history,
    zoomPercent,
    zoomScale,
    config,
    clock,
    taskCount,
    available,
    notices,
    dialog,
    listedTasks,
    selectedTaskId,
    editor,
    confirmation,
    handle,
    dismissNotice,
    selectTask,
    applySystem,
    saveTask,
    requestRemove,
    confirmRemove,
    confirmReplace,
    cancelDialog,
    openTaskEdit,
    closeEditor,
    submitEditor,
    confirmPending,
    cancelPending,
} = useWorkspace();

// Reasons the core gave for the form that is open; a form that closes or
// changes starts clean. The forms keep the values the user typed.
const formIssues = ref<readonly ConfigIssue[]>([]);
watch(dialog, () => (formIssues.value = []));

const replacing = computed(() =>
    dialog.value?.kind === 'replace' ? dialog.value.discards : null,
);

const removing = computed(() =>
    dialog.value?.kind === 'remove' ? dialog.value.taskId : null,
);

/** Where the task of the open form sits in the configuration (for its issues). */
const taskIndex = computed(() => {
    const current = dialog.value;
    if (current?.kind !== 'task') return 0;
    const at = config.value.tasks.findIndex(
        (task) => task.id === current.editing,
    );
    return at === -1 ? config.value.tasks.length : at;
});

const inspection = computed(() =>
    snapshot.value === null ? null : projectInspection(snapshot.value),
);
const system = computed(() =>
    snapshot.value === null ? null : projectSystem(snapshot.value),
);
</script>

<template>
    <WorkspaceLayout>
        <template #toolbar>
            <SimulationToolbar
                :clock="clock"
                :algorithm="config.algorithm"
                :quantum="config.quantum"
                :cpu-count="config.cpuCount"
                :available="available"
                @action="handle"
            />
        </template>
        <template #sidebar>
            <TaskPanel
                :available="available"
                :task-count="taskCount"
                :tasks="listedTasks"
                :selected-task-id="snapshot === null ? selectedTaskId : null"
                @action="handle"
                @select="selectTask"
            />
        </template>
        <div v-if="notices.length > 0" class="app__notices">
            <UiAlert
                v-for="(notice, index) in notices"
                :key="index"
                :tone="notice.tone"
                :title="notice.title"
                :message="notice.message"
                :dismissible="notice.tone === 'success'"
                @dismiss="dismissNotice(index)"
            />
        </div>
        <!-- Rendered only while open: a closed dialog adds controls to the page. -->
        <EditDialog
            v-if="editor !== null"
            :key="editor.title"
            :title="editor.title"
            :fields="editor.fields"
            :initial="editor.initial"
            :errors="editor.errors"
            :message="editor.message"
            :notice="editor.notice"
            :danger-label="editor.dangerLabel"
            @submit="submitEditor"
            @close="closeEditor"
            @danger="requestRemove"
        />
        <ConfirmDialog
            v-if="confirmation !== null"
            destructive
            :title="confirmation.title"
            :message="confirmation.message"
            :confirm-label="confirmation.confirmLabel"
            @confirm="confirmPending"
            @cancel="cancelPending"
        />
        <GanttPanel
            :available="available"
            :zoom-label="`${zoomPercent}%`"
            @action="handle"
        >
            <div
                v-if="
                    inspection !== null &&
                    system !== null &&
                    history !== null &&
                    snapshot !== null
                "
                class="app__started"
            >
                <GanttChart
                    :snapshot="history"
                    :cursor="snapshot.clock"
                    :scale="zoomScale"
                />
                <div class="app__details">
                    <SystemInspector :data="system" />
                    <InspectionPanel
                        :data="inspection"
                        @edit-task="openTaskEdit"
                    />
                </div>
            </div>
            <PreparedWorkspace
                v-else-if="taskCount > 0"
                :algorithm="config.algorithm"
                :quantum="config.quantum"
                :cpu-count="config.cpuCount"
                :task-count="taskCount"
            />
            <EmptyWorkspace
                v-else
                :algorithm="config.algorithm"
                :quantum="config.quantum"
                :cpu-count="config.cpuCount"
                :available="available"
                @action="handle"
            />
        </GanttPanel>
        <SystemDialog
            v-if="dialog?.kind === 'system'"
            :initial="{
                algorithm: config.algorithm,
                quantum: config.quantum,
                cpuCount: config.cpuCount,
            }"
            :issues="formIssues"
            @apply="formIssues = applySystem($event)"
            @cancel="cancelDialog"
        />
        <TaskDialog
            v-else-if="dialog?.kind === 'task'"
            :key="dialog.editing ?? 'new'"
            :initial="dialog.initial"
            :editing="dialog.editing !== null"
            :task-index="taskIndex"
            :issues="formIssues"
            @apply="formIssues = saveTask($event)"
            @remove="requestRemove"
            @cancel="cancelDialog"
        />
        <ConfirmDialog
            v-else-if="removing !== null"
            :title="`Remover Tarefa ${removing}?`"
            message="A tarefa sai da configuração e a simulação ainda não começou, então nenhum histórico é afetado. Para tê-la de volta, adicione-a de novo."
            confirm-label="Remover"
            destructive
            @confirm="confirmRemove"
            @cancel="cancelDialog"
        />
        <ConfirmDialog
            v-else-if="replacing === 'session'"
            title="Substituir a simulação?"
            message="A simulação em andamento e todo o seu histórico serão descartados. A configuração do arquivo fica pronta para iniciar com “Avançar tick”."
            confirm-label="Substituir"
            destructive
            @confirm="confirmReplace"
            @cancel="cancelDialog"
        />
        <ConfirmDialog
            v-else-if="replacing === 'draft'"
            title="Substituir a configuração?"
            message="O sistema e as tarefas em preparação serão substituídos pelos do arquivo."
            confirm-label="Substituir"
            destructive
            @confirm="confirmReplace"
            @cancel="cancelDialog"
        />
    </WorkspaceLayout>
</template>

<style scoped>
.app__notices {
    display: grid;
    gap: var(--spacing-xs);
}

/* One problem per line (several diagnostics share one alert). */
.app__notices :deep(.ui-alert__message) {
    white-space: pre-line;
}

.app__started {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: var(--spacing-lg);
    min-width: 0;
    overflow: auto;
}

/* The chart keeps its natural height; the details follow below it. */
.app__started > :first-child {
    flex: none;
}

.app__details {
    display: grid;
    flex: none;
    grid-template-columns: repeat(auto-fit, minmax(min(420px, 100%), 1fr));
    align-content: start;
    align-items: start;
    gap: var(--spacing-lg);
    min-width: 0;
}
</style>
