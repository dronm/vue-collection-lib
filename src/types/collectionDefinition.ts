import type { GenericSchema } from "valibot";

import type { ExcelExport, CollectionParams, CollectionSorter } from "./collection";
import type { InfiniteScrollOptions } from "./infiniteCollection";
import type {
	CollectionGridApi,
	GridColumn,
	GridColumnResizeMode,
	GridCommand,
	GridCreateContext,
	GridEditMode,
	GridHierarchyConfig,
	GridRouteConfig,
} from "../components/crudGrid/types";

export interface CollectionDefinition<
	TModel extends object,
	TKey,
	TNew = unknown,
	TUpd extends object = Record<string, unknown>,
	TDetailModel = TModel,
> {
	titleKey: string;
	api: CollectionGridApi<TModel, TKey, TNew, TUpd, TDetailModel>;
	columns: GridColumn<TModel>[];
	dataKey: string;
	getKey: (row: TModel) => TKey;
	routes?: GridRouteConfig<TModel>;
	commands?: GridCommand<TModel, TKey>[];
	editMode?: GridEditMode;
	createRow?: (context?: GridCreateContext) => TModel;
	createModel?: (row: TModel) => TNew;
	/** Validation shared by metadata-driven creation forms. */
	createSchema?: GenericSchema<TNew>;
	validateCreate?: (model: TNew, row: TModel) => TNew | void | Promise<TNew | void>;
	/** Loads the authoritative saved detail when api.detail is unavailable or needs adaptation. */
	loadCreated?: (key: TKey) => Promise<TDetailModel>;
	baseParams?: CollectionParams;
	defaultSorter?: CollectionSorter[];
	hierarchy?: GridHierarchyConfig<TModel>;
	stateKey?: string;
	pageSize?: number;
	/** Keep column headers visible in a bounded table viewport. Defaults to false. */
	stickyHeader?: boolean;
	/** Table viewport height when sticky headers or infinite scrolling are enabled. Defaults to "32rem". */
	scrollHeight?: string;
	/** Enable native column resizing; defaults to false. Widths persist when stateKey is set. */
	configurableColumns?: boolean;
	resizableColumns?: boolean;
	/** Expand the table, or fit by adjusting the adjacent column. Defaults to expand. */
	columnResizeMode?: GridColumnResizeMode;
	/** Opt in to buffered cursor scrolling. Omit to retain ordinary pagination. */
	excelExport?: ExcelExport<TModel>;
	infiniteScroll?: InfiniteScrollOptions<TModel>;
	showCommandShortcuts?: boolean;
}

export const defineCollection = <
	TModel extends object,
	TKey,
	TNew = unknown,
	TUpd extends object = Record<string, unknown>,
	TDetailModel = TModel,
>(
	definition: CollectionDefinition<TModel, TKey, TNew, TUpd, TDetailModel>,
): CollectionDefinition<TModel, TKey, TNew, TUpd, TDetailModel> => definition;
