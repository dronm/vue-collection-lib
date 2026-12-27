type Column = { field: string; hidden?: boolean; hideable?: boolean };
export type Visibility = Record<string, boolean>;

export const resolveColumns = <T extends Column>(columns: T[], overrides: Visibility): T[] => {
	const visible = columns.filter((column) => {
		if (column.hideable !== false && Object.hasOwn(overrides, column.field)) {
			return overrides[column.field];
		}
		return !column.hidden;
	});
	if (visible.length) {
		return visible;
	}
	const defaults = columns.filter((column) => !column.hidden);
	return defaults.length ? defaults : columns.filter((column) => column.hideable !== false).slice(0, 1);
};

export const readVisibility = (key?: string): Visibility => {
	if (key) {
		try {
			const value = JSON.parse(localStorage.getItem("vcl:column-visibility:" + key) ?? "{}");
			if (value && typeof value === "object" && !Array.isArray(value)) {
				return Object.fromEntries(Object.entries(value).filter(([, flag]) => typeof flag === "boolean")) as Visibility;
			}
		} catch {
			// Storage may be blocked or malformed.
		}
	}
	return {};
};

export const writeVisibility = (key: string | undefined, value: Visibility): void => {
	if (!key) {
		return;
	}
	const name = "vcl:column-visibility:" + key;
	try {
		if (Object.keys(value).length) {
			localStorage.setItem(name, JSON.stringify(value));
		} else {
			localStorage.removeItem(name);
		}
	} catch {
		// Keep the in-memory layout.
	}
};
