# <img src="logo.svg" width="32" height="32" alt=""> Lentils

A small plain-text double-entry accounting tool, with a CLI and a read-only web
interface. Written in JavaScript, born as an exercise in minimalism and loosely
inspired by [Beancount](https://beancount.github.io/).
Actually, I did not manage to run beancount on termux, and that was the main reason for lentils.

**Very alpha:** expect bugs, missing features and breaking changes. Keep backups
and verify results before relying on them.

- Account balances, transaction registers and date filters.
- Multiple currencies, decimal arithmetic, market valuation and AVG/FIFO cost tracking.
- User-defined account hierarchies, without required roots or predefined account types.

The format resembles Beancount but is not directly compatible. Importers, plugins
and a query language are not supported.

## Run

### CLI

Run from the repository root with Node.js. No build step or npm install is needed.

```sh
node lentils-cli.js parse tests/test.lentils
node lentils-cli.js balance tests/test.lentils
node lentils-cli.js balance tests/test.lentils --at 2039-12-31
node lentils-cli.js register tests/test.lentils Assets:Receivables --from 2039-12-01 --to 2040-01-31
```

Replace `tests/test.lentils` with your ledger path. Run tests with `npm test`.

- **QuickJS:** replace `node` with `qjs` for CLI commands; test with `qjs tests/quickjs-check.mjs`.
- **Plan 9:** `mk -f plan9.mk install` installs modules and an example under `$home/lib/lentils`,
  and a `lentils` wrapper under `$home/bin/rc`. Requires QuickJS; also runs on generated9/amd64.

### Prices

`lentils-price` fetches quotes and prints ledger-ready `price` directives.
Requires Node.js 22+ and internet access; no extra packages or API keys.

```sh
node lentils-price.js ledger.lentils
node lentils-price.js --date 2026-10-16 ledger.lentils >> prices.lentils
```

Sources are properties on [commodity declarations](#commodities):

```text
2026-01-01 commodity VWCE
    yahoo: "VWCE.DE"
2026-01-01 commodity USD
    ecb: "USD"
```

- Reads the ledger and its `include` files. Fetches each supported provider property;
  other properties and commodities without a source are ignored. Nothing to fetch means no output.
- `yahoo: "VWCE.DE"`: latest market quote, or daily close with `--date`, in the symbol's trading currency.
  Minor units (`GBp`/`GBX`, `ZAc`, `ILA`) are converted to `GBP`, `ZAR`, `ILS`.
- `ecb: "USD"`: [ECB reference rate](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html)
  in EUR. `ecb: "EUR/USD"` gives USD per EUR. Cross rates use decimal division (20 decimal places).
- Provider symbols, not URLs; the command builds the requests. Declarations are validated,
  but transactions need not balance to fetch prices. The accounting engine does not interpret these properties.
- `--date` selects the last observation on or before that day, looking back at most seven days.
  Output keeps the observation's date, not the requested date; Yahoo dates use the exchange timezone.
- Prices retain the provider's precision, including extra digits in Yahoo historical closes.
  Yahoo's endpoint is unofficial and can change or rate-limit requests.
- No ledger files are modified. Use `include "prices.lentils"` to load saved output.
  Errors go to stderr with a nonzero exit status; a failed batch prints no price directives.

For a direct quote without a ledger: `node lentils-price.js VWCE=yahoo/VWCE.DE USD=ecb/USD`.

### Web UI (Zampone)

```sh
node zampone/zampone.js tests/test.lentils
```

Open <http://127.0.0.1:3000> in a modern browser. Zampone runs locally and
works offline. Keep the server on localhost because it has no authentication.

Set `option "currency" "EUR"` once in the ledger to open Zampone at market
value in EUR. Without this option Zampone opens in **Units**. The choice of
valuation and reference currency follows you between reports in the URL.
Changing it leaves the file and CLI balances alone.

- **Units** keeps each commodity separate.
- **Cost** uses the acquisition cost of the remaining lots. Cash and other
  uncosted units use their face amounts. Both convert at the report date.
- **Market** uses the latest prices available at the report date. An unquoted
  lot falls back to its cost and is marked **At cost**. If a conversion is
  missing, the balance shows the unconverted remainder beside the partial total.

### Explore the example

[The sample ledger](tests/test.lentils) follows a fictional letterpress shop
through 2039 and 2040. Keep [quotes.lentils](tests/quotes.lentils) and
[invoice-42.txt](tests/invoice-42.txt) beside it. Everything works offline.

- Open `Assets:Bank:Checking` and zoom from two years of monthly flows down
  to the loan and press purchase on January 4, 2039.
- In **Journal**, follow `^invoice-42` from the theatre posters to both payments.
  At year-end the theatre still owes 1200 EUR. The January payment clears it.
  Select `! Needs review` and follow `^paper-order` to compare two card charges.
- In **Holdings**, set **To** to June 8, 2039. The two LEAF purchases have
  an average cost of 42 EUR. The first market quote arrives on June 30.
  In October, a transfer and a sale leave five BOND-45 notes in two accounts.
- At the end of 2040, `Assets` total 13670.03 EUR at cost and 13840.03 EUR
  at market. The 170 EUR difference is the unrealized gain in **Holdings**.

### Reports and navigation

- **Accounts** shows balances including subaccounts. Set **To** for a snapshot.
  Add **From** to compare opening balance, net change and closing balance.
  Opening excludes the first day. Closing includes the last day.
  Select a name or change to open the register for the same dates, or an underlined
  balance to inspect its lots. Press `/` to focus the account search above the table.
  It finds accounts inside collapsed branches and keeps the search as you change
  periods. Enter opens the first match. Escape restores the tree. A padlock marks a closed account.
  Use the minus sign beside a parent account to collapse its branch and the plus sign
  to reopen it. With a mouse, hover over the row to reveal the minus sign.
- **Compare** shows net changes for the selected period and the three preceding
  periods. A snapshot compares the month to date with three previous months.
  Each period uses prices at its own boundaries, so a change can come from
  prices alone. Click an amount to open that account and period. A zero means
  changes offset each other. A dash means no activity or an incomplete valuation.
- **Holdings** groups open costed lots by instrument across all accounts as of
  the end date. Cost and market value use exchange rates at that date.
  Unrealized gain is market value less cost. Missing prices or conversions
  leave the affected figures and totals blank (—). Uncosted units are excluded.
- In **Holdings**, the register and the journal, press `/` or click **Go to account**
  in the header. Type part of the name, then use the arrow keys and Enter.
- **Register** shows postings and running balances in the original units. The
  summary and Gush follow the selected valuation. In **Units** choose one unit
  for the chart. Select a description to find the transaction in the journal.
- **Journal** shows documents and all postings of each matching transaction.
  Search descriptions and filenames or select an account and its descendants.
  **Tags and links** combines tags, references and `! Needs review`. Each result
  must match every selection. Click a tag or `!` to toggle it in the filter.
  Click a filename to open it. Click a reference such as `^invoice-42` in the
  journal or register to see all related entries across dates and accounts.
  Hover over a date to see its source file and line.
  **By account** sums matching postings using prices at each transaction.
  Unconverted amounts appear separately. Selecting an account restricts
  totals to its subtree. Click a total to inspect its transactions.
  Account links keep the dates and journal filters. The register marks matching
  rows and shows the full running balance. Follow the journal link above the
  register to resume the search.
- **Month**, **Quarter** and **Year** select the calendar period containing **From**,
  or **To** if only the end date is set. With both fields empty they use the latest
  ledger date, ignoring commodity declarations and documents. Choose a month or
  quarter and edit the year to jump to another period. **Dates** lets you edit both endpoints.
  Step backward or forward by a calendar period or, for custom ranges, by the number
  of days selected.
  Dates follow you between reports. Filters update automatically.
  Bookmark the URL to return to the same period.
- **Gush** mirrors the absolute balance around the center line. Color indicates its sign.
  Incoming and outgoing bars use a square-root scale to keep small movements visible.
  Scroll or pinch to zoom, then drag to pan. Bars regroup by month, week or day as you zoom.
  Hover over a bar or focus it to see exact amounts and highlight the matching postings.
  Click it or press Enter or Space to keep the highlight and jump to the first match.
  Hover over a register row to find its bar. A vertical line marks transactions with
  zero net flow. Click the date or amount to bring the movement into view at the
  current zoom. Select the same row or bar again or press Escape to clear the highlight.
  Zoom and selection leave the register filters unchanged.
  Warnings identify missing prices and holdings valued at cost.

## Format

```text
2026-01-01 open Wallet
2026-01-01 open Opening
2026-01-01 open Food

2026-01-02 "Starting cash"
    Wallet 100 EUR
    Opening

2026-01-03 "Lunch" #food
    Wallet -12.50 EUR
    Food

2026-01-04 balance Wallet 87.50 EUR
```

- Use `open` to declare an account and `:` for subaccounts. Open the parent
  first. `close` blocks direct postings and new children. Existing children
  stay open and their balances still roll up through the closed parent.
- Account names and commodities accept internal hyphens, as in
  `Assets:Long-Term` and `BOND-2030`.
- Transactions have a date, quoted description, optional `#tags`, then postings.
  At least one posting must specify an amount. You can leave one other amount blank to fill the remainder.
- `balance` checks the current quantity including descendants. The check is
  exact by default. `2026-01-04 balance Wallet 87.50 EUR ~ 0.01` accepts
  any balance from 87.49 through 87.51 EUR, inclusive. The tolerance applies
  only to that check. Balances stay unchanged and transactions must still
  balance exactly.
- `;` starts a comment. `include "other.lentils"` loads a file relative to
  the containing file. Each file expands once, at its first include.

Dates accept an optional `HH:MM[:SS]` and default to midnight. After expanding
includes, Lentils processes statements chronologically. Statements with the
same timestamp keep their order in the expanded text. To check an opening
balance, put the assertion before the day's first transaction.

```text
2026-01-04 balance Wallet 87.50 EUR
include "payments.lentils"
2026-01-04 balance Wallet 82.50 EUR
```

Both checks pass if the included file contains a 5 EUR payment from Wallet
at midnight on January 4. A payment at 09:00 would run after both checks.

### Flags, links and documents

```text
2026-01-02 document Food "receipts/lunch.pdf" ^invoice-42
2026-01-03 ! "Lunch" ^invoice-42 #food
    Wallet -12.50 EUR
    Food
```

- Put `!` before the description to mark a transaction for review. It still
  counts in full. Remove the flag when you have checked it.
- Use the same `^` reference on any number of transactions and documents.
  Tags and references can appear in any order.
- `document` associates a file with a previously opened account, even after
  it closes. It has no postings. Lentils can evaluate the ledger without the file.
- Paths are relative to the file containing the directive. Zampone opens
  only declared files inside the main ledger's directory or its subdirectories.
  PDFs, PNG, JPEG, WebP and text files open in a new tab. Other formats download.

### Commodities

Optional declarations attach arbitrary string properties to a commodity:

```text
2026-01-01 commodity VWCE
    name: "Vanguard FTSE All-World"
    isin: "IE00BK5BQT80"
    yahoo: "VWCE.DE"
```

- Property names start with a letter or `_`, followed by letters, digits, `_`, `-` or `.`.
  Values are double-quoted strings, with JSON escapes such as `\"` and `\\`.
- No property has a built-in meaning in the accounting engine: these are metadata, not prices or accounting rules.
- Declare each commodity at most once; property names must be unique within a declaration.
  Commodities can be used without being declared, or before their declaration date.

### Costs and prices

Add these transactions to the example above. `ABC` is a fictional security.

```text
2026-01-01 open Broker FIFO
2026-01-01 open Savings
2026-01-01 open Gains

2026-01-05 "Buy two shares at 20 EUR each"
    Broker 2 ABC {20 EUR}
    Wallet -40 EUR

2026-01-06 "Sell one share for 30 EUR"
    Broker -1 ABC {} @ 30 EUR
    Wallet 30 EUR
    Gains

2026-01-07 "Move the remaining share"
    Broker -1 ABC {}
    Savings 1 ABC {}

2026-01-08 "Exchange 9 EUR for 10 USD"
    Wallet -9 EUR
    Wallet 10 USD @@ 9 EUR

2026-01-31 price ABC 25 EUR
```

- `{20 EUR}` records unit cost; `{{40 EUR}}` would record the total cost of the two shares.
- `{}` selects existing holdings. The sale above infers a 10 EUR gain; the transfer keeps the original cost.
- `@` gives a price per unit and `@@` gives a total price. Both automatically
  update the market price for that commodity pair, including on purchases
  and sales of lots. The acquisition cost of the remaining lots stays unchanged.
- Express costs and prices in a different commodity from the units being posted.
- AVG (average cost) is the default; `FIFO` on `open` selects first-in, first-out.
  Use `option "booking_method" "FIFO"` to change the default globally.
- `price` records a quote without a transaction. The latest price wins.
  At equal timestamps, the last observation in the expanded text wins.
  In the example, the sale values the remaining share at 30 EUR until the
  January 31 quote changes its market value to 25 EUR. Its cost stays 20 EUR.
- In **Market**, if the purchase cost cannot be converted to the report currency,
  the chart uses the market price at purchase time. If an annotated price cannot be converted,
  the chart flags the missing conversion even when it can estimate the flow at cost.

Postings balance at cost when present, otherwise at price, otherwise in their own
units. Each commodity must balance exactly. A costed sale needs an explicit
`@` or `@@` price. A reduction with just `{}` requires a matching transfer.
Lentils does not check cash and fees against the execution price. Gains and
losses can be explicit, and any one posting can be left blank for inference.
For example, changing `Wallet 30 EUR` above to `Wallet 29 EUR` infers `Gains -9 EUR`,
while the sale flow remains 30 EUR in the broker's register.

More examples: [tests/test.lentils](tests/test.lentils).

## Credits and license

- [Beancount](https://github.com/beancount/beancount), by Martin Blais and contributors,
  for the inspiration; [bean-price](https://github.com/beancount/beanprice) for price fetching,
  and [Fava](https://github.com/beancount/fava) for the idea behind Zampone.
- [big.js](https://github.com/MikeMcl/big.js), by Michael Mclaughlin — decimal arithmetic,
  bundled as `big.mjs` (MIT).
- [D3](https://d3js.org/), by Mike Bostock and contributors, bundled locally for Gush (ISC).

[MIT](LICENSE). Copyright (c) 2025, 2026 Paolo Marrone.
Dependency notices and license texts are in [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES).
