<script setup lang="ts" generic="TModel extends object, TKey, TNew, TUpd extends object, TDetailModel = TModel">
import {
	computed,
	nextTick,
	onBeforeUnmount,
	onMounted,
	ref,
	shallowRef,
	watch,
} from "vue";
import { useI18n } from "vue-i18n";
import { useRoute, useRouter, type RouteLocationRaw } from "vue-router";

import Menu from "primevue/menu";
import { stableCollectionSorter } from "../../utils/collectionCursor";
import Button from "primevue/button";
import Column, {
	type ColumnPassThroughMethodOptions,
	type ColumnPassThroughOptions,
} from "primevue/column";
import DataTable, { type DataTableSortEvent } from "primevue/datatable";
import Dialog from "primevue/dialog";
import type { VirtualScrollerMethods, VirtualScrollerProps, VirtualScrollerScrollIndexChangeEvent } from "primevue/virtualscroller";

import GridCellValue from "./GridCellValue.vue";

import { useWSManager } from "../../api/wsProvider";
import {
	SortDirect,
	type ExcelExport,
	type CollectionParams,
	type CollectionSorter,
} from "../../types/collection";
import type { InfiniteScrollOptions } from "../../types/infiniteCollection";
import { errorText } from "../../utils/errorText";
import { useCollectionGrid } from "../../composables/useCollectionGrid";
import { useGridColumnWidths } from "../../composables/useGridColumnWidths";
import { useCollectionHierarchy } from "../../composables/useCollectionHierarchy";
import {
	findCommandByShortcut,
	resolveGridCommands,
} from "../../composables/useGridCommands";
import CollectionBreadcrumbs from "./CollectionBreadcrumbs.vue";
import GridCommandPanel from "./GridCommandPanel.vue";
import GridFieldEditor from "./GridFieldEditor.vue";
import GridColumnsDialog from "./GridColumnsDialog.vue";
import { useGridColumnVisibility } from "../../composables/useGridColumnVisibility";
import GridSearchDialog from "./GridSearchDialog.vue";
import GridSearchPanel from "./GridSearchPanel.vue";
import {
	focusGridElementWithoutScroll,
	readGridScrollPosition,
	type GridScrollPosition,
} from "./focusUtils";
import {
	applyGridInlineValue,
	getReactiveGridEditRow,
} from "./inlineEditing";
import {
	deleteRowsSequentially,
	type SequentialDeleteResult,
} from "./deleteRows";
import {
	cloneGridRow,
	makeChangedModel,
	makeCreateModel,
} from "./gridUtils";
import {
	makeReferenceSelectionMessage,
	referenceSelectionChannelName,
	referenceSelectionTokenFromQuery,
} from "../../utils/referenceSelection";
import {
	buildSearchColumnOptions,
	buildSearchCriterion,
	formatSearchValueForOperation,
} from "./gridSearchUtils";
import type {
	CollectionGridApi,
	CollectionGridExpose,
	GridCellPosition,
	GridColumn,
	GridColumnResizeMode,
	GridCommand,
	GridCommandContext,
	GridCommandEvent,
	GridCommandListMode,
	GridCommandRuntime,
	GridCreateContext,
	GridDeleteEvent,
	GridEditMode,
	GridHierarchyConfig,
	GridRowClass,
	GridRowClassResolver,
	GridRouteConfig,
	GridSearchCriterion,
	GridSearchInput,
} from "./types";

type ContextMenuItem = {
	label: string;
	icon?: string;
	disabled?: boolean;
	command: GridCommandRuntime<TModel, TKey>;
};

const props = withDefaults(defineProps<{
	api: CollectionGridApi<TModel, TKey, TNew, TUpd, TDetailModel>;
	columns: GridColumn<TModel>[];
	dataKey: string;
	getKey: (row: TModel) => TKey;
	getRowClass?: GridRowClassResolver<TModel>;
	stateKey?: string;
	baseParams?: CollectionParams;
	pageSize?: number;
	/** Keep column headers visible in a bounded table viewport. */
	stickyHeader?: boolean;
	/** Viewport height used by sticky headers and infinite scrolling. */
	scrollHeight?: string;
	/** Enable column resizing and field-keyed persistence through stateKey. */
	configurableColumns?: boolean;
	resizableColumns?: boolean;
	columnResizeMode?: GridColumnResizeMode;
	excelExport?: ExcelExport<TModel>;
	infiniteScroll?: InfiniteScrollOptions<TModel>;
	/** Merge these columns and the group key across adjacent rows with the same key. */
	rowSpan?: {
		groupField: keyof TModel & string;
		fields: readonly (keyof TModel & string)[];
	};
	rowsPerPageOptions?: number[];
	defaultSorter?: CollectionSorter[];
	commands?: GridCommand<TModel, TKey>[];
	commandsMode?: GridCommandListMode;
	contextCommands?: GridCommand<TModel, TKey>[];
	contextCommandsMode?: GridCommandListMode;
	showContextMenu?: boolean;
	/** Keep menus inside a native modal dialog when it owns this grid. */
	contextMenuTarget?: HTMLElement;
	/** Local list APIs can return all rows in a single request. */
	showPaginator?: boolean;
	editMode?: GridEditMode;
	routes?: GridRouteConfig<TModel>;
	/**
	 * Creates a fresh list-model draft for native inline creation.
	 * When omitted, the create command keeps its legacy emit/route behavior.
	 */
	createRow?: (context?: GridCreateContext) => TModel;
	/**
	 * Maps the edited inline draft to the API create payload.
	 * Defaults to all editable grid columns.
	 */
	createModel?: (row: TModel) => TNew;
	hierarchy?: GridHierarchyConfig<TModel>;
	rowSelection?: boolean;
	showCommandPanel?: boolean;
	showCommandShortcuts?: boolean;
	autoDelete?: boolean;
	confirmDelete?: boolean;
	eventService?: string;
	autoRefreshOnCrud?: boolean;
	eventRefreshDelay?: number;
}>(), {
	pageSize: 20,
	stickyHeader: false,
	resizableColumns: false,
	columnResizeMode: "expand",
	rowsPerPageOptions: () => [20, 50, 100],
	editMode: "modal",
	rowSelection: false,
	showCommandPanel: true,
	showCommandShortcuts: true,
	commandsMode: "replace",
	contextCommandsMode: "replace",
	showContextMenu: true,
	showPaginator: true,
	autoDelete: true,
	confirmDelete: true,
	autoRefreshOnCrud: true,
	eventRefreshDelay: 100,
});

const emit = defineEmits<{
	command: [event: GridCommandEvent<TModel, TKey>];
	create: [context?: GridCreateContext];
	edit: [row: TModel];
	copy: [row: TModel];
	delete: [event: GridDeleteEvent<TModel, TKey>];
	refresh: [];
	selectionChange: [row: TModel | null];
	cellChange: [cell: GridCellPosition<TModel> | null];
	rowCreate: [payload: {
		key: TKey;
		model: TNew;
		row: TModel;
	}];
	rowUpdate: [payload: {
		key: TKey;
		model: TUpd;
		row: TModel;
	}];
}>();

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const wsManager = useWSManager();
const activeContextMenuItems = ref<ContextMenuItem[]>([]);
const contextMenuState = ref({
	visible: false,
	x: 0,
	y: 0,
});
const contextMenuOpenedAt = ref(0);
const CONTEXT_MENU_CLOSE_GUARD_MS = 250;
const deleteConfirmVisible = ref(false);
const deletePendingRows = ref<TModel[]>([]);
const deleteRunning = ref(false);
const deleteError = ref<string | null>(null);

const contextMenuStyle = computed(() => {
	return {
		position: "fixed",
		left: `${contextMenuState.value.x}px`,
		top: `${contextMenuState.value.y}px`,
		zIndex: "2147483647",
		minWidth: "12rem",
		maxWidth: "24rem",
		overflow: "hidden",
		border: "1px solid rgb(229 231 235)",
		borderRadius: "0.5rem",
		background: "white",
		color: "rgb(17 24 39)",
		boxShadow: "0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)",
		padding: "0.25rem",
		pointerEvents: "auto",
	} as const;
});

const searchDialogVisible = ref(false);
const editingSearchCriterion = ref<GridSearchCriterion | null>(null);
const searchInitialField = ref<string | null>(null);
const searchInitialValue = ref<string | null>(null);
const editingRows = shallowRef<TModel[]>([]);
const inlineCreateRow = shallowRef<TModel | null>(null);
const inlineCreateContext = shallowRef<GridCreateContext | undefined>(undefined);
const inlineCreatePreviousSelection = shallowRef<{
	row: TModel | null;
	columnIndex: number | null;
} | null>(null);
const originalRows = new WeakMap<TModel, TModel>();
const rootEl = ref<HTMLElement | null>(null);
const tableRef = ref<{ getVirtualScrollerRef?: () => VirtualScrollerMethods } | null>(null);
const pointerScrollPosition = ref<GridScrollPosition | null>(null);

const referenceSelectionToken = computed(() => {
	return referenceSelectionTokenFromQuery(route.query);
});

const referenceSelectionMode = computed(() => {
	return referenceSelectionToken.value !== null;
});

const inlineEditing = computed(() => {
	return props.editMode === "inline" && editingRows.value.length > 0;
});

const effectiveRowSelection = computed(() => {
	return props.rowSelection || referenceSelectionMode.value;
});

const { visibleColumns, dialogOpen, openColumnSettings, applyVisibility } = useGridColumnVisibility<TModel>(props, inlineEditing);
const hierarchyConfigRef = computed(() => props.hierarchy);
const dataKeyRef = computed(() => props.dataKey);
const stateKeyRef = computed(() => props.stateKey);
const hierarchy = useCollectionHierarchy<TModel>({
	config: hierarchyConfigRef,
	dataKey: dataKeyRef,
	stateKey: stateKeyRef,
});

const baseParamsRef = computed<CollectionParams | undefined>(() => {
	const external = props.baseParams;
	const hierarchical = hierarchy.baseParams.value;

	if (!external) {
		return hierarchical;
	}

	if (!hierarchical) {
		return external;
	}

	return {
		...external,
		...hierarchical,
		filter: [
			...(external.filter ?? []),
			...(hierarchical.filter ?? []),
		],
		where: external.where && hierarchical.where
			? { and: [external.where, hierarchical.where] }
			: external.where ?? hierarchical.where,
		sorter: [
			...(hierarchical.sorter ?? []),
			...(external.sorter ?? []),
		],
	};
});

const grid = useCollectionGrid<TModel, TKey, TNew, TUpd, TDetailModel>({
	api: props.api,
	columns: visibleColumns,
	cursorColumns: computed(() => props.columns),
	persistColumnField: computed(() => props.configurableColumns),
	getKey: props.getKey,
	stateKey: props.stateKey,
	baseParams: baseParamsRef,
	pageSize: props.pageSize,
	rowSelection: effectiveRowSelection.value,
	defaultSorter: props.defaultSorter,
	dataKey: props.dataKey,
	infiniteScroll: computed(() => props.infiniteScroll),
	canEvict: () => !inlineEditing.value,
});

const excelMenu = ref<InstanceType<typeof Menu> | null>(null);
const exporting = ref(false);
const exportError = ref("");
const downloadExcel = async (markedOnly: boolean): Promise<void> => {
	const marked = markedOnly ? [...grid.markedRows.value] : null;
	if (!props.excelExport || exporting.value || marked?.length === 0) {
		return;
	}
	exporting.value = true;
	exportError.value = "";
	try {
		const { filter, where, sorter } = grid.requestParams.value;
		const result = await props.excelExport({
			filter,
			where,
			sorter: props.infiniteScroll
				? stableCollectionSorter(sorter, props.infiniteScroll.keyFields ?? [props.dataKey])
				: sorter,
		}, marked);
		const link = document.createElement("a");
		const url = URL.createObjectURL(result.file);
		link.href = url;
		link.download = result.filename;
		document.body.append(link);
		try {
			link.click();
		} finally {
			link.remove();
			window.setTimeout(() => URL.revokeObjectURL(url), 1000);
		}
	} catch (error: unknown) {
		exportError.value = errorText(error);
	} finally {
		exporting.value = false;
	}
};

