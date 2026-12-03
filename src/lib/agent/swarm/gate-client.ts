"use client";

/**
 * Swarm 开关闸门的**唯一权威实现**（对齐 INV-02 §1 E1-9）。
 *
 * 背景：这道闸曾经被写了两遍——`src/components/swarm/swarm-toggle.tsx` 的独立
 * 开关，和 `ComposerRunOptionsMenu` 里内联的一套。两份状态机一旦有一边改口径
 * （谁该锁、免费档能不能关掉已开的、首次曝光什么时候记），用户看到的闸和真正
 * 生效的闸就会漂移。本文件把它们收成一份：
 *
 *   - `resolveSwarmGate`     纯函数：把 props 解成"开/关、锁不锁、要不要解锁"。
 *   - `resolveSwarmActivation` 纯函数：一次点击该产生哪些后果（是否翻转、埋点、
 *     请求升级、记首次曝光）。组件只负责执行，不再自己判断。
 *   - `useSwarmGate`         React 包装：内部受控/非受控状态、首次曝光去重。
 *
 * 两个组件（`SwarmToggle`、`ComposerRunOptionsMenu`）都必须经由这里，禁止再各自
 * 内联一份判断。DOM / 文案 / 布局仍归各自组件，本文件不 import 任何 UI。
 *
 * 服务端真正的闸在 `gate.ts`（403 `swarm_disabled`），本文件只决定"让不让用户点"。
 *
 * 关于"只有一个 `readSwarmModeTried` 调用点"：它就在本文件 `useSwarmGate` 的
 * 挂载副作用里。`tests/swarm-gate-parity.test.ts` 用源码扫描钉住这条，防止再次分叉。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { recordSwarmModeTried, readSwarmModeTried } from "./pref";
import { SWARM_TRACK_EVENT, SWARM_UPGRADE_ENTRY_POINT } from "./swarm-copy";

/* ---------------------------------------------------------------- *
 * 纯判定层
 * ---------------------------------------------------------------- */

export interface SwarmGateInput {
  /** 当前开关是否为开（受控值；`swarmTask` 为真时显示层会强制视为开）。 */
  swarm: boolean;
  /** 本任务已经在跑 swarm：开关锁死，切不了（E1-9）。 */
  swarmTask?: boolean;
  /** 套餐档位；`"free"` 走升级闸门。 */
  pricingTier?: string | null;
  /** 企业部署（自托管）不受免费档闸门约束。 */
  enterpriseDeployment?: boolean;
  /**
   * `agent-swarm` 旗标 / 权益。缺省 `true`：`SwarmToggle` 没有这个输入，
   * 保持它"只看档位"的既有语义；菜单会显式传入。
   */
  agentSwarmEnabled?: boolean;
  /** 外部禁用（例如发送中整个控件不可用）。 */
  disabled?: boolean;
}

export interface SwarmGateState {
  /** 开关应显示为开：`swarmTask` 时强制为开（会话已在 swarm 中）。 */
  enabled: boolean;
  /** 点不动：本任务已在跑，或外部禁用。 */
  locked: boolean;
  /** 免费档闸（免费且非企业部署）。 */
  gatedByPlan: boolean;
  /** 旗标/权益缺失：这个部署/账号本就不该有可用的 swarm。 */
  entitlementBlocked: boolean;
  /** 有权益且未被免费档拦下。 */
  canUse: boolean;
  /** 应显示"解锁 / 升级"入口而不是可切换的开关。 */
  needsUnlock: boolean;
}

/** 把输入解成展示层需要的四个布尔。纯函数，便于直接单测。 */
export function resolveSwarmGate(input: SwarmGateInput): SwarmGateState {
  const gatedByPlan = input.pricingTier === "free" && input.enterpriseDeployment !== true;
  const entitlementBlocked = input.agentSwarmEnabled === false;
  const locked = input.disabled === true || input.swarmTask === true;
  const canUse = !gatedByPlan && !entitlementBlocked;
  // `swarmTask` 时开关是"锁死在开"，不是"需要解锁"。
  const enabled = input.swarmTask === true ? true : input.swarm;
  const needsUnlock = !canUse && enabled !== true;
  return { enabled, locked, gatedByPlan, entitlementBlocked, canUse, needsUnlock };
}

/** 一次点击的完整后果。组件/测试都只读这个对象，不再各自拼判断。 */
export interface SwarmActivation {
  /** `locked`：点不动；`blocked`：走升级闸；`toggle`：翻转。 */
  kind: "locked" | "blocked" | "toggle";
  /** 翻转后的值；非 `toggle` 时为 `null`（状态不变）。 */
  next: boolean | null;
  /** 埋点事件；只有 `blocked` 会发 `swarm_mode`。 */
  track: typeof SWARM_TRACK_EVENT | null;
  /** 升级入口；只有 `blocked` 会打开。 */
  upgradeEntryPoint: typeof SWARM_UPGRADE_ENTRY_POINT | null;
  /** 是否触发"首次曝光"记录（幂等，由 hook 去重）。 */
  recordTried: boolean;
}

