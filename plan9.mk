LIB=$home/lib/lentils
BIN=$home/bin/rc
FILES=big.mjs lentils.js lentils-cli.js lentils-load.js \
	lentils-format.js lentils-register.js lentils-prices.js lentils-value.js \
	lentils-runtime.js lentils-node.js lentils-quickjs.js README.md logo.svg \
	package.json LICENSE THIRD_PARTY_LICENSES

test:V:
	qjs tests/quickjs-check.mjs

install:V:
	mkdir -p $LIB/docs $LIB/tests $BIN
	cp $FILES $LIB
	cp docs/*.md docs/zampone.png $LIB/docs
	cp tests/test.lentils tests/quotes.lentils tests/invoice-42.txt $LIB/tests
	cp tests/test.lentils $LIB/example.lentils
	cp tests/quotes.lentils tests/invoice-42.txt $LIB
	cp lentils.rc $BIN/lentils
	chmod +x $BIN/lentils
