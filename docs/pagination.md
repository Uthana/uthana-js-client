# Find characters and motions

Use `characters.listPaged()` and `motions.listPaged()` to search saved names, choose an order, and read one page at a time. They require the API's `characters_paged` and `motions_paged` fields. Existing `list()` methods keep their behavior and return arrays.

```typescript
const page = await client.characters.listPaged({
  source: "mine",
  order: "created_desc",
  limit: 20,
});
for (const character of page.items) {
  console.log(character.id, character.name, character.created);
}
```

`mine` means your organization's assets, including teammates' assets. `uthana` selects shared Uthana examples; `all` includes both and is the default. Creation time describes the asset record, not a separate upload date. Missing dates remain null and visibility does not imply edit permission.

## Search and continue

```typescript
const options = {
  query: "walk slow",
  source: "mine",
  order: "name_asc",
  method: "TextToMotion",
  limit: 50,
} as const;
let page = await client.motions.listPaged(options);
for (;;) {
  for (const motion of page.items) console.log(motion.id, motion.name);
  if (page.next_cursor === null) break;
  page = await client.motions.listPaged({ ...options, cursor: page.next_cursor });
}
```

Search matches every word in the name, ignoring case. Each word needs at least three consecutive letters or digits; the whole query is at most 200 characters. The optional motion `method` matches the saved Method tag exactly, ignoring case, and is at most 100 characters. It does not reliably identify the model version. This searches saved assets, not library candidates.

Choose `created_desc` (default), `created_asc`, `name_asc`, or `name_desc`. IDs break ties; missing sort values come last. Page size is 1–100, default 20. Omitted or null options use server defaults. Invalid options raise errors instead of silently changing the request. Page limits are validated before JSON serialization, including non-finite numbers. Motion tags may be a dictionary, a string array, or null.

Pass `next_cursor` unchanged with the same account, query, source, method, and order. You may change page size. Null ends the results. If a cursor becomes invalid, restart without it. Pages are not snapshots: assets can change between calls. These queries find older matching motions beyond the recent 1,000; refined video motions replace their base version in this listing. No helper automatically reads every page or retries a failed request.

## React

`useUthanaCharactersPaged(options)` and `useUthanaMotionsPaged(options)` return TanStack Query results with the page in `data`. Query keys include a non-secret client scope and all options, including the cursor, so different filters/pages cannot share cached results. Existing asset mutation hooks invalidate these queries through their common asset key prefix.

```tsx
const result = useUthanaCharactersPaged({ source: "mine", order: "created_desc" });
// Render result.data?.items, and pass result.data?.next_cursor for the next page.
```

When a mirror finishes, `useUthanaMirrorMotion` marks the submitting account’s motion lists as stale. Active lists refresh immediately. If you switch accounts while the mirror runs, the new account’s lists stay unchanged. This applies to both `useUthanaMotions` and `useUthanaMotionsPaged`.

### Upgrade server-rendered motion lists to 0.11.0

`useUthanaMotions()` now requires a scope during server rendering, just like `useUthanaMotionsPaged()`. The new `useUthanaMirrorMotion()` hook also requires one. If you previously used a singleton without a provider, wrap the component in `UthanaProvider` before upgrading. Otherwise the server throws `Set UthanaProvider queryScope`.

Set `queryScope` on `UthanaProvider` to a public namespace identifying the signed-in user and organization (for example, `user-42:org-7`). Use the same value on server and browser and change it when the account or organization changes. It becomes part of the dehydrated query key, so never pass an API key or token. Browser-only apps using API keys can omit the scope. Delegated access always requires it.

```tsx
<UthanaProvider
  apiKey=""
  options={{ accessToken }}
  queryScope={JSON.stringify(["user-42", "org-7"])}
>
  {children}
</UthanaProvider>
```

If you supply a QueryClient, wrap the provider in your own QueryClientProvider. Keep that cache private to the signed-in account and create a new cache on account changes.

If you prefetch data or build cache keys yourself, use `["uthana", "motions", scope]` for the full list and `["uthana", "motions", scope, "paged", options]` for a page. With an explicit `queryScope`, the key uses `scope = JSON.stringify([client.baseUrl, queryScope])`. After hydration, check that the server and browser use the same key in TanStack Query Devtools.
