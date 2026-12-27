import assert from "node:assert/strict";
import test from "node:test";
import { resolveColumns } from "../src/components/crudGrid/columnVisibility.ts";

test("visibility respects locks, new defaults and field order", () => {
	const columns = [{ field: "id", hideable: false }, { field: "price", hidden: true }, { field: "new" }];
	assert.deepEqual(resolveColumns(columns, { id: false, price: true, obsolete: true }), columns);
	assert.deepEqual(resolveColumns(columns, {}), [columns[0], columns[2]]);
});

test("stale visibility cannot hide every remaining data column", () => {
	const columns = [{ field: "name" }];
	assert.deepEqual(resolveColumns(columns, { name: false }), columns);
});
