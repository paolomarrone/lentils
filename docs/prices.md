# Fetching prices

[Back to Lentils](../README.md) · [Ledger format and CLI](format.md) · [Zampone](zampone.md)

`lentils-price` is an optional command that prints [price directives](format.md#market-prices)
for your ledger. It needs Node.js 22 or newer and internet access.
You can also enter prices by hand and use Lentils entirely offline.

## Ask for a quote

Run the command from the repository root. To request a quote without
reading a ledger, use `COMMODITY=SOURCE/SYMBOL`.

```sh
node lentils-price.js USD=ecb/USD
```

This prints the value of one US dollar in euros. To get the exchange rate
in the other direction, use `EUR=ecb/EUR/USD`.

## Sources and privacy

**European Central Bank.** The command downloads the daily or historical
[ECB reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html)
and selects currencies locally. For currency pairs it calculates the cross
rate using decimal division with up to 20 decimal places.

**Yahoo Finance.** Yahoo receives the symbols and time ranges you request.
Lentils uses an unofficial endpoint that can change or limit requests.
You are responsible for complying with
[Yahoo's terms](https://legal.yahoo.com/ie/en/yahoo/terms/otos/index.html),
including obtaining express permission before automating access.

Neither provider receives your ledger, account balances or transaction history.
The command requires no extra packages or API keys.

## Read symbols from a ledger

Add sources to the [commodity declarations](format.md#commodities) in your
ledger or its included files. For example, save this as `ledger.lentils`.

```text
2026-01-01 commodity VWCE
    yahoo: "VWCE.DE"
2026-01-01 commodity USD
    ecb: "USD"
```

```sh
node lentils-price.js ledger.lentils
```

This requests the same quotes as `node lentils-price.js VWCE=yahoo/VWCE.DE USD=ecb/USD`.
Use provider symbols in the properties. Lentils builds the URLs, validates
the declarations and fetches each supported source. It ignores other
properties and commodities without a source. If there is nothing to fetch,
it prints nothing. Transactions can still be out of balance when you fetch prices.

## Dates and precision

By default, you get the latest quote. With `--date`, Lentils looks for the
last observation on or before that date, going back at most seven days.
The output uses the actual observation date.

For Yahoo Finance, `--date` selects a daily close in the exchange's time zone.
Prices retain the provider's precision, including extra digits in historical
closes. Lentils converts minor units to major units, including `GBp` and
`GBX` to `GBP`, `ZAc` to `ZAR` and `ILA` to `ILS`.

## Save prices

The command writes to standard output and leaves ledger files alone.
To append a set of quotes to a separate file, redirect the output.

```sh
node lentils-price.js --date 2026-10-16 ledger.lentils >> prices.lentils
```

Once the file exists, add `include "prices.lentils"` to `ledger.lentils`.
Lentils resolves the path relative to the file containing the include.

If any request fails, the command writes an error to standard error, exits
with a nonzero status and prints no price directives.

## Credits

[bean-price](https://github.com/beancount/beanprice) inspired `lentils-price`.