const LOCKED: SwarmActivation = {
  kind: "locked",
  next: null,
  track: null,
  upgradeEntryPoint: null,
  recordTried: false,
};

const BLOCKED: SwarmActivation = {
  kind: "blocked",
  next: null,
  track: SWARM_TRACK_EVENT,
  upgradeEntryPoint: SWARM_UPGRADE_ENTRY_POINT,
  recordTried: true,
};

/**
 * 点击一次开关会发生什么。纯函数。
 *
 * 三条硬语义：
 *   1. `locked`（`swarmTask` / `disabled`）一律什么都不做——切换会改变本轮会话
 *      的语义，后端也不接受中途改。
 *   2. 免费档/权益缺失时**只在"想打开"时拦**：一个已经开着的开关必须还能关掉，
 *      否则用户被永久困在一个会花钱的模式里。
 *   3. 被拦时状态**不翻转**，只发埋点 + 请求升级 + 记首次曝光。把开关点亮再弹窗，
 *      用户会以为自己已经开了（E1-9 的核心一致性要求）。
 */
export function resolveSwarmActivation(input: SwarmGateInput): SwarmActivation {
  const state = resolveSwarmGate(input);
  if (state.locked) return LOCKED;
  if (!state.canUse) {
    if (state.enabled) {
      return { kind: "toggle", next: false, track: null, upgradeEntryPoint: null, recordTried: false };
    }
    return BLOCKED;
  }
  return {
    kind: "toggle",
    next: !state.enabled,
    track: null,
    upgradeEntryPoint: null,
    recordTried: false,
  };
}

/* ---------------------------------------------------------------- *
 * React 层
 * ---------------------------------------------------------------- */

export interface UseSwarmGateOptions
  extends Omit<SwarmGateInput, "swarm"> {
  /** 受控开关值；省略时用组件内部状态（默认关）。 */
  swarm?: boolean;
  onSwarmChange?: (next: boolean) => void;
  onTrack?: (event: typeof SWARM_TRACK_EVENT) => void;
  onRequestUpgrade?: (input: { entryPoint: typeof SWARM_UPGRADE_ENTRY_POINT }) => void;
  /** 没有升级弹窗时的回退跳转（例如 `/pricing`）。 */
  onNavigate?: (href: string) => void;
}

export interface SwarmGateController extends SwarmGateState {
  /** 实际受控值（未经 `swarmTask` 强制）。 */
  swarm: boolean;
  /** 执行一次点击；返回后果，调用方据此决定是否收起弹层等。 */
  activate: () => SwarmActivation;
}

/**
 * 唯一的状态机 + 唯一的首次曝光写入点。
 *
 * 首次曝光在**挂载时**记一次（不是"打开菜单时"）。理由：两个消费方的挂载时机
 * 不同（一个是菜单行、一个是常驻开关），把时机也收成一份，语义才不会再漂。
 */
export function useSwarmGate(options: UseSwarmGateOptions = {}): SwarmGateController {
  const controlled = options.swarm !== undefined;
  const [internalSwarm, setInternalSwarm] = useState(false);
  const swarm = controlled ? (options.swarm as boolean) : internalSwarm;

  const { swarmTask, pricingTier, enterpriseDeployment, agentSwarmEnabled, disabled } = options;
  const input = useMemo<SwarmGateInput>(
    () => ({ swarm, swarmTask, pricingTier, enterpriseDeployment, agentSwarmEnabled, disabled }),
    [swarm, swarmTask, pricingTier, enterpriseDeployment, agentSwarmEnabled, disabled],
  );
  const state = resolveSwarmGate(input);

  const { onSwarmChange, onTrack, onRequestUpgrade, onNavigate } = options;
  const exposedRef = useRef(false);
  const recordedRef = useRef(false);

  /**
   * 首次曝光只记一次。用 ref 而不是 state：它不参与渲染。
   * 已经记过（localStorage 里是 true）就直接把 `recordedRef` 置真，
   * 避免被拦点击时再发一次 PATCH。
   */
  useEffect(() => {
    if (exposedRef.current) return;
    exposedRef.current = true;
    recordedRef.current = true;
    if (readSwarmModeTried()) return;
    void recordSwarmModeTried();
  }, []);

  const activate = useCallback((): SwarmActivation => {
    const activation = resolveSwarmActivation(input);
    if (activation.kind === "toggle") {
      const next = activation.next as boolean;
      if (!controlled) setInternalSwarm(next);
      onSwarmChange?.(next);
      return activation;
    }
    if (activation.kind === "blocked") {
      if (activation.track) onTrack?.(activation.track);
      if (!recordedRef.current) {
        recordedRef.current = true;
        void recordSwarmModeTried();
      }
      if (activation.upgradeEntryPoint) {
        if (onRequestUpgrade) onRequestUpgrade({ entryPoint: activation.upgradeEntryPoint });
        else if (onNavigate) onNavigate("/pricing");
      }
    }
    return activation;
  }, [input, controlled, onSwarmChange, onTrack, onRequestUpgrade, onNavigate]);

  return { ...state, swarm, activate };
}
