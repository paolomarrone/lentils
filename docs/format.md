# Ledger format and CLI

[Back to Lentils](../README.md) · [Zampone](zampone.md) · [Prices](prices.md)

## A first ledger

Save this as `lunch.lentils`.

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

Run `node lentils-cli.js register lunch.lentils Wallet`. You should see two
postings and a final balance of 87.50 EUR. The `balance` line checks that
amount every time Lentils evaluates the ledger.

## Accounts and transactions

Use `open` before posting to an account. You choose the names. To use
`Assets:Bank:Checking`, open `Assets` first, then `Assets:Bank`, then
`Assets:Bank:Checking`. Account names and commodities accept internal
hyphens, as in `Assets:Long-Term` and `BOND-2030`.

`close` blocks direct postings and opening new children. Existing children
stay open and their balances still roll up through the closed parent.

A transaction starts with a date, a quoted description and optional tags.
Each line below it is a posting to an account. Give at least one posting
an amount. Leave at most one amount blank and Lentils supplies the
remainder. In the lunch example, `Food` receives 12.50 EUR.

Use `;` for a comment. A transaction must balance exactly in each commodity.
Lentils balances postings at cost when present, otherwise at price, otherwise
in their original units.

## Balance checks and ordering

`balance` checks the current quantity of a commodity in an open account,
including its descendants. Checks are exact by default. To allow a cent
either way, replace the last line of the example with this one.

```text
2026-01-04 balance Wallet 87.50 EUR ~ 0.01
```

Any amount from 87.49 through 87.51 EUR passes. This tolerance applies only
to that check. It leaves balances and transaction arithmetic unchanged.

Use `include "other.lentils"` to read a file relative to the file containing
the directive. Each file expands once, at its first include.

Dates accept an optional `HH:MM[:SS]` and default to midnight. Lentils
processes statements chronologically. At identical timestamps, statements
keep their order in the expanded text. To check an opening balance, put the
assertion before the day's first transaction.

For example, replace the last line of `lunch.lentils` with these three lines.

```text
2026-01-04 balance Wallet 87.50 EUR
include "payments.lentils"
2026-01-04 balance Wallet 82.50 EUR
```

Put the payment in `payments.lentils` next to the main file.

```text
2026-01-04 "Coffee"
    Wallet -5 EUR
    Food
```

Both checks pass. Give the payment a time of `09:00` and the second check
fails because both checks run at midnight.

## Flags, links and documents

To attach a receipt and flag the lunch for review, replace the lunch
transaction in the [first ledger](#a-first-ledger) with the following.

```text
2026-01-02 document Food "receipts/lunch.pdf" ^invoice-42
2026-01-03 ! "Lunch" ^invoice-42 #food
    Wallet -12.50 EUR
    Food
```

- Put `!` before the description to flag a transaction. It still counts in
  full. Remove the flag when you have checked it.
- Reuse a `^` reference on any number of transactions and documents. Tags
  and references can appear in any order.
- `document` associates a file with a previously opened account, even after
  it closes. It has no postings. Lentils can evaluate the ledger without the file.
- Paths are relative to the file containing the directive. [Zampone](zampone.md)
  opens only declared files inside the main ledger's directory or its
  subdirectories. PDFs, PNG, JPEG, WebP and text files open in a new tab.
  Other formats download.

## Commodities

A commodity can be a currency, a share or any other unit you track.
Declaring it is optional. A declaration gives it named string properties.

```text
2026-01-01 commodity VWCE
    name: "Vanguard FTSE All-World"
    isin: "IE00BK5BQT80"
    yahoo: "VWCE.DE"
```

Declare each commodity at most once. You can use it before its declaration
date. Property names must be unique within a declaration. They start with
a letter or `_`, followed by letters, digits, `_`, `-` or `.`. Double-quoted
values accept JSON escapes such as `\"` and `\\`.

The accounting engine treats properties as metadata. The optional
[price fetcher](prices.md) reads `yahoo` and `ecb` to look up quotes.

## Costs and prices

Append these lines to the [first ledger](#a-first-ledger). `ABC` is a
fictional security.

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

### Buying and tracking lots

`{20 EUR}` records a unit cost. `{{40 EUR}}` would record the total cost
of the two shares. Express costs and prices in a different commodity
from the units being posted.

The default booking method is `AVG` (average cost). `FIFO` on `open` selects
first-in, first-out. Children inherit their parent's method unless you
specify one. Use `option "booking_method" "FIFO"` to change the global default.

### Selling and transferring

`{}` draws from existing lots. A sale requires an explicit price. The sale
above takes a share bought for 20 EUR and sells it for 30 EUR. Lentils
infers `Gains -10 EUR`. A reduction with just `{}` requires a matching
transfer. The share moved to `Savings` retains its original cost.

You can enter gains and losses explicitly or leave any one amount blank.
Lentils checks that the transaction balances. It does not check cash and
fees against the execution price. For example, changing `Wallet 30 EUR` to
`Wallet 29 EUR` infers `Gains -9 EUR`. The broker's register still shows
a sale flow of 30 EUR in market mode.

### Market prices

`@` gives a unit price and `@@` gives a total price. Both update the market
price for the pair, including on purchases and sales of lots. Use `price`
to record a quote without a transaction. The latest observation wins.
At equal timestamps, the last observation in the expanded text wins.

In the example, the sale values the remaining share at 30 EUR until the
January 31 quote changes its market value to 25 EUR. Its cost stays 20 EUR.
Use `option "currency" "EUR"` to open [Zampone](zampone.md#valuation) at
market value in EUR.

## Command line

Run these commands from the repository root with Node.js. Substitute your
own file for the [sample ledger](../tests/test.lentils).

```sh
node lentils-cli.js parse tests/test.lentils
node lentils-cli.js balance tests/test.lentils
node lentils-cli.js balance tests/test.lentils --at 2039-12-31
node lentils-cli.js register tests/test.lentils Assets:Receivables --from 2039-12-01 --to 2040-01-31
```

- `parse` prints parsed statements before Lentils fills in missing amounts.
- `balance` evaluates the ledger and prints statements followed by account
  balances. `--at` includes the whole day.
- `register` lists postings and running balances for an account and its
  descendants. Both `--from` and `--to` are optional and inclusive.
  The running balance includes earlier postings.

Date filters limit the report. Lentils still checks the entire ledger.

Run `node lentils-cli.js --version` or `node lentils-price.js --version` to
check the installed version. Zampone prints it at startup beside the URL.

## QuickJS and Plan 9

For the CLI, replace `node` with `qjs`. Run the QuickJS checks with
`qjs tests/quickjs-check.mjs`. Zampone and `lentils-price` require Node.js.

On Plan 9 with QuickJS, `mk -f plan9.mk install` installs the modules,
documentation and sample under `$home/lib/lentils` and the `lentils`
wrapper in `$home/bin/rc`. Try `lentils balance $home/lib/lentils/example.lentils`.
The CLI also runs on generated9/amd64.
