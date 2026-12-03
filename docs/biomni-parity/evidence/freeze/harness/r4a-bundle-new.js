"use strict";
"use client";
var LF = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/components/workbench/biomni/atlas/localize-frame.ts
  var localize_frame_exports = {};
  __export(localize_frame_exports, {
    applyFrameLocalization: () => applyFrameLocalization,
    translateDoc: () => translateDoc
  });

  // src/components/workbench/biomni/atlas/atlas-zh.ts
  var ATLAS_ZH = {
    "Column Weights": "\u5217\u6743\u91CD",
    "Target profile": "\u9776\u70B9\u6863\u6848",
    "Search targets or synonyms...": "\u641C\u7D22\u9776\u70B9\u6216\u540C\u4E49\u8BCD\u2026",
    "Search targets or synonyms": "\u641C\u7D22\u9776\u70B9\u6216\u540C\u4E49\u8BCD",
    Target: "\u9776\u70B9",
    vs: "\u5BF9\u6BD4",
    "Choose the vertical axis": "\u9009\u62E9\u7EB5\u8F74",
    "Choose the horizontal axis": "\u9009\u62E9\u6A2A\u8F74",
    "Swap the two axes": "\u4EA4\u6362\u4E24\u4E2A\u8F74",
    "Point colour key": "\u70B9\u7684\u989C\u8272\u56FE\u4F8B",
    "Point colour \u2014 therapeutic direction:": "\u70B9\u989C\u8272\u2014\u2014\u6CBB\u7597\u65B9\u5411\uFF1A",
    "Close column weights": "\u5173\u95ED\u5217\u6743\u91CD",
    "Close details panel": "\u5173\u95ED\u8BE6\u60C5\u9762\u677F",
    "Executive Summary": "\u6267\u884C\u6458\u8981",
    "Included because:": "\u7EB3\u5165\u539F\u56E0\uFF1A",
    "On this page": "\u672C\u9875\u5185\u5BB9",
    "Beta disclaimer": "Beta \u8BF4\u660E",
    "Target Atlas is in beta.": "Target Atlas \u76EE\u524D\u4E3A beta \u7248\u672C\u3002",
    Disease: "\u75BE\u75C5",
    "Protein Class": "\u86CB\u767D\u7C7B\u522B",
    "Weighted avg.": "\u52A0\u6743\u5E73\u5747",
    "Set every column weight to 1.00 and every pillar multiplier to \xD71.00": "\u628A\u6240\u6709\u5217\u6743\u91CD\u8BBE\u4E3A 1.00\uFF0C\u652F\u67F1\u7CFB\u6570\u8BBE\u4E3A \xD71.00",
    "Min\u2013max scaling puts each number on a 0\u20131 scale using its own column's bounds.": "\u6700\u5C0F\u2014\u6700\u5927\u7F29\u653E\u7528\u5404\u5217\u81EA\u8EAB\u7684\u4E0A\u4E0B\u754C\uFF0C\u628A\u6570\u503C\u6620\u5C04\u5230 0\u20131\u3002",
    "How normalization and weights work": "\u5F52\u4E00\u5316\u4E0E\u6743\u91CD\u5982\u4F55\u751F\u6548",
    "Normalized value s equals x minus minimum L, divided by maximum U minus minimum L. Limited to zero through one.": "\u5F52\u4E00\u5316\u503C s =\uFF08x \u2212 \u6700\u5C0F\u503C L\uFF09/\uFF08\u6700\u5927\u503C U \u2212 \u6700\u5C0F\u503C L\uFF09\uFF0C\u9650\u5B9A\u5728 0 \u5230 1\u3002",
    "Minimum (L) is 0": "\u6700\u5C0F\u503C (L) \u4E3A 0",
    "Each column has its own maximum:": "\u6BCF\u5217\u6709\u81EA\u5DF1\u7684\u6700\u5927\u503C\uFF1A",
    "Across columns:": "\u8DE8\u5217\uFF1A",
    "Across diseases:": "\u8DE8\u75BE\u75C5\uFF1A",
    "Switching diseases or filtering targets does not recalculate these scales.": "\u5207\u6362\u75BE\u75C5\u6216\u7B5B\u9009\u9776\u70B9\u4E0D\u4F1A\u91CD\u7B97\u8FD9\u4E9B\u523B\u5EA6\u3002",
    "Weights:": "\u6743\u91CD\uFF1A",
    "Share of the active pillar weight": "\u5360\u5F53\u524D\u652F\u67F1\u6743\u91CD\u7684\u6BD4\u4F8B",
    "Column weight within its pillar (0\u20132)": "\u5217\u5728\u5176\u652F\u67F1\u5185\u7684\u6743\u91CD\uFF080\u20132\uFF09",
    "How this target entered the cohort": "\u8BE5\u9776\u70B9\u5982\u4F55\u8FDB\u5165\u961F\u5217",
    "Ensembl:": "Ensembl\uFF1A",
    "Also known as:": "\u53C8\u540D\uFF1A",
    "Genetic evidence summary": "\u9057\u4F20\u8BC1\u636E\u6458\u8981",
    "Disease-specific component scores": "\u75BE\u75C5\u7279\u5F02\u7684\u7EC4\u5206\u660E\u7EC6",
    "How calculated": "\u8BA1\u7B97\u65B9\u5F0F",
    "Selection:": "\u9009\u62E9\uFF1A",
    "Calculation:": "\u8BA1\u7B97\uFF1A",
    "Interpretation:": "\u89E3\u8BFB\uFF1A",
    "GWAS associations": "GWAS \u5173\u8054",
    "Disease-matched Open Targets evidence": "\u4E0E\u75BE\u75C5\u5339\u914D\u7684 Open Targets \u8BC1\u636E",
    Show: "\u663E\u793A",
    "Study / analysis": "\u7814\u7A76 / \u5206\u6790",
    "Lead variant": "\u5148\u5BFC\u53D8\u5F02",
    "P value": "P \u503C",
    Effect: "\u6548\u5E94",
    "Locus-to-gene": "\u4F4D\u70B9\u5230\u57FA\u56E0",
    "Atlas score": "Atlas \u8BC4\u5206",
    "Rare and clinical variants": "\u7F55\u89C1\u4E0E\u4E34\u5E8A\u53D8\u5F02",
    "ClinVar and reviewed risk/protective findings": "ClinVar \u4E0E\u5DF2\u5BA1\u6838\u7684\u98CE\u9669/\u4FDD\u62A4\u6027\u7ED3\u8BBA",
    "Variant / aliases": "\u53D8\u5F02 / \u522B\u540D",
    "Disease-specific effect": "\u75BE\u75C5\u7279\u5F02\u6548\u5E94",
    "Evidence strength": "\u8BC1\u636E\u5F3A\u5EA6",
    "Baseline Tissue Expression": "\u57FA\u7EBF\u7EC4\u7EC7\u8868\u8FBE",
    "Healthy baseline.": "\u5065\u5EB7\u57FA\u7EBF\u3002",
    "Median expression by organ (healthy GTEx)": "\u5404\u5668\u5B98\u4E2D\u4F4D\u8868\u8FBE\uFF08\u5065\u5EB7 GTEx\uFF09",
    "Reactome Pathways": "Reactome \u901A\u8DEF",
    "Expression in DLPFC (CZI CELLxGENE scRNAseq)": "DLPFC \u8868\u8FBE\uFF08CZI CELLxGENE scRNAseq\uFF09",
    "Source: CELLxGENE Census": "\u6765\u6E90\uFF1ACELLxGENE Census",
    "Region:": "\u533A\u57DF\uFF1A",
    "Dorsolateral Prefrontal Cortex": "\u80CC\u5916\u4FA7\u524D\u989D\u53F6\u76AE\u5C42",
    "Normal:": "\u6B63\u5E38\uFF1A",
    "Normal cells: 21,155 / 10 donors": "\u6B63\u5E38\u7EC6\u80DE\uFF1A21,155 / 10 \u4F4D\u4F9B\u8005",
    "AD:": "AD\uFF1A",
    "AD cells: 15,852 / 10 donors": "AD \u7EC6\u80DE\uFF1A15,852 / 10 \u4F4D\u4F9B\u8005",
    "Census:": "Census\uFF1A",
    "Cell Type Expression Profile": "\u7EC6\u80DE\u7C7B\u578B\u8868\u8FBE\u8C31",
    "Published AD Atlas DEG Evidence": "\u5DF2\u53D1\u8868\u7684 AD Atlas \u5DEE\u5F02\u8868\u8FBE\u8BC1\u636E",
    "Competitive Landscape": "\u7ADE\u4E89\u683C\u5C40",
    Literature: "\u6587\u732E",
    "Safety Profile": "\u5B89\u5168\u6027\u6863\u6848",
    "Source: Open Targets Platform": "\u6765\u6E90\uFF1AOpen Targets Platform",
    "Key Gaps": "\u5173\u952E\u7F3A\u53E3",
    Opportunities: "\u673A\u4F1A",
    "Target Atlas views": "Target Atlas \u89C6\u56FE",
    "Plot the current cohort as any two MJFF columns, on a 2x2 with cohort medians as guides.": "\u628A\u5F53\u524D\u961F\u5217\u6309\u4EFB\u610F\u4E24\u5217 MJFF \u6570\u636E\u753B\u6210 2\xD72\uFF0C\u4EE5\u961F\u5217\u4E2D\u4F4D\u6570\u4F5C\u53C2\u8003\u7EBF\u3002",
    "Heatmap colour key": "\u70ED\u56FE\u989C\u8272\u56FE\u4F8B",
    "No value": "\u65E0\u503C",
    "Target details": "\u9776\u70B9\u8BE6\u60C5",
    "Selected 2\xD72 scoring": "\u5DF2\u9009 2\xD72 \u8BC4\u5206",
    Direction: "\u65B9\u5411",
    Genetics: "\u9057\u4F20\u5B66",
    "Alzheimer's disease": "\u963F\u5C14\u8328\u6D77\u9ED8\u75C5",
    "Parkinson's disease": "\u5E15\u91D1\u68EE\u75C5",
    "Loading\u2026": "\u52A0\u8F7D\u4E2D\u2026",
    "No data": "\u6682\u65E0\u6570\u636E",
    "Close": "\u5173\u95ED",
    "Reset": "\u91CD\u7F6E",
    "Apply": "\u5E94\u7528",
    "Target Selection:": "\u9776\u70B9\u9009\u62E9\uFF1A",
    "Pathway:": "\u901A\u8DEF\uFF1A",
    "Genetic Variant:": "\u9057\u4F20\u53D8\u5F02\uFF1A",
    "Drug Class:": "\u836F\u7269\u7C7B\u522B\uFF1A",
    "Discovery Group:": "\u53D1\u73B0\u5206\u7EC4\uFF1A",
    "Disease Modifying:": "\u75BE\u75C5\u4FEE\u9970\uFF1A",
    "Symptom:": "\u75C7\u72B6\uFF1A",
    "Direction:": "\u65B9\u5411\uFF1A",
    "All": "\u5168\u90E8",
    "Top 59": "\u524D 59",
    "Top 21": "\u524D 21",
    "2\xD72 View": "2\xD72 \u89C6\u56FE",
    "Targets": "\u9776\u70B9",
    "Weighted Score": "\u52A0\u6743\u5F97\u5206",
    "T2T Scores": "T2T \u8BC4\u5206",
    "Pre-Clinical Evidence": "\u4E34\u5E8A\u524D\u8BC1\u636E",
    "Druggability": "\u53EF\u6210\u836F\u6027",
    "Expression": "\u8868\u8FBE",
    "Genetic Evidence": "\u9057\u4F20\u8BC1\u636E",
    "Expert Rank": "\u4E13\u5BB6\u6392\u5E8F",
    "Deep Score": "\u6DF1\u5EA6\u8BC4\u5206",
    "Light Score": "\u8F7B\u91CF\u8BC4\u5206",
    "Genetic Type": "\u9057\u4F20\u7C7B\u578B",
    "Variant Type": "\u53D8\u5F02\u7C7B\u578B",
    "Preclinical Lit": "\u4E34\u5E8A\u524D\u6587\u732E",
    "MCoA Score": "MCoA \u8BC4\u5206",
    "In Vitro Studies": "\u4F53\u5916\u7814\u7A76",
    "In Vivo Studies": "\u4F53\u5185\u7814\u7A76",
    "Patient Evidence": "\u60A3\u8005\u8BC1\u636E",
    "Patient Studies": "\u60A3\u8005\u7814\u7A76",
    "Structural Score": "\u7ED3\u6784\u8BC4\u5206",
    "Differential Expr.": "\u5DEE\u5F02\u8868\u8FBE",
    "Causal Gene": "\u56E0\u679C\u57FA\u56E0",
    "Risk Gene": "\u98CE\u9669\u57FA\u56E0",
    "None": "\u65E0",
    "not available": "\u4E0D\u53EF\u7528",
    "Unknown/Other": "\u672A\u77E5 / \u5176\u4ED6",
    "Biomni Agent": "Biomni \u667A\u80FD\u4F53",
    "Export": "\u5BFC\u51FA",
    "Parkinson's Disease Therapeutic Target Prioritization": "\u5E15\u91D1\u68EE\u75C5\u6CBB\u7597\u9776\u70B9\u4F18\u5148\u7EA7\u6392\u5E8F",
    "The Michael J. Fox Foundation for Parkinson's Research - Targets to Therapies (T2T)": "\u8FC8\u514B\u5C14\xB7J\xB7\u798F\u514B\u65AF\u5E15\u91D1\u68EE\u7814\u7A76\u57FA\u91D1\u4F1A \xB7 \u9776\u70B9\u5230\u7597\u6CD5\uFF08T2T\uFF09",
    "Alzheimer's Disease Therapeutic Target Prioritization": "\u963F\u5C14\u8328\u6D77\u9ED8\u75C5\u6CBB\u7597\u9776\u70B9\u4F18\u5148\u7EA7\u6392\u5E8F"
  };

  // src/components/workbench/biomni/atlas/localize-frame.ts
  var STYLE_ID = "bioagent-atlas-theme";
  var OBSERVER_KEY = "__bioagentAtlasObserver";
  var SCHEDULED_KEY = "__bioagentAtlasScheduled";
  var THEME_CSS = `
  html {
    filter: hue-rotate(160deg) saturate(0.85);
    background: #ffffff !important;
  }
  body { background: #ffffff !important; color: #0F1115; }
`;
  var TEXT_MAP = new Map(
    Object.entries(ATLAS_ZH).filter(([en, zh]) => en.length > 1 && en !== zh)
  );
  var ATTRS = ["placeholder", "title", "aria-label", "alt"];
  function translateDoc(doc, map = TEXT_MAP) {
    const walker = doc.createTreeWalker(doc.body ?? doc.documentElement, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const raw = node.nodeValue ?? "";
      const key = raw.trim();
      if (!key) continue;
      const zh = map.get(key);
      if (!zh || zh === key) continue;
      const next = raw.replace(key, zh);
      if (next !== raw) node.nodeValue = next;
    }
    for (const el of Array.from(doc.querySelectorAll("*"))) {
      for (const attr of ATTRS) {
        const value = el.getAttribute(attr);
        if (!value) continue;
        const key = value.trim();
        const zh = map.get(key);
        if (!zh || zh === key || zh === value) continue;
        el.setAttribute(attr, zh);
      }
    }
    for (const option of Array.from(doc.querySelectorAll("option"))) {
      const key = (option.textContent ?? "").trim();
      const zh = map.get(key);
      if (!zh || zh === key) continue;
      if (option.textContent !== zh) option.textContent = zh;
    }
  }
  function scheduleTranslate(doc, win) {
    if (win[SCHEDULED_KEY]) return;
    win[SCHEDULED_KEY] = true;
    const run = () => {
      win[SCHEDULED_KEY] = false;
      if (!win[OBSERVER_KEY]) return;
      translateDoc(doc);
    };
    const raf = win.requestAnimationFrame;
    if (typeof raf === "function") raf.call(win, run);
    else win.setTimeout(run, 0);
  }
  function applyFrameLocalization(iframe, locale) {
    const doc = iframe?.contentDocument;
    if (!doc) return;
    const win = iframe?.contentWindow;
    if (locale === "en") {
      doc.getElementById(STYLE_ID)?.remove();
      if (win?.[OBSERVER_KEY]) {
        win[OBSERVER_KEY].disconnect();
        delete win[OBSERVER_KEY];
      }
      if (win) delete win[SCHEDULED_KEY];
      return;
    }
    if (!doc.getElementById(STYLE_ID)) {
      const style = doc.createElement("style");
      style.id = STYLE_ID;
      style.textContent = THEME_CSS;
      doc.head?.appendChild(style);
    }
    translateDoc(doc);
    if (win && !win[OBSERVER_KEY] && doc.body) {
      const observer = new MutationObserver(() => scheduleTranslate(doc, win));
      observer.observe(doc.body, { childList: true, subtree: true, characterData: true });
      win[OBSERVER_KEY] = observer;
    }
  }
  return __toCommonJS(localize_frame_exports);
})();
