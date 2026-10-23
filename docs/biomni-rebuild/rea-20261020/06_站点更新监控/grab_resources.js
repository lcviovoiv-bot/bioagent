/**
 * grab_resources.js —— 在已登录页面上下文里抓首页 + 内页的 JS/CSS 资源清单
 *
 * 用途: 站点更新监控的核心"哨兵"信号。Next.js 每次构建会给 chunk 生成新 hash,
 *       只要对比两轮资源清单, 就知道哪些文件被重新构建/替换/增删。
 *
 * 用法: node grab_resources.js <port> <out_resources.txt>
 *   - 连到 CDP 端口, 找 biomni 页面, 用页面自身 fetch 拉首页 HTML,
 *     解析出所有 <script src>/<link href> 资源 URL 落盘。
 */
'use strict';
const fs = require('fs');

const PORT = process.argv[2] || '9333';
const OUT = process.argv[3] || 'D:/Bioserver/_rea_web/snapshots/latest/resources.txt';

// 要抓的页面(首页 + 几个关键内页, 能覆盖更多路由 chunk)
const PAGES = [
  'https://biomni.phylo.bio/new',
  'https://biomni.phylo.bio/pipelines',
];

let msgId = 0;
const waiters = new Map();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const pages = list.filter((x) => x.type === 'page');
  const target = pages.find((p) => p.url.includes('biomni.phylo.bio')) || pages[0];
  if (!target) { console.log('NO TARGET'); process.exit(2); }

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const cb = waiters.get(m.id); if (cb) { waiters.delete(m.id); cb(m); } }
  };
  function send(method, params) {
    const id = ++msgId;
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    return new Promise((r) => waiters.set(id, r));
  }
  await send('Runtime.enable');
  await send('Page.enable');

  // 监听真实网络请求, 收集所有 .js/.css 资源(比解析 HTML 更全, 能抓到动态加载的 chunk)
  const seen = new Set();
  await send('Network.enable', { maxResourceBufferSize: 50 * 1024 * 1024, maxTotalBufferSize: 200 * 1024 * 1024 });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id) { const cb = waiters.get(m.id); if (cb) { waiters.delete(m.id); cb(m); } return; }
    if (m.method === 'Network.requestWillBeSent') {
      const u = (m.params && m.params.request && m.params.request.url) || '';
      if (/\.(js|css)(\?|$)/.test(u) && /biomni\.phylo\.bio|_next/.test(u)) {
        seen.add(u);
      }
    }
  };

  for (const pg of PAGES) {
    console.log('-> ' + pg);
    await send('Page.navigate', { url: pg });
    await sleep(9000);
  }
  await sleep(2000);

  const lines = Array.from(seen).sort();
  fs.mkdirSync(require('path').dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, lines.join('\n') + '\n', 'utf8');
  console.log('资源清单已写入: ' + OUT + '  共 ' + lines.length + ' 个 URL');
  try { ws.close(); } catch (e) {}
  process.exit(0);
}
main().catch((e) => { console.error('FATAL', e); process.exit(1); });
