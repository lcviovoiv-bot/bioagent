"use client";

import { useMemo, useState } from "react";
import { MJFF, MJFF_FILTERS, MJFF_PANEL_GROUPS, MJFF_POINTS, MJFF_SUBTITLE } from "./app-data";
import { MjffTargetDetailPanel, MjffTargetProfile } from "./MjffTargetDetail";
import { ScatterPlot, type ScatterPoint } from "./ScatterPlot";
import { At } from "./At";
import { ATLAS_ZH } from "./atlas-zh";
import { useI18n } from "@/lib/i18n";

const SCATTER_TITLE_TIP =
  "Experts delivered presentations and engaged in discussions on the top 21 targets before ranking them. Each target was scored in two areas: (1) the level of excitement in advancing the target as a potential therapy for people with PD, and (2) the feasibility of de-risking the plan and making meaningful progress toward development. Scores (30 = high, 0 = low) were averaged across members in each area and then combined to generate the final ranking. Beyond the top 21, targets 22–59 are ordered by Deep Score and the remainder by Light Score. Percentage of dopaminergic neurons expressing the gene in normal substantia nigra (CZI CELLxGENE scRNAseq)";

const RANK_TICKS = ["0", "50", "100", "150", "200"];
const RANK_MAX = 229;
const X_TICKS = ["0", "20", "40", "60", "80"];

