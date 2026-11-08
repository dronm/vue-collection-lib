export type GridColumnWidths = Record<string, number>;

const COLUMN_WIDTHS_VERSION = 1;
const MAX_COLUMN_WIDTH = 100_000;
const reservedFields = new Set(["__proto__", "prototype", "constructor"]);

const normalizeColumnWidths = (value: unknown): GridColumnWidths => {
	const widths: GridColumnWidths = {};
	if (value === null || typeof value !== "object" || Array.isArray(value)) {
		return widths;
	}

	for (const [field, width] of Object.entries(value)) {
		if (
			field.trim().length > 0
			&& !reservedFields.has(field)
			&& typeof width === "number"
			&& Number.isFinite(width)
			&& width > 0
			&& width <= MAX_COLUMN_WIDTH
		) {
			widths[field] = width;
		}
	}
	return widths;
};

/** Reads layout preferences independently from the grid's session state. */
export const readGridColumnWidths = (stateKey?: string): GridColumnWidths => {
	if (!stateKey) {
		return {};
	}
	try {
		if (typeof localStorage === "undefined") {
			return {};
		}
		const raw = localStorage.getItem(`vcl:column-widths:${stateKey}`);
		if (!raw) {
			return {};
		}
		const saved: unknown = JSON.parse(raw);
		if (
			saved === null
			|| typeof saved !== "object"
			|| !("version" in saved)
			|| saved.version !== COLUMN_WIDTHS_VERSION
			|| !("widths" in saved)
		) {
			return {};
		}
		return normalizeColumnWidths(saved.widths);
	} catch {
		// Browser storage may be blocked or contain data from another version.
		return {};
	}
};

/** Saves only valid field-keyed pixel widths after a completed resize. */
export const writeGridColumnWidths = (
	stateKey: string | undefined,
	widths: GridColumnWidths,
): void => {
	if (!stateKey) {
		return;
	}
	try {
		if (typeof localStorage !== "undefined") {
			localStorage.setItem(`vcl:column-widths:${stateKey}`, JSON.stringify({
				version: COLUMN_WIDTHS_VERSION,
				widths: normalizeColumnWidths(widths),
			}));
		}
	} catch {
		// Resizing must remain usable when storage is blocked or full.
	}
};

/** Clears only this collection's saved column layout. */
export const clearGridColumnWidths = (stateKey?: string): void => {
	if (!stateKey) {
		return;
	}
	try {
		if (typeof localStorage !== "undefined") {
			localStorage.removeItem(`vcl:column-widths:${stateKey}`);
		}
	} catch {
		// Resetting the current grid must not depend on browser storage access.
	}
};
