const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { stripTypeScriptTypes } = require('node:module');
if (typeof stripTypeScriptTypes !== 'function') throw new Error('Run with Node 24 (stripTypeScriptTypes required)');
const source = stripTypeScriptTypes(readFileSync(join(__dirname, '../src/lib/payments/amount-input.ts'), 'utf8'));
const loaded = import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

test('canonical yuan values convert exactly to integer fen', async () => {
  const { parseCnyAmount } = await loaded;
  for (const [input, amountFen] of [['1',100],['1.0',100],['1.00',100],['1.01',101],['1.1',110],['19.99',1999],['100.29',10029],['49999.99',4999999],['50000',5000000],['50000.00',5000000]]) {
    assert.deepEqual(parseCnyAmount(input), { ok:true, amountFen });
    assert.equal(Number.isSafeInteger(parseCnyAmount(input).amountFen),true);
  }
});
test('bounds reject rather than round or clamp', async () => {
  const { parseCnyAmount } = await loaded;
  for (const input of ['0','0.01','0.99','50000.01','50001','99999999','9007199254740993']) {
    const result=parseCnyAmount(input);
    assert.equal(result.ok,false,input); assert.equal(typeof result.error,'string'); assert.ok(result.error.length>0); assert.equal('amountFen' in result,false);
  }
});
test('rejects noncanonical formats and fractions smaller than a fen', async () => {
  const { parseCnyAmount } = await loaded;
  for (const input of ['', ' ', ' 1', '1 ', '1\n', '\t1', '-1', '+1', '01', '00.01', '.5', '1.', '1.001', '1.000', '1e2', '1E+2', '0x10', '1,000', '１.００', '١.٠٠', 'NaN', 'Infinity', '1_000', '1\0', '1'.repeat(100000)]) {
    const result=parseCnyAmount(input);
    assert.equal(result.ok,false,JSON.stringify(input.slice(0,30))); assert.equal('amountFen' in result,false);
  }
});
test('runtime non-string inputs fail with an error instead of throwing', async () => {
  const { parseCnyAmount } = await loaded;
  for (const input of [null, undefined, 1, NaN, {}, [], 1n]) assert.equal(parseCnyAmount(input).ok,false);
});
test('every cent around representative yuan boundaries is exact', async () => {
  const { parseCnyAmount } = await loaded;
  for (const yuan of [1, 9, 99, 100, 49999]) {
    for (let cents=0;cents<100;cents++) {
      assert.deepEqual(parseCnyAmount(`${yuan}.${String(cents).padStart(2,'0')}`), {ok:true,amountFen:yuan*100+cents});
    }
  }
});