const excelItems = computed(() => [
	{
		label: t("Grid.excel.all"),
		command: () => downloadExcel(false),
	},
	{
		label: t("Grid.excel.marked", { count: grid.markedRows.value.length }),
		disabled: !grid.markedRows.value.length,
		command: () => downloadExcel(true),
	},
]);

const windowedTable = computed(() => grid.isInfinite.value && props.infiniteScroll?.virtual === false);

// A virtualized slice can start inside a group, and inline editors need every cell.
const rowSpanGroupField = computed(() =>
	(grid.isInfinite.value && !windowedTable.value) || props.editMode === "inline" || !props.rowSpan?.fields.length
		? undefined
		: props.rowSpan.groupField,
);
const rowSpanFields = computed(() => {
	const field = rowSpanGroupField.value;
	return new Set(field === undefined ? [] : [field, ...(props.rowSpan?.fields ?? [])]);
});
const rowSpanStartIndices = computed(() => {
	const field = rowSpanGroupField.value;
	if (field === undefined) {
		return [];
	}

	let startIndex = 0;
	return grid.rows.value.map((row, index, rows) => {
		if (index === 0 || row[field] !== rows[index - 1]?.[field]) {
			startIndex = index;
		}
		return startIndex;
	});
});

const groupStarts = computed(() => {
	const starts = new Set<TModel>();
	rowSpanStartIndices.value.forEach((start, index) => {
		if (start === index) {
			starts.add(grid.rows.value[index]!);
		}
	});
	return starts;
});

const fullyMarkedRowSpanStarts = computed(() => {
	const starts = rowSpanStartIndices.value;
	const marked = new Set<number>();
	const rows = grid.rows.value;

	for (const [index, start] of starts.entries()) {
		if (!grid.isRowMarked(rows[index])) {
			marked.delete(start);
		} else if (start === index && starts[index + 1] === index) {
			marked.add(start);
		}
	}

	return marked;
});

type InfiniteLoadDirection = "next" | "previous";

const failedInfiniteDirection = ref<InfiniteLoadDirection | null>(null);
const infiniteItemSize = computed(() => {
	const itemSize = props.infiniteScroll?.itemSize ?? 40;
	return Number.isFinite(itemSize) && itemSize > 0 ? itemSize : 40;
});
// Infinite scrolling retains its existing viewport even when stickyHeader is omitted.
const tableScrollable = computed(() => grid.isInfinite.value || props.stickyHeader);
const tableScrollHeight = computed(() => {
	if (!tableScrollable.value) {
		return undefined;
	}
	return (grid.isInfinite.value ? props.infiniteScroll?.scrollHeight : undefined)
		?? props.scrollHeight
		?? "32rem";
});

const columnLayout = useGridColumnWidths({
	root: rootEl,
	columns: visibleColumns,
	enabled: computed(() => props.resizableColumns),
	mode: computed(() => props.columnResizeMode),
	stateKey: computed(() => props.stateKey),
	inlineEditing,
	serviceWidths: computed(() => [
		...(hierarchy.enabled.value ? ["2.75rem"] : []),
		...(props.editMode === "inline" && !referenceSelectionMode.value ? ["7rem"] : []),
	]),
});
const infiniteViewport = ref({ first: 0, last: 0 });
let infiniteScrollDirection: InfiniteLoadDirection = "next";
let lastInfiniteScrollTop = 0;
let restoringInfiniteViewport = false;
let infiniteWindowUpdate = 0;
let infiniteCheckPending = false;
let infiniteUnmounted = false;
let pendingInfiniteReset = false;
let infiniteInitialLoadRevision = 0;

const getInfiniteScroller = (): VirtualScrollerMethods | null => {
	if (windowedTable.value) {
		return null;
	}
	return tableRef.value?.getVirtualScrollerRef?.() ?? null;
};

const getInfiniteScrollElement = (): HTMLElement | null => {
	if (windowedTable.value) {
		return rootEl.value?.querySelector<HTMLElement>("[data-pc-section='tablecontainer'], .p-datatable-table-container") ?? null;
	}
	return rootEl.value?.querySelector<HTMLElement>("[data-pc-name='virtualscroller'], .p-virtualscroller") ?? null;
};

const getInfiniteViewport = (): { first: number; last: number } => {
	if (windowedTable.value) {
		const container = getInfiniteScrollElement();
		const rows = container?.querySelectorAll<HTMLElement>("tbody > tr");
		if (container && rows?.length && container.clientHeight > 0) {
			const bounds = container.getBoundingClientRect();
			const top = bounds.top + (container.querySelector("thead")?.offsetHeight ?? 0);
			const bottom = bounds.bottom - (container.querySelector("tfoot")?.offsetHeight ?? 0);
			let first = 0;
			while (first < rows.length - 1 && rows[first]!.getBoundingClientRect().bottom <= top) {
				first++;
			}
			let last = first;
			while (last < rows.length && rows[last]!.getBoundingClientRect().top < bottom) {
				last++;
			}
			return { first, last };
		}
	}
	const viewport = getInfiniteScroller()?.getRenderedRange?.().viewport;
	if (viewport && Number.isFinite(viewport.first) && Number.isFinite(viewport.last) && viewport.last > viewport.first) {
		return { first: Math.max(0, viewport.first), last: Math.max(viewport.first, viewport.last) };
	}

	const element = getInfiniteScrollElement();
	if (element && element.clientHeight > 0) {
		const first = Math.max(0, Math.floor(element.scrollTop / infiniteItemSize.value));
		return { first, last: first + Math.ceil(element.clientHeight / infiniteItemSize.value) };
	}

	return infiniteViewport.value;
};

const firstVisibleInfiniteRow = (): TModel | undefined => {
	const viewport = getInfiniteViewport();
	return grid.rows.value[Math.min(viewport.first, Math.max(0, grid.rows.value.length - 1))];
};

const requestInfiniteChunk = async (direction: InfiniteLoadDirection): Promise<void> => {
	if (
		!grid.isInfinite.value
		|| inlineEditing.value
		|| restoringInfiniteViewport
		|| grid.loading.value
		|| grid.loadingMore.value
		|| grid.loadingPrevious.value
	) {
		return;
	}

	failedInfiniteDirection.value = null;
	try {
		if (direction === "previous") {
			await grid.loadPrevious();
		} else {
			await grid.loadNext();
		}
	} catch {
		// The loader keeps the existing rows and exposes its useful error message.
		failedInfiniteDirection.value = direction;
	}
};

const checkInfiniteViewport = (): void => {
	if (infiniteUnmounted || !grid.isInfinite.value || inlineEditing.value || restoringInfiniteViewport || failedInfiniteDirection.value || grid.error.value) {
		return;
	}

	const viewport = getInfiniteViewport();
	infiniteViewport.value = viewport;
	grid.setVisibleRange(viewport.first, Math.max(viewport.first, viewport.last - 1));
	const threshold = props.infiniteScroll?.prefetchRows ?? 30;
	if (infiniteScrollDirection === "previous" && viewport.first <= threshold && grid.hasPrevious.value) {
		void requestInfiniteChunk("previous");
	} else if (grid.rows.value.length - viewport.last <= threshold && grid.hasNext.value) {
		void requestInfiniteChunk("next");
	}
};

const scheduleInfiniteViewportCheck = (): void => {
	if (infiniteCheckPending) {
		return;
	}
	infiniteCheckPending = true;
	void nextTick().then(() => {
		infiniteCheckPending = false;
		checkInfiniteViewport();
	});
};

const onInfiniteScroll = (event: Event): void => {
	if (restoringInfiniteViewport) {
		return;
	}
	const element = event.target instanceof HTMLElement ? event.target : getInfiniteScrollElement();
	const top = element?.scrollTop ?? lastInfiniteScrollTop;
	if (top !== lastInfiniteScrollTop) {
		infiniteScrollDirection = top < lastInfiniteScrollTop ? "previous" : "next";
	}
	lastInfiniteScrollTop = top;
	scheduleInfiniteViewportCheck();
};

const onInfiniteScrollIndexChange = (event: VirtualScrollerScrollIndexChangeEvent): void => {
	if (restoringInfiniteViewport) {
		return;
	}
	if (!getInfiniteScrollElement() && event.first !== infiniteViewport.value.first) {
		infiniteScrollDirection = event.first < infiniteViewport.value.first ? "previous" : "next";
	}
	infiniteViewport.value = { first: event.first, last: event.last };
	scheduleInfiniteViewportCheck();
};

const onTableScroll = (event: Event): void => {
	if (windowedTable.value && event.target === getInfiniteScrollElement()) {
		onInfiniteScroll(event);
	}
};

const infiniteVirtualScrollerOptions = computed(() => {
	if (!grid.isInfinite.value || windowedTable.value) {
		return undefined;
	}
	return {
		itemSize: infiniteItemSize.value,
		numToleratedItems: Math.max(1, Math.min(props.infiniteScroll?.prefetchRows ?? 30, 20)),
		onScroll: onInfiniteScroll,
		onScrollIndexChange: onInfiniteScrollIndexChange,
	} satisfies VirtualScrollerProps & {
		onScroll: (event: Event) => void;
		onScrollIndexChange: (event: VirtualScrollerScrollIndexChangeEvent) => void;
	};
});

const infiniteRowStyle = (): Record<string, string> | undefined => {
	return grid.isInfinite.value ? { height: `${infiniteItemSize.value}px` } : undefined;
};

const refreshVisibleWindow = async (): Promise<void> => {
	if (grid.isInfinite.value) {
		failedInfiniteDirection.value = null;
		await grid.refresh(firstVisibleInfiniteRow());
	} else {
		await grid.load();
	}
};

const retryInfiniteLoad = async (): Promise<void> => {
	if (failedInfiniteDirection.value) {
		await requestInfiniteChunk(failedInfiniteDirection.value);
	} else {
		try {
			await grid.load();
		} catch {
			// Initial retry failures remain visible without rejecting the click handler.
		}
	}
};

watch(grid.rows, (rows, previousRows) => {
	if (!grid.isInfinite.value) {
		return;
	}

	const generation = ++infiniteWindowUpdate;
	const viewport = getInfiniteViewport();
	const anchorRow = previousRows[Math.min(viewport.first, Math.max(0, previousRows.length - 1))];
	const anchorKey = anchorRow ? JSON.stringify(props.getKey(anchorRow)) : null;
	const nextAnchorIndex = anchorKey === null ? -1 : rows.findIndex((row) => JSON.stringify(props.getKey(row)) === anchorKey);
	const element = getInfiniteScrollElement();
	const previousAnchorTop = windowedTable.value
		? element?.querySelectorAll("tbody > tr")[viewport.first]?.getBoundingClientRect().top
		: undefined;
	const previousTop = element?.scrollTop ?? viewport.first * infiniteItemSize.value;
	const change = grid.infiniteChange.value;
	const reset = change?.kind === "reset" || previousRows.length === 0;
	const top = reset
		? 0
		: nextAnchorIndex >= 0
			? Math.max(0, previousTop + (nextAnchorIndex - viewport.first) * infiniteItemSize.value)
			: Math.max(0, previousTop - (change?.removedBefore ?? 0) * infiniteItemSize.value);
	restoringInfiniteViewport = true;

	void nextTick().then(() => {
		if (generation !== infiniteWindowUpdate) {
			return;
		}
		const scroller = getInfiniteScroller();
		const scrollElement = getInfiniteScrollElement();
		if (scrollElement) {
			const left = scrollElement.scrollLeft;
			const anchorTop = previousAnchorTop !== undefined && !reset && nextAnchorIndex >= 0
				? scrollElement.querySelectorAll("tbody > tr")[nextAnchorIndex]?.getBoundingClientRect().top
				: undefined;
			scroller?.scrollTo?.({ top, left, behavior: "auto" });
			// Also assign offsets for environments without Element.scrollTo support.
			scrollElement.scrollTop = anchorTop !== undefined && previousAnchorTop !== undefined
				? scrollElement.scrollTop + anchorTop - previousAnchorTop
				: top;
		} else {
			scroller?.scrollToIndex?.(Math.floor(top / infiniteItemSize.value));
		}
		lastInfiniteScrollTop = scrollElement?.scrollTop ?? top;
		const first = Math.floor(top / infiniteItemSize.value);
		infiniteViewport.value = { first, last: first + Math.max(1, viewport.last - viewport.first) };
		if (reset) {
			infiniteScrollDirection = "next";
			failedInfiniteDirection.value = null;
		}
		restoringInfiniteViewport = false;
		scheduleInfiniteViewportCheck();
	});
}, { flush: "sync" });

