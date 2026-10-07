# Zampone

Minimal read-only single-page interface for Lentils.

```sh
node zampone/zampone.js tests/test.lentils
```

Open <http://127.0.0.1:3000>. An optional second argument selects the port.

The frontend is plain JavaScript split into routing, API, DOM primitives, and
feature modules. Charts use D3.js exclusively.

In Accounts, use the arrows to collapse or expand branches; account names open
their details. Totals always include descendants. Collapsed branches are
remembered while navigating or changing the date, until the page is reloaded.

Each account shows its valuation chart above its register, including descendants.
They share one date range; the reference commodity applies to the chart, while
the register keeps amounts and running balances in their original commodities.
The chart separates flows from market changes and flags missing prices and
holdings valued at cost. Old Analysis links redirect to the corresponding account.
The left axis measures absolute balance on a linear scale; negative balances use
a red band. The right axis measures incoming (+) and outgoing (−) flows on a
square-root scale, with daily, weekly, or monthly totals depending on zoom.

The journal combines date, description, account, and tag filters. Description
search is literal and case-insensitive; press Enter or leave the field to apply
it. Accounts include their descendants, and tags match exactly. Matching
transactions retain all their postings, including inferred amounts. Filters are
kept in the URL, so views can be bookmarked and browser history works normally.

Click column headings to sort: all columns in account registers, date and
description in the journal, and account names in the tree. Transactions and
account branches stay together. Amounts are compared exactly, grouped by
commodity; running balances remain attached to their original postings.
Inventories contain multiple holdings and do not have a single sortable amount.

Numeric columns align on the decimal point without rounding. Inventory holdings
are shown on separate lines so their amounts can be aligned too.

Click a tag to filter by it, or expand a transaction's description to see its
source file and line. Inferred amounts are displayed like explicit amounts.
