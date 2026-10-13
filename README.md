# Lentils

A minimal plain-text double-entry accounting experiment.

All bundled examples and test fixtures use fictional data. `DEMOFUND` and
`DEMOBOND` are invented commodities. Keep personal ledgers outside this repository.

Run `node lentils-cli.js balance tests/test.lentils` to calculate a ledger, or
`node lentils-cli.js parse tests/test.lentils` to inspect it. Run tests with `npm test`.

The CLI also runs with QuickJS, including generated9/amd64:

```sh
qjs lentils-cli.js balance tests/test.lentils
qjs lentils-cli.js register tests/test.lentils Assets --from 2040-01-10
qjs tests/quickjs-check.mjs
```

Node and QuickJS share the ledger, loader and report code. Small runtime modules
provide file access, paths, command-line arguments and output; QuickJS uses its
built-in `std` and `os` modules. This does not require npm packages. Zampone's HTTP
server still requires Node, and its web interface requires a browser.

On Plan 9, `mk -f plan9.mk install` installs the CLI under `$home/bin/rc` and
its modules under `$home/lib/lentils`. With `$home/bin/rc` bound into `/bin`, run:

```rc
lentils balance $home/lib/lentils/example.lentils
lentils register $home/lib/lentils/example.lentils Assets:Investments
```

Ledgers can be split into files with relative includes (globs are not supported):

```text
include "accounts.lentils"
include "records/2026.lentils"
```

Includes are resolved relative to the file containing them, can be nested, and
each resolved path is loaded once. Include cycles are rejected.

Use `node lentils-cli.js register ledger.lentils Assets:Cash` to show an account's
postings and running balances. The register includes descendants, including closed
accounts, and inferred postings. Each row shows the date/time, description, account,
posting, and running balance in that posting's commodity. Balances track units,
with separate totals for each commodity, using exact decimal addition. Rows follow
date/time order, then file order, and posting order within each transaction.
The entire ledger is validated before the report is printed.

Use `node lentils-cli.js balance ledger.lentils --at YYYY-MM-DD` for balances at
the end of a day. Use
`node lentils-cli.js register ledger.lentils ACCOUNT --from YYYY-MM-DD --to YYYY-MM-DD`
to limit register rows without resetting their running balances. `--from` and
`--to` are optional, and both endpoints include the entire specified day.

Costs and transaction prices are separate:

| Posting annotation | Meaning |
| --- | --- |
| `10 ABC {20 EUR}` | Acquire 10 units with a cost of 20 EUR each |
| `10 ABC {{200 EUR}}` | Acquire 10 units with an exact total cost of 200 EUR |
| `100 USD @ 0.9 EUR` | Convert at 0.9 EUR per USD, without creating lots |
| `100 USD @@ 90 EUR` | Convert using an exact total of 90 EUR |
| `-5 ABC {} @ 30 EUR` | Sell existing lots for 30 EUR per unit |
| `-5 ABC {}` / `5 ABC {}` | Transfer existing lots between accounts |

Market prices use `date price base amount quote`, for example
`2026-01-31 price ABC 12.50 EUR`. Valuation uses the latest price available at
each point in time. Price directives and transaction prices provide market
observations. Acquisition costs never do: costed holdings without a market price
are kept at their exact cost basis and reported as such. Missing conversions are
reported, not silently guessed. Prices must be positive and relate distinct
commodities in market-price directives.
When only part of a holding can be valued, the known portion remains in the
total and the commodity is flagged as partially unpriced.

```text
2026-01-01 open Assets
2026-01-01 open Equity
2026-01-01 open Expenses
2026-01-01 open Income
2026-01-01 open Assets:Cash
2026-01-01 open Assets:Broker FIFO
2026-01-01 open Assets:Other FIFO

2026-01-02 "Opening cash"
    Assets:Cash 1000 EUR
    Equity -1000 EUR

2026-01-03 "Exchange"
    Assets:Cash 100 USD @ 0.9 EUR
    Assets:Cash -90 EUR

2026-01-04 "Spend converted currency"
    Assets:Cash -20 USD
    Expenses 20 USD

2026-01-05 "Buy shares"
    Assets:Broker 10 ABC {10 EUR}
    Assets:Cash -100 EUR

2026-01-06 "Move shares"
    Assets:Broker -2 ABC {}
    Assets:Other 2 ABC {}

2026-01-07 "Sell transferred shares"
    Assets:Other -1 ABC {} @ 15 EUR
    Assets:Cash 15 EUR
    Income

2026-01-07 price ABC 15 EUR

2026-01-08 balance Assets 825 EUR
2026-01-08 balance Assets 80 USD
2026-01-08 balance Assets 9 ABC
```

Every account is explicit, including top-level accounts. Lentils assigns no
special meaning to names such as `Assets`, `Income`, or `Expenses`; they are only
names chosen by this example. A subaccount can be opened only while its parent is
open.

Balance assertions include the account's own holdings and all descendants,
including closed descendants. They check units of the specified commodity, without
converting costs or prices. Statements run in date/time order; equal timestamps
follow file order. Comparisons require exact equality, with no tolerances.

`{}` selects holdings using the source account's AVG or FIFO method. Transfers
require explicit quantities and matching `{}` postings in the same transaction;
the receiving posting may appear first. They retain total cost and acquisition
dates. FIFO keeps the transferred lots; AVG merges them into the receiving
account's average and retains the latest acquisition date. AVG is the default;
use `option "booking_method" "FIFO"` to change it globally.

Sales require `{} @ price` or `{} @@ total`. A blank posting infers the remaining
amount, including a gain or loss from the consumed cost basis. Numeric costs are
acquisition costs; selecting individual lots by cost or date is outside this
subset. When both a numeric cost and a price are present, cost determines the
posting's balance weight.

For programmatic use, `parse(input)` performs syntax parsing only. `load(path)`
from `lentils-load.js` expands includes and then parses the result. Pass either
result to `evaluate(parsed)` to validate account lifecycles, infer blank postings,
book lots, and compute balances without modifying the parsed input. Account
references remain string IDs in both parsed and evaluated statements.
`valuation_register(ledger, account, commodity)` from `lentils-value.js` values an
account subtree in one reference commodity while keeping external flows separate
from market-price changes. Direct prices take precedence; otherwise conversions
may follow a chain of available prices. The result identifies commodities valued
at cost and those for which no conversion is available.

**Migration:** investment purchases previously written with `@` or `@@` must use
`{cost}` or `{{total cost}}`. Existing investment sales need `{}` before the price.
`@` and `@@` alone now convert posting values without tracking cost basis.

## License

Lentils is released under the MIT License. Copyright (c) 2025, 2026 Paolo Marrone.

This repository includes [big.js v7.0.1](https://github.com/MikeMcl/big.js),
released under the MIT License. Copyright (c) 2025 Michael Mclaughlin.