watch(inlineEditing, (editing) => {
	if (!editing) {
		if (grid.isInfinite.value && pendingInfiniteReset) {
			pendingInfiniteReset = false;
			grid.setPage(0, grid.rowsPerPage.value);
			grid.selectRow(null);
			void load().catch(() => undefined);
			return;
		}
		scheduleInfiniteViewportCheck();
	}
});

watch(grid.loading, (loading, previousLoading) => {
	if (!grid.isInfinite.value) {
		return;
	}
	if (loading) {
		infiniteInitialLoadRevision = grid.infiniteRevision.value;
	} else if (previousLoading && inlineEditing.value && grid.infiniteRevision.value === infiniteInitialLoadRevision) {
		// A reset/refresh arriving during an edit is intentionally ignored by the
		// loader. Retry it once the editor closes, preserving the active draft.
		pendingInfiniteReset = true;
	}
});

watch([grid.loading, grid.loadingMore, grid.loadingPrevious], () => {
	scheduleInfiniteViewportCheck();
});

const searchableColumns = computed(() => {
	return buildSearchColumnOptions(props.columns, t);
});

const displaySearchCriteria = computed(() => {
	return grid.searchCriteria.value.map((criterion) => {
		const column = searchableColumns.value.find((item) => {
			return item.field === criterion.field;
		});

		if (!column) {
			return criterion;
		}

		return {
			...criterion,
			label: column.header,
			operationLabel: t(`Grid.search.operations.${criterion.operation}`),
			valueLabel: formatSearchValueForOperation(
				criterion.value,
				criterion.operation,
				column,
				t,
			),
		};
	});
});

const currentSearchField = computed(() => {
	if (effectiveRowSelection.value || grid.selectedCell.value === null) {
		return null;
	}

	const field = grid.selectedCell.value.field;
	return searchableColumns.value.some((column) => column.field === field)
		? field
		: null;
});

const hierarchyText = (
	value: string | undefined,
	key: string | undefined,
	fallbackKey: string,
): string => {
	return value ?? t(key ?? fallbackKey);
};

const visibleCommands = computed(() => {
	let commands = resolveGridCommands<TModel, TKey>(
		props.commands,
		grid.selectedRow.value,
		t,
		props.commandsMode,
		props.resizableColumns,
		props.configurableColumns,
	);

	if (hierarchy.enabled.value) {
		const createIndex = commands.findIndex((command) => command.name === "create");
		if (createIndex >= 0) {
			const createCommand = commands[createIndex];
			const configuredCreateCommand = props.commands?.find((command) => command.name === "create");
			const hasConfiguredCreateLabel = configuredCreateCommand?.label !== undefined
				|| configuredCreateCommand?.labelKey !== undefined;

			if (createCommand && !hasConfiguredCreateLabel) {
				commands[createIndex] = {
					...createCommand,
					label: hierarchyText(
						props.hierarchy?.createItemLabel,
						props.hierarchy?.createItemLabelKey,
						"Grid.hierarchy.createItem",
					),
				};
			}

			if (!commands.some((command) => command.name === "createGroup")) {
				commands.splice(createIndex + 1, 0, {
					name: "createGroup",
					label: hierarchyText(
						props.hierarchy?.createGroupLabel,
						props.hierarchy?.createGroupLabelKey,
						"Grid.hierarchy.createGroup",
					),
					icon: props.hierarchy?.createGroupIcon ?? "pi pi-folder-plus",
					disabled: createCommand?.disabled ?? false,
				});
			}
		}

		if (hierarchy.allowFlatView.value && !commands.some((command) => command.name === "toggleHierarchyView")) {
			const hierarchyMode = hierarchy.viewMode.value === "hierarchy";
			commands.push({
				name: "toggleHierarchyView",
				label: hierarchyMode
					? hierarchyText(
						props.hierarchy?.showFlatLabel,
						props.hierarchy?.showFlatLabelKey,
						"Grid.hierarchy.showFlat",
					)
					: hierarchyText(
						props.hierarchy?.showHierarchyLabel,
						props.hierarchy?.showHierarchyLabelKey,
						"Grid.hierarchy.showHierarchy",
					),
				icon: hierarchyMode
					? props.hierarchy?.flatModeIcon ?? "pi pi-list"
					: props.hierarchy?.hierarchyModeIcon ?? "pi pi-sitemap",
				iconOnly: true,
				disabled: false,
			});
		}
	}

	if (referenceSelectionMode.value) {
		commands = commands.filter((command) => {
			return command.name === "search"
				|| command.name === "refresh"
				|| command.name === "toggleHierarchyView"
				|| command.name === "configureColumns"
				|| command.name === "resetColumnWidths";
		});
	}
	commands = commands.filter((command) => (command.name !== "resetColumnWidths" || props.resizableColumns) && (command.name !== "configureColumns" || props.configurableColumns));

	if (inlineEditing.value) {
		commands = commands.map((command) => ({
			...command,
			disabled: true,
		}));
	}

	if (deleteRunning.value) {
		commands = commands.map((command) => ({
			...command,
			disabled: true,
		}));
	}

	return commands;
});

const buildContextMenuItems = (row: TModel | null): ContextMenuItem[] => {
	if (
		!props.showContextMenu
		|| referenceSelectionMode.value
		|| inlineEditing.value
		|| deleteRunning.value
	) {
		return [];
	}

	const contextCommands = props.contextCommands ?? props.commands;
	const mode = props.contextCommands === undefined
		? props.commandsMode
		: props.contextCommandsMode;

	return resolveGridCommands<TModel, TKey>(
		contextCommands,
		row,
		t,
		mode,
		props.resizableColumns,
		props.configurableColumns,
	).filter((command) => (command.name !== "resetColumnWidths" || props.resizableColumns) && (command.name !== "configureColumns" || props.configurableColumns)).map((command) => {
		const label = command.shortcut
			? `${command.label} (${command.shortcut})`
			: command.label;

		return {
			label,
			icon: command.icon,
			disabled: command.disabled,
			command,
		};
	});
};

const paginatorTemplate = "FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink CurrentPageReport RowsPerPageDropdown";

const pt = {
	column: {
		bodycell: ({ state }: { state: Record<string, unknown> }) => ({
			class: state["d_editing"] ? "!p-1" : "!p-0",
		}),
	},
};

const normalizeRowClass = (
	value: GridRowClass,
): string[] => {
	if (!value) {
		return [];
	}

	if (typeof value === "string") {
		return value.split(" ").filter((item) => item.length > 0);
	}

	if (Array.isArray(value)) {
		return value.filter((item) => item.length > 0);
	}

	return Object.entries(value)
		.filter(([, enabled]) => enabled)
		.map(([className]) => className);
};

const resolveRowClass = (row: TModel): string => {
	const classes: string[] = [
		...normalizeRowClass(props.getRowClass?.(row)),
		...normalizeRowClass(hierarchy.rowClass(row)),
	];

	if (groupStarts.value.has(row)) {
		classes.push("crud-grid-group-start");
	}

	if (hierarchy.enabled.value) {
		classes.push(
			hierarchy.isGroup(row)
				? "crud-grid-row-group"
				: "crud-grid-row-item",
		);
	}

	if (inlineCreateRow.value === row) {
		classes.push("crud-grid-row-new");
	}

	if (grid.isRowMarked(row)) {
		classes.push("crud-grid-row-marked");
	}

	if (effectiveRowSelection.value && grid.selectedRow.value === row) {
		classes.push("crud-grid-row-current");
	}

	if (referenceSelectionMode.value) {
		classes.push(
			hierarchy.enabled.value && !hierarchy.isSelectable(row)
				? "crud-grid-row-not-selectable"
				: "crud-grid-row-selectable",
		);
	}

	return classes.join(" ");
};

const load = async (): Promise<void> => {
	if (grid.isInfinite.value && inlineEditing.value) {
		pendingInfiniteReset = true;
		return;
	}
	pendingInfiniteReset = false;
	await grid.load();
};

watch(
	() => props.baseParams,
	() => {
		if (grid.isInfinite.value && inlineEditing.value) {
			pendingInfiniteReset = true;
			return;
		}
		grid.setPage(0, grid.rowsPerPage.value);
		grid.selectRow(null);
		void load().catch((err: unknown) => {
			console.error("Failed to reload collection after base params changed", err);
		});
	},
	{ deep: true },
);

const hierarchyRootLabel = computed(() => {
	return props.hierarchy?.rootLabel
		?? t(props.hierarchy?.rootLabelKey ?? "Grid.hierarchy.root");
});

const navigateHierarchyBreadcrumb = async (displayIndex: number): Promise<void> => {
	if (
		inlineEditing.value
		|| !hierarchy.enabled.value
		|| hierarchy.viewMode.value !== "hierarchy"
	) {
		return;
	}

	hierarchy.goToBreadcrumb(displayIndex);
	grid.setPage(0, grid.rowsPerPage.value);
	grid.selectRow(null);
	await load();
};

const onHierarchyIconClick = async (
	event: MouseEvent,
	row: TModel,
): Promise<void> => {
	if (
		inlineEditing.value
		|| hierarchy.viewMode.value !== "hierarchy"
		|| !hierarchy.isGroup(row)
	) {
		return;
	}

	event.stopPropagation();
	if (!hierarchy.enterGroup(row)) {
		return;
	}

	grid.setPage(0, grid.rowsPerPage.value);
	grid.selectRow(null);
	await load();
};

const canSelectCurrentReferenceRow = computed(() => {
	const row = grid.selectedRow.value;
	return row !== null
		&& (!hierarchy.enabled.value || hierarchy.isSelectable(row));
});

const crudEventService = computed(() => {
	const serviceName = props.eventService ?? props.api.serviceName;
	const normalized = serviceName?.trim() ?? "";

	return normalized === "" ? null : normalized;
});

let crudSubscriptionId: string | null = null;
let eventRefreshTimer: ReturnType<typeof setTimeout> | null = null;
let eventRefreshPending = false;
let subscribedWhileConnected = false;

const clearEventRefreshTimer = (): void => {
	if (eventRefreshTimer === null) {
		return;
	}

	clearTimeout(eventRefreshTimer);
	eventRefreshTimer = null;
};

const scheduleEventRefresh = (): void => {
	if (inlineEditing.value) {
		eventRefreshPending = true;
		clearEventRefreshTimer();
		return;
	}

	eventRefreshPending = false;
	clearEventRefreshTimer();
	eventRefreshTimer = setTimeout(() => {
		eventRefreshTimer = null;

		if (inlineEditing.value) {
			eventRefreshPending = true;
			return;
		}

		if (grid.loading.value) {
			scheduleEventRefresh();
			return;
		}

		void refreshVisibleWindow().catch((error: unknown) => {
			console.error("Failed to refresh collection after CRUD event", error);
		});
	}, props.eventRefreshDelay);
};

watch(inlineEditing, (editing) => {
	if (!editing && eventRefreshPending) {
		scheduleEventRefresh();
	}
});

const subscribeToCrudEvents = (): void => {
	if (
		wsManager === null
		|| !props.autoRefreshOnCrud
		|| crudEventService.value === null
	) {
		return;
	}

	const serviceName = crudEventService.value;
	subscribedWhileConnected = wsManager.isConnected();
	crudSubscriptionId = wsManager.subscribe({
		events: [
			`${serviceName}.Create`,
			`${serviceName}.Update`,
			`${serviceName}.Delete`,
		],
		onEvent: scheduleEventRefresh,
		onOpen: () => {
			if (subscribedWhileConnected) {
				scheduleEventRefresh();
			}

			subscribedWhileConnected = true;
		},
	});
};

