const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const path = require('node:path');
function fixture(env) {
  let created, checkout;
  const prisma = { paymentOrder: { create: async ({data}) => (created = data) } };
  const imports = {
    '@/lib/payments/live-cutover': {livePaymentCutoverReady: () => true}, // isolated fixture only; production gate remains closed
    '@/lib/db': { prisma }, '@/lib/payments/control-order-readiness': {assertControlOrderReady: async () => { if (env.__schemaMissing) throw Error('missing'); }}, '@/lib/control/config': {controlProxyEnabled: () => !!env.__control}, '@/lib/ids': { newId: () => 'test-order' },
    '@/lib/billing/wallet': { rechargeInTx: async () => ({}) },
    '@/lib/payments/checkout': { buildCheckout: () => ({}), createCheckoutIntent: async input => { checkout = input; return {mode:'test'}; } },
    '@/lib/payments/catalog': { CHANNEL_LABEL: {}, instrumentLabel: () => 'test', isPaymentChannel: x => ['wechat','alipay','wecom','unionpay'].includes(x), normalizeInstrument: () => 'default', liveChannelConfigured: () => true }
  };
  let code=stripTypeScriptTypes(fs.readFileSync(path.join(__dirname,'../src/lib/payments/orders.ts'),'utf8'), {mode:'transform'});
  code=code.replace(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g, (_, binding, name)=>`const ${binding}=__imports[${JSON.stringify(name)}];`);
  code=code.replace(/export\s+(?=(?:async\s+)?function|class|const)/g,'');
  const api=vm.runInNewContext(code+';({createPaymentOrder,resolvePaymentRoute})',{__imports:imports,process:{env},Buffer,Number,Error,URL});
  return { api, get created(){return created}, get checkout(){return checkout} };
}
test('100 yuan is unchanged as 10000 fen with CNY snapshot and bound checkout identity', async () => {
  const f=fixture({LIVE_PAYMENTS:'1',BIOGENIUS_PUBLIC_URL:'https://example.test',WECHAT_PAY_APPID:'app',WECHAT_PAY_MCHID:'merchant',WECHAT_PAY_APIV3_KEY:'01234567890123456789012345678901',WECHAT_PAY_PUBLIC_KEY:'key'});
  await f.api.createPaymentOrder({userId:'u',channel:'wechat',amountFen:10000});
  assert.equal(f.created.amountFen,10000); assert.equal(f.created.currency,'CNY'); assert.equal(f.created.quoteVersion,'CNY_TOPUP_V1');
  assert.equal(f.created.paymentMode,'live'); assert.equal(f.created.walletAuthority,'local'); assert.equal(f.created.merchantAppId,'app'); assert.equal(f.created.merchantId,'merchant');
  assert.equal(f.checkout.paymentMode,'live'); assert.equal(f.checkout.merchantAppId,'app'); assert.equal(f.checkout.merchantId,'merchant');
});
test('fractional fen, unsafe amounts, unavailable mode and invalid live crypto key reject before order creation', async () => {
  const f=fixture({NODE_ENV:'production', PAYMENT_SANDBOX:'0'});
  for (const amountFen of [100.1,NaN,Number.MAX_SAFE_INTEGER+1]) await assert.rejects(()=>f.api.createPaymentOrder({userId:'u',channel:'wechat',amountFen}));
  await assert.rejects(()=>f.api.createPaymentOrder({userId:'u',channel:'wechat',amountFen:100})); assert.equal(f.created,undefined);
  const live=fixture({LIVE_PAYMENTS:'1',BIOGENIUS_PUBLIC_URL:'https://example.test',WECHAT_PAY_APPID:'app',WECHAT_PAY_MCHID:'merchant',WECHAT_PAY_APIV3_KEY:'short',WECHAT_PAY_PUBLIC_KEY:'key'});
  await assert.rejects(()=>live.api.createPaymentOrder({userId:'u',channel:'wechat',amountFen:100})); assert.equal(live.created,undefined);
  const whitespace=fixture({LIVE_PAYMENTS:'1',BIOGENIUS_PUBLIC_URL:'https://example.test',WECHAT_PAY_APPID:'app',WECHAT_PAY_MCHID:'merchant ',WECHAT_PAY_APIV3_KEY:'01234567890123456789012345678901',WECHAT_PAY_PUBLIC_KEY:'key'});
  await assert.rejects(()=>whitespace.api.createPaymentOrder({userId:'u',channel:'wechat',amountFen:100})); assert.equal(whitespace.created,undefined);
  const multibyte=fixture({LIVE_PAYMENTS:'1',BIOGENIUS_PUBLIC_URL:'https://example.test',WECHAT_PAY_APPID:'app',WECHAT_PAY_MCHID:'merchant',WECHAT_PAY_APIV3_KEY:'é'.repeat(16),WECHAT_PAY_PUBLIC_KEY:'key'});
  await assert.rejects(()=>multibyte.api.createPaymentOrder({userId:'u',channel:'wechat',amountFen:100})); assert.equal(multibyte.created,undefined);
  const ali=fixture({LIVE_PAYMENTS:'1',BIOGENIUS_PUBLIC_URL:'https://example.test',ALIPAY_APP_ID:'app',ALIPAY_SELLER_ID:'seller',ALIPAY_USE_SANDBOX_GATEWAY:'1'});
  await assert.rejects(()=>ali.api.createPaymentOrder({userId:'u',channel:'alipay',amountFen:100})); assert.equal(ali.created,undefined);
});

