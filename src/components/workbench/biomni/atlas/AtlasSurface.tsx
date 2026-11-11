"use client";

import { useEffect, useMemo, useState } from "react";
import { ATLAS, ATLAS_PANEL, type AppColumn } from "./app-data";
import { ATLAS_COLUMN_KEYS, ATLAS_NORMALIZED } from "./atlas-numeric";
import { ScatterPlot, type ScatterPoint } from "./ScatterPlot";
import { TargetProfile, TargetSummaryPanel } from "./AtlasTargetDetail";
import { At } from "./At";
import { ATLAS_ZH } from "./atlas-zh";
import { useI18n } from "@/lib/i18n";

const DISEASE_GROUPS: { label: string; options: { value: string; label: string }[] }[] = [
  {
    label: "Autoimmune & Inflammatory",
    options: [
      { value: "Autoimmune", label: "Ulcerative Colitis" },
      { value: "CD", label: "Crohn's Disease" },
      { value: "SLE", label: "Lupus (SLE)" },
      { value: "RA", label: "Rheumatoid Arthritis" },
      { value: "SJO", label: "Sjögren's Syndrome" },
      { value: "MS", label: "Multiple Sclerosis" },
    ],
  },
  {
    label: "Cardiovascular",
    options: [
      { value: "HF", label: "Heart Failure" },
      { value: "DCM", label: "Dilated Cardiomyopathy" },
      { value: "IHD", label: "Ischemic Heart Disease (MI/CAD)" },
    ],
  },
  { label: "Renal", options: [{ value: "CKD", label: "Chronic Kidney Disease" }] },
  {
    label: "Neurodegenerative",
    options: [
      { value: "AD", label: "Alzheimer's Disease" },
      { value: "ALS", label: "ALS" },
      { value: "FTD", label: "Frontotemporal Dementia" },
      { value: "PSP", label: "Progressive Supranuclear Palsy" },
      { value: "VAD", label: "Vascular Dementia" },
    ],
  },
  {
    label: "Respiratory & Fibrotic",
    options: [
      { value: "IPF", label: "Idiopathic Pulmonary Fibrosis" },
      { value: "COPD", label: "COPD" },
    ],
  },
  {
    label: "Oncology",
    options: [
      { value: "GI Cancer", label: "Colorectal Cancer" },
      { value: "RCC", label: "Renal Cell Carcinoma" },
      { value: "PDAC", label: "PDAC" },
      { value: "Gastric", label: "Gastric Cancer" },
      { value: "NSCLC", label: "Non-Small Cell Lung Cancer" },
    ],
  },
];

const PROTEIN_CLASSES = [
  "All",
  "Enzyme",
  "Unclassified protein",
  "Membrane receptor",
  "Ion channel",
  "Transporter",
  "Transcription factor",
  "Surface antigen",
  "Other cytosolic protein",
  "Epigenetic regulator",
  "Structural protein",
  "Secreted protein",
];

const PAGE_SIZE = 100;

function budgetOf(total: string): number {
  const parsed = Number.parseFloat(total);
  return Number.isFinite(parsed) ? parsed : 0;
}

