# Zampone

[Back to Lentils](../README.md) · [Ledger format and CLI](format.md) · [Prices](prices.md)

Zampone is the read-only web interface for Lentils. From the repository
root, start it with Node.js and open <http://127.0.0.1:3000>.

```sh
node zampone/zampone.js tests/test.lentils
```

To use your own ledger, replace `tests/test.lentils` with its path.
An optional second argument sets the port. Stop the server with Ctrl+C.

Zampone works offline. Keep the server on localhost because it has no
authentication. Account names, searches, tags and document paths can
appear in URLs and your browser history.

## Explore the print shop

The [sample ledger](../tests/test.lentils) follows a fictional letterpress
shop through 2039 and 2040. If you copy it elsewhere, keep
[quotes.lentils](../tests/quotes.lentils) and [invoice-42.txt](../tests/invoice-42.txt)
beside it.

### Where did the money go in January?

From **Accounts**, press `/`, type `Checking` and press Enter to open
`Assets:Bank:Checking`. The chart above the register is called **Gush**.

![January 2039 outflows in the checking account](zampone.png)

The first red bar covers two payments totalling 5,420 EUR. Click it to
highlight the rent and the press purchase. Zoom in on January 4 to see
the 3,600 EUR loan in the morning and the 4,800 EUR payment that afternoon.

### Did the theatre pay its invoice?

Open **Journal** and select `^invoice-42` under **Tags and links**. The shop
billed 1,800 EUR for posters. Click the filename to read the invoice.
The first payment left 1,200 EUR outstanding at year-end. The payment on
January 12 cleared it.

Clear the filters, select `! Needs review` and follow `^paper-order` to
compare two card charges.

### What did the investments earn?

In **Holdings**, set **To** to June 8, 2039. The two LEAF purchases average
42 EUR per share. The first market quote arrives on June 30. By October 17,
a transfer and a sale have left five BOND-45 notes across two accounts.

At the end of 2040, switch **Accounts** between **Cost** and **Market**.
`Assets` goes from 13,670.03 EUR to 13,840.03 EUR. The 170 EUR difference
matches the unrealized gain in **Holdings**.

## Dates and navigation

Filters update as you edit them. Dates follow you between reports. Bookmark
the URL to return to the same period.

- **To** alone gives a snapshot at the end of that day. Add **From** for
  opening, change and closing balances. Opening excludes the first day.
  Closing includes the last.
- **Month**, **Quarter** and **Year** use the period containing **From**,
  falling back to **To**, then to the latest ledger date. Commodity
  declarations and documents don't set that date.
- Choose the month or quarter and edit the year to jump to a period.
  Use **Dates** for a custom range. Stepping forward or back moves by one
  period or by the number of days in the custom range.

Press `/` to search accounts. In the account tree, Enter opens the first
match, even inside a collapsed branch. Escape restores the tree. The search
survives period changes. In **Holdings**, the register and the journal,
`/` focuses **Go to account**. Use the arrow keys and Enter to choose a match.

## Valuation

Set `option "currency" "EUR"` in the ledger to start at market value in EUR.
Without a reference currency Zampone starts in **Units**. The URL keeps your
choice of valuation and currency across reports. Changing either leaves the
ledger and CLI balances alone.

- **Units** keeps each commodity separate.
- **Cost** uses the acquisition cost of remaining lots. Cash and other
  uncosted units use their face amounts. Both convert at the report date.
- **Market** uses the latest prices available at the report date. Unquoted
  lots fall back to cost and are marked **At cost**. If a conversion is
  missing, Zampone shows the unconverted remainder beside the partial total.

## Accounts, Compare and Holdings

**Accounts** includes subaccounts in each balance. Click an account name
or a change to open its register for the same dates. Click an underlined
balance to inspect lots. A padlock marks a closed account. Hover over a
parent to reveal the minus sign that collapses the branch. Use the plus
sign to reopen it.

**Compare** shows net changes for the selected period and the three preceding
periods. A snapshot compares the month to date with three previous months.
Each period uses prices at its own boundaries, so prices alone can change a
balance. A zero means changes offset each other. A dash means no activity or
an incomplete valuation. Click an amount to inspect that account and period.

**Holdings** groups open costed lots by instrument across all accounts at
the end date. Cost and market value use exchange rates at that date.
Unrealized gain is market value less cost. Missing prices or conversions
leave affected figures and totals blank (—). Uncosted units are excluded.

## Register and Gush

The register lists postings and running balances in the original units.
Click a description to find the transaction in the journal. The summary
and Gush use the selected valuation. In **Units**, pick one chart unit.

Gush mirrors the absolute balance around the center line. Color indicates
the sign. Incoming and outgoing bars use a square-root scale to keep small
movements visible.

- Scroll or pinch to zoom. Drag to pan. Bars regroup by month, week or day.
- Hover over a bar or focus it to see exact amounts and highlight the
  matching postings. Click it or press Enter or Space to keep the selection
  and jump to the first match.
- Hover over a row to find its bar. A vertical line marks transactions with
  zero net flow. Click the date or amount to bring the movement into view
  at the current zoom.
- Select the same row or bar again or press Escape to clear the highlight.
  Zoom and selection leave the register filters unchanged.

In **Market**, if the purchase cost cannot be converted to the report
currency, Gush uses the market price at purchase time. If an annotated
price cannot be converted, Gush flags the missing conversion even when
it can estimate the flow at cost.

## Journal

Search descriptions and filenames or select an account and its descendants.
The journal shows documents and all postings of each matching transaction.
Hover over a date to see its source file and line.

**Tags and links** combines tags, references and `! Needs review`.
Each result must match every selection. Click a tag or `!` to toggle it.
Click a reference such as `^invoice-42` in the journal or register to see
all related entries across dates and accounts.

**By account** sums matching postings using prices at each transaction.
Unconverted amounts appear separately. Selecting an account restricts
totals to its subtree. Click a total to inspect its transactions.

Account links keep the dates and journal filters. The register marks
matching rows while showing the full running balance. Follow the journal
link above the register to resume the search.