const unsubscribeFromCrudEvents = (): void => {
	eventRefreshPending = false;
	clearEventRefreshTimer();

	if (wsManager !== null && crudSubscriptionId !== null) {
		wsManager.unsubscribe(crudSubscriptionId);
	}

	crudSubscriptionId = null;
};

const pageChanged = async (event: {
	first: number;
	rows: number;
}): Promise<void> => {
	if (inlineEditing.value) {
		return;
	}

	grid.setPage(event.first, event.rows);
	await load();
};

const normalizeSortField = (field: unknown): string | null => {
	return typeof field === "string" ? field : null;
};

const normalizeSortDirection = (order: unknown): SortDirect | null => {
	if (order === 1) {
		return SortDirect.ASC;
	}

	if (order === -1) {
		return SortDirect.DESC;
	}

	return null;
};

const sortChanged = async (event: DataTableSortEvent): Promise<void> => {
	if (inlineEditing.value) {
		return;
	}

	const nextSorter: CollectionSorter[] = [];

	if (event.multiSortMeta?.length) {
		event.multiSortMeta.forEach((item) => {
			const field = normalizeSortField(item.field);
			const direction = normalizeSortDirection(item.order);

			if (field === null || direction === null) {
				return;
			}

			nextSorter.push({
				f: field,
				d: direction,
			});
		});
	} else {
		const field = normalizeSortField(event.sortField);
		const direction = normalizeSortDirection(event.sortOrder);

		if (field !== null && direction !== null) {
			nextSorter.push({
				f: field,
				d: direction,
			});
		}
	}

	grid.setSorter(nextSorter);
	await load();
};

const getScrollViewport = (): Window | null => {
	return typeof window === "undefined" ? null : window;
};

const focusGridRootWithoutScroll = (
	position: GridScrollPosition | null = pointerScrollPosition.value,
): void => {
	focusGridElementWithoutScroll(
		rootEl.value,
		getScrollViewport(),
		position,
	);
};

const capturePrimaryPointerScroll = (event: PointerEvent | MouseEvent): void => {
	if (event.button !== 0) {
		return;
	}

	const viewport = getScrollViewport();
	if (viewport === null) {
		return;
	}

	pointerScrollPosition.value = readGridScrollPosition(viewport);
};

const clearPointerScrollPosition = (): void => {
	pointerScrollPosition.value = null;
};

const GRID_INTERACTIVE_TARGET_SELECTOR = [
	"a[href]",
	"button",
	"input",
	"select",
	"textarea",
	"summary",
	"[contenteditable]:not([contenteditable='false'])",
	"[role='textbox']",
	"[role='spinbutton']",
	"[role='button']",
	"[role='checkbox']",
	"[role='combobox']",
	"[role='link']",
	"[role='radio']",
	"[role='switch']",
].join(",");

const isInteractiveGridTarget = (target: EventTarget | null): boolean => {
	return target instanceof Element
		&& target.closest(GRID_INTERACTIVE_TARGET_SELECTOR) !== null;
};

const isGridDataRowTarget = (target: EventTarget | null): boolean => {
	if (!(target instanceof Element) || rootEl.value === null) {
		return false;
	}

	const row = target.closest("tbody > tr");
	return row !== null && rootEl.value.contains(row);
};

let focusedCellClick: MouseEvent | null = null;
const onRowClick = (event: {
	originalEvent?: Event;
	data: TModel;
}): void => {
	const mouseEvent = event.originalEvent instanceof MouseEvent
		? event.originalEvent
		: null;
	const cellAlreadyFocused = mouseEvent !== null && mouseEvent === focusedCellClick;
	focusedCellClick = null;
	if (!cellAlreadyFocused) {
		focusGridRootWithoutScroll();
	}

	const spannedCell = mouseEvent && resolveSpannedCellAtPointer(mouseEvent);
	const row = spannedCell?.row ?? event.data;

	if (referenceSelectionMode.value) {
		grid.selectRow(row);
		emit("selectionChange", row);
		return;
	}

	if (mouseEvent?.shiftKey) {
		grid.selectRow(row, {
			resetMarkAnchor: false,
		});
		grid.markRangeToRow(row, mouseEvent.ctrlKey || mouseEvent.metaKey);
		emit("selectionChange", row);
		return;
	}

	if (!effectiveRowSelection.value && spannedCell) {
		grid.selectCell(row, spannedCell.rowIndex, spannedCell.columnIndex);
		emit("cellChange", grid.selectedCell.value);
	}

	if (mouseEvent?.ctrlKey || mouseEvent?.metaKey) {
		grid.selectRow(row);
		if (spannedCell) {
			grid.toggleRowMarks(spannedCell.groupRows);
		} else {
			grid.toggleRowMark(row);
		}
		emit("selectionChange", row);
		return;
	}

	if (grid.markedRows.value.length > 0) {
		grid.clearMarkedRows();
	}

	grid.selectRow(row);
	emit("selectionChange", row);
};

const onCellClick = (
	row: TModel,
	rowIndex: number,
	columnIndex: number,
	event: MouseEvent,
): void => {
	const column = visibleColumns.value[columnIndex];
	const spannedCell = column
		&& rowSpanFields.value.has(column.field)
		&& rowSpanStartIndices.value[rowIndex + 1] === rowIndex;
	if (effectiveRowSelection.value || spannedCell) {
		return;
	}

	grid.selectCell(row, rowIndex, columnIndex, {
		resetMarkAnchor: !event.shiftKey,
	});
	focusGridRootWithoutScroll();
	focusedCellClick = event;
	emit("cellChange", grid.selectedCell.value);
};

const isSelectedCell = (
	rowIndex: number,
	columnIndex: number,
): boolean => {
	const cell = grid.selectedCell.value;
	return cell?.columnIndex === columnIndex
		&& (rowSpanFields.value.has(cell.field)
			? rowSpanStartIndices.value[cell.rowIndex]
			: cell.rowIndex) === rowIndex;
};

const resolveConfiguredBodyClass = (
	column: GridColumn<TModel>,
	row: TModel,
): string[] => {
	if (!column.bodyClass) {
		return [];
	}

	if (typeof column.bodyClass === "function") {
		return normalizeRowClass(column.bodyClass(row));
	}

	return normalizeRowClass(column.bodyClass);
};

const columnPassThroughCache = new WeakMap<GridColumn<TModel>, Map<number, ColumnPassThroughOptions>>();
const resolveCellPassThrough = (
	column: GridColumn<TModel>,
	columnIndex: number,
): ColumnPassThroughOptions => {
	let indexed = columnPassThroughCache.get(column);
	const cached = indexed?.get(columnIndex);
	if (cached) {
		return cached;
	}
	if (!indexed) {
		indexed = new Map();
		columnPassThroughCache.set(column, indexed);
	}
	const passThrough: ColumnPassThroughOptions = {
		headerCell: () => ({ "data-vcl-column-field": column.field }),
		columnResizer: () => props.columnResizeMode === "fit"
			&& props.editMode === "inline"
			&& !referenceSelectionMode.value
			&& columnIndex === visibleColumns.value.length - 1
			? { style: { display: "none" } }
			: rowSpanGroupField.value === undefined
				? undefined
				: { onMousedown: columnLayout.resizeStarted },
		bodyCell: (options: ColumnPassThroughMethodOptions) => {
			const row = options.parent?.props?.rowData as TModel | undefined;
			const rowIndex = options.parent?.props?.rowIndex as number | undefined;
			const classes = row
				? resolveConfiguredBodyClass(column, row)
				: [];

			if (
				typeof rowIndex === "number"
				&& rowSpanFields.value.has(column.field)
				&& fullyMarkedRowSpanStarts.value.has(rowIndex)
			) {
				classes.push("crud-grid-cell-span-marked");
			}

			if (
				!effectiveRowSelection.value
				&& typeof rowIndex === "number"
				&& isSelectedCell(rowIndex, columnIndex)
			) {
				classes.push("crud-grid-cell-current");
			}

			return classes.length > 0
				? { class: classes.join(" ") }
				: {};
		},
	};
	indexed.set(columnIndex, passThrough);
	return passThrough;
};

const openSearchDialog = (
	criterion?: GridSearchCriterion | null,
	initialValue?: string | null,
): void => {
	editingSearchCriterion.value = criterion ?? null;
	const currentColumn = searchableColumns.value.find((column) => {
		return column.field === currentSearchField.value;
	});

	searchInitialField.value = criterion
		? criterion.field
		: currentColumn?.field ?? currentSearchField.value;
	searchInitialValue.value = criterion ? null : initialValue ?? null;
	searchDialogVisible.value = true;
};

const applySearch = async (input: GridSearchInput): Promise<void> => {
	const criterion = buildSearchCriterion(
		input,
		searchableColumns.value,
		t,
		editingSearchCriterion.value?.id,
	);

	if (!criterion) {
		return;
	}

	grid.upsertSearchCriterion(criterion);
	searchDialogVisible.value = false;
	editingSearchCriterion.value = null;
	await load();
};

const openSearchCriterion = (id: string): void => {
	const criterion = grid.searchCriteria.value.find((item) => item.id === id);

	if (!criterion) {
		return;
	}

	openSearchDialog(criterion);
};

const removeSearchCriterion = async (id: string): Promise<void> => {
	grid.removeSearchCriterion(id);
	await load();
};

const clearSearch = async (): Promise<void> => {
	grid.clearSearchCriteria();
	await load();
};

const closeContextMenu = (): void => {
	contextMenuState.value.visible = false;
};

const shouldIgnoreImmediateContextMenuClose = (): boolean => {
	return Date.now() - contextMenuOpenedAt.value < CONTEXT_MENU_CLOSE_GUARD_MS;
};

const prepareContextMenuSelection = (
	row: TModel,
	rowIndex: number | null,
	columnIndex: number | null,
): void => {
	if (!grid.isRowMarked(row) && grid.markedRows.value.length > 0) {
		grid.clearMarkedRows();
	}

	if (!effectiveRowSelection.value && rowIndex !== null && columnIndex !== null) {
		grid.selectCell(row, rowIndex, columnIndex);
		emit("cellChange", grid.selectedCell.value);
	} else {
		grid.selectRow(row);
	}

	emit("selectionChange", row);
	focusGridRootWithoutScroll();
};

const openContextMenu = (
	event: MouseEvent,
	row: TModel,
	rowIndex: number | null,
	columnIndex: number | null,
): void => {
	if (inlineEditing.value) {
		if (event.cancelable) {
			event.preventDefault();
		}
		event.stopPropagation();
		closeContextMenu();
		return;
	}

	if (event.cancelable) {
		event.preventDefault();
	}
	event.stopPropagation();

	prepareContextMenuSelection(row, rowIndex, columnIndex);
	activeContextMenuItems.value = buildContextMenuItems(row);
	contextMenuOpenedAt.value = Date.now();
	contextMenuState.value = {
		visible: true,
		x: event.clientX,
		y: event.clientY,
	};
};

const getColumnIndexFromElement = (target: Element): number | null => {
	const indexedElement = target.closest("[data-grid-column-index]");
	if (indexedElement !== null && rootEl.value?.contains(indexedElement)) {
		const indexRaw = indexedElement.getAttribute("data-grid-column-index");
		const index = Number(indexRaw);

		if (Number.isInteger(index) && index >= 0 && index < visibleColumns.value.length) {
			return index;
		}
	}

	return null;
};

