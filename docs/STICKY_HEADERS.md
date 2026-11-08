# Sticky collection headers

Enable `stickyHeader` to keep column headers visible while scrolling a paginated
table. The option is available on both `CollectionGrid` and `CollectionDefinition`:

```ts
const collection = defineCollection({
	...existingCollection,
	stickyHeader: true,
	scrollHeight: "24rem",
});
```

`CollectionListPage` forwards both options to its grid. When using the grid
directly, add these props alongside its existing API and column props:

```vue
<CollectionGrid
	:api="productApi"
	:columns="columns"
	dataKey="id"
	:getKey="getKey"
	:stickyHeader="true"
	scrollHeight="24rem"
/>
```

| Option | Default | Behavior |
| --- | --- | --- |
| `stickyHeader` | `false` | Enables a bounded scrolling table viewport in paginated mode. |
| `scrollHeight` | `"32rem"` when scrolling is enabled | Maximum viewport height; accepts CSS lengths such as `"24rem"`, `"60vh"` or `"calc(100dvh - 16rem)"`. |

The real header stays inside the same table as the rows, keeping columns aligned
during horizontal scrolling. The table viewport owns both scroll axes. Pagination,
sorting, commands, column slots and inline editing remain available. The command
panel and paginator stay outside the scrolling rows.

Headers stick to the top of this viewport, rather than to the browser window.
The table can therefore be embedded in forms and dialogs without depending on
`vue-business-app` or application header offsets. A shorter table uses only the
height it needs. Omitting `stickyHeader`, or setting it to `false`, preserves the
existing paginated layout; `scrollHeight` alone does not enable scrolling.

## Infinite scrolling

Infinite mode already uses a scrolling table with sticky headers and keeps that
behavior whether `stickyHeader` is omitted, true or false. Its viewport height
resolves in this order:

1. `infiniteScroll.scrollHeight`.
2. The common `scrollHeight` option.
3. `"32rem"`.

The option does not enable infinite loading, change cursor requests or alter
chunk sizes. See [Infinite scrolling](INFINITE_SCROLLING.md) for that feature.
