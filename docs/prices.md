# Fetching prices

[Back to Lentils](../README.md) · [Ledger format and CLI](format.md) · [Zampone](zampone.md)

`lentils-price` prints [price directives](format.md#market-prices) to standard
output. It needs Node.js 22+ and internet access. You can also enter prices
by hand and keep Lentils offline.

## One quote

Use `COMMODITY=SOURCE/SYMBOL` from the repository root. This command
prints the value of one US dollar in euros.

```sh
node lentils-price.js USD=ecb/USD
```

Use `EUR=ecb/EUR/USD` for the reverse rate.

## Quotes from a ledger

Save these [declarations](format.md#commodities) in `ledger.lentils`.

```text
2026-01-01 commodity VWCE
    yahoo: "VWCE.DE"
    currency: "EUR"
2026-01-01 commodity USD
    ecb: "USD"
```

```sh
node lentils-price.js ledger.lentils
```

Lentils follows `include` and fetches every declared source, even for
instruments you no longer hold. Transactions needn't balance.

Set `currency` to reject quotes in a different currency. Use
`GBP` for `GBp` or `GBX`, `ZAR` for `ZAc` and `ILS` for `ILA`. A mismatch
or any other failure sends an error to stderr and prints no prices.

## Dates and rounding

If Yahoo's last daily close is newer than its current quote, Lentils uses
the close and warns on stderr. On the same day the current quote wins.
Lentils uses the exchange's time zone and rejects quotes over seven days old.

Use `--date` for the last Yahoo close or ECB rate on or before a given day,
up to seven days back. The output keeps the actual observation date.

```sh
node lentils-price.js --date 2026-10-16 --precision 4 ledger.lentils >> prices.lentils
```

This appends prices rounded to at most four decimal places. For example,
`28.864999771118164` becomes `28.865`. Ties round up. A price that rounds
to zero fails the batch. Omit `--precision` to keep Yahoo's original digits
and up to 20 decimal places for ECB rates.

Add `include "prices.lentils"` to `ledger.lentils` once the file exists.

## Sources and privacy

Lentils downloads [ECB reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html)
and calculates cross rates locally. Yahoo Finance receives the requested
symbols and time ranges. Neither service receives your ledger or balances.

Yahoo's endpoint is unofficial and may change or limit requests. You are
responsible for complying with [Yahoo's terms](https://legal.yahoo.com/ie/en/yahoo/terms/otos/index.html),
including obtaining express permission before automating access.

[bean-price](https://github.com/beancount/beanprice) inspired `lentils-price`.
