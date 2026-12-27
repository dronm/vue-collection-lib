import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h } from "vue";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createI18n } from "vue-i18n";
import { createMemoryHistory, createRouter } from "vue-router";
import PrimeVue from "primevue/config";

import CollectionGrid from "../../src/components/crudGrid/CollectionGrid.vue";
import GridCommandPanel from "../../src/components/crudGrid/GridCommandPanel.vue";
import type { CollectionGridExpose, GridColumn } from "../../src/components/crudGrid/types";
import en from "../../src/locales/en";

interface TestRow {
	id: number;
	[field: string]: string | number;
}

const mounted: VueWrapper[] = [];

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

afterEach(() => {
	for (const wrapper of mounted.splice(0)) {
		wrapper.unmount();
	}
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	document.body.innerHTML = "";
	sessionStorage.clear();
	localStorage.clear();
});

const mountGrid = async (count = 30, columnCount = 17, initialFailure = false) => {
	const records: TestRow[] = Array.from({ length: count }, (_, index) => ({
		id: index + 1,
		...Object.fromEntries(Array.from({ length: columnCount }, (_, column) => [`field${column}`, `Item ${index + 1}/${column}`])),
	}));
	const format = vi.fn((value: unknown): string => String(value));
	const columns: GridColumn<TestRow>[] = Array.from({ length: columnCount }, (_, column) => ({
		field: `field${column}`,
		headerKey: `Field ${column}`,
		header: `Field ${column}`,
		width: "8rem",
		format,
		bodyClass: (row) => row.id % 2 ? "odd-record" : "even-record",
	}));
	const api = { list: vi.fn(async () => ({ rows: records, agg: { tot_count: count } })) };
	if (initialFailure) {
		api.list.mockRejectedValueOnce(new Error("initial request failed"));
	}
	const errors = vi.fn();
	const router = createRouter({
		history: createMemoryHistory(),
		routes: [{ path: "/", component: { render: () => h("div") } }],
	});
	await router.push("/");
	const i18n = createI18n({ legacy: false, locale: "en", missingWarn: false, fallbackWarn: false, messages: { en } });
	const wrapper = mount(CollectionGrid, {
		props: {
			api,
			columns,
			dataKey: "id",
			getKey: (row: TestRow) => ({ id: row.id }),
			stateKey: "cursor-performance",
			pageSize: count,
			resizableColumns: true,
			commands: [{ name: "refresh" }],
		},
		attachTo: document.body,
		global: {
			plugins: [router, i18n, [PrimeVue, { unstyled: true }]],
			stubs: { GridSearchPanel: true, GridSearchDialog: true, Dialog: true },
			config: { errorHandler: errors },
		},
	});
	mounted.push(wrapper);
	await flushPromises();
	return { wrapper, api, format, columns, records, errors };
};

const currentCell = (wrapper: VueWrapper) => (wrapper.vm as unknown as CollectionGridExpose).getCurrentCell();
const cell = (wrapper: VueWrapper, row: number, column: number) => wrapper.get(`[data-grid-row-index="${row}"][data-grid-column-index="${column}"]`);
const storedState = () => JSON.parse(sessionStorage.getItem("cursor-performance")!);

