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
import GridCommandPanel from "../../src/components/crudGrid/GridCommandPanel.vue";
import type {
	CollectionGridExpose,
	GridColumn,
	GridCommandRuntime,
} from "../../src/components/crudGrid/types";
import { defineCollection } from "../../src/types/collectionDefinition";
import type { CollectionParams } from "../../src/types/collection";
import en from "../../src/locales/en";

interface TestRow {
	id: number;
	name: string;
	active?: boolean;
}

const records: TestRow[] = Array.from({ length: 6 }, (_, index) => ({
	id: index + 1,
	name: `Item ${index + 1}`,
	active: true,
}));
const columns: GridColumn<TestRow>[] = [
	{ field: "id", headerKey: "ID", dataType: "number", width: "6rem", sortable: true },
	{ field: "name", headerKey: "Name", dataType: "string", style: "width: 18rem; color: red; text-align: right", editable: true },
];
const stateKey = "resize-items";
const storageKey = `vcl:column-widths:${stateKey}`;
const mounted: VueWrapper[] = [];
const originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");

beforeAll(() => {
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

afterEach(() => {
	for (const wrapper of mounted.splice(0)) {
		wrapper.unmount();
	}
	document.body.innerHTML = "";
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	localStorage.clear();
	sessionStorage.clear();
});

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
		stubs: { GridCommandPanel: true, GridSearchPanel: true, GridSearchDialog: true, Dialog: !options.configurableColumns },
	};
	const wrapper = asPage
		? mount(CollectionListPage, { props: { collection }, attachTo: document.body, global })
		: mount(CollectionGrid, { props: collection, attachTo: document.body, global });
	mounted.push(wrapper);
	await flushPromises();
	return { wrapper, collection };
};

const tableOf = (wrapper: VueWrapper) => wrapper.findComponent(DataTable);
const headerOf = (wrapper: VueWrapper, field: string) => wrapper.get<HTMLElement>(`thead [data-vcl-column-field="${field}"]`);
const commandsOf = (wrapper: VueWrapper) => wrapper.findComponent(GridCommandPanel).props("commands") as GridCommandRuntime<TestRow>[];
const saveWidths = (widths: Record<string, number>, key = storageKey): void => {
	localStorage.setItem(key, JSON.stringify({ version: 1, widths }));
};
const resizeColumns = async (wrapper: VueWrapper, widths: Record<string, number>): Promise<void> => {
	for (const [field, width] of Object.entries(widths)) {
		const header = headerOf(wrapper, field).element;
		vi.spyOn(header, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, width, 40));
		Object.defineProperty(header, "offsetWidth", { configurable: true, value: width });
	}
	tableOf(wrapper).vm.$emit("column-resize-end", { element: headerOf(wrapper, Object.keys(widths)[0]).element, delta: 40 });
	await flushPromises();
};