function hash(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

type PillarState = {
  name: string;
  baseTotal: number;
  mult: number;
  columns: { label: string; weight: number; checked: boolean }[];
};

function initialPillars(): PillarState[] {
  return ATLAS_PANEL.pillars.map((pillar) => ({
    name: pillar.name,
    baseTotal: budgetOf(pillar.total),
    mult: 1,
    columns: pillar.columns.map((column) => ({
      label: column.label,
      weight: Number.parseFloat(column.weight) || 1,
      checked: column.checked,
    })),
  }));
}

function axisLabel(value: string): string {
  for (const group of ATLAS.axisGroups) {
    const hit = group.options.find((option) => option.value === value);
    if (hit) return hit.label;
  }
  return value;
}

function columnValue(rowIndex: number, axis: string): number {
  const index = ATLAS_COLUMN_KEYS.indexOf(axis);
  if (index < 0) return 0;
  const value = ATLAS_NORMALIZED[rowIndex]?.[index];
  return typeof value === "number" ? Math.min(1, Math.max(0, value)) : 0;
}

export function AtlasSurface({ onBreadcrumb }: { onBreadcrumb?: (value: string) => void } = {}) {
  const { locale } = useI18n();
  const t = (en: string) => (locale === "en" ? en : (ATLAS_ZH[en] ?? en));
  const [view, setView] = useState<"dashboard" | "scatter">("dashboard");
  const [weightsOpen, setWeightsOpen] = useState(true);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ key: "target" | "score"; dir: "asc" | "desc" }>({
    key: "score",
    dir: "desc",
  });
  const [checked, setChecked] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    for (const column of ATLAS.columns) map[column.label] = true;
    for (const group of ATLAS_PANEL.visibility) {
      for (const item of group.items) map[item.label] = item.checked;
    }
    return map;
  });
  const [pillars, setPillars] = useState<PillarState[]>(initialPillars);
  const [yAxis, setYAxis] = useState("Score");
  const [xAxis, setXAxis] = useState("Competitive Whitespace");
  const [detailSymbol, setDetailSymbol] = useState("APP");
  const [detailOpen, setDetailOpen] = useState(false);
  const [profileSymbol, setProfileSymbol] = useState<string | null>(null);

  const openDetail = (symbol: string) => {
    setDetailSymbol(symbol);
    setDetailOpen(true);
    setProfileSymbol(null);
    onBreadcrumb?.("Target Atlas | Alzheimer's Disease");
  };
  const closeDetail = () => setDetailOpen(false);
  const openProfile = () => {
    setProfileSymbol(detailSymbol);
    setDetailOpen(false);
    onBreadcrumb?.(detailSymbol + " | Target Atlas");
  };
  const closeProfile = () => {
    setProfileSymbol(null);
    onBreadcrumb?.("Target Atlas | Alzheimer's Disease");
  };
  const showDashboard = () => {
    closeProfile();
    setView("dashboard");
  };
  const showScatter = () => {
    closeProfile();
    setView("scatter");
  };

  useEffect(() => {
    if (!detailOpen && !profileSymbol) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (detailOpen) setDetailOpen(false);
      if (profileSymbol) closeProfile();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detailOpen, profileSymbol]);

  const visibleColumns = useMemo(
    // Target and Weighted avg. are rendered as fixed leading columns; the
    // captured header row starts its toggleable columns at Surface.
    () => ATLAS.columns.slice(2).filter((column) => checked[column.label] !== false),
    [checked],
  );

  const filteredRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const rows = needle
      ? ATLAS.rows.filter((row) => row.target.toLowerCase().includes(needle))
      : ATLAS.rows;
    return [...rows].sort((a, b) => {
      if (sort.key === "target") {
        return sort.dir === "asc" ? a.target.localeCompare(b.target) : b.target.localeCompare(a.target);
      }
      const av = Number.parseFloat(a.score) || 0;
      const bv = Number.parseFloat(b.score) || 0;
      return sort.dir === "asc" ? av - bv : bv - av;
    });
  }, [search, sort]);

  const pages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const pageRows = filteredRows.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const from = filteredRows.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1;
  const to = Math.min(filteredRows.length, currentPage * PAGE_SIZE);

  const activeWeight = pillars.reduce((sum, pillar) => sum + pillar.baseTotal * pillar.mult, 0);
  const pillarShares = pillars.map((pillar) => {
    const total = pillar.baseTotal * pillar.mult;
    return { total, share: activeWeight > 0 ? (total / activeWeight) * 100 : 0 };
  });
  const shownVisibility = ATLAS_PANEL.visibility.reduce(
    (sum, group) => sum + group.items.filter((item) => checked[item.label] !== false).length,
    0,
  );
  const totalVisibility = ATLAS_PANEL.visibility.reduce((sum, group) => sum + group.items.length, 0);

  const toggleColumn = (label: string) =>
    setChecked((previous) => ({ ...previous, [label]: previous[label] === false }));
  const setAllColumns = (value: boolean) =>
    setChecked(() => {
      const map: Record<string, boolean> = {};
      for (const column of ATLAS.columns) map[column.label] = value;
      return map;
    });

  const scatterPoints: ScatterPoint[] = useMemo(
    () =>
      ATLAS.rows.map((row, rowIndex) => {
        const y = columnValue(rowIndex, yAxis);
        const x = columnValue(rowIndex, xAxis);
        const bucket = hash(row.target + "|colour") % 100;
        const category: ScatterPoint["category"] =
          bucket < 52 ? "inhibit" : bucket < 88 ? "activate" : bucket < 97 ? "unclear" : "limited";
        return { name: row.target, x, y, category };
      }),
    [xAxis, yAxis],
  );

  return (
    <div className="atlas-app-root">
      {profileSymbol ? (
        <TargetProfile symbol={profileSymbol} onDashboard={showDashboard} onScatter={showScatter} />
      ) : (
        <>
      <div className={`atlas-dashboard${view === "scatter" ? " scatter-active" : ""}`}>
        <div className="dashboard-header">
          <div className="dashboard-title-row">
            <h1>Target Atlas — Alzheimer&apos;s Disease</h1>
            <div className="stats-bar">
              <div className="stat">
                <span className="stat-val">{ATLAS.targetCount}</span> targets
              </div>
            </div>
          </div>
          <div className="dashboard-toolbar">
            <div className="dashboard-copy">
              <p className="dashboard-disclaimer" role="note" aria-label={t("Beta disclaimer")}>
                <span className="dashboard-disclaimer-line">
                  <strong><At en="Target Atlas is in beta." /></strong> Data are sourced and reviewed using AI
                  agents, with expert input.
                </span>{" "}
                <span className="dashboard-disclaimer-line">
                  Errors may remain. Help us improve by reporting issues to{" "}
                  <a href="mailto:support@bioagent.cloud">support@bioagent.cloud</a>.
                </span>
              </p>
              <div className="subtitle" />
            </div>
            <div className="controls">
              <div className="controls-row">
                <input
                  className="search-box"
                  id="searchBox"
                  aria-label={t("Search targets or synonyms")}
                  placeholder={t("Search targets or synonyms...")}
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPage(1);
                  }}
                />
                <button
                  type="button"
                  className={`col-options-btn${weightsOpen ? " active" : ""}`}
                  id="colOptionsBtn"
                  title={t("Column Weights")}
                  onClick={() => setWeightsOpen((open) => !open)}
                >
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" aria-hidden="true">
                    <path d="M19.14 12.94a7.6 7.6 0 0 0 .06-.94 7.6 7.6 0 0 0-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.62l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.1 7.1 0 0 0-1.62-.94l-.36-2.54a.5.5 0 0 0-.5-.42h-3.84a.5.5 0 0 0-.5.42l-.36 2.54c-.58.24-1.12.56-1.62.94l-2.39-.96a.5.5 0 0 0-.6.22L2.71 8.86a.5.5 0 0 0 .12.62l2.03 1.58a7.6 7.6 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.62l1.92 3.32c.14.24.42.32.66.22l2.39-.96c.5.38 1.04.7 1.62.94l.36 2.54c.04.24.25.42.5.42h3.84c.25 0 .46-.18.5-.42l.36-2.54a7.1 7.1 0 0 0 1.62-.94l2.39.96c.24.1.52 0 .66-.22l1.92-3.32a.5.5 0 0 0-.12-.62l-2.03-1.58ZM12 15.5A3.5 3.5 0 1 1 12 8a3.5 3.5 0 0 1 0 7.5Z" />
                  </svg>
                  Column Weights
                </button>
                <button
                  type="button"
                  className={`scatter-btn${view === "scatter" ? " active" : ""}`}
                  id="scatterBtn"
                  aria-pressed={view === "scatter"}
                  title={
                    view === "scatter"
                      ? "Return to the disease dashboard."
                      : "Plot the active cohort as weighted average score (Y) versus competitive whitespace (X)."
                  }
                  onClick={() => setView((current) => (current === "scatter" ? "dashboard" : "scatter"))}
                >
                  {view === "scatter" ? "Dashboard" : "2×2 View"}
                </button>
                <div className="legend-bar">
                  <span>0</span>
                  <div className="legend-gradient" />
                  <span>1</span>
                </div>
              </div>
              <div className="filter-dropdowns">
                <div className="filter-group disease-filter">
                  <label className="filter-label" htmlFor="indicationFilter">
                    Disease:
                  </label>
                  <select className="filter-select" id="indicationFilter" aria-label={t("Disease")} defaultValue="AD">
                    {DISEASE_GROUPS.map((group) => (
                      <optgroup key={group.label} label={group.label}>
                        {group.options.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
                <div className="filter-group protein-class-filter">
                  <label className="filter-label" htmlFor="targetClassFilter">
                    Protein Class:
                  </label>
                  <select className="filter-select" id="targetClassFilter" aria-label={t("Protein Class")} defaultValue="">
                    {PROTEIN_CLASSES.map((option) => (
                      <option key={option} value={option === "All" ? "" : option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="table-container" id="tableContainer">
          <table id="heatmapTable">
            <thead>
              <tr id="headerRow">
                <th className="sortable">
                  <div className="target-header-label">
                    <span className="col-label"><At en="Target" /></span>
                    <span className={`sort-icon${sort.key === "target" ? (sort.dir === "asc" ? " asc" : " desc") : ""}`}>
                      <span className="arrow arrow-up">▲</span>
                      <span className="arrow arrow-down">▼</span>
                    </span>
                  </div>
                </th>
                <th
                  className="sortable"
                  tabIndex={0}
                  style={{ zIndex: 132 }}
                  onClick={() =>
                    setSort((previous) => ({
                      key: "score",
                      dir: previous.key === "score" && previous.dir === "desc" ? "asc" : "desc",
                    }))
                  }
                >
                  <div className="col-label-wrap">
                    <span className="col-label"><At en="Weighted avg." /></span>
                    <span className={`sort-icon${sort.key === "score" ? (sort.dir === "asc" ? " asc" : " desc") : " desc"}`}>
                      <span className="arrow arrow-up">▲</span>
                      <span className="arrow arrow-down">▼</span>
                    </span>
                  </div>
                </th>
                {visibleColumns.map((column, index) => {
                  const previous = index > 0 ? visibleColumns[index - 1] : undefined;
                  const groupStart = Boolean(column.group) && (!previous || previous.group !== column.group);
                  return (
                    <th
                      key={column.label}
                      className={`sortable${groupStart ? " group-start" : ""}`}
                      tabIndex={0}
                      style={{ zIndex: 131 - index }}
                    >
                      {groupStart ? (
                        <div className="group-label" style={{ left: column.groupLeft }}>
                          {column.group}
                        </div>
                      ) : null}
                      <div className="col-label-wrap">
                        <span className="col-label">{column.label}</span>
                        <span className="sort-icon">
                          <span className="arrow arrow-up">▲</span>
                          <span className="arrow arrow-down">▼</span>
                        </span>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={row.target}>
                  <td>
                    <div className="target-cell-inner">
                      <a
                        className="gene-link"
                        href={"#target-" + row.target}
                        onClick={(event) => {
                          event.preventDefault();
                          openDetail(row.target);
                        }}
                      >
                        {row.target}
                      </a>
                    </div>
                  </td>
                  <td style={row.scoreBg ? { backgroundColor: row.scoreBg } : undefined}>
                    <span
                      style={{
                        fontSize: 10,
                        fontVariantNumeric: "tabular-nums",
                        color: "rgb(85, 85, 85)",
                      }}
                    >
                      {row.score}
                    </span>
                  </td>
                  {visibleColumns.map((column, index) => {
                    const previous = index > 0 ? visibleColumns[index - 1] : undefined;
                    const groupStart = Boolean(column.group) && (!previous || previous.group !== column.group);
                    const cell = row.cells[ATLAS.columns.indexOf(column)] ?? "";
                    return (
                      <td
                        key={column.label}
                        className={groupStart ? "group-start" : ""}
                        style={cell ? { backgroundColor: cell } : undefined}
                      />
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="kd-pager" id="heatmapPager">
          <span className="pager-info">
            {from}–{to} of {filteredRows.length} targets
          </span>
          <span className="pager-btns">
            <button
              type="button"
              className="pager-btn"
              disabled={currentPage <= 1}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              ‹ Prev
            </button>
            <span className="pager-pages">
              Page {currentPage} / {pages}
            </span>
            <button
              type="button"
              className="pager-btn"
              disabled={currentPage >= pages}
              onClick={() => setPage((value) => Math.min(pages, value + 1))}
            >
              Next ›
            </button>
          </span>
        </div>

        <div className="scatter-container" id="scatterContainer">
          <div className="scatter-head" id="scatterHead">
            <div className="scatter-title" id="scatterTitle">
              <button type="button" className="scatter-axis-open" onClick={() => setYAxis(yAxis === "Score" ? "Competitive Whitespace" : "Score")}>
                {axisLabel(yAxis)}
              </button>{" "}
              <span className="scatter-vs"><At en="vs" /></span>{" "}
              <button type="button" className="scatter-axis-open" onClick={() => setXAxis(xAxis === "Score" ? "Competitive Whitespace" : "Score")}>
                {axisLabel(xAxis)}
              </button>
            </div>
            <div className="scatter-axis-pickers" aria-label={t("2×2 plot axes")}>
              <label className="scatter-axis-picker">
                Y axis
                <select
                  id="scatterYAxis"
                  aria-label={t("Choose the vertical axis")}
                  value={yAxis}
                  onChange={(event) => setYAxis(event.target.value)}
                >
                  {ATLAS.axisGroups.map((group) => (
                    <optgroup key={group.label} label={group.label}>
                      {group.options.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              <label className="scatter-axis-picker">
                X axis
                <select
                  id="scatterXAxis"
                  aria-label={t("Choose the horizontal axis")}
                  value={xAxis}
                  onChange={(event) => setXAxis(event.target.value)}
                >
                  {ATLAS.axisGroups.map((group) => (
                    <optgroup key={group.label} label={group.label}>
                      {group.options.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="scatter-swap"
                id="scatterSwap"
                title={t("Swap the two axes")}
                onClick={() => {
                  setYAxis(xAxis);
                  setXAxis(yAxis);
                }}
              >
                Swap axes
              </button>
            </div>
            <div className="scatter-color-key" id="scatterColorKey" role="list" aria-label={t("Point colour key")}>
              <span className="scatter-color-key-label"><At en="Point colour — therapeutic direction:" /></span>
              {ATLAS.colorKey.map((item) => (
                <span key={item.label} className="scatter-color-key-item" role="listitem">
                  <span className="scatter-color-key-dot" style={{ background: item.color }} />
                  {item.label}
                </span>
              ))}
            </div>
          </div>
          <div className="scatter-plot">
            <ScatterPlot
              points={scatterPoints}
              xAxis={{ label: axisLabel(xAxis), ticks: [0, 0.2, 0.4, 0.6, 0.8, 1].map((value) => ({ value: value.toFixed(2), at: value })) }}
              yAxis={{ label: axisLabel(yAxis), ticks: [0, 0.2, 0.4, 0.6, 0.8, 1].map((value) => ({ value: value.toFixed(2), at: value })) }}
              xTitle={axisLabel(xAxis)}
              yTitle={axisLabel(yAxis)}
              quadrants={["High Y", "High both", "Low both", "High X"]}
              onSelect={openDetail}
            />
          </div>
        </div>

        <div
          className={`col-options-overlay${weightsOpen ? " open" : ""}`}
          id="colOptionsOverlay"
          onClick={() => setWeightsOpen(false)}
        />
        <AtlasColumnWeights
          open={weightsOpen}
          onClose={() => setWeightsOpen(false)}
          pillars={pillars}
          setPillars={setPillars}
          activeWeight={activeWeight}
          pillarShares={pillarShares}
          checked={checked}
          toggleColumn={toggleColumn}
          setAllColumns={setAllColumns}
          reset={() => {
            setPillars(initialPillars());
            setAllColumns(true);
          }}
          equalWeights={() => {
            setPillars((previous) =>
              previous.map((pillar) => ({
                ...pillar,
                mult: 1,
                columns: pillar.columns.map((column) => ({ ...column, weight: 1 })),
              })),
            );
          }}
        />
      </div>
      <TargetSummaryPanel
        symbol={detailSymbol}
        open={detailOpen}
        onClose={closeDetail}
        onOpenProfile={openProfile}
      />
        </>
      )}
    </div>
  );
}

function AtlasColumnWeights({
  open,
  onClose,
  pillars,
  setPillars,
  activeWeight,
  pillarShares,
  checked,
  toggleColumn,
  setAllColumns,
  reset,
  equalWeights,
}: {
  open: boolean;
  onClose: () => void;
  pillars: PillarState[];
  setPillars: (next: PillarState[]) => void;
  activeWeight: number;
  pillarShares: { total: number; share: number }[];
  checked: Record<string, boolean>;
  toggleColumn: (label: string) => void;
  setAllColumns: (value: boolean) => void;
  reset: () => void;
  equalWeights: () => void;
}) {
  const { locale } = useI18n();
  const t = (en: string) => (locale === "en" ? en : (ATLAS_ZH[en] ?? en));
  const visibilityShown = ATLAS_PANEL.visibility.reduce(
    (sum, group) => sum + group.items.filter((item) => checked[item.label] !== false).length,
    0,
  );
  const visibilityTotal = ATLAS_PANEL.visibility.reduce((sum, group) => sum + group.items.length, 0);
  return (
    <div
      className={`col-options-panel${open ? " open" : ""}`}
      id="colOptionsPanel"
      role="dialog"
      aria-modal="true"
      aria-labelledby="columnWeightsTitle"
      aria-hidden={!open}
    >
      <div className="col-options-header">
        <h3 id="columnWeightsTitle"><At en="Column Weights" /></h3>
        <button className="col-options-close" id="colOptionsClose" aria-label={t("Close column weights")} onClick={onClose}>
          ×
        </button>
      </div>
      <div className="col-options-actions">
        <button className="primary" id="colOptionsReset" onClick={reset}>
          Reset to defaults
        </button>
        <button id="colOptionsEqual" title={t("Set every column weight to 1.00 and every pillar multiplier to ×1.00")} onClick={equalWeights}>
          Equal weights
        </button>
        <button id="colOptionsSelectAll" onClick={() => setAllColumns(true)}>
          Select all
        </button>
        <button id="colOptionsDeselectAll" onClick={() => setAllColumns(false)}>
          Deselect all
        </button>
      </div>
      <div className="col-options-hint" id="scoreWeightsHint">
        <b id="activeWeightTotal">Active pillar weight: {activeWeight.toFixed(1)}</b>
      </div>
      <div className="col-options-list" id="colOptionsList">
        <div className="weight-normalization">
          <p><At en="Min–max scaling puts each number on a 0–1 scale using its own column’s bounds." /></p>
          <details>
            <summary><At en="How normalization and weights work" /></summary>
            <div
              className="normalization-equation"
              role="math"
              aria-label={t("Normalized value s equals x minus minimum L, divided by maximum U minus minimum L. Limited to zero through one.")}
            >
              <span aria-hidden="true">
                <i>s</i> =
              </span>
              <span className="normalization-fraction" aria-hidden="true">
                <span>
                  <i>x</i> − <i>L</i>
                </span>
                <span>
                  <i>U</i> − <i>L</i>
                </span>
              </span>
            </div>
            <ul className="normalization-symbols">
              <li>
                <strong>x</strong> = this value
              </li>
              <li>
                <strong>L</strong> = column minimum
              </li>
              <li>
                <strong>U</strong> = column maximum
              </li>
              <li>
                <strong>s</strong> = normalized value
              </li>
            </ul>
            <p className="normalization-limit">Results below 0 become 0; above 1 become 1.</p>
            <p>
              <strong><At en="Minimum (L) is 0" /></strong> for every scored column in this release. The
              numerator subtracts this minimum; the denominator is the maximum minus the minimum.
            </p>
            <p>
              <strong><At en="Each column has its own maximum:" /></strong> 2 for a literature tier, 12 for AD
              Atlas DEG Support, and 1 for most other scored columns. For example, a literature value
              of 1 becomes (1 − 0) ÷ (2 − 0) = 0.5.
            </p>
            <p>
              <strong><At en="Across columns:" /></strong> Values from different columns are never pooled to
              calculate these scales.
            </p>
            <p>
              <strong><At en="Across diseases:" /></strong> The same column uses the same scale in every disease.
              RNA DE’s maximum was chosen from that column’s values across diseases, then fixed for
              the release.
            </p>
            <p><At en="Switching diseases or filtering targets does not recalculate these scales." /></p>
            <p>
              <strong><At en="Weights:" /></strong> Column weights set importance within a pillar (such as
              Genetics). Pillar multipliers adjust that pillar’s influence on the Score.
            </p>
          </details>
        </div>
        {pillars.map((pillar, pillarIndex) => (
          <div className="pillar-block" key={pillar.name}>
            <div className="pillar-row">
              <span className="pillar-name" title={ATLAS_PANEL.pillars[pillarIndex].title}>
                {pillar.name}
              </span>
              <input
                className="pillar-slider"
                aria-label={`${pillar.name} multiplier`}
                min={0}
                max={2}
                step={0.05}
                type="range"
                value={pillar.mult}
                onChange={(event) => {
                  const mult = Number(event.target.value);
                  setPillars(pillars.map((item) => (item === pillar ? { ...item, mult } : item)));
                }}
              />
              <span className="pillar-mult">×{pillar.mult.toFixed(2)}</span>
              <span className="pillar-total" title={`Effective weight: budget ${pillar.baseTotal.toFixed(1)} × ${pillar.mult.toFixed(2)}`}>
                {pillarShares[pillarIndex].total.toFixed(1)}
              </span>
              <span className="pillar-share" title={t("Share of the active pillar weight")}>
                {Math.round(pillarShares[pillarIndex].share)}%
              </span>
            </div>
            <details className="pillar-cols">
              <summary>{ATLAS_PANEL.pillars[pillarIndex].summary}</summary>
              {pillar.columns.map((column, columnIndex) => (
                <div className="col-option-row" key={column.label}>
                  <label className="toggle-switch" title={checked[column.label] !== false ? "Shown" : "Hidden"}>
                    <input
                      aria-label={`Show ${column.label}`}
                      type="checkbox"
                      checked={checked[column.label] !== false}
                      onChange={() => toggleColumn(column.label)}
                    />
                    <span className="toggle-slider" />
                  </label>
                  <span className="col-option-name">
                    <span className="col-option-label">{column.label}</span>
                    {ATLAS_PANEL.pillars[pillarIndex].columns[columnIndex]?.detail ? (
                      <span className="col-option-detail">
                        {ATLAS_PANEL.pillars[pillarIndex].columns[columnIndex].detail}
                      </span>
                    ) : null}
                  </span>
                  <div className="col-option-weight">
                    <input
                      aria-label={`${column.label} weight`}
                      min={0}
                      max={2}
                      step={0.01}
                      type="range"
                      value={column.weight}
                      onChange={(event) => {
                        const weight = Number(event.target.value);
                        setPillars(
                          pillars.map((item) =>
                            item === pillar
                              ? {
                                  ...item,
                                  columns: item.columns.map((entry) =>
                                    entry.label === column.label ? { ...entry, weight } : entry,
                                  ),
                                }
                              : item,
                          ),
                        );
                      }}
                    />
                    <span className="weight-val" title={t("Column weight within its pillar (0–2)")}>
                      {column.weight.toFixed(2)}
                    </span>
                  </div>
                </div>
              ))}
            </details>
          </div>
        ))}
        <details className="column-visibility" id="columnVisibility">
          <summary>
            Show or hide table columns{" "}
            <span className="column-visibility-count">
              ({visibilityShown} of {visibilityTotal} shown)
            </span>
          </summary>
          <p className="column-visibility-hint">
            These columns are not in the Score. Scored columns are shown or hidden in their pillar
            above.
          </p>
          {ATLAS_PANEL.visibility.map((group) => (
            <div className="column-visibility-group" key={group.header}>
              <div className="col-option-group-header">{group.header}</div>
              {group.items.map((item) => (
                <label className="column-visibility-row" key={item.label}>
                  <input
                    aria-label={`Show ${item.label}`}
                    type="checkbox"
                    checked={checked[item.label] !== false}
                    onChange={() => toggleColumn(item.label)}
                  />
                  <span className="column-visibility-name" title={item.label}>
                    {item.label}
                  </span>
                </label>
              ))}
            </div>
          ))}
        </details>
      </div>
    </div>
  );
}