test('availability uses the same readiness rules as admission', async () => {
  const disabled = fixture({NODE_ENV:'production',PAYMENT_SANDBOX:'0'});
  await assert.rejects(()=>disabled.api.resolvePaymentRoute('wechat'));
  const control = fixture({NODE_ENV:'test',PAYMENT_SANDBOX:'1',__control:'1'});
  await assert.rejects(()=>control.api.resolvePaymentRoute('wechat'),/recipient_binding_unavailable/);
  const controlLive = fixture({LIVE_PAYMENTS:'1',BIOAGENT_CONTROL_PAYMENT_V2:'1',__control:'1',BIOGENIUS_PUBLIC_URL:'https://example.test',WECHAT_PAY_APPID:'app',WECHAT_PAY_MCHID:'m',WECHAT_PAY_APIV3_KEY:'01234567890123456789012345678901',WECHAT_PAY_PUBLIC_KEY:'key'});
  await assert.rejects(()=>controlLive.api.resolvePaymentRoute('wechat'));
  assert.equal((await controlLive.api.resolvePaymentRoute('wechat',true)).walletAuthority,'control');
  const missing = fixture({NODE_ENV:'test',PAYMENT_SANDBOX:'1',__schemaMissing:'1'});
  await assert.rejects(()=>missing.api.resolvePaymentRoute('wechat'),/schema_not_ready/);
  const sandbox = fixture({NODE_ENV:'test',PAYMENT_SANDBOX:'1'});
  assert.equal((await sandbox.api.resolvePaymentRoute('wechat')).paymentMode,'sandbox');
  const missingUrl = fixture({LIVE_PAYMENTS:'1',WECHAT_PAY_APPID:'app',WECHAT_PAY_MCHID:'m',WECHAT_PAY_APIV3_KEY:'01234567890123456789012345678901',WECHAT_PAY_PUBLIC_KEY:'key'});
  await assert.rejects(()=>missingUrl.api.resolvePaymentRoute('wechat'));
  for (const url of ['https://example.test/?x=1','https://example.test/?','https://example.test/#','https://example.test/#fragment','https://example.test/base',' https://example.test']) {
    const bad = fixture({LIVE_PAYMENTS:'1',BIOGENIUS_PUBLIC_URL:url,WECHAT_PAY_APPID:'app',WECHAT_PAY_MCHID:'m',WECHAT_PAY_APIV3_KEY:'01234567890123456789012345678901',WECHAT_PAY_PUBLIC_KEY:'key'});
    await assert.rejects(()=>bad.api.createPaymentOrder({userId:'u',channel:'wechat',amountFen:100}));
    assert.equal(bad.created,undefined); assert.equal(bad.checkout,undefined);
  }
  const live = fixture({LIVE_PAYMENTS:'1',BIOGENIUS_PUBLIC_URL:'https://example.test',WECHAT_PAY_APPID:'app',WECHAT_PAY_MCHID:'m',WECHAT_PAY_APIV3_KEY:'01234567890123456789012345678901',WECHAT_PAY_PUBLIC_KEY:'key'});
  assert.equal((await live.api.resolvePaymentRoute('wechat')).paymentMode,'live');
  await assert.rejects(()=>live.api.resolvePaymentRoute('unionpay'));
});