describe("CollectionGrid column resizing", () => {
	it.each([undefined, false])("keeps existing column layout and commands when resizing is %s", async (resizableColumns) => {
		saveWidths({ id: 90, name: 310 });
		const { wrapper } = await mountCollection({ stateKey, resizableColumns });
		expect(tableOf(wrapper).props("resizableColumns")).toBe(false);
		expect(wrapper.findAll('[data-pc-section="columnresizer"]')).toHaveLength(0);
		expect(commandsOf(wrapper).some((command) => command.name === "resetColumnWidths")).toBe(false);
		const headers = wrapper.findAll<HTMLElement>("thead th");
		expect(headers[0].element.style.width).toBe("6rem");
		expect(headers[1].element.style.width).toBe("18rem");
		expect(headers[1].element.style.color).toBe("red");
	});

	it("enables native handles in expand mode and forwards both collection options", async () => {
		const { wrapper } = await mountCollection({ resizableColumns: true });
		expect(tableOf(wrapper).props("resizableColumns")).toBe(true);
		expect(tableOf(wrapper).props("columnResizeMode")).toBe("expand");
		expect(wrapper.findAll('[data-pc-section="columnresizer"]')).toHaveLength(2);
		expect(commandsOf(wrapper).find((command) => command.name === "resetColumnWidths")).toMatchObject({
			label: "Reset column widths",
			disabled: false,
		});
		const page = await mountCollection({ stateKey, resizableColumns: true, columnResizeMode: "fit" }, true);
		expect(tableOf(page.wrapper).props("resizableColumns")).toBe(true);
		expect(tableOf(page.wrapper).props("columnResizeMode")).toBe("fit");
	});

	it("captures all measured field widths after fit resizing without writing layout into session state", async () => {
		const { wrapper } = await mountCollection({ stateKey, resizableColumns: true, columnResizeMode: "fit" });
		const sessionBefore = sessionStorage.getItem(stateKey);
		await resizeColumns(wrapper, { id: 140, name: 270 });
		expect(JSON.parse(localStorage.getItem(storageKey)!)).toEqual({ version: 1, widths: { id: 140, name: 270 } });
		expect(sessionStorage.getItem(stateKey)).toBe(sessionBefore);
		expect(headerOf(wrapper, "name").element.style.color).toBe("red");
		expect(headerOf(wrapper, "name").element.style.textAlign).toBe("right");
		expect(columns[0].width).toBe("6rem");
		expect(columns[1].style).toBe("width: 18rem; color: red; text-align: right");
	});

	it("restores widths by field after reordering and uses defaults for new fields", async () => {
		saveWidths({ id: 96, name: 320, removed_field: 450 });
		const { wrapper } = await mountCollection({
			stateKey,
			resizableColumns: true,
			columns: [columns[1], columns[0], { field: "active", headerKey: "Active", width: "5rem" }],
		});
		expect(headerOf(wrapper, "name").element.style.width).toBe("320px");
		expect(headerOf(wrapper, "id").element.style.width).toBe("96px");
		expect(headerOf(wrapper, "active").element.style.width).toBe("5rem");
		expect(headerOf(wrapper, "name").element.style.color).toBe("red");
		expect(headerOf(wrapper, "name").element.style.textAlign).toBe("right");
		expect(wrapper.findAll("thead th")).toHaveLength(3);
	});

	it("keeps instance resizing usable without a state key or writable local storage", async () => {
		const { wrapper } = await mountCollection({ resizableColumns: true });
		await resizeColumns(wrapper, { id: 120, name: 340 });
		expect(localStorage.length).toBe(0);
		expect(headerOf(wrapper, "id").element.style.width).toBe("120px");
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new DOMException("Storage is full", "QuotaExceededError");
		});
		await wrapper.setProps({ stateKey });
		await flushPromises();
		await expect(resizeColumns(wrapper, { id: 130, name: 350 })).resolves.toBeUndefined();
		expect(headerOf(wrapper, "name").element.style.width).toBe("350px");
	});

	it("reapplies field widths after a runtime column reorder and reloads layout when the state key changes", async () => {
		saveWidths({ id: 100, name: 280 });
		saveWidths({ id: 180, name: 360 }, "vcl:column-widths:other-items");
		const { wrapper } = await mountCollection({ stateKey, resizableColumns: true });
		const beforeReorder = tableOf(wrapper).vm;
		await wrapper.setProps({ columns: [columns[1], columns[0]] });
		await flushPromises();
		expect(tableOf(wrapper).vm).not.toBe(beforeReorder);
		expect(wrapper.findAll<HTMLElement>("thead th").map((header) => header.attributes("data-vcl-column-field"))).toEqual(["name", "id"]);
		expect(headerOf(wrapper, "name").element.style.width).toBe("280px");
		expect(headerOf(wrapper, "id").element.style.width).toBe("100px");
		await wrapper.setProps({ stateKey: "other-items" });
		await flushPromises();
		expect(headerOf(wrapper, "name").element.style.width).toBe("360px");
		expect(headerOf(wrapper, "id").element.style.width).toBe("180px");
		expect(JSON.parse(localStorage.getItem(storageKey)!).widths).toEqual({ id: 100, name: 280 });
	});

	it("resets only this collection's widths and clears native table layout without changing session state", async () => {
		saveWidths({ id: 96, name: 320 });
		saveWidths({ id: 220 }, "vcl:column-widths:other-items");
		const { wrapper } = await mountCollection({ stateKey, resizableColumns: true, stickyHeader: true });
		const previousTable = tableOf(wrapper).vm;
		const viewport = wrapper.get<HTMLElement>('[data-pc-section="tablecontainer"]').element;
		viewport.scrollTop = 80;
		viewport.scrollLeft = 45;
		const sessionBefore = sessionStorage.getItem(stateKey);
		await (wrapper.vm as unknown as CollectionGridExpose).resetColumnWidths();
		await flushPromises();
		expect(tableOf(wrapper).vm).not.toBe(previousTable);
		expect(localStorage.getItem(storageKey)).toBeNull();
		expect(localStorage.getItem("vcl:column-widths:other-items")).not.toBeNull();
		expect(sessionStorage.getItem(stateKey)).toBe(sessionBefore);
		expect(headerOf(wrapper, "id").element.style.width).toBe("6rem");
		expect(headerOf(wrapper, "name").element.style.width).toBe("18rem");
		expect(headerOf(wrapper, "name").element.style.color).toBe("red");
		expect(wrapper.get<HTMLElement>('[data-pc-section="tablecontainer"]').element.scrollTop).toBe(80);
		expect(wrapper.get<HTMLElement>('[data-pc-section="tablecontainer"]').element.scrollLeft).toBe(45);
	});

	it("preserves replace command lists and gives an explicit reset command its standard metadata", async () => {
		saveWidths({ id: 96, name: 320 });
		const { wrapper } = await mountCollection({
			stateKey,
			resizableColumns: true,
			commandsMode: "replace",
			commands: [{ name: "inspect", label: "Inspect" }],
		});
		expect(commandsOf(wrapper).map((command) => command.name)).toEqual(["inspect"]);
		await wrapper.setProps({ commands: [{ name: "resetColumnWidths" }] });
		const command = commandsOf(wrapper)[0];
		expect(command.name).toBe("resetColumnWidths");
		expect(command.label).toBe("Reset column widths");
		expect(command.icon).toBeTruthy();
		wrapper.findComponent(GridCommandPanel).vm.$emit("command", "resetColumnWidths");
		await flushPromises();
		expect(localStorage.getItem(storageKey)).toBeNull();
		expect(headerOf(wrapper, "id").element.style.width).toBe("6rem");
	});

	it("restores the virtual viewport offsets when resetting widths in infinite mode", async () => {
		saveWidths({ id: 100, name: 280 });
		const { wrapper } = await mountCollection({
			stateKey,
			resizableColumns: true,
			infiniteScroll: { keyFields: ["id"], chunkSize: 3, prefetchRows: 0, scrollHeight: "12rem" },
		});
		const virtualViewport = wrapper.get<HTMLElement>('[data-pc-name="virtualscroller"]').element;
		virtualViewport.scrollTop = 80;
		virtualViewport.scrollLeft = 45;
		await (wrapper.vm as unknown as CollectionGridExpose).resetColumnWidths();
		await flushPromises();
		const replacement = wrapper.get<HTMLElement>('[data-pc-name="virtualscroller"]').element;
		expect(replacement).not.toBe(virtualViewport);
		expect(replacement.scrollTop).toBe(80);
		expect(replacement.scrollLeft).toBe(45);
		expect(tableOf(wrapper).props("paginator")).toBe(false);
		expect(tableOf(wrapper).props("scrollable")).toBe(true);
	});

	it("keeps an active inline draft when reset is requested through the exposed method", async () => {
		saveWidths({ id: 96, name: 320 });
		const { wrapper } = await mountCollection({ stateKey, resizableColumns: true, editMode: "inline" });
		const table = tableOf(wrapper);
		const row = (table.props("value") as TestRow[])[0];
		table.vm.$emit("row-edit-init", { data: row });
		table.vm.$emit("update:editingRows", [row]);
		await flushPromises();
		expect(commandsOf(wrapper).find((command) => command.name === "resetColumnWidths")?.disabled).toBe(true);
		await (wrapper.vm as unknown as CollectionGridExpose).resetColumnWidths();
		await flushPromises();
		expect(tableOf(wrapper).vm).toBe(table.vm);
		expect(tableOf(wrapper).props("editingRows")).toEqual([row]);
		expect(localStorage.getItem(storageKey)).not.toBeNull();
	});

	it("keeps service columns fixed and excludes them from stored field widths", async () => {
		const { wrapper } = await mountCollection({ stateKey, resizableColumns: true, hierarchy: {}, editMode: "inline", columnResizeMode: "fit" });
		const services = wrapper.findAll<HTMLElement>("thead [data-vcl-column-service]");
		expect(services).toHaveLength(2);
		for (const service of services) {
			expect(service.get<HTMLElement>('[data-pc-section="columnresizer"]').element.style.display).toBe("none");
		}
		expect(headerOf(wrapper, "name").get<HTMLElement>('[data-pc-section="columnresizer"]').element.style.display).toBe("none");
		await resizeColumns(wrapper, { id: 150, name: 280 });
		expect(JSON.parse(localStorage.getItem(storageKey)!).widths).toEqual({ id: 150, name: 280 });
	});
});

