# <img src="logo.svg" width="32" height="32" alt=""> Lentils

Lentils is a small double-entry accounting tool written in JavaScript.
You keep your books in a plain text file. Check them from the command line
or explore them in Zampone, the read-only web interface.

> Your ledger stays on your machine. No accounts, no telemetry, no cloud services. Works offline.

![Zampone showing two years of cash flow with January rent and the printing press purchase highlighted](docs/zampone.png)

Click a bar in **Gush** to highlight the transactions behind it.
Hover over a transaction to find it on the chart.

## Example

A print shop starts with 6,500 EUR in the bank and pays its January rent.

```text
2039-01-01 open Bank
2039-01-01 open Opening
2039-01-01 open Rent

2039-01-01 "Opening balance"
    Bank     6500 EUR
    Opening

2039-01-02 "January rent" #rent
    Bank     -620 EUR
    Rent

2039-01-02 balance Bank 5880 EUR
```

Lentils fills in the missing amount in each transaction. The last line checks
the bank balance. Change the rent to 630 EUR and the check fails.

## Quick start

All you need is Node.js. There's no build step or `npm install`.

```sh
git clone https://github.com/paolomarrone/lentils.git
cd lentils
node zampone/zampone.js tests/test.lentils
```

Open <http://127.0.0.1:3000>, press `/`, type `Checking` and press Enter.
Click the first red bar to see the two payments in the screenshot.
The [sample ledger](tests/test.lentils) covers two years at a fictional print shop.

In a second terminal, run this from the repository root to see the first four days.

```sh
node lentils-cli.js register tests/test.lentils Assets:Bank:Checking --to 2039-01-04
```

On January 4 the shop borrowed 3,600 EUR, bought a press for 4,800 EUR and
ended the day with 4,680 EUR in the bank.

Run `node lentils-cli.js balance tests/test.lentils` to check the whole
ledger and print the statements and account balances.

**Lentils is still in alpha.** Keep backups and verify the results.
Until 1.0, patch releases fix bugs and minor releases may change the file
format or API. [Release notes](https://github.com/paolomarrone/lentils/releases)
highlight changes that can affect balances or valuations.

## Features

- Choose your own account hierarchy and check balances on specific dates.
- Track multiple currencies and investments with decimal arithmetic, average cost or FIFO.
- Compare periods, inspect open lots and value accounts at cost or at market prices.
- Filter by account or tag, flag transactions for review and link payments to invoices.

## Why Lentils?

I started Lentils because I couldn't get [Beancount](https://beancount.github.io/)
to run on Termux. I also wanted a small accounting engine I could embed in
other programs. With QuickJS I can even run it on Plan 9.

It was an exercise in minimalism and an excuse to have some fun writing
a parser around [one rather cryptic regular expression](lentils.js).

Beancount inspired the format. Lentils has its own syntax and can't read
Beancount files directly. There are no importers, plugins or query language.

## Embedding

If you cloned Lentils next to your Node.js project, run `npm install ../lentils`
from that project. Here, `text` contains the [example ledger](#example).

```js
import { parse, evaluate } from 'lentils';

const { accounts } = evaluate(parse(text));
const bank = accounts.find(account => account.id === 'Bank');
console.log(bank.commodities.EUR.toString()); // 5880
```

For QuickJS or the browser, copy `lentils.js`, `lentils-prices.js` and
`big.mjs` together and import from `'./lentils.js'`. The engine works in
memory. Your program handles file access and any `include` directives.

## Documentation

- [Ledger format and CLI](docs/format.md) covers transactions, balances, lots, QuickJS and Plan 9.
- [Zampone](docs/zampone.md) walks through the print shop's books, reports and charts.
- Only the optional [price fetcher](docs/prices.md) contacts external services.

Run the test suite with `npm test`.

## Credits and license

Thanks to Martin Blais and the [Beancount](https://github.com/beancount/beancount)
contributors for the inspiration. [Fava](https://github.com/beancount/fava) inspired Zampone.

Lentils bundles [big.js](https://github.com/MikeMcl/big.js) by Michael Mclaughlin,
[D3](https://d3js.org/) by Mike Bostock and contributors, and the
[Geist and Geist Mono](https://github.com/vercel/geist-font) fonts.
They retain their [own licenses](THIRD_PARTY_LICENSES).

[MIT License](LICENSE). Copyright (c) 2025, 2026 Paolo Marrone.