const getRowIndexFromElement = (target: Element): number | null => {
	const indexedElement = target.closest("[data-grid-row-index]");
	if (indexedElement !== null && rootEl.value?.contains(indexedElement)) {
		const indexRaw = indexedElement.getAttribute("data-grid-row-index");
		const index = Number(indexRaw);

		if (Number.isInteger(index) && index >= 0 && index < grid.rows.value.length) {
			return index;
		}
	}

	const rowElement = target.closest("tbody > tr");
	if (rowElement === null || !rootEl.value?.contains(rowElement)) {
		return null;
	}

	const bodyElement = rowElement.parentElement;
	if (bodyElement === null) {
		return null;
	}

	const bodyRows = Array.from(bodyElement.children)
		.filter((item): item is HTMLTableRowElement => item instanceof HTMLTableRowElement);
	const index = bodyRows.indexOf(rowElement as HTMLTableRowElement);

	return index >= 0 && index < grid.rows.value.length ? index : null;
};

const resolveSpannedCellAtPointer = (event: MouseEvent): {
	row: TModel;
	rowIndex: number;
	columnIndex: number;
	groupRows: TModel[];
} | null => {
	const cell = event.target instanceof Element ? event.target.closest("td[rowspan]") : null;
	if (!(cell instanceof HTMLTableCellElement) || cell.rowSpan < 2) {
		return null;
	}

	const content = cell.querySelector(":scope > [data-grid-row-index][data-grid-column-index]");
	const owner = cell.parentElement;
	if (!content || !(owner instanceof HTMLTableRowElement)) {
		return null;
	}

	const start = getRowIndexFromElement(content);
	const columnIndex = getColumnIndexFromElement(content);
	if (start === null || columnIndex === null) {
		return null;
	}

	// The browser dispatches clicks to the row that owns the merged cell.
	// Use the rendered row boundaries to find the line beneath the pointer.
	let rowIndex = start;
	let next = owner.nextElementSibling;
	while (
		rowIndex < start + cell.rowSpan - 1
		&& next instanceof HTMLTableRowElement
		&& event.clientY >= next.getBoundingClientRect().top
	) {
		rowIndex += 1;
		next = next.nextElementSibling;
	}

	const row = grid.rows.value[rowIndex];
	return row ? {
		row,
		rowIndex,
		columnIndex,
		groupRows: grid.rows.value.slice(start, start + cell.rowSpan),
	} : null;
};

const resolveContextTarget = (event: MouseEvent): {
	row: TModel;
	rowIndex: number;
	columnIndex: number | null;
} | null => {
	const target = event.target instanceof Element
		? event.target
		: null;

	if (target === null || rootEl.value === null || !rootEl.value.contains(target)) {
		return null;
	}

	if (target.closest(".crud-grid-context-menu") !== null) {
		return null;
	}

	const spannedCell = resolveSpannedCellAtPointer(event);
	if (spannedCell) {
		return spannedCell;
	}

	const rowIndex = getRowIndexFromElement(target);
	if (rowIndex === null) {
		return null;
	}

	const row = grid.rows.value[rowIndex];
	if (!row) {
		return null;
	}

	return {
		row,
		rowIndex,
		columnIndex: getColumnIndexFromElement(target),
	};
};

const resolveCurrentContextTarget = (): {
	row: TModel;
	rowIndex: number;
	columnIndex: number | null;
} | null => {
	const selectedCell = grid.selectedCell.value;
	if (selectedCell?.row) {
		return {
			row: selectedCell.row,
			rowIndex: selectedCell.rowIndex,
			columnIndex: selectedCell.columnIndex,
		};
	}

	const selectedRow = grid.selectedRow.value;
	if (selectedRow === null) {
		return null;
	}

	const rowIndex = grid.rows.value.indexOf(selectedRow);
	if (rowIndex < 0) {
		return null;
	}

	return {
		row: selectedRow,
		rowIndex,
		columnIndex: null,
	};
};

const eventBelongsToGrid = (event: MouseEvent | PointerEvent): boolean => {
	const target = event.target instanceof Element
		? event.target
		: null;

	return target !== null
		&& rootEl.value !== null
		&& rootEl.value.contains(target);
};

const openContextMenuFromEvent = (event: MouseEvent | PointerEvent): boolean => {
	const target = resolveContextTarget(event as MouseEvent)
		?? (eventBelongsToGrid(event) ? resolveCurrentContextTarget() : null);

	if (target === null) {
		return false;
	}

	openContextMenu(
		event as MouseEvent,
		target.row,
		target.rowIndex,
		target.columnIndex,
	);
	return true;
};

const onGridRootPointerDown = (event: PointerEvent): void => {
	if (event.button === 0 && event.isPrimary) {
		capturePrimaryPointerScroll(event);
		return;
	}

	if (event.button === 2) {
		openContextMenuFromEvent(event);
	}
};

const onGridRootMouseDown = (event: MouseEvent): void => {
	if (event.button === 0) {
		if (pointerScrollPosition.value === null) {
			capturePrimaryPointerScroll(event);
		}

		if (
			event.cancelable
			&& isGridDataRowTarget(event.target)
			&& !isInteractiveGridTarget(event.target)
		) {
			// Chromium focuses a tabindex ancestor as the default mousedown action.
			// Prevent that browser focus and apply our no-scroll focus explicitly.
			event.preventDefault();
			focusGridRootWithoutScroll();
		}
		return;
	}

	if (event.button === 2) {
		openContextMenuFromEvent(event);
	}
};

const onGridRootContextMenu = (event: MouseEvent): void => {
	if (openContextMenuFromEvent(event)) {
		return;
	}

	closeContextMenu();
};

const runContextMenuItem = (item: ContextMenuItem): void => {
	if (item.disabled) {
		return;
	}

	closeContextMenu();
	void executeCommand(item.command.name, item.command);
};

const onDocumentPointerDown = (event: PointerEvent): void => {
	if (event.button !== 2) {
		return;
	}

	if (openContextMenuFromEvent(event)) {
		return;
	}
};

const onDocumentMouseDown = (event: MouseEvent): void => {
	if (event.button === 2) {
		if (openContextMenuFromEvent(event)) {
			return;
		}

		closeContextMenu();
		return;
	}

	if (event.button !== 0 || shouldIgnoreImmediateContextMenuClose()) {
		return;
	}

	const target = event.target instanceof Element
		? event.target
		: null;

	if (target !== null && target.closest(".crud-grid-context-menu") !== null) {
		return;
	}

	closeContextMenu();
};

const onDocumentContextMenu = (event: MouseEvent): void => {
	const target = event.target instanceof Element
		? event.target
		: null;

	if (target !== null && rootEl.value?.contains(target)) {
		if (event.cancelable) {
			event.preventDefault();
		}
		event.stopPropagation();
		return;
	}

	if (!shouldIgnoreImmediateContextMenuClose()) {
		closeContextMenu();
	}
};

const onDocumentKeydown = (event: KeyboardEvent): void => {
	if (event.key === "Escape") {
		closeContextMenu();
	}
};

const onWindowResize = (): void => {
	if (!shouldIgnoreImmediateContextMenuClose()) {
		closeContextMenu();
	}
};

const onWindowScroll = (): void => {
	if (!shouldIgnoreImmediateContextMenuClose()) {
		closeContextMenu();
	}
};

onMounted(() => {
	subscribeToCrudEvents();
	document.addEventListener("pointerdown", onDocumentPointerDown, true);
	document.addEventListener("mousedown", onDocumentMouseDown, true);
	document.addEventListener("contextmenu", onDocumentContextMenu, true);
	document.addEventListener("keydown", onDocumentKeydown);
	window.addEventListener("resize", onWindowResize);
	window.addEventListener("scroll", onWindowScroll, true);
});

onBeforeUnmount(() => {
	infiniteUnmounted = true;
	infiniteWindowUpdate += 1;
	unsubscribeFromCrudEvents();
	document.removeEventListener("pointerdown", onDocumentPointerDown, true);
	document.removeEventListener("mousedown", onDocumentMouseDown, true);
	document.removeEventListener("contextmenu", onDocumentContextMenu, true);
	document.removeEventListener("keydown", onDocumentKeydown);
	window.removeEventListener("resize", onWindowResize);
	window.removeEventListener("scroll", onWindowScroll, true);
});

const routeForCommand = (
	name: string,
	row: TModel | null,
	createContext?: GridCreateContext,
) => {
	const config = name === "create" || name === "createGroup"
		? props.routes?.create
		: name === "copy"
			? props.routes?.copy
			: props.routes?.edit;

	if (!config) {
		return null;
	}

	if (typeof config === "function") {
		const factory = config as (...args: any[]) => unknown;
		if (name === "create" || name === "createGroup") {
			return factory(createContext ?? {});
		}

		return row ? factory(row) : null;
	}

	return config;
};

const openRoute = async (
	name: string,
	row: TModel | null,
	createContext?: GridCreateContext,
): Promise<boolean> => {
	if (props.editMode !== "page" && props.editMode !== "tab") {
		return false;
	}

	const route = routeForCommand(name, row, createContext) as RouteLocationRaw | null;
	if (!route) {
		return false;
	}

	if (props.editMode === "tab") {
		const href = router.resolve(route).href;
		window.open(href, "_blank", "noopener,noreferrer");
		return true;
	}

	await router.push(route);
	return true;
};

const startInlineEdit = (row: TModel | null): boolean => {
	if (props.editMode !== "inline" || row === null) {
		return false;
	}

	if (editingRows.value.length > 0) {
		return editingRows.value.includes(row);
	}

	originalRows.set(row, cloneGridRow(row));
	editingRows.value = [row];
	return true;
};

const restoreSelectionAfterInlineCreate = (): void => {
	const previous = inlineCreatePreviousSelection.value;
	inlineCreatePreviousSelection.value = null;

	if (previous?.row && grid.rows.value.includes(previous.row)) {
		if (effectiveRowSelection.value || previous.columnIndex === null) {
			grid.selectRow(previous.row);
		} else {
			grid.selectCell(
				previous.row,
				grid.rows.value.indexOf(previous.row),
				previous.columnIndex,
			);
		}
		return;
	}

	const firstRow = grid.rows.value[0] ?? null;
	if (firstRow === null) {
		grid.selectRow(null);
		return;
	}

	if (effectiveRowSelection.value) {
		grid.selectRow(firstRow);
		return;
	}

	const firstEditableColumn = visibleColumns.value.findIndex((column) => column.editable);
	grid.selectCell(firstRow, 0, Math.max(firstEditableColumn, 0));
};

const discardInlineCreate = (): void => {
	const row = inlineCreateRow.value;
	if (row === null) {
		return;
	}

	grid.rows.value = grid.rows.value.filter((item) => item !== row);
	editingRows.value = editingRows.value.filter((item) => item !== row);
	originalRows.delete(row);
	inlineCreateRow.value = null;
	inlineCreateContext.value = undefined;
	restoreSelectionAfterInlineCreate();
};

const startInlineCreate = async (
	createContext?: GridCreateContext,
): Promise<boolean> => {
	if (
		props.editMode !== "inline"
		|| !props.api.create
		|| !props.createRow
		|| editingRows.value.length > 0
	) {
		return false;
	}

	grid.error.value = null;
	const row = props.createRow(createContext);
	if (createContext?.initialValues) {
		Object.assign(row, createContext.initialValues);
	}
	inlineCreatePreviousSelection.value = {
		row: grid.selectedRow.value,
		columnIndex: grid.selectedCell.value?.columnIndex ?? null,
	};
	inlineCreateRow.value = row;
	inlineCreateContext.value = createContext;
	grid.rows.value = [row, ...grid.rows.value];
	originalRows.set(row, cloneGridRow(row));
	editingRows.value = [row];

	const firstEditableColumn = visibleColumns.value.findIndex((column) => column.editable);
	if (effectiveRowSelection.value || firstEditableColumn < 0) {
		grid.selectRow(row);
	} else {
		grid.selectCell(row, 0, firstEditableColumn);
	}

	await nextTick();
	return true;
};

const getCommandTargetRows = (row: TModel | null): TModel[] => {
	if (grid.markedRows.value.length > 0) {
		return [...grid.markedRows.value];
	}

	return row === null ? [] : [row];
};

