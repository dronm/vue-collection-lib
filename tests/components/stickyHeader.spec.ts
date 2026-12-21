import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { h } from "vue";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { createMemoryHistory, createRouter } from "vue-router";
import PrimeVue from "primevue/config";
import DataTable from "primevue/datatable";

import CollectionGrid from "../../src/components/crudGrid/CollectionGrid.vue";
import CollectionListPage from "../../src/components/crudGrid/CollectionListPage.vue";
import type { CollectionGridExpose, GridColumn } from "../../src/components/crudGrid/types";
import { defineCollection } from "../../src/types/collectionDefinition";
import type { CollectionParams } from "../../src/types/collection";
import en from "../../src/locales/en";

interface TestRow {
	id: number;
	name: string;
}

const records: TestRow[] = Array.from({ length: 6 }, (_, index) => ({
	id: index + 1,
	name: `Item ${index + 1}`,
}));
const columns: GridColumn<TestRow>[] = [
	{ field: "id", headerKey: "ID", dataType: "number", sortable: true },
	{ field: "name", headerKey: "Name", dataType: "string", sortable: true },
];
const makeCollection = () => defineCollection({
	titleKey: "Items",
	api: {
		list: vi.fn(async (params: CollectionParams = {}) => ({
			rows: records.slice(params.from ?? 0, (params.from ?? 0) + (params.count ?? 20)),
			agg: { tot_count: records.length },
		})),
	},
	columns,
	dataKey: "id",
	getKey: (row: TestRow) => row.id,
	pageSize: 3,
});
const mounted: VueWrapper[] = [];
const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");

beforeAll(() => {
	// The real PrimeVue virtual viewport invokes scrollTo; jsdom supplies no
	// layout or scrolling implementation. CollectionGrid also assigns offsets.
	Object.defineProperty(HTMLElement.prototype, "scrollTo", {
		configurable: true,
		value: vi.fn(),
	});
});

beforeEach(() => {
	vi.stubGlobal("ResizeObserver", class {
		observe = (): void => {};
		unobserve = (): void => {};
		disconnect = (): void => {};
	});
	vi.stubGlobal("matchMedia", vi.fn(() => ({
		matches: false,
		media: "",
		onchange: null,
		addListener: vi.fn(),
		removeListener: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		dispatchEvent: vi.fn(() => false),
	})));
});

afterAll(() => {
	if (originalScrollTo) {
		Object.defineProperty(HTMLElement.prototype, "scrollTo", originalScrollTo);
	} else {
		Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
	}
});

const mountCollection = async (
	options: Record<string, unknown> = {},
	asPage = false,
) => {
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [{ path: "/", component: { render: () => h("div") } }],
	});
	await router.push("/");
	await router.isReady();
	const i18n = createI18n({
		legacy: false,
		locale: "en",
		missingWarn: false,
		fallbackWarn: false,
		messages: { en },
	});
	const collection = { ...makeCollection(), ...options };
	const global = {
		plugins: [router, i18n, [PrimeVue, { unstyled: true }]],
		stubs: {
			GridCommandPanel: !options.excelExport,
			GridSearchPanel: true,
			GridSearchDialog: true,
			Dialog: true,
		},
	};
	const wrapper = asPage
		? mount(CollectionListPage, { props: { collection }, attachTo: document.body, global })
		: mount(CollectionGrid, {
			props: { ...collection, showCommandPanel: Boolean(options.excelExport) },
			attachTo: document.body,
			global,
		});
	mounted.push(wrapper);
	await flushPromises();
	return { wrapper, collection, table: wrapper.findComponent(DataTable) };
};

afterEach(() => {
	for (const wrapper of mounted.splice(0)) {
		wrapper.unmount();
	}
	document.body.innerHTML = "";
	sessionStorage.clear();
	vi.unstubAllGlobals();
});

