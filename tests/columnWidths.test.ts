import assert from "node:assert/strict";
import test from "node:test";

import {
	clearGridColumnWidths,
	readGridColumnWidths,
	writeGridColumnWidths,
	type GridColumnWidths,
} from "../src/components/crudGrid/columnWidths.ts";

const withStorage = (run: (entries: Map<string, string>) => void): void => {
	const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const entries = new Map<string, string>();
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: (key: string): string | null => entries.get(key) ?? null,
			setItem: (key: string, value: string): void => { entries.set(key, value); },
			removeItem: (key: string): void => { entries.delete(key); },
		},
	});
	try {
		run(entries);
	} finally {
		if (original) {
			Object.defineProperty(globalThis, "localStorage", original);
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
	}
};

test("column widths survive independent reads and remain isolated by collection scope", () => {
	withStorage((entries) => {
		writeGridColumnWidths("meatshop:user-1:orders", { id: 80, name: 321.5 });
		writeGridColumnWidths("meatshop:user-2:orders", { name: 220 });
		assert.deepEqual(readGridColumnWidths("meatshop:user-1:orders"), { id: 80, name: 321.5 });
		assert.deepEqual(readGridColumnWidths("meatshop:user-2:orders"), { name: 220 });
		assert.deepEqual(JSON.parse(entries.get("vcl:column-widths:meatshop:user-1:orders")!), {
			version: 1,
			widths: { id: 80, name: 321.5 },
		});
	});
});

test("layout reads return fresh maps so editing one instance cannot mutate saved preferences", () => {
	withStorage(() => {
		writeGridColumnWidths("orders", { name: 200 });
		const first = readGridColumnWidths("orders");
		first.name = 900;
		assert.deepEqual(readGridColumnWidths("orders"), { name: 200 });
	});
});

test("missing state keys do not write or clear any browser preferences", () => {
	withStorage((entries) => {
		entries.set("unrelated", "keep");
		for (const key of [undefined, ""]) {
			writeGridColumnWidths(key, { name: 200 });
			clearGridColumnWidths(key);
			assert.deepEqual(readGridColumnWidths(key), {});
		}
		assert.deepEqual([...entries], [["unrelated", "keep"]]);
	});
});

test("reset removes only the current collection layout without changing session or other preferences", () => {
	withStorage((entries) => {
		entries.set("orders", '{"version":1,"first":20}');
		entries.set("vcl:column-widths:products", '{"version":1,"widths":{"name":300}}');
		writeGridColumnWidths("orders", { name: 200 });
		clearGridColumnWidths("orders");
		assert.deepEqual(readGridColumnWidths("orders"), {});
		assert.equal(entries.get("orders"), '{"version":1,"first":20}');
		assert.deepEqual(readGridColumnWidths("products"), { name: 300 });
	});
});

test("malformed and unsupported stored layouts fall back to configured widths", () => {
	withStorage((entries) => {
		for (const raw of [
			"invalid JSON", "null", "[]", "1", '"text"', "{}",
			'{"version":2,"widths":{"name":200}}',
			'{"version":"1","widths":{"name":200}}',
			'{"widths":{"name":200}}', '{"version":1}',
			'{"version":1,"widths":null}', '{"version":1,"widths":[]}',
			'{"version":1,"widths":"200"}',
		]) {
			entries.set("vcl:column-widths:orders", raw);
			assert.deepEqual(readGridColumnWidths("orders"), {}, raw);
		}
	});
});

test("read validation keeps valid fields and rejects unusable pixel widths and prototype keys", () => {
	withStorage((entries) => {
		entries.set("vcl:column-widths:orders", '{"version":1,"widths":{"id":80,"name":200.5,"zero":0,"negative":-10,"huge":100001,"string":"200","null":null,"array":[200],"object":{},"":20," ":20,"__proto__":500,"constructor":500,"prototype":500}}');
		const result = readGridColumnWidths("orders");
		assert.deepEqual(result, { id: 80, name: 200.5 });
		assert.equal(Object.getPrototypeOf(result), Object.prototype);
		assert.equal(Object.hasOwn(result, "__proto__"), false);
		assert.equal(Object.hasOwn(result, "constructor"), false);
	});
});

test("writes ignore inherited properties and invalid nonfinite widths without mutating input", () => {
	withStorage(() => {
		const widths = Object.assign(Object.create({ inherited: 999 }) as GridColumnWidths, {
			name: 200,
			infinite: Infinity,
			nan: NaN,
			zero: 0,
			tooWide: 100001,
			max: 100000,
		});
		Object.defineProperty(widths, "__proto__", { enumerable: true, value: 500 });
		Object.defineProperty(widths, "constructor", { enumerable: true, value: 500 });
		writeGridColumnWidths("orders", widths);
		assert.deepEqual(readGridColumnWidths("orders"), { name: 200, max: 100000 });
		assert.equal(widths.infinite, Infinity);
		assert.equal(widths.inherited, 999);
	});
});

test("server-side rendering and unavailable localStorage do not prevent using the grid", () => {
	const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	try {
		Reflect.deleteProperty(globalThis, "localStorage");
		assert.deepEqual(readGridColumnWidths("orders"), {});
		assert.doesNotThrow(() => writeGridColumnWidths("orders", { name: 200 }));
		assert.doesNotThrow(() => clearGridColumnWidths("orders"));
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			get: (): never => { throw new Error("Storage access denied"); },
		});
		assert.deepEqual(readGridColumnWidths("orders"), {});
		assert.doesNotThrow(() => writeGridColumnWidths("orders", { name: 200 }));
		assert.doesNotThrow(() => clearGridColumnWidths("orders"));
	} finally {
		if (original) {
			Object.defineProperty(globalThis, "localStorage", original);
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
	}
});

test("storage read, quota and removal errors are contained", () => {
	const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		value: {
			getItem: (): never => { throw new Error("Read failed"); },
			setItem: (): never => { throw new Error("Quota exceeded"); },
			removeItem: (): never => { throw new Error("Removal failed"); },
		},
	});
	try {
		assert.deepEqual(readGridColumnWidths("orders"), {});
		assert.doesNotThrow(() => writeGridColumnWidths("orders", { name: 200 }));
		assert.doesNotThrow(() => clearGridColumnWidths("orders"));
	} finally {
		if (original) {
			Object.defineProperty(globalThis, "localStorage", original);
		} else {
			Reflect.deleteProperty(globalThis, "localStorage");
		}
	}
});
