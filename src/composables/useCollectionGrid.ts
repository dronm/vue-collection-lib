import {
	computed,
	onBeforeUnmount,
	onMounted,
	ref,
	shallowRef,
	watch,
	type Ref,
} from "vue";

import {
	SortDirect,
	type CollectionParams,
	type CollectionSorter,
} from "../types/collection";
import type {
	CollectionGridApi,
	GridCellPosition,
	GridColumn,
	GridSearchCriterion,
} from "../components/crudGrid/types";
import type { InfiniteScrollOptions } from "../types/infiniteCollection";
import { useInfiniteCollection } from "./useInfiniteCollection";
import { errorText } from "../utils/errorText";
import {
	readCollectionGridState,
	writeCollectionGridState,
} from "../components/crudGrid/state";

interface UseCollectionGridOptions<
	TModel extends object,
	TKey,
	TNew,
	TUpd extends object,
	TDetailModel = TModel,
> {
	api: CollectionGridApi<TModel, TKey, TNew, TUpd, TDetailModel>;
	columns: Ref<GridColumn<TModel>[]>;
	cursorColumns?: Ref<GridColumn<TModel>[]>;
	persistColumnField?: Ref<boolean>;
	getKey: (row: TModel) => TKey;
	stateKey?: string;
	initialParams?: CollectionParams;
	baseParams?: Ref<CollectionParams | undefined>;
	defaultSorter?: CollectionSorter[];
	pageSize?: number;
	rowSelection?: boolean;
	dataKey?: string;
	infiniteScroll?: Ref<InfiniteScrollOptions<TModel> | undefined>;
	canEvict?: () => boolean;
}

interface SelectRowOptions {
	resetMarkAnchor?: boolean;
}

const makeStableKey = (key: unknown): string => {
	return JSON.stringify(key);
};

const clamp = (
	value: number,
	min: number,
	max: number,
): number => {
	return Math.min(Math.max(value, min), max);
};

const cloneSorter = (
	sorter: CollectionSorter[] | undefined,
): CollectionSorter[] => {
	return sorter?.map((item) => ({ ...item })) ?? [];
};

const hasSorter = (
	sorter: CollectionSorter[] | undefined,
): sorter is CollectionSorter[] => {
	return Array.isArray(sorter) && sorter.length > 0;
};

const mergeSorter = (
	fixedSorter: CollectionSorter[] | undefined,
	userSorter: CollectionSorter[] | undefined,
): CollectionSorter[] => {
	const result: CollectionSorter[] = [];
	const fixedFields = new Set<string>();

	for (const item of fixedSorter ?? []) {
		if (fixedFields.has(item.f)) {
			continue;
		}

		result.push({ ...item });
		fixedFields.add(item.f);
	}

	for (const item of userSorter ?? []) {
		if (!fixedFields.has(item.f)) {
			result.push({ ...item });
		}
	}

	return result;
};

export const useCollectionGrid = <
	TModel extends object,
	TKey,
	TNew,
	TUpd extends object,
	TDetailModel = TModel,