describe("CollectionGrid sticky headers", () => {
	it.each([undefined, false])("retains ordinary pagination when stickyHeader is %s", async (stickyHeader) => {
		const { wrapper, table } = await mountCollection({ stickyHeader, scrollHeight: "16rem" });
		expect(table.props("scrollable")).toBe(false);
		expect(table.props("scrollHeight")).toBeNull();
		expect(table.props("paginator")).toBe(true);
		expect(table.props("virtualScrollerOptions")).toBeNull();
		expect(wrapper.get<HTMLElement>('[data-pc-section="tablecontainer"]').element.style.maxHeight).toBe("");
	});

	it("opts paginated collections into a bounded viewport while retaining one real table and working sorting", async () => {
		const { wrapper, table, collection } = await mountCollection({ stickyHeader: true });
		expect(table.props("scrollable")).toBe(true);
		expect(table.props("scrollHeight")).toBe("32rem");
		expect(table.props("paginator")).toBe(true);
		expect(table.props("virtualScrollerOptions")).toBeNull();
		expect(wrapper.get<HTMLElement>('[data-pc-section="tablecontainer"]').element.style.maxHeight).toBe("32rem");
		expect(wrapper.findAll("table")).toHaveLength(1);
		expect(wrapper.get("thead").element.closest("table")).toBe(wrapper.get("tbody").element.closest("table"));
		expect(wrapper.findAll("tbody > tr")).toHaveLength(3);
		await wrapper.get("thead > tr > th").trigger("click");
		await flushPromises();
		expect(collection.api.list).toHaveBeenLastCalledWith(expect.objectContaining({
			from: 0,
			count: 3,
			sorter: [{ f: "id", d: "a" }],
		}));
	});

	it("applies a custom height and supports switching sticky headers on and off at runtime", async () => {
		const { wrapper, table } = await mountCollection();
		await wrapper.setProps({ stickyHeader: true, scrollHeight: "calc(100vh - 12rem)" });
		expect(table.props("scrollable")).toBe(true);
		expect(table.props("scrollHeight")).toBe("calc(100vh - 12rem)");
		expect(wrapper.get<HTMLElement>('[data-pc-section="tablecontainer"]').element.style.maxHeight).toBe("calc(100vh - 12rem)");
		await wrapper.setProps({ scrollHeight: "20rem" });
		expect(table.props("scrollHeight")).toBe("20rem");
		await wrapper.setProps({ stickyHeader: false });
		expect(table.props("scrollable")).toBe(false);
		expect(table.props("scrollHeight")).toBeNull();
		expect(wrapper.get<HTMLElement>('[data-pc-section="tablecontainer"]').element.style.maxHeight).toBe("");
	});

	it("reveals keyboard selection below the table footer and beyond the horizontal viewport without scrolling the page", async () => {
		const { wrapper } = await mountCollection({
			stickyHeader: true,
			columns: columns.map((column) => ({ ...column, footer: { label: "Total" } })),
		});
		const viewport = wrapper.get<HTMLElement>('[data-pc-section="tablecontainer"]').element;
		Object.defineProperties(viewport, {
			clientHeight: { configurable: true, value: 200 },
			clientWidth: { configurable: true, value: 200 },
		});
		vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 200));
		vi.spyOn(wrapper.get("thead").element, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 40));
		vi.spyOn(wrapper.get("tfoot").element, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 260, 200, 40));
		const nextCell = wrapper.get('[data-grid-row-index="1"][data-grid-column-index="0"]').element.closest("td")!;
		vi.spyOn(nextCell, "getBoundingClientRect").mockReturnValue(new DOMRect(180, 240, 80, 40));
		viewport.scrollTop = 100;
		const pageScroll = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
		await wrapper.get('[data-grid-row-index="0"][data-grid-column-index="0"]').trigger("click");
		await wrapper.trigger("keydown", { key: "ArrowDown" });
		await flushPromises();
		expect(viewport.scrollTop).toBe(120);
		expect(viewport.scrollLeft).toBe(40);
		expect(pageScroll).not.toHaveBeenCalled();
	});

	it("reveals keyboard selection hidden beneath the sticky header", async () => {
		const { wrapper } = await mountCollection({ stickyHeader: true });
		const viewport = wrapper.get<HTMLElement>('[data-pc-section="tablecontainer"]').element;
		Object.defineProperties(viewport, {
			clientHeight: { configurable: true, value: 160 },
			clientWidth: { configurable: true, value: 200 },
		});
		vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 160));
		vi.spyOn(wrapper.get("thead").element, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 40));
		vi.spyOn(wrapper.get("tfoot").element, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 260, 200, 0));
		const previousCell = wrapper.get('[data-grid-row-index="0"][data-grid-column-index="0"]').element.closest("td")!;
		vi.spyOn(previousCell, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 120, 80, 40));
		viewport.scrollTop = 100;
		viewport.scrollLeft = 20;
		await wrapper.get('[data-grid-row-index="1"][data-grid-column-index="0"]').trigger("click");
		await wrapper.trigger("keydown", { key: "ArrowUp" });
		await flushPromises();
		expect(viewport.scrollTop).toBe(80);
		expect(viewport.scrollLeft).toBe(20);
	});

	it("keeps the viewport position when keyboard selection is already visible", async () => {
		const { wrapper } = await mountCollection({ stickyHeader: true });
		const viewport = wrapper.get<HTMLElement>('[data-pc-section="tablecontainer"]').element;
		Object.defineProperties(viewport, {
			clientHeight: { configurable: true, value: 160 },
			clientWidth: { configurable: true, value: 200 },
		});
		vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 160));
		vi.spyOn(wrapper.get("thead").element, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 40));
		vi.spyOn(wrapper.get("tfoot").element, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 260, 200, 0));
		const nextCell = wrapper.get('[data-grid-row-index="1"][data-grid-column-index="0"]').element.closest("td")!;
		vi.spyOn(nextCell, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 150, 80, 40));
		viewport.scrollTop = 100;
		viewport.scrollLeft = 20;
		await wrapper.get('[data-grid-row-index="0"][data-grid-column-index="0"]').trigger("click");
		await wrapper.trigger("keydown", { key: "ArrowDown" });
		await flushPromises();
		expect(viewport.scrollTop).toBe(100);
		expect(viewport.scrollLeft).toBe(20);
	});

	it("does not jump back to an offscreen cursor when marking or clearing records", async () => {
		const { wrapper } = await mountCollection({ stickyHeader: true });
		const viewport = wrapper.get<HTMLElement>('[data-pc-section="tablecontainer"]').element;
		Object.defineProperties(viewport, {
			clientHeight: { configurable: true, value: 160 },
			clientWidth: { configurable: true, value: 200 },
		});
		vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 160));
		vi.spyOn(wrapper.get("thead").element, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 40));
		vi.spyOn(wrapper.get("tfoot").element, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 260, 200, 0));
		const selectedCell = wrapper.get('[data-grid-row-index="0"][data-grid-column-index="0"]').element.closest("td")!;
		vi.spyOn(selectedCell, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 80, 40));
		await wrapper.get('[data-grid-row-index="0"][data-grid-column-index="0"]').trigger("click");
		viewport.scrollTop = 100;
		viewport.scrollLeft = 20;
		const grid = wrapper.vm as unknown as CollectionGridExpose;
		for (const [event, count] of [
			[{ key: "a", ctrlKey: true }, 3],
			[{ key: " ", code: "Space", ctrlKey: true }, 2],
			[{ key: "Escape" }, 0],
		] as const) {
			await wrapper.trigger("keydown", event);
			await flushPromises();
			expect(grid.getMarkedRows()).toHaveLength(count);
			expect(viewport.scrollTop).toBe(100);
			expect(viewport.scrollLeft).toBe(20);
		}
	});

	it("reveals the current row in row selection mode when a restored cell cursor points to the previous row", async () => {
		const stateKey = "sticky-row-selection";
		sessionStorage.setItem(stateKey, JSON.stringify({
			version: 1,
			first: 0,
			rowsPerPage: 3,
			sorter: [],
			selectedKey: "1",
			selectedCell: { rowIndex: 0, columnIndex: 1 },
		}));
		const { wrapper } = await mountCollection({ stickyHeader: true, rowSelection: true, stateKey });
		const viewport = wrapper.get<HTMLElement>('[data-pc-section="tablecontainer"]').element;
		Object.defineProperties(viewport, {
			clientHeight: { configurable: true, value: 160 },
			clientWidth: { configurable: true, value: 200 },
		});
		vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 160));
		vi.spyOn(wrapper.get("thead").element, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 40));
		vi.spyOn(wrapper.get("tfoot").element, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 260, 200, 0));
		const tableRows = wrapper.findAll("tbody > tr");
		vi.spyOn(tableRows[0].element, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 120, 800, 40));
		vi.spyOn(tableRows[1].element, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 240, 800, 40));
		viewport.scrollTop = 100;
		viewport.scrollLeft = 20;
		await wrapper.trigger("keydown", { key: "ArrowDown" });
		await flushPromises();
		const grid = wrapper.vm as unknown as CollectionGridExpose;
		expect(grid.getCurrentCell()?.rowIndex).toBe(0);
		expect(wrapper.emitted("selectionChange")?.at(-1)?.[0]).toEqual(expect.objectContaining({ id: 2 }));
		expect(viewport.scrollTop).toBe(120);
		expect(viewport.scrollLeft).toBe(20);
	});

	it("forwards the collection definition options through CollectionListPage", async () => {
		const { wrapper, table, collection } = await mountCollection({ stickyHeader: true, scrollHeight: "24rem" }, true);
		expect(table.props("scrollable")).toBe(true);
		expect(table.props("scrollHeight")).toBe("24rem");
		await wrapper.setProps({ collection: { ...collection, stickyHeader: false } });
		expect(table.props("scrollable")).toBe(false);
		expect(table.props("paginator")).toBe(true);
	});

	it.each([
		{ scrollHeight: undefined, infiniteHeight: undefined, expected: "32rem" },
		{ scrollHeight: "18rem", infiniteHeight: undefined, expected: "18rem" },
		{ scrollHeight: "18rem", infiniteHeight: "12rem", expected: "12rem" },
	])("preserves infinite scrolling with height $expected independently of stickyHeader", async ({ scrollHeight, infiniteHeight, expected }) => {
		const { wrapper, table } = await mountCollection({
			stickyHeader: false,
			scrollHeight,
			infiniteScroll: { keyFields: ["id"], chunkSize: 3, prefetchRows: 0, scrollHeight: infiniteHeight },
		});
		expect(table.props("scrollable")).toBe(true);
		expect(table.props("paginator")).toBe(false);
		expect(table.props("scrollHeight")).toBe(expected);
		expect(table.props("virtualScrollerOptions")).toEqual(expect.objectContaining({ itemSize: 40 }));
		await wrapper.setProps({ stickyHeader: true });
		expect(table.props("scrollable")).toBe(true);
		expect(table.props("scrollHeight")).toBe(expected);
	});
});

