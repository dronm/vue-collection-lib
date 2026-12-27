# Column visibility

Enable the chooser on a collection or pass the same options to CollectionGrid.

```ts
const collection = defineCollection({
	...existingCollection,
	stateKey: "order-lines",
	configurableColumns: true,
	columns: existingCollection.columns.map((column) => ({
		...column,
		hidden: column.field === "comment",
		hideable: column.field !== "product",
	})),
});
```

The toolbar and context menu include configureColumns in default and append mode.
When replacing commands, add `{ name: "configureColumns" }` to each replacement
list where you want the command. The context menu inherits toolbar commands
unless contextCommands is supplied. Inline editing suspends changes.

Columns appear in declaration order. Use unique field names. The hidden flag
sets the initial layout even with the chooser disabled. Set hideable to false
to lock a column at its default. Leave at least one column visible by default.
Visibility is a display preference. Search, sorting, export and submission
still have access to the underlying data.

Apply commits the entire selection, including entries outside the search results.
Restore defaults followed by Apply clears visibility overrides. Widths are separate.
Cancel or close to discard edits. A custom toolbar can call openColumnSettings(),
resetColumnVisibility() or getVisibleColumns() on the grid instance.

Only field overrides are stored in localStorage under
`vcl:column-visibility:<stateKey>`. Supply a stable key per grid and include
a user identifier for separate preferences on shared browsers. Without a key
or with storage blocked, changes last for the mounted instance.
