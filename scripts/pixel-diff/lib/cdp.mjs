/**
 * 最小 CDP（Chrome DevTools Protocol）客户端 + 目标页管理。
 *
 * 思路与 _ui_capture/*.mjs 相同：不依赖 playwright / puppeteer，
 * 直接连 Chrome 的 --remote-debugging-port，用 WebSocket 发协议命令。
 * 这样捕获脚本在宿主机、Wi-Fi 容器、CI 里都能跑，只要有一个暴露 CDP 的 Chromium。
 *
 * 依赖：Node >= 22（全局 WebSocket / fetch）。本仓库 Node 24，满足。
 */

const DEFAULT_TIMEOUT = 30000;

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 轮询 /json/version 直到 Chrome 就绪。
 */
export async function waitForEndpoint(endpoint, timeoutMs = 60000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${endpoint}/json/version`);
      if (response.ok) return await response.json();
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await sleep(250);
  }
  const detail = lastError && lastError.message ? lastError.message : String(lastError);
  throw new Error(`等待 CDP 端点超时：${endpoint}（${timeoutMs}ms，最后错误：${detail}）`);
}

export class CDP {
  constructor(webSocketUrl) {
    this.webSocketUrl = webSocketUrl;
    this.id = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.closed = false;
    this.ready = new Promise((resolve, reject) => {
      this.ws = new WebSocket(webSocketUrl);
      this.ws.addEventListener("open", () => resolve());
      this.ws.addEventListener("error", (event) => {
        const message = event && event.message ? event.message : "WebSocket 连接失败";
        reject(new Error(message));
      });
    });
    this.ready.catch(() => {});
    this.ws.addEventListener("message", (event) => this._onMessage(event));
    this.ws.addEventListener("close", () => {
      this.closed = true;
      for (const { reject } of this.pending.values()) {
        reject(new Error("CDP WebSocket 已关闭"));
      }
      this.pending.clear();
    });
  }

  _onMessage(event) {
    let raw;
    if (typeof event.data === "string") {
      raw = event.data;
    } else if (event.data instanceof ArrayBuffer) {
      raw = Buffer.from(event.data).toString("utf8");
    } else {
      raw = String(event.data);
    }
    let message;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (message.id && this.pending.has(message.id)) {
      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) {
        reject(new Error(`CDP ${message.error.message || JSON.stringify(message.error)}`));
      } else {
        resolve(message.result);
      }
      return;
    }
    if (message.method && this.handlers.has(message.method)) {
      for (const handler of [...this.handlers.get(message.method)]) handler(message.params);
    }
  }

  send(method, params = {}, timeoutMs = DEFAULT_TIMEOUT) {
    if (this.closed) return Promise.reject(new Error(`CDP 已关闭，无法发送 ${method}`));
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP 命令超时：${method}（${timeoutMs}ms）`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(handler);
  }

  off(method, handler) {
    const handlers = this.handlers.get(method);
    if (!handlers) return;
    const index = handlers.indexOf(handler);
    if (index !== -1) handlers.splice(index, 1);
  }

  once(method, timeoutMs = DEFAULT_TIMEOUT) {
    return new Promise((resolve) => {
      const handler = (params) => {
        this.off(method, handler);
        clearTimeout(timer);
        resolve(params);
      };
      const timer = setTimeout(() => {
        this.off(method, handler);
        resolve(null);
      }, timeoutMs);
      this.on(method, handler);
    });
  }

  async evaluate(expression, { awaitPromise = false, returnByValue = true, timeoutMs = DEFAULT_TIMEOUT } = {}) {
    const result = await this.send(
      "Runtime.evaluate",
      { expression, awaitPromise, returnByValue, userGesture: false },
      timeoutMs,
    );
    if (result && result.exceptionDetails) {
      const details = result.exceptionDetails;
      const description =
        (details.exception && details.exception.description) || details.text || "页面内脚本执行失败";
      throw new Error(`Runtime.evaluate 失败：${description}`);
    }
    return result ? result.result.value : undefined;
  }

  /**
   * 导航并等待 load 事件。返回 true 表示 load 事件等待超时（已继续）。
   *
   * Page.navigate 的 CDP 命令超时不能固定 30s：Next.js dev server 首次访问一个
   * 路由要现场编译（慢磁盘上常见 1-3 分钟），响应头迟迟不回，30s 的命令超时会把
   * 一次正常的慢编译误判成抓取失败。这里让它至少和 load 等待时间一样长。
   */
  async navigate(url, loadTimeoutMs = 45000) {
    const loaded = this.once("Page.loadEventFired", loadTimeoutMs);
    await this.send("Page.navigate", { url }, Math.max(loadTimeoutMs, DEFAULT_TIMEOUT));
    const event = await loaded;
    return event === null;
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // 忽略关闭异常
    }
  }
}

export async function getBrowserInfo(endpoint) {
  const version = await waitForEndpoint(endpoint, 5000);
  const info = {
    endpoint,
    browser: version.Browser || "",
    protocolVersion: version["Protocol-Version"] || "",
    userAgent: version["User-Agent"] || "",
  };
  if (version.webSocketDebuggerUrl) {
    const cdp = new CDP(version.webSocketDebuggerUrl);
    try {
      await cdp.ready;
      const browserVersion = await cdp.send("Browser.getVersion");
      info.product = browserVersion.product || "";
      info.revision = browserVersion.revision || "";
      info.jsVersion = browserVersion.jsVersion || "";
      info.userAgent = browserVersion.userAgent || info.userAgent;
    } catch {
      // 拿不到详细信息时保留基础信息即可
    } finally {
      cdp.close();
    }
  }
  return info;
}

export async function createTarget(endpoint, url = "about:blank") {
  const response = await fetch(`${endpoint}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
  if (!response.ok) throw new Error(`创建浏览器 target 失败：HTTP ${response.status}`);
  const target = await response.json();
  if (!target || !target.webSocketDebuggerUrl) throw new Error("创建 target 后没有 WebSocket 调试地址");
  return target;
}

export async function closeTarget(endpoint, targetId) {
  if (!targetId) return;
  try {
    await fetch(`${endpoint}/json/close/${targetId}`, { method: "GET" });
  } catch {
    // 关闭失败不影响主流程
  }
}