const removeDeletedRowsLocally = (rows: TModel[]): void => {
	const deletedKeys = new Set(
		rows.map((row) => JSON.stringify(props.getKey(row))),
	);
	const previousCount = grid.rows.value.length;
	if (grid.isInfinite.value) {
		grid.removeRows(rows);
	} else {
		grid.rows.value = grid.rows.value.filter((row) => {
			return !deletedKeys.has(JSON.stringify(props.getKey(row)));
		});
	}
	const removedCount = previousCount - grid.rows.value.length;
	grid.totalRecords.value = Math.max(0, grid.totalRecords.value - removedCount);

	const selectedRow = grid.selectedRow.value;
	if (selectedRow === null) {
		return;
	}

	if (deletedKeys.has(JSON.stringify(props.getKey(selectedRow)))) {
		grid.selectRow(null);
		return;
	}

	const selectedCell = grid.selectedCell.value;
	const rowIndex = grid.rows.value.indexOf(selectedRow);
	if (rowIndex < 0) {
		grid.selectRow(null);
	} else if (selectedCell !== null) {
		grid.selectCell(selectedRow, rowIndex, selectedCell.columnIndex);
	}
};

const deleteRowsImmediately = async (
	rows: TModel[],
): Promise<SequentialDeleteResult> => {
	if (rows.length === 0) {
		return {
			succeeded: true,
			deletedCount: 0,
		};
	}

	const keys = rows.map((item) => props.getKey(item));
	emit("delete", {
		rows,
		keys,
	});

	if (!props.autoDelete || !props.api.delete) {
		return {
			succeeded: true,
			deletedCount: 0,
		};
	}

	deleteRunning.value = true;
	deleteError.value = null;
	grid.error.value = null;
	try {
		const result = await deleteRowsSequentially(
			keys,
			(key) => props.api.delete!(key),
		);
		let reloadError: string | null = null;

		if (result.deletedCount > 0) {
			grid.clearMarkedRows();
			removeDeletedRowsLocally(rows.slice(0, result.deletedCount));
			try {
				await refreshVisibleWindow();
			} catch (error: unknown) {
				reloadError = errorText(error);
			}
		}

		if (!result.succeeded) {
			const reason = errorText(result.error);
			const message = result.deletedCount > 0
				? `${t("Grid.deletePartialFailure", {
					count: result.deletedCount,
				})} ${reason}`
				: reason;
			const completeMessage = reloadError === null
				? message
				: `${message} ${t("Grid.deleteReloadFailure", {
					error: reloadError,
				})}`;
			if (deleteConfirmVisible.value) {
				deleteError.value = completeMessage;
			} else {
				grid.error.value = completeMessage;
			}
		}

		return result;
	} finally {
		deleteRunning.value = false;
	}
};

const deleteRows = async (row: TModel | null): Promise<void> => {
	if (deleteRunning.value) {
		return;
	}

	const rows = getCommandTargetRows(row);
	if (rows.length === 0) {
		return;
	}

	if (props.autoDelete && props.api.delete && props.confirmDelete) {
		deleteError.value = null;
		deletePendingRows.value = rows;
		deleteConfirmVisible.value = true;
		return;
	}

	await deleteRowsImmediately(rows);
};

const resetDeleteDialog = (): void => {
	deletePendingRows.value = [];
	deleteError.value = null;
};

const cancelDelete = (): void => {
	if (deleteRunning.value) {
		return;
	}

	deleteConfirmVisible.value = false;
	resetDeleteDialog();
};

const confirmDeleteRows = async (): Promise<void> => {
	if (deleteRunning.value) {
		return;
	}

	const rows = [...deletePendingRows.value] as TModel[];
	deleteError.value = null;
	const result = await deleteRowsImmediately(rows);
	if (!result.succeeded) {
		deletePendingRows.value = rows.slice(result.deletedCount);
		return;
	}

	deleteConfirmVisible.value = false;
	resetDeleteDialog();
};

const getCommandContext = (
	name: string,
	row: TModel | null,
	createContext?: GridCreateContext,
): GridCommandContext<TModel, TKey> => {
	const rows = getCommandTargetRows(row);
	const keys = rows.map((item) => props.getKey(item));

	return {
		name,
		createContext,
		row,
		rows,
		keys,
		selectedRow: grid.selectedRow.value,
		selectedCell: grid.selectedCell.value,
		selectedColumn: grid.selectedColumn.value,
		markedRows: [...grid.markedRows.value],
		clearMarkedRows: grid.clearMarkedRows,
		reload: refreshVisibleWindow,
	};
};

const findVisibleCommand = (name: string): GridCommandRuntime<TModel, TKey> | null => {
	return visibleCommands.value.find((item) => item.name === name) ?? null;
};

const executeCommand = async (
	name: string,
	command?: GridCommandRuntime<TModel, TKey>,
): Promise<void> => {
	if (deleteRunning.value) {
		return;
	}

	const row = grid.selectedRow.value;
	const runtimeCommand = command ?? findVisibleCommand(name);

	if (runtimeCommand?.disabled) {
		return;
	}

	const createContext = hierarchy.enabled.value && (name === "create" || name === "createGroup")
		? hierarchy.createContext(name === "createGroup" ? "group" : "item")
		: undefined;
	const context = getCommandContext(name, row, createContext);

	emit("command", {
		name,
		createContext,
		row,
		rows: context.rows,
		keys: context.keys,
	});

	if (runtimeCommand?.handler) {
		await runtimeCommand.handler(context);

		if (!runtimeCommand.runDefault) {
			return;
		}
	}

	if (name === "toggleHierarchyView") {
		hierarchy.toggleViewMode();
		grid.setPage(0, grid.rowsPerPage.value);
		grid.selectRow(null);
		await load();
		return;
	}

	if (name === "search") {
		openSearchDialog();
		return;
	}

	if (name === "configureColumns") {
		openColumnSettings();
		return;
	}
	if (name === "resetColumnWidths") {
		await columnLayout.resetColumnWidths();
		return;
	}

	if (name === "refresh") {
		emit("refresh");
		try {
			await refreshVisibleWindow();
		} catch {
			// The collection already exposes the request error in its error panel.
			// Keep expected refresh failures out of Vue's event-handler warnings.
		}
		return;
	}

	if (name === "delete") {
		await deleteRows(row);
		return;
	}

	if (name === "edit" && startInlineEdit(row)) {
		return;
	}

	if (
		(name === "create" || name === "createGroup")
		&& await startInlineCreate(createContext)
	) {
		return;
	}

	if (await openRoute(name, row, createContext)) {
		return;
	}

	if (name === "create" || name === "createGroup") {
		emit("create", createContext);
	} else if (name === "edit" && row !== null) {
		emit("edit", row);
	} else if (name === "copy" && row !== null) {
		emit("copy", row);
	}
};

const closeReferenceSelectionWindow = (): void => {
	if (typeof window !== "undefined") {
		window.close();
	}
};

const returnReferenceSelection = (row: TModel): void => {
	const token = referenceSelectionToken.value;
	if (token === null || typeof window === "undefined") {
		return;
	}

	const message = makeReferenceSelectionMessage(token, row);

	if (typeof BroadcastChannel !== "undefined") {
		const channel = new BroadcastChannel(referenceSelectionChannelName(token));
		channel.postMessage(message);
		channel.close();
	}

	if (window.opener !== null && !window.opener.closed) {
		window.opener.postMessage(message, window.location.origin);
	}

	setTimeout(closeReferenceSelectionWindow, 0);
};

const activateRow = async (row: TModel | null): Promise<void> => {
	if (row === null || inlineEditing.value) {
		return;
	}

	grid.selectRow(row);
	emit("selectionChange", row);

	if (hierarchy.enterGroup(row)) {
		grid.setPage(0, grid.rowsPerPage.value);
		grid.selectRow(null);
		await load();
		return;
	}

	if (referenceSelectionMode.value) {
		if (hierarchy.enabled.value && !hierarchy.isSelectable(row)) {
			return;
		}

		returnReferenceSelection(row);
		return;
	}

	await executeCommand("edit");
};

const selectCurrentReferenceRow = (): void => {
	const row = grid.selectedRow.value;
	if (
		row !== null
		&& (!hierarchy.enabled.value || hierarchy.isSelectable(row))
	) {
		returnReferenceSelection(row);
	}
};

const isSearchShortcut = (event: KeyboardEvent): boolean => {
	return (event.ctrlKey || event.metaKey)
		&& !event.altKey
		&& !event.shiftKey
		&& event.key.toLowerCase() === "f";
};

const isSearchTypingCharacter = (event: KeyboardEvent): boolean => {
	return !event.ctrlKey
		&& !event.metaKey
		&& !event.altKey
		&& !event.isComposing
		&& /^[\p{L}\p{N}]$/u.test(event.key);
};

const revealStickyGridSelection = (): void => {
	const viewport = rootEl.value?.querySelector<HTMLElement>("[data-pc-section='tablecontainer'], .p-datatable-table-container");
	const row = grid.selectedRow.value;
	if (!viewport || viewport.clientHeight === 0 || row === null) {
		return;
	}

	const cell = grid.selectedCell.value;
	const rowIndex = effectiveRowSelection.value
		? grid.rows.value.indexOf(row)
		: cell?.rowIndex ?? grid.rows.value.indexOf(row);
	const cellRowIndex = cell && rowSpanFields.value.has(cell.field)
		? rowSpanStartIndices.value[rowIndex] ?? rowIndex
		: rowIndex;
	const selector = effectiveRowSelection.value
		? `[data-grid-row-index="${rowIndex}"]`
		: `[data-grid-row-index="${cellRowIndex}"][data-grid-column-index="${cell?.columnIndex ?? 0}"]`;
	const marker = viewport.querySelector<HTMLElement>(selector);
	const target = marker?.closest<HTMLElement>(effectiveRowSelection.value ? "tr" : "td");
	if (!target) {
		return;
	}

	const viewportRect = viewport.getBoundingClientRect();
	const targetRect = target.getBoundingClientRect();
	const rowRect = target.hasAttribute("rowspan")
		? viewport.querySelector(`[data-grid-row-index="${rowIndex}"]`)?.closest("tr")?.getBoundingClientRect() ?? targetRect
		: targetRect;
	const header = viewport.querySelector("thead")?.getBoundingClientRect();
	const footer = viewport.querySelector("tfoot")?.getBoundingClientRect();
	const top = Math.max(viewportRect.top + viewport.clientTop, header?.bottom ?? -Infinity);
	const bottom = Math.min(
		viewportRect.top + viewport.clientTop + viewport.clientHeight,
		footer?.top ?? Infinity,
	);

	// Scroll only this table, leaving the page and other collections in place.
	if (rowRect.top < top) {
		viewport.scrollTop = Math.max(0, viewport.scrollTop + rowRect.top - top);
	} else if (rowRect.bottom > bottom) {
		viewport.scrollTop += rowRect.bottom - bottom;
	}

	if (!effectiveRowSelection.value) {
		const left = viewportRect.left + viewport.clientLeft;
		const right = left + viewport.clientWidth;
		if (targetRect.left < left) {
			viewport.scrollLeft = Math.max(0, viewport.scrollLeft + targetRect.left - left);
		} else if (targetRect.right > right) {
			viewport.scrollLeft += targetRect.right - right;
		}
	}
};