describe("Column visibility", () => {
	it("applies a draft without a reload and resets independently of widths", async () => {
		saveWidths({ id: 90, name: 310 });
		const { wrapper, collection } = await mountCollection({ configurableColumns: true, stateKey });
		const grid = wrapper.vm as unknown as CollectionGridExpose;
		expect(commandsOf(wrapper).some((command) => command.name === "configureColumns")).toBe(true);
		const calls = collection.api.list.mock.calls.length;
		grid.openColumnSettings();
		await flushPromises();
		const dialog = document.querySelector('[role="dialog"]')!;
		dialog.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
		await flushPromises();
		expect(grid.getVisibleColumns()).toHaveLength(2);
		Array.from(dialog.querySelectorAll("button")).find((button) => button.textContent === "Apply")!.click();
		await flushPromises();
		expect(wrapper.findAll("thead th")).toHaveLength(1);
		expect(localStorage.getItem("vcl:column-visibility:" + stateKey)).toBe('{"id":false}');
		grid.resetColumnVisibility();
		await flushPromises();
		expect(wrapper.findAll("thead th")).toHaveLength(2);
		expect(localStorage.getItem("vcl:column-visibility:" + stateKey)).toBeNull();
		expect(localStorage.getItem("vcl:column-widths:" + stateKey)).toBeTruthy();
		expect(collection.api.list.mock.calls.length).toBe(calls);
	});
});
