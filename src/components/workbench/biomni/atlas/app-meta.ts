/**
 * Captured app metadata. Every string below is copied verbatim from
 * _ui_capture/pages/ui__app_*.png and the sanitized DOM archive
 * docs/biomni-rebuild/evidence/rea-apps-20261027/dom/.
 *
 * The capture redacted the support email (rendered "support@ph…" behind the weights
 * panel); the visible prefix and the shared Phylo/Biomni shell point at phylo.bio.
 */

export type AppId = "target-atlas" | "mjff";

export const APP_IDS: AppId[] = ["target-atlas", "mjff"];

const COMMON_BULLETS = [
  "Filter and re-rank: filter and sort any evidence column, or adjust column weights to change what counts most.",
  "Compare in 2×2 View: plot any two evidence fields across all targets.",
  "Open a target: see the evidence behind its score, then its full profile.",
  "Ask BioAgent: chat about any profile, or upload your own data and ask BioAgent to add or modify columns, or update profiles. BioAgent can see the app you're viewing. Changes stay in this session.",
];

export type AppMeta = {
  id: AppId;
  /** Sidebar/task title for this app (truncated by the tab itself). */
  taskTitle: string;
  tabTitle: string;
  breadcrumb: string;
  welcome: string;
  bullets: string[];
  hint: string;
};

export const APP_META: Record<AppId, AppMeta> = {
  "target-atlas": {
    id: "target-atlas",
    taskTitle: "Target Atlas (beta)",
    tabTitle: "Target Atlas (beta)",
    breadcrumb: "Target Atlas | Alzheimer's Disease",
    welcome: "Welcome to Target Atlas (beta): Pick a disease from the disease menu, then:",
    bullets: COMMON_BULLETS,
    hint: "Ask BioAgent to create skills to save reusable workflows",
  },
  mjff: {
    id: "mjff",
    taskTitle: "MJFF T2T Parkinson's Atlas",
    tabTitle: "MJFF T2T Parkinson's Atlas",
    breadcrumb:
      "Parkinson's Disease Therapeutic Target Prioritization | Michael J. Fox Foundation",
    welcome: "Welcome to the MJFF Targets to Therapies (T2T) Parkinson's Atlas. You can:",
    bullets: COMMON_BULLETS,
    hint: "Ask BioAgent to create skills to save reusable workflows",
  },
};

export function isAppId(value: string): value is AppId {
  return (APP_IDS as string[]).includes(value);
}

/** 引导文案的中文版；产品名（taskTitle/tabTitle）保持英文原名。 */
export const APP_COPY_ZH: Record<AppId, { welcome: string; bullets: string[]; hint: string }> = {
  "target-atlas": {
    welcome: "欢迎使用 Target Atlas（beta）：先从疾病菜单里选一个疾病，然后：",
    bullets: [
      "筛选与重排：按任意证据列筛选、排序，或调整列权重，改变各因素的分量。",
      "2×2 视图对比：任选两个证据维度，在所有靶点上做对比。",
      "打开靶点：查看该评分背后的证据，再进入完整档案。",
      "问 BioAgent：就任意档案对话，或上传自己的数据，让 BioAgent 增加、修改列或更新档案。BioAgent 能看到你当前的应用；改动只留在本次会话。",
    ],
    hint: "让 BioAgent 创建技能，把可复用流程保存下来",
  },
  mjff: {
    welcome: "欢迎使用 MJFF 靶点到疗法（T2T）帕金森图谱。你可以：",
    bullets: [
      "筛选与重排：按任意证据列筛选、排序，或调整列权重，改变各因素的分量。",
      "2×2 视图对比：任选两个证据维度，在所有靶点上做对比。",
      "打开靶点：查看该评分背后的证据，再进入完整档案。",
      "问 BioAgent：就任意档案对话，或上传自己的数据，让 BioAgent 增加、修改列或更新档案。BioAgent 能看到你当前的应用；改动只留在本次会话。",
    ],
    hint: "让 BioAgent 创建技能，把可复用流程保存下来",
  },
};

/**
 * Detect which captured app a task session is showing. The captured sessions carry
 * the app welcome message in the conversation, so the latest message wins; the
 * conversation title is only a fallback.
 */
export function detectAppId(...texts: (string | null | undefined)[]): AppId | null {
  for (let index = texts.length - 1; index >= 0; index -= 1) {
    const text = texts[index];
    if (!text) continue;
    if (/MJFF|Targets to Therapies|T2T Parkinson|mjff-target-prioritization/i.test(text)) {
      return "mjff";
    }
    if (/Target Atlas|target-atlas/i.test(text)) {
      return "target-atlas";
    }
  }
  return null;
}