const onRootKeydown = async (event: KeyboardEvent): Promise<void> => {
	// Keyboard events from inputs and other editor controls bubble to the grid
	// root. They belong to the control, not to collection-level shortcuts.
	if (isInteractiveGridTarget(event.target)) {
		return;
	}

	// While an inline row is being edited, suspend grid keyboard routing even
	// if focus temporarily returns to the grid root. This prevents typed text
	// from opening the search dialog and avoids command/arrow shortcuts acting
	// on the collection behind the active editor.
	if (inlineEditing.value) {
		return;
	}

	if (isSearchShortcut(event)) {
		event.preventDefault();
		openSearchDialog();
		return;
	}

	if (!searchDialogVisible.value && isSearchTypingCharacter(event)) {
		event.preventDefault();
		openSearchDialog(null, event.key);
		return;
	}

	if (
		event.key === "Enter"
		&& !event.ctrlKey
		&& !event.metaKey
		&& !event.altKey
		&& !event.shiftKey
	) {
		event.preventDefault();
		await activateRow(grid.selectedRow.value);
		return;
	}

	const commandName = findCommandByShortcut(visibleCommands.value, event);
	if (commandName !== null) {
		event.preventDefault();
		await executeCommand(commandName);
		return;
	}

	if (
		grid.isInfinite.value
		&& (event.key === "ArrowUp" || event.key === "ArrowDown")
		&& grid.selectedRow.value !== null
	) {
		const selectedKey = JSON.stringify(props.getKey(grid.selectedRow.value));
		if (!grid.rows.value.some((row) => JSON.stringify(props.getKey(row)) === selectedKey)) {
			const index = Math.min(getInfiniteViewport().first, Math.max(0, grid.rows.value.length - 1));
			const row = grid.rows.value[index];
			if (row) {
				if (effectiveRowSelection.value) {
					grid.selectRow(row);
				} else {
					grid.selectCell(row, index, grid.selectedCell.value?.columnIndex ?? 0);
				}
			}
		}
	}

	let handled = false;
	try {
		handled = grid.isInfinite.value
			? await grid.moveInfiniteCursor(event)
			: grid.handleGridArrowKey(event);
	} catch {
		failedInfiniteDirection.value = event.key === "ArrowUp" ? "previous" : "next";
		return;
	}
	if (handled) {
		emit("selectionChange", grid.selectedRow.value);
		emit("cellChange", grid.selectedCell.value);
		if (grid.isInfinite.value && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
			await nextTick();
			const selectedKey = grid.selectedRow.value ? JSON.stringify(props.getKey(grid.selectedRow.value)) : null;
			const index = grid.rows.value.findIndex((row) => JSON.stringify(props.getKey(row)) === selectedKey);
			const viewport = getInfiniteViewport();
			const visibleCount = Math.max(1, viewport.last - viewport.first);
			if (index >= 0 && (index < viewport.first || index >= viewport.last - 1)) {
				const topIndex = index < viewport.first ? index : Math.max(0, index - visibleCount + 2);
				getInfiniteScroller()?.scrollTo?.({ top: topIndex * infiniteItemSize.value, behavior: "auto" });
			}
			scheduleInfiniteViewportCheck();
		} else if (
			!grid.isInfinite.value
			&& props.stickyHeader
			&& ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(event.key)
		) {
			await nextTick();
			revealStickyGridSelection();
		}
	}
};

const onRowDoubleClick = async (event: {
	data: TModel;
}): Promise<void> => {
	await activateRow(event.data);
};

const onRowEditInit = (event: {
	data: TModel;
}): void => {
	originalRows.set(event.data, cloneGridRow(event.data));
};

const onRowEditSave = async (event: {
	data: TModel;
	newData: TModel;
}): Promise<void> => {
	if (inlineCreateRow.value === event.data) {
		if (!props.api.create) {
			return;
		}

		const baseModel = props.createModel
			? props.createModel(event.newData)
			: makeCreateModel<TModel, TNew>(event.newData, props.columns);
		const model = inlineCreateContext.value?.initialValues
			? {
				...(baseModel as object),
				...inlineCreateContext.value.initialValues,
			} as TNew
			: baseModel;

		try {
			const key = await props.api.create(model);
			emit("rowCreate", {
				key,
				model,
				row: event.newData,
			});

			inlineCreateRow.value = null;
			inlineCreateContext.value = undefined;
			inlineCreatePreviousSelection.value = null;
			editingRows.value = [];
			originalRows.delete(event.data);
			await load();
		} catch (err: unknown) {
			Object.assign(event.data, event.newData);
			grid.error.value = errorText(err);
			editingRows.value = [event.data];
		}
		return;
	}

	if (!props.api.update) {
		return;
	}

	const original = originalRows.get(event.data) ?? event.data;
	const model = makeChangedModel<TModel, TUpd>(
		original,
		event.newData,
		props.columns,
	);

	if (Object.keys(model).length === 0) {
		return;
	}

	const key = props.getKey(original);
	await props.api.update(key, model);
	emit("rowUpdate", {
		key,
		model,
		row: event.newData,
	});
	await refreshVisibleWindow();
};

const onRowEditCancel = (event: {
	data: TModel;
}): void => {
	if (inlineCreateRow.value === event.data) {
		discardInlineCreate();
		return;
	}

	originalRows.delete(event.data);
};

const columnFooter = (column: GridColumn<TModel>): string => {
	if (!column.footer) {
		return "";
	}

	if (column.footer.label) {
		return column.footer.label;
	}

	if (column.footer.aggKey) {
		const value = grid.agg.value[column.footer.aggKey];
		return value === null || value === undefined ? "" : String(value);
	}

	if (column.footer.calc) {
		const value = column.footer.calc(grid.rows.value, grid.agg.value);
		return value === null || value === undefined ? "" : String(value);
	}

	return "";
};

const focus = async (): Promise<void> => {
	await nextTick();
	focusGridRootWithoutScroll(null);
};

defineExpose<CollectionGridExpose>({
	refresh: refreshVisibleWindow,
	openColumnSettings,
	resetColumnVisibility: () => applyVisibility(),
	getVisibleColumns: () => [...visibleColumns.value],
	resetColumnWidths: columnLayout.resetColumnWidths,
	load,
	focus,
	clearMarkedRows: grid.clearMarkedRows,
	getMarkedRows: () => [...grid.markedRows.value] as object[],
	getCurrentCell: () => grid.selectedCell.value as GridCellPosition<any> | null,
	getCurrentColumn: () => grid.selectedColumn.value as GridColumn<any> | null,
	clearSearch,
});
</script>

<template>
	<div
		ref="rootEl"
		@scroll.capture="onTableScroll"
		:class="[
			'outline-none',
			grid.isInfinite.value ? 'crud-grid-infinite' : '',
			hierarchy.enabled.value
				? `crud-grid-hierarchy-${hierarchy.viewMode.value}`
				: '',
		]"
		:style="grid.isInfinite.value ? { '--crud-grid-infinite-item-size': `${infiniteItemSize}px` } : undefined"
		tabindex="0"
		@keydown="onRootKeydown"
		@pointerdown.capture="onGridRootPointerDown"
		@pointercancel.capture="clearPointerScrollPosition"
		@mousedown.capture="onGridRootMouseDown"
		@click="clearPointerScrollPosition"
		@contextmenu.capture="onGridRootContextMenu"
	>
		<GridCommandPanel
			v-if="props.showCommandPanel"
			:commands="visibleCommands"
			:showShortcuts="props.showCommandShortcuts"
			@command="executeCommand"
		>
			<template v-if="props.excelExport && !referenceSelectionMode">
				<Button
					icon="pi pi-file-excel"
					severity="success"
					size="small"
					outlined
					:title="t('Grid.excel.all')"
					:aria-label="t('Grid.excel.all')"
					aria-haspopup="menu"
					:loading="exporting"
					:disabled="exporting || grid.loading.value || inlineEditing"
					@click="excelMenu?.toggle($event)"
				/>
				<Menu ref="excelMenu" :model="excelItems" popup />
			</template>
		</GridCommandPanel>
		<div v-if="exportError" role="alert" class="mb-2 text-red-600">
			{{ t("Grid.excel.failed") }} {{ exportError }}
		</div>

		<CollectionBreadcrumbs
			v-if="hierarchy.enabled.value && hierarchy.viewMode.value === 'hierarchy'"
			:rootLabel="hierarchyRootLabel"
			:groupIcon="hierarchy.openGroupIcon.value"
			:path="hierarchy.path.value"
			:disabled="inlineEditing"
			@navigate="navigateHierarchyBreadcrumb"
		/>

		<GridSearchPanel
			:criteria="displaySearchCriteria"
			@open="openSearchCriterion"
			@remove="removeSearchCriterion"
		/>

		<div
			v-if="referenceSelectionMode"
			class="crud-grid-selection-mode"
		>
			<div class="crud-grid-selection-mode-text">
				<strong>{{ t("Grid.selectionMode.title") }}</strong>
				<span>{{ t("Grid.selectionMode.hint") }}</span>
			</div>
			<div class="crud-grid-selection-mode-actions">
				<Button
					:label="t('Grid.selectionMode.select')"
					icon="pi pi-check"
					:disabled="!canSelectCurrentReferenceRow"
					@click="selectCurrentReferenceRow"
				/>
				<Button
					:label="t('Grid.selectionMode.cancel')"
					icon="pi pi-times"
					severity="secondary"
					outlined
					@click="closeReferenceSelectionWindow"
				/>
			</div>
		</div>

		<div
			v-if="grid.error.value"
			class="crud-grid-error"
			role="alert"
		>
			{{ grid.error.value }}
			<Button
				v-if="grid.isInfinite.value"
				:label="t('Grid.infinite.retry')"
				icon="pi pi-refresh"
				severity="secondary"
				size="small"
				:disabled="grid.loading.value || grid.loadingMore.value || grid.loadingPrevious.value || inlineEditing"
				@click="retryInfiniteLoad"
			/>
		</div>

		<GridColumnsDialog
			:appendTo="props.contextMenuTarget ?? 'body'"
			v-if="props.configurableColumns"
			v-model:visible="dialogOpen"
			:columns="props.columns"
			:selected="visibleColumns.map((column) => column.field)"
			@apply="applyVisibility"
		/>
		<GridSearchDialog
			v-model:visible="searchDialogVisible"
			:columns="searchableColumns"
			:criterion="editingSearchCriterion"
			:initialField="searchInitialField"
			:initialValue="searchInitialValue"
			@apply="applySearch"
		/>

		<Dialog
			v-model:visible="deleteConfirmVisible"
			:header="t('Grid.deleteConfirmTitle')"
			:style="{ width: '28rem' }"
			:closable="!deleteRunning"
			:closeOnEscape="!deleteRunning"
			modal
			@hide="resetDeleteDialog"
		>
			<p class="crud-grid-confirm-message">
				{{ t("Grid.deleteConfirm", { count: deletePendingRows.length }) }}
			</p>
			<div
				v-if="deleteError"
				class="crud-grid-error crud-grid-delete-error"
				role="alert"
			>
				{{ deleteError }}
			</div>

			<template #footer>
				<div class="crud-grid-confirm-actions">
					<Button
						:label="t('Grid.commands.cancel')"
						:disabled="deleteRunning"
						severity="secondary"
						outlined
						@click="cancelDelete"
					/>
					<Button
						:label="t(deleteError ? 'Grid.commands.retry' : 'Grid.commands.delete')"
						:disabled="deleteRunning"
						:loading="deleteRunning"
						icon="pi pi-trash"
						severity="danger"
						@click="confirmDeleteRows"
					/>
				</div>
			</template>
		</Dialog>

		<Teleport :to="props.contextMenuTarget ?? 'body'">
			<div
				v-if="contextMenuState.visible"
				class="crud-grid-context-menu"
				:style="contextMenuStyle"
				role="menu"
				@click.stop
				@mousedown.stop
				@mouseup.stop
				@contextmenu.prevent.stop
			>
				<div
					v-if="activeContextMenuItems.length === 0"
					class="crud-grid-context-menu-empty"
				>
					No context commands
				</div>

				<button
					v-for="(item, index) in activeContextMenuItems"
					:key="`${item.label}-${index}`"
					type="button"
					class="crud-grid-context-menu-item"
					:class="{ 'crud-grid-context-menu-item-disabled': item.disabled }"
					:disabled="item.disabled"
					role="menuitem"
					@click="runContextMenuItem(item)"
				>
					<i
						v-if="item.icon"
						:class="item.icon"
					/>
					<span>{{ item.label }}</span>
				</button>
			</div>
		</Teleport>

		<div
			v-if="grid.isInfinite.value && grid.loadingPrevious.value"
			class="crud-grid-infinite-status"
			role="status"
		>
			{{ t("Grid.infinite.previous") }}
		</div>

		<slot
			name="selection-summary"
			:rows="grid.markedRows.value"
			:clear="grid.clearMarkedRows"
		/>

		<DataTable
			:key="columnLayout.tableRevision.value"
			ref="tableRef"
			v-model:editingRows="editingRows"
			:value="grid.rows.value"
			:dataKey="props.dataKey"
			:loading="grid.loading.value"
			:lazy="true"
			:paginator="props.showPaginator && !grid.isInfinite.value"
			:scrollable="tableScrollable"
			:scrollHeight="tableScrollHeight"
			:virtualScrollerOptions="infiniteVirtualScrollerOptions"
			:resizableColumns="props.resizableColumns"
			:columnResizeMode="props.columnResizeMode"
			:first="grid.first.value"
			:rows="grid.rowsPerPage.value"
			:totalRecords="grid.totalRecords.value"
			:rowsPerPageOptions="props.rowsPerPageOptions"
			:paginatorTemplate="paginatorTemplate"
			currentPageReportTemplate="{first} - {last} / {totalRecords}"
			:sortField="grid.singleSortField.value"
			:sortOrder="grid.singleSortOrder.value"
			:rowClass="resolveRowClass"
			:rowStyle="grid.isInfinite.value ? infiniteRowStyle : undefined"
			:rowGroupMode="rowSpanGroupField === undefined ? undefined : 'rowspan'"
			:groupRowsBy="rowSpanGroupField"
			:editMode="props.editMode === 'inline' ? 'row' : undefined"
			:pt="pt"
			showGridlines
			size="small"
			:tableStyle="columnLayout.tableStyle.value"
			@column-resize-end="columnLayout.resizeEnded($event, rowSpanGroupField !== undefined)"
			@page="pageChanged"
			@sort="sortChanged"
			@row-click="onRowClick"
			@row-dblclick="onRowDoubleClick"
			@row-edit-init="onRowEditInit"
			@row-edit-save="onRowEditSave"
			@row-edit-cancel="onRowEditCancel"
		>
			<template #empty>
				{{ t("Grid.empty") }}
			</template>

			<Column
				v-if="hierarchy.enabled.value"
				:pt="{ headerCell: { 'data-vcl-column-service': 'hierarchy' }, columnResizer: { style: { display: 'none' } } }"
				headerStyle="width: 2.75rem"
				bodyStyle="width: 2.75rem; text-align: center"
			>
				<template #body="{ data, index }">
					<div
						:data-grid-row-index="index"
						:class="[
							'crud-grid-hierarchy-icon',
							!inlineEditing && hierarchy.viewMode.value === 'hierarchy' && hierarchy.isGroup(data)
								? 'crud-grid-hierarchy-icon--navigable'
								: '',
						]"
						@click="onHierarchyIconClick($event, data)"
					>
						<slot
							name="hierarchy-icon"
							:data="data"
							:isGroup="hierarchy.isGroup(data)"
							:icon="hierarchy.iconForRow(data)"
							:viewMode="hierarchy.viewMode.value"
						>
							<i :class="hierarchy.iconForRow(data)" />
						</slot>
					</div>
				</template>
			</Column>

			<Column
				v-for="(column, columnIndex) in visibleColumns"
				:key="column.field"
				:columnKey="rowSpanGroupField === undefined ? undefined : column.field"
				:field="rowSpanFields.has(column.field) ? rowSpanGroupField : column.field"
				:sortField="column.sortField ?? column.field"
				:header="column.header ?? t(column.headerKey)"
				:sortable="column.sortable"
				:style="columnLayout.columnStyle(column)"
				:pt="resolveCellPassThrough(column, columnIndex)"
			>
				<template #body="{ data, index }">
					<div
						:data-grid-row-index="index"
						:data-grid-column-index="columnIndex"
						:class="[
							'crud-grid-cell-content',
							column.align === 'right' ? 'crud-grid-cell-content--right' : '',
							column.align === 'center' ? 'crud-grid-cell-content--center' : '',
							!effectiveRowSelection && isSelectedCell(index, columnIndex) ? 'crud-grid-cell-current-marker' : '',
						]"
						@click="onCellClick(data, index, columnIndex, $event)"
					>
						<slot
							:name="`body-${column.field}`"
							:data="data"
							:field="column.field"
							:value="data[column.field]"
						>
							<GridCellValue :row="data" :column="column" />
						</slot>
					</div>
				</template>

				<template
					v-if="props.editMode === 'inline' && column.editable"
					#editor="{ data, field }"
				>
					<slot
						:name="`editor-${column.field}`"
						:data="getReactiveGridEditRow(data)"
						:field="field"
						:value="getReactiveGridEditRow(data)[field]"
						:updateValue="(value:any) => applyGridInlineValue(data, column, value)"
					>
						<GridFieldEditor
							:column="column"
							:row="getReactiveGridEditRow(data)"
							:modelValue="getReactiveGridEditRow(data)[field]"
							:projectedValue="column.referenceField ? getReactiveGridEditRow(data)[column.referenceField] : undefined"
							:class="column.dataType === 'boolean' && !column.editorComponent ? undefined : 'crud-grid-editor-control'"
							@update:modelValue="applyGridInlineValue(data, column, $event)"
						/>
					</slot>
				</template>

				<template #footer>
					<slot
						:name="`footer-${column.field}`"
						:rows="grid.rows.value"
						:agg="grid.agg.value"
						:column="column"
					>
						{{ columnFooter(column) }}
					</slot>
				</template>
			</Column>

			<Column
				v-if="props.editMode === 'inline' && !referenceSelectionMode"
				:pt="{ headerCell: { 'data-vcl-column-service': 'editor' }, columnResizer: { style: { display: 'none' } } }"
				:rowEditor="true"
				headerStyle="width: 7rem"
				bodyStyle="text-align: center"
			>
				<template #header>
					<i class="pi pi-pencil" />
				</template>
			</Column>
		</DataTable>

		<div
			v-if="grid.isInfinite.value && !grid.loading.value && !grid.error.value"
			class="crud-grid-infinite-status"
			role="status"
		>
			<span v-if="grid.loadingMore.value">{{ t("Grid.infinite.loading") }}</span>
			<span v-else-if="!grid.hasNext.value">{{ t("Grid.infinite.end") }}</span>
		</div>

	</div>