>(
	options: UseCollectionGridOptions<TModel, TKey, TNew, TUpd, TDetailModel>,
) => {
	const savedState = readCollectionGridState(options.stateKey);
	const rows = shallowRef<TModel[]>([]);
	const agg = ref<Record<string, unknown>>({});
	const loading = ref(false);
	const error = ref<string | null>(null);
	const initialSorter = hasSorter(savedState?.sorter)
		? cloneSorter(savedState?.sorter)
		: hasSorter(options.initialParams?.sorter)
			? cloneSorter(options.initialParams?.sorter)
			: cloneSorter(options.defaultSorter);
	const first = ref(savedState?.first ?? options.initialParams?.from ?? 0);
	const rowsPerPage = ref(savedState?.rowsPerPage ?? options.initialParams?.count ?? options.pageSize ?? 20);
	const sorter = ref<CollectionSorter[]>(initialSorter);
	const searchCriteria = ref<GridSearchCriterion[]>(savedState?.searchCriteria ?? []);
	const totalRecords = ref(0);
	const selectedRow = shallowRef<TModel | null>(null);
	const selectedCell = shallowRef<GridCellPosition<TModel> | null>(null);
	const markedKeySet = ref<Set<string>>(new Set(savedState?.markedKeys ?? []));
	const markAnchorKey = ref<string | null>(savedState?.markAnchorKey ?? null);
	const isInfinite = computed(() => options.infiniteScroll?.value !== undefined);
	const infiniteConfig = computed(() => {
		const config = options.infiniteScroll?.value;
		return config ? {
			...config,
			keyFields: config.keyFields ?? (options.dataKey ? [options.dataKey] : undefined),
		} : undefined;
	});
	const markedRowCache = new Map<string, TModel>();

	const rowKey = (row: TModel): string => {
		return makeStableKey(options.getKey(row));
	};

	const requestParams = computed<CollectionParams>(() => {
		const searchFilters = searchCriteria.value.flatMap((item) => {
			return item.filters ?? [item.filter];
		});
		const filter = [
			...(options.initialParams?.filter ?? []),
			...(options.baseParams?.value?.filter ?? []),
			...searchFilters,
		];
		const effectiveSorter = mergeSorter(
			options.baseParams?.value?.sorter,
			sorter.value,
		);
		const where = [options.initialParams?.where, options.baseParams?.value?.where]
			.filter((item) => item !== undefined);

		return {
			...options.initialParams,
			...options.baseParams?.value,
			from: first.value,
			count: rowsPerPage.value,
			filter: filter.length > 0 ? filter : undefined,
			sorter: effectiveSorter.length > 0 ? effectiveSorter : undefined,
			...(where.length > 0 ? { where: where.length === 1 ? where[0] : { and: where } } : {}),
		};
	});

	const infinite = useInfiniteCollection<TModel, TKey>({
		api: options.api,
		rows,
		agg,
		params: requestParams,
		config: infiniteConfig,
		columns: options.cursorColumns ?? options.columns,
		getKey: options.getKey,
		canEvict: options.canEvict,
	});

	watch(infinite.loadingInitial, (value) => {
		if (isInfinite.value) {
			loading.value = value;
		}
	}, { flush: "sync" });
	watch(infinite.error, (value) => {
		if (isInfinite.value) {
			error.value = value;
		}
	}, { flush: "sync" });

	const singleSortField = computed(() => sorter.value[0]?.f ?? undefined);
	const singleSortOrder = computed(() => {
		if (!sorter.value[0]) {
			return undefined;
		}

		return sorter.value[0].d === SortDirect.ASC ? 1 : -1;
	});

	const markedRows = computed(() => {
		if (isInfinite.value) {
			return Array.from(markedKeySet.value)
				.map((key) => rows.value.find((row) => rowKey(row) === key) ?? markedRowCache.get(key))
				.filter((row): row is TModel => row !== undefined);
		}
		return rows.value.filter((row) => markedKeySet.value.has(rowKey(row)));
	});

	const selectedRowIndex = computed(() => {
		return selectedRow.value ? rows.value.indexOf(selectedRow.value) : -1;
	});

	const selectedColumn = computed(() => {
		if (selectedCell.value === null) {
			return null;
		}

		return options.columns.value[selectedCell.value.columnIndex] ?? null;
	});

	let selectionSaveTimer: ReturnType<typeof setTimeout> | undefined;
	const saveState = (): void => {
		if (selectionSaveTimer !== undefined) {
			clearTimeout(selectionSaveTimer);
			selectionSaveTimer = undefined;
		}
		writeCollectionGridState(options.stateKey, {
			first: first.value,
			rowsPerPage: rowsPerPage.value,
			sorter: sorter.value.map((item) => ({ ...item })),
			selectedKey: selectedRow.value ? rowKey(selectedRow.value) : undefined,
			markedKeys: Array.from(markedKeySet.value),
			markAnchorKey: markAnchorKey.value ?? undefined,
			selectedCell: selectedCell.value
				? {
					rowIndex: selectedCell.value.rowIndex,
					columnIndex: selectedCell.value.columnIndex,
					...(options.persistColumnField?.value ? { field: selectedCell.value.field } : {}),
				}
				: undefined,
			searchCriteria: searchCriteria.value.map((item) => ({ ...item })),
		});
	};

	// Cursor movement can repeat many times before the browser paints. Persist
	// only the latest position, keeping search, paging and marking writes immediate.
	watch(options.columns, (columns, previous) => {
		const cell = selectedCell.value;
		if (!cell) {
			return;
		}
		const positions = new Map(previous.map((column, index) => [column.field, index]));
		const distance = (index: number): number => Math.abs((positions.get(columns[index].field) ?? index) - cell.columnIndex);
		const sameField = columns.findIndex((column) => column.field === cell.field);
		if (sameField === cell.columnIndex) {
			return;
		}
		const index = sameField >= 0 ? sameField : columns.reduce((best, _, i) => distance(i) < distance(best) ? i : best, 0);
		selectedCell.value = columns.length ? { ...cell, columnIndex: index, field: columns[index].field } : null;
		scheduleSelectionSave();
	});

	const scheduleSelectionSave = (): void => {
		if (!options.stateKey || selectionSaveTimer !== undefined) {
			return;
		}
		selectionSaveTimer = setTimeout(() => {
			selectionSaveTimer = undefined;
			saveState();
		}, 80);
	};
	const flushSelectionSave = (): void => {
		if (selectionSaveTimer !== undefined) {
			saveState();
		}
	};

	const setSearchCriteria = (criteria: GridSearchCriterion[]): void => {
		if (isInfinite.value) {
			clearMarkedRows();
		}
		searchCriteria.value = criteria.map((item) => ({ ...item }));
		first.value = 0;
		saveState();
	};

	const upsertSearchCriterion = (criterion: GridSearchCriterion): void => {
		const next = searchCriteria.value
			.filter((item) => item.id !== criterion.id && item.field !== criterion.field);

		next.push({ ...criterion });
		setSearchCriteria(next);
	};

	const removeSearchCriterion = (id: string): void => {
		setSearchCriteria(searchCriteria.value.filter((item) => item.id !== id));
	};

	const clearSearchCriteria = (): void => {
		setSearchCriteria([]);
	};

	const setMarkedKeys = (keys: Set<string>): void => {
		if (isInfinite.value) {
			for (const key of markedRowCache.keys()) {
				if (!keys.has(key)) {
					markedRowCache.delete(key);
				}
			}
			for (const row of rows.value) {
				if (keys.has(rowKey(row))) {
					markedRowCache.set(rowKey(row), row);
				}
			}
		}
		markedKeySet.value = new Set(keys);
		saveState();
	};

	const clearMarkedRows = (): void => {
		markedRowCache.clear();
		markedKeySet.value = new Set();
		saveState();
	};

	const isRowMarked = (row: TModel): boolean => {
		return markedKeySet.value.has(rowKey(row));
	};

	const toggleRowMark = (row: TModel): void => {
		const next = new Set(markedKeySet.value);
		const key = rowKey(row);

		if (next.has(key)) {
			next.delete(key);
		} else {
			next.add(key);
		}

		markAnchorKey.value = key;
		setMarkedKeys(next);
	};

	const toggleRowMarks = (targetRows: readonly TModel[]): void => {
		const keys = targetRows.map(rowKey);
		const next = new Set(markedKeySet.value);
		if (keys.every((key) => next.has(key))) {
			keys.forEach((key) => next.delete(key));
		} else {
			keys.forEach((key) => next.add(key));
		}
		setMarkedKeys(next);
	};

	const markAllVisibleRows = (): void => {
		const next = new Set(markedKeySet.value);
		rows.value.forEach((row) => {
			next.add(rowKey(row));
		});
		setMarkedKeys(next);
	};

	const getMarkAnchorIndex = (fallbackIndex: number): number => {
		if (markAnchorKey.value === null) {
			return fallbackIndex;
		}

		const index = rows.value.findIndex((row) => rowKey(row) === markAnchorKey.value);
		return index >= 0 ? index : fallbackIndex;
	};

	const markRowRange = (
		fromIndex: number,
		toIndex: number,
		append: boolean,
	): void => {
		if (rows.value.length === 0) {
			return;
		}

		const start = Math.min(fromIndex, toIndex);
		const end = Math.max(fromIndex, toIndex);
		const next = append ? new Set(markedKeySet.value) : new Set<string>();

		for (let index = start; index <= end; index += 1) {
			const row = rows.value[index];
			if (row) {
				next.add(rowKey(row));
			}
		}

		setMarkedKeys(next);
	};

	const markRangeToRow = (
		row: TModel,
		append: boolean,
	): void => {
		const currentIndex = rows.value.indexOf(row);
		if (currentIndex < 0) {
			return;
		}

		const anchorIndex = getMarkAnchorIndex(currentIndex);
		markRowRange(anchorIndex, currentIndex, append);
	};

	const restoreSelection = (): boolean => {
		const selectedKey = selectedRow.value
			? rowKey(selectedRow.value)
			: savedState?.selectedKey;

		if (!selectedKey) {
			return false;
		}

		const row = rows.value.find((item) => {
			return rowKey(item) === selectedKey;
		});

		if (!row) {
			return false;
		}

		selectedRow.value = row;

		const savedCell = selectedCell.value ?? savedState?.selectedCell;
		if (savedCell) {
			const rowIndex = rows.value.indexOf(row);
			const restored = options.columns.value.findIndex((column) => column.field === savedCell.field);
			const columnIndex = restored >= 0 ? restored : Math.min(
				savedCell.columnIndex,
				Math.max(options.columns.value.length - 1, 0),
			);
			const column = options.columns.value[columnIndex];

			if (column) {
				selectedCell.value = {
					rowIndex,
					columnIndex,
					field: column.field,
					row,
				};
			}
		}

		return true;
	};

	const ensureSelection = (): void => {
		if (rows.value.length === 0) {
			selectedRow.value = null;
			selectedCell.value = null;
			return;
		}

		if (restoreSelection()) {
			return;
		}

		const row = rows.value[0];
		if (!row) {
			return;
		}

		if (options.rowSelection ?? true) {
			selectRow(row);
			return;
		}

		selectCell(row, 0, 0);
	};

	let loadGeneration = 0;
	const load = async (): Promise<void> => {
		const generation = ++loadGeneration;
		if (isInfinite.value) {
			await infinite.load();
			if (generation === loadGeneration) {
				totalRecords.value = Number(agg.value.tot_count ?? 0);
				ensureSelection();
				saveState();
			}
			return;
		}
		loading.value = true;
		error.value = null;

		try {
			const response = await options.api.list(requestParams.value);
			if (!response) {
				return;
			}

			rows.value = response.rows as TModel[];
			agg.value = response.agg as unknown as Record<string, unknown>;
			totalRecords.value = response.agg.tot_count;
			ensureSelection();
			saveState();
		} catch (err: unknown) {
			error.value = errorText(err); // instanceof Error ? err.message : String(err);
			throw err;
		} finally {
			loading.value = false;
		}
	};

	const refresh = async (anchor?: TModel): Promise<void> => {
		if (!isInfinite.value) {
			await load();
			return;
		}
		await infinite.refresh(anchor);
		if (!restoreSelection()) {
			ensureSelection();
		}
		saveState();
	};

	const removeRows = (deletedRows: TModel[]): void => {
		const keys = new Set(deletedRows.map(rowKey));
		setMarkedKeys(new Set(Array.from(markedKeySet.value).filter((key) => !keys.has(key))));
		if (isInfinite.value) {
			infinite.removeRows(deletedRows);
		} else {
			rows.value = rows.value.filter((row) => !keys.has(rowKey(row)));
		}
		if (selectedRow.value && keys.has(rowKey(selectedRow.value))) {
			selectRow(null);
		}
	};

	watch(rows, (next, previous) => {
		if (!isInfinite.value) {
			return;
		}
		for (const row of [...previous, ...next]) {
			if (markedKeySet.value.has(rowKey(row))) {
				markedRowCache.set(rowKey(row), row);
			}
		}
		if (selectedRow.value !== null) {
			const index = next.findIndex((row) => rowKey(row) === rowKey(selectedRow.value!));
			if (index >= 0) {
				selectedRow.value = next[index];
			}
			if (selectedCell.value !== null) {
				selectedCell.value = { ...selectedCell.value, rowIndex: index, row: selectedRow.value };
			}
		}
	}, { flush: "sync" });

	const setPage = (
		newFirst: number,
		newRowsPerPage: number,
	): void => {
		first.value = newFirst;
		rowsPerPage.value = newRowsPerPage;
		clearMarkedRows();
	};

	const setSorter = (newSorter: CollectionSorter[]): void => {
		sorter.value = newSorter;
		first.value = 0;
		if (!isInfinite.value || infiniteConfig.value?.virtual !== false) {
			clearMarkedRows();
		}
	};

	const selectRow = (
		row: TModel | null,
		selectOptions: SelectRowOptions = {},
	): void => {
		const resetMarkAnchor = selectOptions.resetMarkAnchor ?? true;
		const nextAnchor = resetMarkAnchor
			? row === null ? null : rowKey(row)
			: markAnchorKey.value;
		if (
			selectedRow.value === row
			&& (row !== null || selectedCell.value === null)
			&& markAnchorKey.value === nextAnchor
		) {
			return;
		}
		selectedRow.value = row;

		if (row === null) {
			selectedCell.value = null;
			if (resetMarkAnchor) {
				markAnchorKey.value = null;
			}
		} else if (resetMarkAnchor) {
			markAnchorKey.value = rowKey(row);
		}

		scheduleSelectionSave();
	};

	const selectCell = (
		row: TModel,
		rowIndex: number,
		columnIndex: number,
		selectOptions: SelectRowOptions = {},
	): void => {
		const column = options.columns.value[columnIndex];
		if (!column) {
			return;
		}
		const nextAnchor = selectOptions.resetMarkAnchor === false
			? markAnchorKey.value
			: rowKey(row);
		const current = selectedCell.value;
		if (
			selectedRow.value === row
			&& current?.row === row
			&& current.rowIndex === rowIndex
			&& current.columnIndex === columnIndex
			&& current.field === column.field
			&& markAnchorKey.value === nextAnchor
		) {
			return;
		}

		selectedRow.value = row;
		selectedCell.value = {
			rowIndex,
			columnIndex,
			field: column.field,
			row,
		};
		markAnchorKey.value = nextAnchor;
		scheduleSelectionSave();
	};

	const moveCursor = (
		dRow: number,
		dColumn: number,
		event?: KeyboardEvent,
	): void => {
		if (rows.value.length === 0) {
			return;
		}

		if (options.rowSelection ?? true) {
			const currentIndex = selectedRowIndex.value >= 0
				? selectedRowIndex.value
				: 0;
			const nextIndex = clamp(currentIndex + dRow, 0, rows.value.length - 1);
			const currentRow = rows.value[currentIndex];
			const nextRow = rows.value[nextIndex];

			if (!nextRow) {
				return;
			}

			if (event?.shiftKey && currentRow && markAnchorKey.value === null) {
				markAnchorKey.value = rowKey(currentRow);
			}

			selectRow(nextRow, {
				resetMarkAnchor: !event?.shiftKey,
			});

			if (event?.shiftKey) {
				const anchorIndex = getMarkAnchorIndex(currentIndex);
				markRowRange(anchorIndex, nextIndex, event.ctrlKey || event.metaKey);
			}

			return;
		}

		const currentRow = selectedCell.value?.rowIndex ?? 0;
		const currentColumn = selectedCell.value?.columnIndex ?? 0;
		const nextRow = clamp(currentRow + dRow, 0, rows.value.length - 1);
		const nextColumn = clamp(currentColumn + dColumn, 0, options.columns.value.length - 1);

		selectCell(rows.value[nextRow], nextRow, nextColumn);
	};

	const handleGridArrowKey = (event: KeyboardEvent): boolean => {
		if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
			markAllVisibleRows();
			event.preventDefault();
			return true;
		}

		if ((event.ctrlKey || event.metaKey) && (event.key === " " || event.code === "Space")) {
			if (selectedRow.value) {
				toggleRowMark(selectedRow.value);
			}
			event.preventDefault();
			return true;
		}

		if (event.key === "Escape" && markedKeySet.value.size > 0) {
			clearMarkedRows();
			event.preventDefault();
			return true;
		}

		switch (event.key) {
			case "ArrowUp":
				moveCursor(-1, 0, event);
				break;
			case "ArrowDown":
				moveCursor(1, 0, event);
				break;
			case "ArrowLeft":
				moveCursor(0, -1, event);
				break;
			case "ArrowRight":
				moveCursor(0, 1, event);
				break;
			default:
				return false;
		}

		event.preventDefault();
		return true;
	};

	let keyboardPending = false;
	const moveInfiniteCursor = async (event: KeyboardEvent): Promise<boolean> => {
		if (!isInfinite.value || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) {
			return handleGridArrowKey(event);
		}
		event.preventDefault();
		if (keyboardPending || options.canEvict?.() === false) {
			return true;
		}
		const direction = event.key === "ArrowDown" ? 1 : -1;
		const currentIndex = selectedRowIndex.value;
		const atBoundary = direction > 0
			? currentIndex === rows.value.length - 1 && infinite.hasNext.value
			: currentIndex === 0 && infinite.hasPrevious.value;
		if (atBoundary) {
			keyboardPending = true;
			const selectedKey = selectedRow.value ? rowKey(selectedRow.value) : null;
			const columnIndex = selectedCell.value?.columnIndex ?? 0;
			try {
				infinite.setVisibleRange(Math.max(currentIndex, 0), Math.max(currentIndex, 0));
				if (direction > 0) {
					await infinite.loadNext();
				} else {
					await infinite.loadPrevious();
				}
				const index = selectedKey === null ? -1 : rows.value.findIndex((row) => rowKey(row) === selectedKey);
				if (index >= 0 && selectedRow.value && rowKey(selectedRow.value) === selectedKey) {
					if (options.rowSelection ?? true) {
						selectRow(rows.value[index], { resetMarkAnchor: !event.shiftKey });
					} else {
						selectCell(rows.value[index], index, columnIndex);
					}
					moveCursor(direction, 0, event);
				}
			} finally {
				keyboardPending = false;
			}
		} else {
			moveCursor(direction, 0, event);
		}
		return true;
	};

	onMounted(() => {
		if (typeof window !== "undefined") {
			window.addEventListener("pagehide", flushSelectionSave);
		}
		if (isInfinite.value) {
			// Initial failures are rendered by the grid and retried explicitly.
			void load().catch(() => undefined);
			return;
		}
		// Loading failures are already presented through error; do not reject
		// Vue's mounted hook for a recoverable collection request failure.
		void load().catch(() => undefined);
	});
	onBeforeUnmount(() => {
		flushSelectionSave();
		if (typeof window !== "undefined") {
			window.removeEventListener("pagehide", flushSelectionSave);
		}
		infinite.dispose();
	});
	watch(requestParams, saveState, { deep: true });

	return {
		requestParams,
		rows,
		agg,
		searchCriteria,
		loading,
		error,
		first,
		rowsPerPage,
		sorter,
		totalRecords,
		selectedRow,
		selectedCell,
		selectedColumn,
		markedRows,
		markedKeySet,
		markAnchorKey,
		singleSortField,
		singleSortOrder,
		load,
		refresh,
		removeRows,
		isInfinite,
		loadingMore: infinite.loadingNext,
		loadingPrevious: infinite.loadingPrevious,
		hasNext: infinite.hasNext,
		hasPrevious: infinite.hasPrevious,
		loadNext: infinite.loadNext,
		loadPrevious: infinite.loadPrevious,
		setVisibleRange: infinite.setVisibleRange,
		infiniteChange: infinite.change,
		infiniteRevision: infinite.revision,
		moveInfiniteCursor,
		setPage,
		setSorter,
		selectRow,
		selectCell,
		isRowMarked,
		clearMarkedRows,
		toggleRowMark,
		toggleRowMarks,
		markRangeToRow,
		markAllVisibleRows,
		setSearchCriteria,
		upsertSearchCriterion,
		removeSearchCriterion,
		clearSearchCriteria,
		handleGridArrowKey,
	};
};
