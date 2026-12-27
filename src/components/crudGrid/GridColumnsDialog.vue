<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import Dialog from "primevue/dialog";
import Button from "primevue/button";
import InputText from "primevue/inputtext";
import Checkbox from "primevue/checkbox";
import { resolveColumns } from "./columnVisibility";

const props = defineProps<{
	columns: { field: string; header?: string; headerKey: string; hidden?: boolean; hideable?: boolean }[];
	selected: string[];
}>();
const visible = defineModel<boolean>("visible", { required: true });
const emit = defineEmits<{ apply: [fields: string[]] }>();
const { t } = useI18n();
const query = ref("");
const draft = ref<string[]>([]);
watch(visible, (open) => {
	if (open) {
		query.value = "";
		draft.value = [...props.selected];
	}
}, { immediate: true });
const filtered = computed(() => props.columns.map((column) => ({
	...column, label: column.header ?? t(column.headerKey),
})).filter(({ label }) => label.toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase())));
const showAll = (): void => {
	draft.value = props.columns.filter((c) => !c.hidden || c.hideable !== false).map((c) => c.field);
};
const reset = (): void => {
	draft.value = resolveColumns(props.columns, {}).map((c) => c.field);
};
</script>

<template>
	<Dialog v-model:visible="visible" modal :header="t('Grid.commands.configureColumns')" style="width: min(30rem, 94vw)">
		<InputText v-model="query" :placeholder="t('Grid.visibility.search')" :aria-label="t('Grid.visibility.search')" fluid />
		<div class="column-list">
			<label v-for="column in filtered" :key="column.field">
				<Checkbox v-model="draft" :value="column.field" :disabled="column.hideable === false" />
				{{ column.label }}
				<i v-if="column.hideable === false" class="pi pi-lock" aria-hidden="true" />
			</label>
		</div>
		<Button text :label="t('Grid.visibility.all')" @click="showAll" />
		<Button text :label="t('Grid.visibility.defaults')" @click="reset" />
		<div aria-live="polite">{{ t('Grid.visibility.count', { n: draft.length, total: columns.length }) }}</div>
		<template #footer>
			<Button severity="secondary" :label="t('Grid.visibility.cancel')" @click="visible = false" />
			<Button :disabled="!draft.length" :label="t('Grid.visibility.apply')" @click="emit('apply', draft)" />
		</template>
	</Dialog>
</template>

<style scoped>
.column-list {
	max-height: 45vh;
	overflow: auto;
	margin-block: 0.75rem;
}
label {
	display: flex;
	align-items: center;
	gap: 0.75rem;
	padding: 0.5rem;
	cursor: pointer;
}
</style>