</template>


<style scoped>
.crud-grid-infinite-status {
	color: var(--p-text-muted-color, rgb(107 114 128));
	font-size: 0.875rem;
	min-height: 1.75rem;
	padding: 0.25rem 0;
}

.crud-grid-infinite :deep(.p-datatable-tbody > tr > td) {
	box-sizing: border-box;
	height: var(--crud-grid-infinite-item-size);
	padding-bottom: 0;
	padding-top: 0;
}

.crud-grid-infinite :deep(.p-datatable-tbody > tr > td > *) {
	box-sizing: border-box;
	max-height: calc(var(--crud-grid-infinite-item-size) - 2px);
	min-height: 0;
}

.crud-grid-infinite .crud-grid-cell-content,
.crud-grid-infinite .crud-grid-hierarchy-icon {
	box-sizing: border-box;
	max-height: calc(var(--crud-grid-infinite-item-size) - 2px);
	min-height: 0;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.crud-grid-selection-mode {
	align-items: center;
	background: var(--p-blue-50, rgb(239 246 255));
	border: 1px solid var(--p-blue-200, rgb(191 219 254));
	border-radius: var(--p-border-radius-md, 0.375rem);
	display: flex;
	gap: 1rem;
	justify-content: space-between;
	margin-bottom: 0.75rem;
	padding: 0.5rem 0.75rem;
}

.crud-grid-selection-mode-text {
	display: flex;
	flex-direction: column;
	font-size: 0.875rem;
	gap: 0.125rem;
}

.crud-grid-selection-mode-actions {
	display: flex;
	flex: 0 0 auto;
	gap: 0.5rem;
}

:deep(.crud-grid-row-new > td) {
	background: var(--p-green-50, rgb(240 253 244));
}

:deep(.crud-grid-row-selectable) {
	cursor: pointer;
}

:deep(.crud-grid-row-not-selectable) {
	cursor: default;
}

:deep(.crud-grid-row-group > td) {
	font-size: var(--crud-grid-group-font-size, 1.05em);
	font-weight: var(--crud-grid-group-font-weight, 600);
}

.crud-grid-hierarchy-icon {
	align-items: center;
	display: flex;
	justify-content: center;
	min-height: 1.75rem;
	padding: 0.25rem;
}

.crud-grid-hierarchy-icon--navigable {
	cursor: pointer;
}

.crud-grid-error {
	background: var(--p-red-50, rgb(254 242 242));
	border: 1px solid var(--p-red-200, rgb(254 202 202));
	border-radius: var(--p-border-radius-md, 0.375rem);
	color: var(--p-red-700, rgb(185 28 28));
	font-size: 0.875rem;
	margin-bottom: 0.75rem;
	padding: 0.5rem 0.75rem;
}

.crud-grid-confirm-message {
	color: var(--p-text-muted-color, rgb(55 65 81));
	font-size: 0.875rem;
	line-height: 1.5rem;
	margin: 0;
}

.crud-grid-delete-error {
	margin-bottom: 0;
	margin-top: 0.75rem;
}

.crud-grid-confirm-actions {
	display: flex;
	gap: 0.5rem;
	justify-content: flex-end;
}

.crud-grid-cell-content {
	display: block;
	min-height: 1.75rem;
	padding: 0.25rem 0.5rem;
	width: 100%;
}

.crud-grid-cell-content--right {
	text-align: right;
}

.crud-grid-cell-content--center {
	text-align: center;
}

.crud-grid-editor-control {
	width: 100%;
}

:deep(.crud-grid-row-marked > td:where(:not([rowspan]))),
:deep(.p-datatable-tbody > tr.crud-grid-row-marked > td[rowspan].crud-grid-cell-span-marked) {
	background-color: rgb(254 249 195) !important;
}

:deep(.crud-grid-row-current > td:where(:not([rowspan]))) {
	background-color: rgb(239 246 255) !important;
}

:deep(.crud-grid-row-current.crud-grid-row-marked > td:where(:not([rowspan]))) {
	background-color: rgb(254 240 138) !important;
}

:deep(.p-datatable-tbody > tr > td.crud-grid-cell-current),
:deep(.p-datatable-tbody > tr > td:has(> .crud-grid-cell-current-marker)) {
	position: relative;
	z-index: 1;
	box-shadow: inset 0 0 0 2px rgb(59 130 246);
}

.crud-grid-context-menu {
	position: fixed !important;
	z-index: 2147483647 !important;
	min-width: 12rem;
	max-width: 24rem;
	overflow: hidden;
	border: 1px solid rgb(229 231 235);
	border-radius: 0.5rem;
	background: white;
	color: rgb(17 24 39);
	box-shadow: 0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1);
	padding: 0.25rem;
	pointer-events: auto;
}

.crud-grid-context-menu-empty {
	padding: 0.5rem 0.75rem;
	font-size: 0.875rem;
	color: rgb(107 114 128);
	white-space: nowrap;
}

.crud-grid-context-menu-item {
	display: flex;
	width: 100%;
	align-items: center;
	gap: 0.5rem;
	border: 0;
	border-radius: 0.375rem;
	background: transparent;
	padding: 0.5rem 0.75rem;
	text-align: left;
	font-size: 0.875rem;
	cursor: pointer;
}

.crud-grid-context-menu-item:hover:not(:disabled) {
	background: rgb(243 244 246);
}

.crud-grid-context-menu-item-disabled {
	opacity: 0.5;
	cursor: not-allowed;
}


:deep(.p-datatable-tbody > tr.crud-grid-row-current) {
	outline: none !important;
}

:deep(.p-datatable-tbody > tr.crud-grid-row-current > td) {
	border-color: rgb(191 219 254) !important;
}

:deep(.p-datatable-tbody > tr.crud-grid-row-current > td:first-child) {
	position: relative;
}

:deep(.p-datatable-tbody > tr.crud-grid-row-current > td:first-child::before) {
	position: absolute;
	top: 0;
	bottom: 0;
	left: 0;
	width: 3px;
	background: rgb(59 130 246);
	content: "";
}

</style>
