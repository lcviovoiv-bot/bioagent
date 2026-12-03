"use client";

/**
 * 零依赖轮询 hook（语义对齐 React Query 的 `refetchInterval`）。
 *
 * 为什么自己写：本仓库**没有** `@tanstack/react-query`，而 `package.json` 本轮冻结
 * （新增依赖会破坏另外两棵共享 `node_modules` 的工作树）。商业版用的是
 * `useQuery({refetchInterval})`（INV-02 §1 E1-4），其行为有四条我们必须逐条对齐：
 *
 *   1. `refetchInterval: number` —— 上一拍**结束后**再等 N 毫秒发下一拍
 *      （不是固定周期定时器，所以请求慢时会自然降频，绝不会堆叠）；
 *   2. `refetchInterval: false` —— 不轮询；**已经在排的定时器必须被清掉**；
 *   3. 组件卸载 / 依赖变化 —— 取消在途请求并清掉定时器；
 *   4. 页面不可见时暂停（React Query 默认 `refetchIntervalInBackground: false`），
 *      重新可见时立即补一拍。
 *
 * 第 1 条与"每 N 毫秒 setInterval 一次"的区别在慢请求下非常明显：setInterval 会
 * 在 10s 的请求上叠出 5 个并发，而这里永远是 1 个。
 *
 * 为什么用 `AbortController` 而不是只忽略结果：忽略结果仍然占用连接与后端额度，
 * 而轮询是一个会持续数分钟的路径（一份 swarm 跑起来就是这样）。
 */
import { useCallback, useEffect, useRef, useState } from "react";

export interface SwarmPollState<T> {
  data: T | null;
  /** 人话之外的机器码（如 `http_500` / `network_error`）；成功时为 null。 */
  error: string | null;
  /** 首拍还没回来。后续拍的 loading 不会把界面打回骨架屏。 */
  loading: boolean;
  /** 立即重取一次（保留旧数据，不闪白）。 */
  refresh: () => void;
  /** 上一次成功取数的时刻（毫秒）；从未成功为 null。 */
  updatedAt: number | null;
}

export interface SwarmPollingOptions<T> {
  /** 请求地址；null = 还没有可请求的资源（不发请求、不排定时器）。 */
  url: string | null;
  /** `number` = 毫秒；`false` = 不轮询（与 `refetchInterval` 同义）。 */
  interval: number | false;
  /** 关掉时既不请求也不轮询（例如面板被折叠）。默认 true。 */
  enabled?: boolean;
  /** 解析响应；返回 null 视为"形状不对，不进渲染"。默认 JSON.parse。 */
  parse?: (json: unknown) => T | null;
  /** 注入 fetch（测试用）。 */
  fetcher?: (url: string, signal: AbortSignal) => Promise<unknown>;
}

const defaultFetcher = async (url: string, signal: AbortSignal): Promise<unknown> => {
  const response = await fetch(url, { signal, headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(`http_${response.status}`);
  return (await response.json()) as unknown;
};

export function useSwarmPolling<T>(options: SwarmPollingOptions<T>): SwarmPollState<T> {
  const { url, interval, enabled = true } = options;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(url != null && enabled);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  /** `refresh()` 通过递增它触发一次重跑；effect 的依赖里带上它即可。 */
  const [nonce, setNonce] = useState(0);

  /** 解析函数与 fetch 放进 ref：它们通常每次渲染都是新闭包，放进依赖会无限重排定时器。 */
  const parseRef = useRef(options.parse);
  parseRef.current = options.parse;
  const fetcherRef = useRef(options.fetcher);
  fetcherRef.current = options.fetcher;

  useEffect(() => {
    if (url == null || !enabled) {
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let inFlight = false;

    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    const schedule = () => {
      if (stopped || interval === false) return;
      clearTimer();
      // 上一拍结束之后才排下一拍：慢请求自然降频，不会堆叠并发。
      timer = setTimeout(() => void tick(), interval);
    };

    const tick = async (): Promise<void> => {
      clearTimer();
      if (stopped) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        // 不可见时暂停，但不视为"停止"：等 visibilitychange 回来补一拍。
        return;
      }
      if (inFlight) return;
      inFlight = true;
      try {
        const raw = await (fetcherRef.current ?? defaultFetcher)(url, controller.signal);
        if (stopped || controller.signal.aborted) return;
        const parsed = parseRef.current ? parseRef.current(raw) : (raw as T);
        if (parsed === null) {
          setError("invalid_response");
        } else {
          setData(parsed);
          setError(null);
          setUpdatedAt(Date.now());
        }
      } catch (failure) {
        if (stopped || controller.signal.aborted) return;
        // 404/403 是终态（资源没了/没权限），继续轮询只是制造无意义的请求；
        // 但仍然排下一拍会让面板永远 404 —— 所以 4xx 一律停止轮询。
        const code = failure instanceof Error ? failure.message : String(failure);
        setError(code.startsWith("http_4") ? `terminal:${code}` : code);
        inFlight = false;
        if (code.startsWith("http_4")) return;
        schedule();
        return;
      } finally {
        inFlight = false;
        setLoading(false);
      }
      schedule();
    };

    const onVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") void tick();
    };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);

    void tick();

    return () => {
      stopped = true;
      clearTimer();
      controller.abort();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
    };
    // `parse` / `fetcher` 刻意不在依赖里（见上面的 ref 注释），否则每次渲染都会重排定时器。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, interval, enabled, nonce]);

  const refresh = useCallback(() => setNonce((value) => value + 1), []);

  return { data, error, loading, refresh, updatedAt };
}
