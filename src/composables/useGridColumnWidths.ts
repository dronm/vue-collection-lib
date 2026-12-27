import { computed, nextTick, normalizeStyle, onMounted, ref, shallowRef, watch, type ComputedRef, type CSSProperties, type Ref, type StyleValue } from "vue";
import type { DataTableColumnResizeEndEvent } from "primevue/datatable";

import type { GridColumn, GridColumnResizeMode } from "../components/crudGrid/types";
import {
	clearGridColumnWidths,
	readGridColumnWidths,
	writeGridColumnWidths,
	type GridColumnWidths,
} from "../components/crudGrid/columnWidths";

interface GridColumnWidthOptions<TModel extends object> {
	root: Ref<HTMLElement | null>;
	columns: ComputedRef<GridColumn<TModel>[]>;
	enabled: ComputedRef<boolean>;
	mode: ComputedRef<GridColumnResizeMode>;
	stateKey: ComputedRef<string | undefined>;
	inlineEditing: ComputedRef<boolean>;
	serviceWidths: ComputedRef<string[]>;
}

/** Native dragging with field-keyed preferences, independent from navigation state. */
export const useGridColumnWidths = <TModel extends object>(options: GridColumnWidthOptions<TModel>) => {
	const widths = shallowRef<GridColumnWidths>(options.enabled.value ? readGridColumnWidths(options.stateKey.value) : {});
	const measuredDefaults = shallowRef<GridColumnWidths>({});
	const tableRevision = ref(0);
	let pendingRemount = false;
	let pendingReload = false;
	let remountGeneration = 0;
	let resizeStartWidths: GridColumnWidths | undefined;

	const configuredStyle = (column: GridColumn<TModel>): StyleValue | undefined => {
		return column.style ?? (column.width ? { width: column.width } : undefined);
	};

	const defaultWidth = (column: GridColumn<TModel>): string | undefined => {
		const style = normalizeStyle([configuredStyle(column)]);
		const configured = typeof style === "object" ? style?.width : undefined;
		if (typeof configured === "string" && configured.trim() !== "" && !/^(auto|inherit|initial|unset|revert|revert-layer|min-content|max-content|fit-content|stretch)$/i.test(configured.trim())) {
			return configured.replace(/\s*!important\s*$/i, "");
		}
		return Object.hasOwn(measuredDefaults.value, column.field)
			? `${measuredDefaults.value[column.field]}px`
			: undefined;
	};

	const tableStyle = computed<CSSProperties>(() => {
		const columns = options.columns.value;
		if (!options.enabled.value || !columns.some((column) => Object.hasOwn(widths.value, column.field))) {
			return { minWidth: "60rem" };
		}
		// Recompute the full table width instead of persisting a positional total.
		// Include new columns' configured/measured defaults so the fixed table
		// layout does not redistribute or compress previously saved widths.
		const terms = columns.map((column) => Object.hasOwn(widths.value, column.field)
			? `${widths.value[column.field]}px`
			: defaultWidth(column));
		if (terms.some((width) => width === undefined)) {
			return { minWidth: "60rem" };
		}
		terms.push(...options.serviceWidths.value);
		const width = terms.length === 1 ? terms[0] : `calc(${terms.join(" + ")})`;
		return { width, minWidth: width };
	});

	const columnStyle = (column: GridColumn<TModel>): StyleValue | undefined => {
		const configured = configuredStyle(column);
		if (!options.enabled.value || !Object.hasOwn(widths.value, column.field)) {
			return configured;
		}
		const width = `${widths.value[column.field]}px`;
		return [configured, { width, maxWidth: width }];
	};

	const measureMissingDefaults = (): void => {
		if (!options.enabled.value) {
			return;
		}
		const measured: GridColumnWidths = {};
		const headers = options.root.value?.querySelector<HTMLTableElement>("table")?.tHead?.querySelectorAll<HTMLElement>("[data-vcl-column-field]");
		for (const header of headers ?? []) {
			const field = header.getAttribute("data-vcl-column-field");
			const width = header.getBoundingClientRect().width;
			if (field && !Object.hasOwn(widths.value, field) && Number.isFinite(width) && width > 0) {
				Object.defineProperty(measured, field, { value: width, enumerable: true });
			}
		}
		measuredDefaults.value = measured;
	};

	onMounted(async () => {
		await nextTick();
		measureMissingDefaults();
	});

	const getViewport = (): HTMLElement | null => {
		const root = options.root.value;
		return root?.querySelector<HTMLElement>("[data-pc-name='virtualscroller'], .p-virtualscroller")
			?? root?.querySelector<HTMLElement>("[data-pc-section='tablecontainer'], .p-datatable-table-container")
			?? null;
	};

	const remountTable = async (): Promise<void> => {
		const root = options.root.value;
		const viewport = getViewport();
		const position = viewport ? { top: viewport.scrollTop, left: viewport.scrollLeft } : null;
		const hadFocus = root?.contains(document.activeElement) ?? false;
		const generation = ++remountGeneration;
		// PrimeVue removes its native positional resize CSS when unmounted.
		// Recreating only the table keeps the collection's data and session state.
		tableRevision.value += 1;
		await nextTick();
		if (generation !== remountGeneration || !options.root.value) {
			return;
		}
		measureMissingDefaults();
		await nextTick();
		if (generation !== remountGeneration || !options.root.value) {
			return;
		}
		const replacement = getViewport();
		if (replacement && position) {
			replacement.scrollTop = position.top;
			replacement.scrollLeft = position.left;
		}
		if (hadFocus) {
			options.root.value.focus({ preventScroll: true });
		}
	};

	const measureHeaderWidths = (table: HTMLTableElement | null | undefined): GridColumnWidths => {
		const headers = table?.tHead?.querySelectorAll<HTMLElement>("[data-vcl-column-field]");
		const fields = new Set(options.columns.value.map((column) => column.field));
		const next: GridColumnWidths = {};
		for (const header of headers ?? []) {
			const field = header.getAttribute("data-vcl-column-field");
			const width = header.getBoundingClientRect().width;
			if (field && fields.has(field as keyof TModel & string) && Number.isFinite(width) && width > 0 && width <= 100_000) {
				Object.defineProperty(next, field, { value: Math.round(width * 100) / 100, enumerable: true, configurable: true, writable: true });
			}
		}
		return next;
	};

	const resizeStarted = (event: MouseEvent): void => {
		const target = event.currentTarget;
		if (target instanceof HTMLElement) {
			resizeStartWidths = measureHeaderWidths(target.closest("table"));
		}
	};

	const resizeEnded = (event: DataTableColumnResizeEndEvent, hasRowSpans = false): void => {
		if (!options.enabled.value || !options.root.value?.contains(event.element) || !event.element.hasAttribute("data-vcl-column-field")) {
			return;
		}
		const startWidths = resizeStartWidths;
		resizeStartWidths = undefined;
		let next = measureHeaderWidths(event.element.closest("table"));
		if (hasRowSpans && startWidths) {
			// PrimeVue applies positional body widths before emitting the resize
			// event. Continuation rows omit spanned cells, skewing those measurements.
			next = { ...startWidths };
			const field = event.element.getAttribute("data-vcl-column-field") ?? "";
			const followingField = event.element.nextElementSibling?.getAttribute("data-vcl-column-field") ?? "";
			const resized = (startWidths[field] ?? 0) + event.delta;
			const following = (startWidths[followingField] ?? 0) - event.delta;
			const fit = options.mode.value === "fit";
			if (Object.hasOwn(startWidths, field) && resized > 15 && (!fit || (Object.hasOwn(startWidths, followingField) && following > 15))) {
				next[field] = resized;
				if (fit) {
					next[followingField] = following;
				}
			}
		}
		if (Object.keys(next).length > 0) {
			next = { ...widths.value, ...next };
			widths.value = next;
			writeGridColumnWidths(options.stateKey.value, next);
		}
		if (hasRowSpans) {
			void remountTable();
		}
	};

	const resetColumnWidths = async (): Promise<void> => {
		if (!options.enabled.value || options.inlineEditing.value) {
			return;
		}
		clearGridColumnWidths(options.stateKey.value);
		widths.value = {};
		await remountTable();
	};

	const layoutSignature = computed(() => JSON.stringify(options.columns.value.map((column) => [column.field, column.width, column.style])));
	watch(
		[options.enabled, options.stateKey, options.mode, layoutSignature, () => options.serviceWidths.value.join(";")],
		async (current, previous) => {
			if (!current[0] && !previous[0]) {
				return;
			}
			const reload = current[0] !== previous[0] || current[1] !== previous[1];
			if (options.inlineEditing.value) {
				pendingRemount = true;
				pendingReload ||= reload;
				return;
			}
			if (reload) {
				widths.value = options.enabled.value ? readGridColumnWidths(options.stateKey.value) : {};
			}
			await remountTable();
		},
	);
	watch(options.inlineEditing, async (editing) => {
		if (!editing && pendingRemount) {
			pendingRemount = false;
			if (pendingReload) {
				pendingReload = false;
				widths.value = options.enabled.value ? readGridColumnWidths(options.stateKey.value) : {};
			}
			await remountTable();
		}
	});

	return { tableRevision, tableStyle, columnStyle, resizeStarted, resizeEnded, resetColumnWidths };
};
