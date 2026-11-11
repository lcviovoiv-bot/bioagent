"use client";

import type { ReactNode } from "react";
import {
  MJFF_AXES,
  MJFF_DETAIL_SECTIONS,
  MJFF_TARGET_COUNT,
  axisRelation,
  evidenceFor,
  formatReading,
  isMissing,
  sourceClass,
  sourceLabel,
  targetLinks,
  valueFor,
  type MjffSection,
  type MjffSectionRow,
  type MjffSource,
} from "./mjff-detail";
import { At } from "./At";

function SourceChips({ source }: { source: MjffSource }) {
  if (source === "both") {
    return (
      <>
        <span className="tdp-chip tdp-chip-t2t">T2T</span>
        <span className="tdp-chip tdp-chip-bioagent"><At en="BioAgent" /></span>
      </>
    );
  }
  return <span className={`tdp-chip ${sourceClass(source)}`}>{sourceLabel(source)}</span>;
}

function Swatch({ color }: { color?: string }) {
  if (!color) return null;
  return <span aria-hidden="true" className="tdp-swatch" style={{ background: color }} />;
}

function Reading({ raw, color, unit }: { raw: string; color?: string; unit?: MjffSectionRow["unit"] }) {
  if (isMissing(raw)) return <span className="tdp-empty">{formatReading(raw, unit)}</span>;
  return (
    <>
      <Swatch color={color} />
      {formatReading(raw, unit)}
    </>
  );
}

