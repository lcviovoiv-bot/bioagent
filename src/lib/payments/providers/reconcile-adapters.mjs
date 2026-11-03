import { createSign, createVerify, randomBytes } from 'node:crypto';

const sign = (message, key) => createSign('RSA-SHA256').update(message, 'utf8').sign(key, 'base64');
function verify(message, signature, key) {
  if (typeof signature !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(signature) || !signature) return false;
  try { return createVerify('RSA-SHA256').update(message, 'utf8').verify(key, signature, 'base64'); } catch { return false; }
}
function requireText(x, name) { if (typeof x !== 'string' || !x.trim() || x !== x.trim()) throw Error(`invalid ${name}`); return x; }
function orderId(x) { if (typeof x !== 'string' || !/^[A-Za-z0-9_|*\-]{1,32}$/.test(x)) throw Error('invalid order id'); return x; }
function obj(x) { return x && typeof x === 'object' && !Array.isArray(x); }
// Parse JSON while rejecting duplicate keys at every depth and retaining root value byte spans.
function parseUnique(raw) {
  let i = 0; const spans = Object.create(null); const ws = () => { while (/\s/.test(raw[i] || '') && i < raw.length) i++; };
  function str() { const start = i++; while (i < raw.length) { if (raw[i] === '\\') { i += 2; continue; } if (raw[i++] === '"') return JSON.parse(raw.slice(start, i)); } throw Error('invalid JSON'); }
  function value(depth) {
    if (depth > 64) throw Error('JSON nesting limit');
    ws(); const c = raw[i];
    if (c === '"') { str(); return; }
    if (c === '{') { i++; ws(); const seen = new Set(); if (raw[i] === '}') { i++; return; } while (true) { ws(); if (raw[i] !== '"') throw Error('invalid JSON'); const key = str(); if (seen.has(key)) throw Error('duplicate JSON key'); seen.add(key); ws(); if (raw[i++] !== ':') throw Error('invalid JSON'); ws(); const start = i; value(depth + 1); if (depth === 0) spans[key] = raw.slice(start, i); ws(); if (raw[i] === '}') { i++; return; } if (raw[i++] !== ',') throw Error('invalid JSON'); } }
    if (c === '[') { i++; ws(); if (raw[i] === ']') { i++; return; } while (true) { value(depth + 1); ws(); if (raw[i] === ']') { i++; return; } if (raw[i++] !== ',') throw Error('invalid JSON'); } }
    const m = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(raw.slice(i)); if (!m) throw Error('invalid JSON'); i += m[0].length;
  }
  ws(); value(0); ws(); if (i !== raw.length) throw Error('invalid JSON'); return { data: JSON.parse(raw), spans };
}
function fen(value) { if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,12})(?:\.\d{1,2})?$/.test(value)) throw Error('invalid amount'); const [a,b=''] = value.split('.'); const n = Number(a) * 100 + Number(b.padEnd(2,'0')); if (!Number.isSafeInteger(n) || n <= 0) throw Error('invalid amount'); return n; }
async function requestAndRead(transport, url, init, timeoutMs) {
  const controller = new AbortController(); let reader;
  let timer;
  const timeout = new Promise((_,reject) => { timer = setTimeout(() => { controller.abort(); if (reader) void reader.cancel().catch(()=>{}); reject(Error('provider request timed out')); }, timeoutMs); });
  const work = (async () => {
    const res = await transport(url, {...init, signal:controller.signal});
    const parts=[]; let size=0;
    if (res.body) {
      reader=res.body.getReader();
      while (true) { const {done,value}=await reader.read(); if (done) break; size+=value.byteLength; if(size>1048576) { void reader.cancel().catch(()=>{}); throw Error('response too large'); } parts.push(value); }
    }
    const bytes=new Uint8Array(size); let offset=0; for(const part of parts) {bytes.set(part,offset); offset+=part.byteLength;}
    return {res,raw:new TextDecoder('utf-8',{fatal:true}).decode(bytes)};
  })();
  try { return await Promise.race([work,timeout]); } finally { clearTimeout(timer); }
}
function deadline(config) { const value=config.timeoutMs ?? 10000; if (!Number.isInteger(value) || value < 1 || value > 30000) throw Error('invalid timeout'); return value; }
function wxSignature(res, raw, keys, now) {
  const type = res.headers.get('Wechatpay-Signature-Type'); if (type && type !== 'WECHATPAY2-SHA256-RSA2048') throw Error('unsupported signature type');
  const serial = res.headers.get('Wechatpay-Serial'); const ts = res.headers.get('Wechatpay-Timestamp'); const nonce = res.headers.get('Wechatpay-Nonce'); const sig = res.headers.get('Wechatpay-Signature');
  if (!serial || !Object.hasOwn(keys, serial) || !/^\d{1,12}$/.test(ts || '') || !nonce || !sig || Math.abs(Math.floor(now()/1000) - Number(ts)) > 300 || !verify(`${ts}\n${nonce}\n${raw}\n`, sig, keys[serial])) throw Error('untrusted wechat response');
}
export function createWechatAdapter(config, transport = fetch, now = Date.now) {
  const timeoutMs=deadline(config);
  const { mchId, appId, merchantSerial, privateKey, trustedKeys, responseKeyId } = config;
  for (const [k,v] of Object.entries({mchId, appId, merchantSerial})) requireText(v,k); if (typeof privateKey !== 'string' || !privateKey.trim()) throw Error('invalid private key');
  if (!/^[A-Za-z0-9_-]+$/.test(mchId) || !/^[A-Za-z0-9_-]+$/.test(merchantSerial) || !obj(trustedKeys) || !Object.keys(trustedKeys).length) throw Error('invalid wechat config');
  if (responseKeyId && (!Object.hasOwn(trustedKeys,responseKeyId) || !/^PUB_KEY_ID_[A-Za-z0-9_]+$/.test(responseKeyId))) throw Error('invalid response key id');
  async function call(id, close) {
    orderId(id); const method = close ? 'POST' : 'GET'; const path = `/v3/pay/transactions/out-trade-no/${encodeURIComponent(id)}${close ? '/close' : `?mchid=${encodeURIComponent(mchId)}`}`; const body = close ? JSON.stringify({mchid: mchId}) : '';
    const timestamp = String(Math.floor(now()/1000)), nonce = randomBytes(16).toString('hex');
    const signature = sign(`${method}\n${path}\n${timestamp}\n${nonce}\n${body}\n`, privateKey);
    const headers = {Authorization:`WECHATPAY2-SHA256-RSA2048 mchid="${mchId}",nonce_str="${nonce}",signature="${signature}",timestamp="${timestamp}",serial_no="${merchantSerial}"`, Accept:'application/json', ...(close ? {'Content-Type':'application/json'} : {}), ...(responseKeyId ? {'Wechatpay-Serial':responseKeyId} : {})};
    const {res,raw} = await requestAndRead(transport, `https://api.mch.weixin.qq.com${path}`, {method, headers, ...(close ? {body} : {}), redirect:'error'}, timeoutMs);
    wxSignature(res, raw, trustedKeys, now);
    if (close) { if (res.status !== 204 || raw !== '') throw Error('wechat close failed'); return {provider:'wechat', operation:'close', orderId:id, result:'accepted'}; }
    if (res.status !== 200 || !raw) throw Error('wechat query failed'); const d = parseUnique(raw).data;
    if (!obj(d) || d.appid !== appId || d.mchid !== mchId || d.out_trade_no !== id || !['SUCCESS','REFUND','NOTPAY','CLOSED','REVOKED','USERPAYING','PAYERROR'].includes(d.trade_state)) throw Error('invalid wechat query');
    if (!obj(d.amount) || !Number.isSafeInteger(d.amount.total) || d.amount.total <= 0 || d.amount.currency !== 'CNY') throw Error('invalid wechat amount');
    if (d.trade_state === 'SUCCESS' && (typeof d.transaction_id !== 'string' || !d.transaction_id.trim())) throw Error('missing wechat transaction id');
    return {provider:'wechat', operation:'query', orderId:id, appId, merchantId:mchId, state:d.trade_state, amountFen:d.amount.total, currency:'CNY', ...(d.transaction_id ? {transactionId:requireText(d.transaction_id,'transaction id')} : {})};
  }
  return {query:(id)=>call(id,false), close:(id)=>call(id,true)};
}
export function createAlipayAdapter(config, transport = fetch, now = Date.now) {
  const timeoutMs=deadline(config);
  const {appId, privateKey, alipayPublicKey} = config; requireText(appId,'appId'); if (typeof privateKey !== 'string' || !privateKey.trim() || typeof alipayPublicKey !== 'string' || !alipayPublicKey.trim()) throw Error('invalid keys');
  async function call(id, close) {
    orderId(id); const method = `alipay.trade.${close ? 'close' : 'query'}`;
    const timestamp = new Date(now() + 8*3600000).toISOString().slice(0,19).replace('T',' ');
    const params = {app_id:appId, method, format:'JSON', charset:'utf-8', sign_type:'RSA2', timestamp, version:'1.0', biz_content:JSON.stringify({out_trade_no:id})};
    const content = Object.keys(params).sort().map(k=>`${k}=${params[k]}`).join('&'); const body = new URLSearchParams({...params, sign:sign(content,privateKey)}).toString();
    const {res,raw} = await requestAndRead(transport, 'https://openapi.alipay.com/gateway.do', {method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded;charset=utf-8', Accept:'application/json'}, body, redirect:'error'}, timeoutMs);
    if (res.status !== 200 || !raw) throw Error('alipay HTTP failure'); const {data,spans} = parseUnique(raw); const key = `alipay_trade_${close ? 'close' : 'query'}_response`;
    if (!obj(data) || !obj(data[key]) || !spans[key] || !verify(spans[key],data.sign,alipayPublicKey)) throw Error('untrusted alipay response');
    const d = data[key]; if (d.code !== '10000' || d.out_trade_no !== id || typeof d.trade_no !== 'string' || !d.trade_no.trim()) throw Error('invalid alipay result');
    if (close) return {provider:'alipay', operation:'close', orderId:id, transactionId:d.trade_no, result:'accepted'};
    if (!['WAIT_BUYER_PAY','TRADE_CLOSED','TRADE_SUCCESS','TRADE_FINISHED'].includes(d.trade_status)) throw Error('invalid alipay state');
    return {provider:'alipay', operation:'query', orderId:id, transactionId:d.trade_no, state:d.trade_status, amountFen:fen(d.total_amount), currency:'CNY'};
  }
  return {query:(id)=>call(id,false), close:(id)=>call(id,true)};
}