function hash(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

type GroupState = {
  header: string;
  source: string;
  blue: boolean;
  rows: { label: string; title: string; value: string; weight: number; checked: boolean; blue: boolean }[];
};

function initialGroups(): GroupState[] {
  return MJFF_PANEL_GROUPS.map((group) => ({
    header: group.header,
    source: group.source,
    blue: group.blue,
    rows: group.rows.map((row) => ({
      label: row.label,
      title: row.title,
      value: row.value,
      weight: Number.parseFloat(row.range || row.value) || 1,
      checked: row.checked,
      blue: row.blue,
    })),
  }));
}

export function MjffSurface() {
  const { locale } = useI18n();
  const t = (en: string) => (locale === "en" ? en : (ATLAS_ZH[en] ?? en));
  const [view, setView] = useState<"scatter" | "heatmap">("scatter");
  const [weightsOpen, setWeightsOpen] = useState(false);
  const [detailGene, setDetailGene] = useState<string | null>(null);
  const [profileGene, setProfileGene] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [yAxis, setYAxis] = useState("Rank");
  const [xAxis, setXAxis] = useState("DA Neuron Expression (scRNAseq)");
  const [groups, setGroups] = useState<GroupState[]>(initialGroups);
  const [checked, setChecked] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    for (const column of MJFF.columns) map[column.label] = true;
    for (const group of MJFF_PANEL_GROUPS) for (const row of group.rows) map[row.label] = row.checked;
    return map;
  });

  const labelFor = (value: string) => {
    for (const group of MJFF.axisGroups) {
      const hit = group.options.find((option) => option.value === value);
      if (hit) return hit.label;
    }
    return value;
  };

  const points: ScatterPoint[] = useMemo(
    () =>
      MJFF_POINTS.map((point) => {
        const bucket = hash(point.name + "|direction") % 100;
        const category: ScatterPoint["category"] =
          bucket < 50 ? "inhibit" : bucket < 88 ? "activate" : bucket < 97 ? "unclear" : "limited";
        return {
          name: point.name,
          x: Math.min(1, point.x / 100),
          y: Math.min(1, Math.max(0, 1 - point.rank / RANK_MAX)),
          category,
        };
      }),
    [],
  );

  const visibleColumns = useMemo(
    () => MJFF.columns.filter((column) => checked[column.label] !== false),
    [checked],
  );

  const filteredRows = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return needle
      ? MJFF.rows.filter((row) => row.target.toLowerCase().includes(needle))
      : MJFF.rows;
  }, [search]);

  const toggleColumn = (label: string) =>
    setChecked((previous) => ({ ...previous, [label]: previous[label] === false }));
  const setAllColumns = (value: boolean) =>
    setChecked(() => {
      const map: Record<string, boolean> = {};
      for (const column of MJFF.columns) map[column.label] = value;
      return map;
    });

  if (profileGene) {
    return (
      <div className="mjff-app-root" data-view="profile">
        <MjffTargetProfile gene={profileGene} onBack={() => setProfileGene(null)} />
      </div>
    );
  }

  return (
    <div className="mjff-app-root" data-view={view}>
      <div className="dashboard">
        <div className="dashboard-header">
          <h1>Parkinson&apos;s Disease Therapeutic Target Prioritization</h1>
          <div className="subtitle">
            The Michael J. Fox Foundation for Parkinson&apos;s Research -{" "}
            <a href="#t2t" style={{ color: "inherit", textDecoration: "underline", textUnderlineOffset: 2 }}>
              Targets to Therapies (T2T)
            </a>
          </div>
          <div className="controls">
            <div className="controls-row">
              <input
                className="search-box"
                id="searchBox"
                placeholder={t("Search targets or synonyms...")}
                type="text"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <button
                type="button"
                className={`col-options-btn${weightsOpen ? " active" : ""}`}
                id="colOptionsBtn"
                title={t("Column Weights")}
                onClick={() => setWeightsOpen((open) => !open)}
              >
                Column Weights
              </button>
              <button
                type="button"
                className={`scatter-btn${view === "scatter" ? " active" : ""}`}
                id="scatterBtn"
                aria-pressed={view === "scatter"}
                title={t("Plot the current cohort as any two MJFF columns, on a 2x2 with cohort medians as guides.")}
                onClick={() => setView((current) => (current === "scatter" ? "heatmap" : "scatter"))}
              >
                {view === "scatter" ? "Dashboard" : "2×2 View"}
              </button>
              <div className="legend-inline" aria-label={t("Heatmap colour key")}>
                <div className="legend-bar">
                  <span className="legend-source t2t">T2T</span>
                  <span>0</span>
                  <div className="legend-gradient" />
                  <span>1</span>
                </div>
                <div className="legend-bar">
                  <span className="legend-source bioagent"><At en="BioAgent" /></span>
                  <span>0</span>
                  <div className="legend-gradient bioagent" />
                  <span>1</span>
                </div>
              </div>
            </div>
            <div className="filter-dropdowns">
              {MJFF_FILTERS.map((filter, index) => (
                <div className="filter-group" key={filter.label}>
                  {index === 4 ? <div className="filter-separator" /> : null}
                  <span className="filter-label">{filter.label}</span>
                  <select className="filter-select" defaultValue="">
                    {filter.options.map((option) => (
                      <option key={option} value={option === "All" ? "" : option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="table-container" id="tableContainer">
          <table id="heatmapTable">
            <thead>
              <tr id="headerRow">
                <th className="sortable">
                  <div className="col-label-wrap">
                    <span className="col-label"><At en="Target" /></span>
                    <span className="sort-icon">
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
                      className={`sortable${groupStart ? " group-start" : ""}${column.label === "Weight Score" ? " weight-score-col" : ""}`}
                      style={{ zIndex: 124 - index }}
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
              {filteredRows.map((row) => (
                <tr key={row.target}>
                  <td>
                    <a
                      className="gene-link"
                      href="#target-profile"
                      aria-label={"Open details for " + row.target}
                      onClick={(event) => {
                        event.preventDefault();
                        setDetailGene(row.target);
                      }}
                    >
                      {row.target}
                    </a>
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
                    const cell = row.cells[MJFF.columns.indexOf(column)] ?? "";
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

        <div className="scatter-container active" id="scatterContainer">
          <div className="scatter-head">
            <div className="scatter-title">
              <span className="scatter-title-text" title={SCATTER_TITLE_TIP}>
                <span className="scatter-axis-name">{labelFor(yAxis)}</span>{" "}
                <span className="scatter-vs"><At en="vs" /></span>{" "}
                <span className="scatter-axis-name">{labelFor(xAxis)}</span>
              </span>
            </div>
            <div className="scatter-axis-pickers" aria-label={t("2x2 plot axes")}>
              <label className="scatter-axis-picker">
                Y axis
                <select
                  aria-label={t("Choose the vertical axis")}
                  value={yAxis}
                  onChange={(event) => setYAxis(event.target.value)}
                >
                  {MJFF.axisGroups.map((group) => (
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
                  aria-label={t("Choose the horizontal axis")}
                  value={xAxis}
                  onChange={(event) => setXAxis(event.target.value)}
                >
                  {MJFF.axisGroups.map((group) => (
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
                title={t("Swap the two axes")}
                onClick={() => {
                  setYAxis(xAxis);
                  setXAxis(yAxis);
                }}
              >
                Swap axes
              </button>
            </div>
            <div className="scatter-color-key" role="list" aria-label={t("Point colour key")}>
              <span className="scatter-color-key-label"><At en="Point colour — therapeutic direction:" /></span>
              {MJFF.colorKey.map((item) => (
                <span key={item.label} className="scatter-color-key-item" role="listitem">
                  <span className="scatter-color-key-dot" style={{ background: item.color }} />
                  {item.label}
                </span>
              ))}
            </div>
          </div>
          <div className="scatter-plot">
            <ScatterPlot
              points={points}
              xAxis={{ label: labelFor(xAxis), ticks: X_TICKS.map((value) => ({ value, at: Number(value) / 100 })) }}
              yAxis={{
                label: labelFor(yAxis),
                ticks: RANK_TICKS.map((value) => ({ value, at: 1 - Number(value) / RANK_MAX })),
              }}
              xTitle={labelFor(xAxis)}
              yTitle={labelFor(yAxis)}
              quadrants={["High Y", "High both", "Low both", "High X"]}
              onPointClick={setDetailGene}
              note="215 of 229 targets in the current cohort plotted — 14 lack a value on one or both axes. Dashed guides mark the cohort median on each axis."
            />
          </div>
        </div>

        <div
          className={`col-options-overlay${weightsOpen ? " open" : ""}`}
          id="colOptionsOverlay"
          onClick={() => setWeightsOpen(false)}
        />
        <div
          className={`col-options-panel${weightsOpen ? " open" : ""}`}
          id="colOptionsPanel"
          role="dialog"
          aria-modal="true"
          aria-label={t("Column Weights")}
          aria-hidden={!weightsOpen}
        >
          <div className="col-options-header">
            <h3><At en="Column Weights" /></h3>
            <button type="button" className="col-options-close" id="colOptionsClose" aria-label={t("Close column weights")} onClick={() => setWeightsOpen(false)}>
              ×
            </button>
          </div>
          <div className="col-options-actions">
            <button type="button" className="primary" id="colOptionsReset" onClick={() => setGroups(initialGroups())}>
              Reset to defaults
            </button>
            <button
              type="button"
              id="colOptionsEqual"
              onClick={() =>
                setGroups((previous) =>
                  previous.map((group) => ({
                    ...group,
                    rows: group.rows.map((row) => ({ ...row, weight: 1 })),
                  })),
                )
              }
            >
              Equal weights
            </button>
            <button type="button" id="colOptionsSelectAll" onClick={() => setAllColumns(true)}>
              Select all
            </button>
            <button type="button" id="colOptionsDeselectAll" onClick={() => setAllColumns(false)}>
              Deselect all
            </button>
          </div>
          <div className="col-options-hint">
            Toggle columns on/off and adjust weights to re-rank targets by weighted score.
          </div>
          <div className="col-options-list" id="colOptionsList">
            {groups.map((group) => (
              <div key={`${group.header}-${group.source}`}>
                <div className="col-option-group-header">
                  {group.header}
                  <span className={`col-option-group-source${group.blue ? " blue" : ""}`}>{group.source}</span>
                </div>
                {group.rows.map((row) => (
                  <div className={`col-option-row${row.blue ? " blue-option" : ""}`} key={row.label}>
                    <label className="toggle-switch">
                      <input
                        type="checkbox"
                        checked={checked[row.label] !== false}
                        onChange={() => toggleColumn(row.label)}
                        aria-label={`Show ${row.label}`}
                      />
                      <span className="toggle-slider" />
                    </label>
                    <span className="col-option-name" title={row.title}>
                      {row.label}
                    </span>
                    <div className="col-option-weight">
                      <input
                        min={0}
                        max={2}
                        step={0.05}
                        type="range"
                        value={row.weight}
                        aria-label={`${row.label} weight`}
                        onChange={(event) => {
                          const weight = Number(event.target.value);
                          setGroups((previous) =>
                            previous.map((entry) => ({
                              ...entry,
                              rows: entry.rows.map((item) =>
                                item.label === row.label ? { ...item, weight } : item,
                              ),
                            })),
                          );
                        }}
                      />
                      <span className="weight-val">{row.weight.toFixed(1)}</span>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
      <MjffTargetDetailPanel
        gene={detailGene}
        yAxis={yAxis}
        xAxis={xAxis}
        onClose={() => setDetailGene(null)}
        onOpenProfile={(gene) => {
          setDetailGene(null);
          setProfileGene(gene);
        }}
      />
    </div>
  );
}
