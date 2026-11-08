# Resizable collection columns

Enable resizing on an existing collection definition:

```ts
const collection = defineCollection({
	...existingCollection,
	stateKey: "order-lines",
	resizableColumns: true,
	columnResizeMode: "expand",
});
```

`CollectionListPage` forwards both options to its grid. When using
`CollectionGrid` directly, supply them alongside the existing grid props:

```vue
<CollectionGrid
	:api="productApi"
	:columns="columns"
	dataKey="id"
	:getKey="getKey"
	stateKey="products"
	:resizableColumns="true"
	columnResizeMode="expand"
	:stickyHeader="true"
	scrollHeight="24rem"
/>
```

| Option | Default | Behavior |
| --- | --- | --- |
| `resizableColumns` | `false` | Enables dragging column header borders to resize columns. |
| `columnResizeMode` | `"expand"` | Changes the resized column and total table width, preserving neighboring widths. |
| `columnResizeMode: "fit"` | Opt-in | Takes space from the adjacent column, preserving total table width. |
| `stateKey` | Unset | Enables persistent widths for this collection when provided. |

Resizing works with ordinary pagination, sticky headers and infinite scrolling.
It does not enable a scrolling mode by itself. Header, body and footer columns
stay aligned. Hierarchy icons and row-edit controls keep their configured widths.

## Saved widths

Widths are saved at the end of a resize in browser `localStorage` under
`vcl:column-widths:<stateKey>`. They survive page reloads and browser restarts on
the same browser and origin. Without a `stateKey`, widths last only for the
current grid instance. Blocked storage, invalid saved data or a storage quota
error does not prevent resizing.

Saved widths use column `field` values rather than their positions or translated
headers. Adding or reordering columns therefore keeps existing widths attached
to the correct fields. New columns use their configured widths; removed fields
are ignored. A restored width overrides the column's configured width while
preserving its other styles. Shared collection definitions are not mutated.

The existing pagination, sorting, filtering and selection state remains in
`sessionStorage`. Resetting widths does not clear that state.

Choose distinct `stateKey` values when grids should have independent layouts.
Applications with several users on one browser can include an application and
user identifier in the key. Widths are not synchronized between browsers or
devices.

## Reset widths

The built-in `resetColumnWidths` command clears saved widths and restores the
configured column defaults. It is available when resizing is enabled in the
`default` or `append` command modes. Collections that provide an explicit command
list can include it directly:

```ts
const collection = defineCollection({
	...existingCollection,
	stateKey: "order-lines",
	resizableColumns: true,
	commands: [
		...(existingCollection.commands ?? []),
		{ name: "resetColumnWidths" },
	],
});
```

For a custom toolbar, call the grid's exposed asynchronous
`resetColumnWidths(): Promise<void>` method. Reset is ignored while an inline
edit is active, so it cannot discard the current draft.