function SectionTable({ gene, section }: { gene: string; section: MjffSection }) {
  const evidence = evidenceFor(gene);
  if (!evidence) return null;
  if (section.properties) {
    const rows: { label: string; value: string }[] = [
      { label: "Protein", value: evidence.protein },
      { label: "Pathway", value: evidence.pathway },
      { label: "Target class", value: evidence.drugClass },
      { label: "Disease modifying", value: evidence.diseaseModifying },
      { label: "Symptomatic", value: evidence.symptomatic },
    ];
    return (
      <table className="tdp-table">
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <td className="tdp-metric">{row.label}</td>
              <td className="tdp-reading tdp-property-value">{row.value || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  return (
    <table className="tdp-table">
      <tbody>
        {section.rows.map((row) => {
          const value = valueFor(gene, row.column);
          const raw = value?.raw ?? "";
          return (
            <tr key={row.column} data-tdp-col={row.column} data-tdp-gene={gene} data-tdp-raw={raw}>
              <td className="tdp-metric">
                {row.label}
                <SourceChips source={row.source} />
              </td>
              <td className="tdp-reading">
                <Reading raw={raw} color={value?.color} unit={row.unit} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function SectionSummary({ section }: { section: MjffSection }) {
  return (
    <summary>
      {section.title}
      {section.sources.map((source) => (
        <span key={source} className={`tdp-chip ${sourceClass(source)} tdp-chip-heading`}>
          {sourceLabel(source)}
        </span>
      ))}
    </summary>
  );
}

function AxisCard({ gene, axisValue, axis }: { gene: string; axisValue: string; axis: "Y axis" | "X axis" }) {
  const meta = MJFF_AXES[axisValue];
  const relation = axisRelation(gene, axisValue);
  const reading = relation;
  return (
    <div className="tdp-card">
      <span className="tdp-chip tdp-chip-axis">{axis}</span>{" "}
      <span className={`tdp-chip ${meta ? sourceClass(meta.source) : "tdp-chip-t2t"}`}>
        {meta ? sourceLabel(meta.source) : "T2T"}
      </span>
      <div className="tdp-card-head">
        <h4>{meta?.label ?? axisValue}</h4>
        <div
          className="tdp-value"
          data-tdp-col={meta?.column}
          data-tdp-gene={gene}
          data-tdp-raw={reading?.raw ?? ""}
        >
          <Swatch color={reading?.color} />
          {reading?.value ?? "—"}
        </div>
      </div>
      {reading ? (
        <p>
          <span className={`tdp-chip ${reading.stronger ? "tdp-chip-above" : "tdp-chip-below"}`}>
            {reading.stronger ? "Stronger half" : "Weaker half"}
          </span>{" "}
          {reading.phrase} the cohort guide ({reading.guide}) across {MJFF_TARGET_COUNT} filtered targets.
        </p>
      ) : (
        <p>
          <span className="tdp-chip tdp-chip-below"><At en="No value" /></span> for this target on this axis.
        </p>
      )}
      <p className="tdp-desc">{meta?.description ?? ""}</p>
    </div>
  );
}

export function MjffTargetLinks({ gene }: { gene: string }) {
  const links = targetLinks(gene);
  return (
    <p className="tdp-note">
      <span>
        <a href={links.uniProt} target="_blank" rel="noopener">
          UniProt ↗
        </a>
      </span>
      <span>
        {" · "}
        <a href={links.openTargets} target="_blank" rel="noopener">
          Open Targets ↗
        </a>
      </span>
      <span>
        {" · "}
        <a href={links.geneCards} target="_blank" rel="noopener">
          GeneCards ↗
        </a>
      </span>
    </p>
  );
}

function SectionStack({ gene, profile }: { gene: string; profile: boolean }) {
  return (
    <>
      {MJFF_DETAIL_SECTIONS.map((section) => (
        <details className="tdp-section" key={section.title} open={profile ? true : undefined}>
          <SectionSummary section={section} />
          <div className="tdp-section-content">
            <SectionTable gene={gene} section={section} />
          </div>
        </details>
      ))}
    </>
  );
}

export function MjffTargetDetailPanel({
  gene,
  yAxis,
  xAxis,
  onClose,
  onOpenProfile,
}: {
  gene: string | null;
  yAxis: string;
  xAxis: string;
  onClose: () => void;
  onOpenProfile: (gene: string) => void;
}) {
  const evidence = evidenceFor(gene);
  if (!gene || !evidence) return null;
  return (
    <>
      <div className="tdp-overlay open" onClick={onClose} />
      <aside
        className="tdp-panel open"
        role="dialog"
        aria-modal="true"
        aria-hidden={false}
        aria-label={"Target details for " + gene}
      >
        <div className="tdp-header">
          <div>
            <div className="tdp-kicker"><At en="Target details" /></div>
            <h3>{gene}</h3>
          </div>
          <button type="button" className="tdp-close" aria-label="Close details panel" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="tdp-body">
          <div>
            <p className="tdp-lede">
              <a
                href={"/targets/" + gene + ".html"}
                data-discover="true"
                onClick={(event) => {
                  event.preventDefault();
                  onOpenProfile(gene);
                }}
              >
                Open {gene} profile →
              </a>
            </p>
            <details className="tdp-section" open>
              <summary><At en="Selected 2×2 scoring" /></summary>
              <div className="tdp-section-content">
                <AxisCard gene={gene} axisValue={yAxis} axis="Y axis" />
                <AxisCard gene={gene} axisValue={xAxis} axis="X axis" />
              </div>
            </details>
            <SectionStack gene={gene} profile={false} />
            <MjffTargetLinks gene={gene} />
          </div>
        </div>
      </aside>
    </>
  );
}

function ProfileMeta({ gene }: { gene: string }) {
  const evidence = evidenceFor(gene);
  if (!evidence) return null;
  const items: { label: string; value: ReactNode }[] = [
    { label: "Pathway", value: evidence.pathway || "—" },
    { label: "Target class", value: evidence.drugClass || "—" },
    { label: "Disease modifying", value: evidence.diseaseModifying || "—" },
    { label: "Symptomatic", value: evidence.symptomatic || "—" },
  ];
  if (evidence.top21) items.push({ label: "Cohort", value: "Top 21" });
  else if (evidence.top59) items.push({ label: "Cohort", value: "Top 59" });
  return (
    <dl className="tp-meta">
      {items.map((item) => (
        <div className="tp-meta-item" key={item.label}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
      <div className="tp-meta-item">
        <dt><At en="Direction" /></dt>
        <dd>{evidence.direction || "—"}</dd>
      </div>
    </dl>
  );
}

export function MjffTargetProfile({ gene, onBack }: { gene: string; onBack: () => void }) {
  const evidence = evidenceFor(gene);
  if (!evidence) return null;
  const weightScore = evidence.values["Score"]?.raw ?? "";
  const rank = evidence.values["Rank"]?.raw ?? "";
  return (
    <div className="target-profile" data-target-profile={gene}>
      <div className="tp-topbar">
        <button type="button" className="tp-back" onClick={onBack}>
          ← Back to dashboard
        </button>
        <span className="tp-kicker"><At en="Target profile" /></span>
      </div>
      <header className="tp-hero">
        <div className="tp-hero-head">
          <h2>{gene}</h2>
          <div className="tp-scoreline">
            <span>
              Weight Score <strong>{weightScore || "—"}</strong>
            </span>
            <span>
              Expert Rank <strong>{rank || "—"}</strong>
            </span>
          </div>
        </div>
        <p className="tp-protein">{evidence.protein || "Protein annotation not collected."}</p>
        {evidence.synonyms ? <p className="tp-synonyms">Synonyms: {evidence.synonyms.replaceAll("|", ", ")}</p> : null}
        <ProfileMeta gene={gene} />
      </header>
      <div className="tp-body">
        <SectionStack gene={gene} profile />
        <MjffTargetLinks gene={gene} />
      </div>
    </div>
  );
}