describe("CollectionGrid cursor rendering and persistence", () => {
	it("moves across a real 30 by 17 table without reformatting all unchanged values or requesting data", async () => {
		const { wrapper, api, format } = await mountGrid();
		expect(wrapper.findAll("tbody > tr")).toHaveLength(30);
		expect(format.mock.calls.length).toBeGreaterThanOrEqual(510);
		format.mockClear();
		await wrapper.trigger("keydown", { key: "ArrowRight" });
		await flushPromises();
		expect(currentCell(wrapper)).toMatchObject({ rowIndex: 0, columnIndex: 1 });
		expect(cell(wrapper, 0, 1).classes()).toContain("crud-grid-cell-current-marker");
		expect(cell(wrapper, 0, 0).classes()).not.toContain("crud-grid-cell-current-marker");
		expect(api.list).toHaveBeenCalledTimes(1);
		console.info(`cursor-profile: 510 existing cell values, ${format.mock.calls.length} formatter calls and ${api.list.mock.calls.length - 1} requests for one cursor move`);
		expect(format.mock.calls.length).toBe(0);
	}, 15_000);

	it("renders refreshed values while preserving the current cell", async () => {
		const { wrapper, api, records } = await mountGrid(3, 2);
		await cell(wrapper, 1, 1).trigger("click");
		api.list.mockResolvedValueOnce({
			rows: records.map((row) => ({ ...row, field1: `Updated ${row.id}` })),
			agg: { tot_count: records.length },
		});
		await (wrapper.vm as unknown as CollectionGridExpose).load();
		await flushPromises();
		expect(cell(wrapper, 1, 1).text()).toBe("Updated 2");
		expect(cell(wrapper, 1, 1).classes()).toContain("crud-grid-cell-current-marker");
		expect(currentCell(wrapper)).toMatchObject({ rowIndex: 1, columnIndex: 1 });
	});

	it("batches cursor persistence, skips repeated selection, and immediately persists marking", async () => {
		const { wrapper, api, format } = await mountGrid(6, 3);
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const writes = vi.spyOn(Storage.prototype, "setItem");
		for (let index = 1; index < 6; index++) {
			await cell(wrapper, index, 1).trigger("click");
		}
		expect(writes).not.toHaveBeenCalled();
		expect(currentCell(wrapper)).toMatchObject({ rowIndex: 5, columnIndex: 1 });
		await vi.advanceTimersByTimeAsync(80);
		expect(writes).toHaveBeenCalledTimes(1);
		expect(storedState().selectedCell).toEqual({ rowIndex: 5, columnIndex: 1 });
		writes.mockClear();
		format.mockClear();
		await cell(wrapper, 5, 1).trigger("click");
		await vi.advanceTimersByTimeAsync(160);
		expect(writes).not.toHaveBeenCalled();
		expect(format.mock.calls.length).toBe(0);
		await cell(wrapper, 3, 1).trigger("click", { ctrlKey: true });
		expect(writes).toHaveBeenCalledTimes(1);
		expect(storedState().markedKeys).toEqual([JSON.stringify({ id: 4 })]);
		expect(api.list).toHaveBeenCalledTimes(1);
	});

	it("retains shift ranges and ctrl toggling when a cell click bubbles into the row", async () => {
		const { wrapper } = await mountGrid(6, 3);
		await cell(wrapper, 1, 1).trigger("click");
		await cell(wrapper, 4, 1).trigger("click", { shiftKey: true });
		expect((wrapper.vm as unknown as CollectionGridExpose).getMarkedRows().map((row) => (row as TestRow).id)).toEqual([2, 3, 4, 5]);
		await cell(wrapper, 3, 1).trigger("click", { ctrlKey: true });
		expect((wrapper.vm as unknown as CollectionGridExpose).getMarkedRows().map((row) => (row as TestRow).id)).toEqual([2, 3, 5]);
		await cell(wrapper, 2, 2).trigger("click");
		expect((wrapper.vm as unknown as CollectionGridExpose).getMarkedRows()).toEqual([]);
		expect(currentCell(wrapper)).toMatchObject({ rowIndex: 2, columnIndex: 2 });
	});

	it("flushes the latest selection on pagehide and unmount without waiting for its timer", async () => {
		const { wrapper } = await mountGrid(6, 3);
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		const writes = vi.spyOn(Storage.prototype, "setItem");
		await cell(wrapper, 2, 1).trigger("click");
		window.dispatchEvent(new Event("pagehide"));
		expect(writes).toHaveBeenCalledTimes(1);
		expect(storedState().selectedCell).toEqual({ rowIndex: 2, columnIndex: 1 });
		await cell(wrapper, 4, 2).trigger("click");
		wrapper.unmount();
		mounted.splice(mounted.indexOf(wrapper), 1);
		expect(writes).toHaveBeenCalledTimes(2);
		expect(storedState().selectedCell).toEqual({ rowIndex: 4, columnIndex: 2 });
		await vi.advanceTimersByTimeAsync(160);
		expect(writes).toHaveBeenCalledTimes(2);
	});
});

describe("CollectionGrid recoverable refresh failures", () => {
	it("presents initial request failures without rejecting the mounted hook", async () => {
		const { wrapper, api, errors } = await mountGrid(3, 2, true);
		expect(wrapper.get('[role="alert"]').text()).toContain("initial request failed");
		expect(errors).not.toHaveBeenCalled();
		wrapper.findComponent(GridCommandPanel).vm.$emit("command", "refresh");
		await flushPromises();
		expect(wrapper.find('[role="alert"]').exists()).toBe(false);
		expect(wrapper.findAll("tbody > tr")).toHaveLength(3);
		expect(api.list).toHaveBeenCalledTimes(2);
	});

	it("shows a failed toolbar refresh without Vue async-handler errors and permits retry", async () => {
		const { wrapper, api, errors } = await mountGrid(3, 2);
		api.list.mockRejectedValueOnce(new Error("request timeout after 1000 ms"));
		wrapper.findComponent(GridCommandPanel).vm.$emit("command", "refresh");
		await flushPromises();
		expect(wrapper.get('[role="alert"]').text()).toContain("request timeout after 1000 ms");
		expect(wrapper.findAll("tbody > tr")).toHaveLength(3);
		expect(errors).not.toHaveBeenCalled();
		await wrapper.trigger("keydown", { key: "F5" });
		await flushPromises();
		expect(wrapper.find('[role="alert"]').exists()).toBe(false);
		expect(api.list).toHaveBeenCalledTimes(3);
		expect(errors).not.toHaveBeenCalled();
	});

	it("handles failed context-menu refreshes without an unhandled rejection", async () => {
		const { wrapper, api, errors } = await mountGrid(3, 2);
		api.list.mockRejectedValueOnce(new Error("context refresh failed"));
		await cell(wrapper, 1, 1).trigger("mousedown", { button: 2, clientX: 20, clientY: 20 });
		await cell(wrapper, 1, 1).trigger("contextmenu", { button: 2, clientX: 20, clientY: 20 });
		const command = document.querySelector<HTMLButtonElement>('[role="menuitem"]');
		expect(command).not.toBeNull();
		command!.click();
		await flushPromises();
		expect(wrapper.get('[role="alert"]').text()).toContain("context refresh failed");
		expect(api.list).toHaveBeenCalledTimes(2);
		expect(errors).not.toHaveBeenCalled();
	});

	it("does not swallow unrelated custom command failures", async () => {
		const { wrapper, errors } = await mountGrid(3, 2);
		await wrapper.setProps({ commands: [{ name: "customMutation", handler: async () => { throw new Error("mutation failed"); } }] });
		wrapper.findComponent(GridCommandPanel).vm.$emit("command", "customMutation");
		await flushPromises();
		expect(errors).toHaveBeenCalledWith(expect.objectContaining({ message: "mutation failed" }), expect.anything(), expect.anything());
	});
});
