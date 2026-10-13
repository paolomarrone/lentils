// Keep host I/O separate from the ledger and report code.
const runtime = await import(typeof scriptArgs === 'undefined'
	? './lentils-node.js' : './lentils-quickjs.js');

export const { read_text, exists, resolve, dirname, basename, relative,
	args, is_main, exit, log, error } = runtime;