it("merges a group across cursor chunks and marks its lines in windowed mode", async () => {
	const rows = records.map((row) => ({ ...row, name: row.id <= 3 ? "A" : "B" }));
	const { wrapper, table } = await mountCollection({
		infiniteScroll: { virtual: false, separateCursor: true, keyFields: ["id"], chunkSize: 2, prefetchRows: 1 },
		defaultSorter: [{ f: "id", d: "a" }],
		rowSpan: { groupField: "name", fields: ["name"] },
		api: {
			list: async (params: CollectionParams) => ({
				rows: params.cursor ? rows.slice(2, 4) : rows.slice(0, 3),
				agg: { tot_count: 4 },
			}),
		},
	});
	expect(table.props("virtualScrollerOptions")).toBeNull();
	expect(table.props("paginator")).toBe(false);
	const container = wrapper.get<HTMLElement>('[data-pc-section="tablecontainer"]');
	container.element.scrollTop = 80;
	await container.trigger("scroll");
	await flushPromises();
	const cell = wrapper.get('tbody td[rowspan="3"]');
	await cell.trigger("click", { ctrlKey: true });
	expect((wrapper.vm as unknown as CollectionGridExpose).getMarkedRows()).toHaveLength(3);
});

it("exports the full filter or explicitly marked rows without pagination", async () => {
	const excelExport = vi.fn(async () => ({ file: new Blob(["test"]), filename: "lines.xlsx" }));
	const linkClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
	const originalURL = URL;
	vi.stubGlobal("URL", class extends originalURL {
		static createObjectURL = () => "blob:test";
		static revokeObjectURL = () => {};
	});
	const filter = [{ f: { id: { o: "g", v: 0 } } }];
	const { wrapper } = await mountCollection({
		excelExport,
		baseParams: { filter },
		defaultSorter: [{ f: "name", d: "a" }],
		infiniteScroll: { virtual: false, keyFields: ["id"], chunkSize: 10 },
	});
	const button = wrapper.get('button[aria-label="Export to Excel"]');
	await button.trigger("click");
	await flushPromises();
	const item = (index: number): HTMLElement =>
		document.querySelectorAll<HTMLElement>('[role="menuitem"]')[index]!;
	expect(item(1).getAttribute("aria-disabled")).toBe("true");
	item(0).querySelector("a")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
	await flushPromises();
	const params = { filter, where: undefined, sorter: [{ f: "name", d: "a" }, { f: "id", d: "a" }] };
	expect(excelExport).toHaveBeenCalledWith(params, null);
	await wrapper.get('[data-grid-row-index="1"][data-grid-column-index="0"]').trigger("click", { ctrlKey: true });
	await button.trigger("click");
	await flushPromises();
	item(1).querySelector("a")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
	await flushPromises();
	expect(excelExport).toHaveBeenLastCalledWith(params, [records[1]]);
	expect(linkClick).toHaveBeenCalledTimes(2);
});
