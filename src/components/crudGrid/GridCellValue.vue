<script setup lang="ts" generic="TModel extends object">
import { useI18n } from "vue-i18n";

import ReferenceKeyLabel from "../reference/ReferenceKeyLabel.vue";
import { formatGridValue } from "./gridUtils";
import type { GridColumn } from "./types";

defineProps<{
	row: TModel;
	column: GridColumn<TModel>;
}>();

const { t } = useI18n();
</script>

<template>
	<ReferenceKeyLabel
		v-if="column.dataType === 'reference' && column.reference"
		:modelValue="row[column.field]"
		:projectedValue="column.referenceField ? row[column.referenceField] : undefined"
		:reference="column.reference"
	/>
	<template v-else>{{ formatGridValue(row, column, t) }}</template>
</template>
