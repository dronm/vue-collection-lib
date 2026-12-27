import { computed, ref, shallowRef, watch, type ComputedRef } from "vue";
import type { GridColumn } from "../components/crudGrid/types";
import { readVisibility, resolveColumns, writeVisibility, type Visibility } from "../components/crudGrid/columnVisibility";

export const useGridColumnVisibility = <T extends object>(
	props: { columns: GridColumn<T>[]; configurableColumns?: boolean; stateKey?: string },
	editing: ComputedRef<boolean>,
) => {
	const dialogOpen = ref(false);
	const overrides = shallowRef<Visibility>({});
	watch(() => [props.stateKey, props.configurableColumns] as const, () => {
		dialogOpen.value = false;
		overrides.value = props.configurableColumns ? readVisibility(props.stateKey) : {};
	}, { immediate: true });
	const visibleColumns = computed(() => resolveColumns(props.columns, overrides.value));
	const openColumnSettings = (): void => {
		if (props.configurableColumns && !editing.value) {
			dialogOpen.value = true;
		}
	};
	const applyVisibility = (fields?: string[]): void => {
		if (!props.configurableColumns || editing.value) {
			return;
		}
		const selected = new Set(fields);
		overrides.value = fields ? Object.fromEntries(props.columns
			.filter((column) => column.hideable !== false && selected.has(column.field) !== !column.hidden)
			.map((column) => [column.field, selected.has(column.field)])) : {};
		writeVisibility(props.stateKey, overrides.value);
		dialogOpen.value = false;
	};
	return { visibleColumns, dialogOpen, openColumnSettings, applyVisibility };
};
