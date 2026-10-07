# Zampone

Minimal read-only single-page interface for Lentils.

```sh
node zampone/zampone.js tests/test.lentils
```

Open <http://127.0.0.1:3000>. An optional second argument selects the port.

The frontend is plain JavaScript split into routing, API, DOM primitives, and
feature modules. Charts use D3.js exclusively.

In Accounts, use the arrows to collapse or expand branches; account names still
open their registers. Totals always include descendants. Collapsed branches are
remembered while navigating or changing the date, until the page is reloaded.

The journal combines date, description, account, and tag filters. Description
search is literal and case-insensitive; press Enter or leave the field to apply
it. Accounts include their descendants, and tags match exactly. Matching
transactions retain all their postings, including inferred amounts. Filters are
kept in the URL, so views can be bookmarked and browser history works normally.

Click a tag to filter by it, or expand a transaction's description to see its
source file and line. Inferred amounts are shown in red.
