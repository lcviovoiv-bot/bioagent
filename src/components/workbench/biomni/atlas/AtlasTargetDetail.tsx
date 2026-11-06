"use client";

import { APP_PROFILE, APP_SUMMARY, summaryFor } from "./target-detail";
import { RARE_VARIANTS } from "./atlas-genetics";
import { EXPRESSION_PROFILE } from "./atlas-expression";

const ARROW = "\u2192";
const EXTERNAL = "\u2197";

export function TargetSummaryPanel({
  symbol,
  open,
  onClose,
  onOpenProfile,
}: {
  symbol: string;
  open: boolean;
  onClose: () => void;
  onOpenProfile: () => void;
}) {
  const summary = summaryFor(symbol);
  const overlayClass = "axis-rubric-overlay" + (open ? " open" : "");
  const panelClass = "axis-rubric-panel" + (open ? " open" : "");
  return (
    <>
      <div className={overlayClass} id="axisRubricOverlay" onClick={onClose} />
      <aside
        className={panelClass}
        id="axisRubricPanel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="axisRubricTitle"
        aria-hidden={!open}
      >
        <div className="axis-rubric-header">
          <div>
            <div className="axis-rubric-kicker" id="axisRubricKicker">
              Target summary
            </div>
            <h3 id="axisRubricTitle">
              {summary.symbol} in {summary.disease}
            </h3>
          </div>
          <button
            type="button"
            className="axis-rubric-close"
            id="axisRubricClose"
            aria-label="Close details panel"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        <div className="axis-rubric-body" id="axisRubricBody">
          <button type="button" className="target-summary-profile-link" onClick={onOpenProfile}>
            Open {summary.symbol} profile <span aria-hidden="true">{EXTERNAL}</span>
          </button>
          <p className="target-summary-description">{summary.description}</p>

          {summary.facts.length > 0 ? (
            <section className="target-summary-section" aria-labelledby="targetSummaryExecutive">
              <h4 id="targetSummaryExecutive">Executive Summary</h4>
              <div className="target-summary-card target-summary-fact-card">
                {summary.facts.map((fact) => (
                  <div className="target-summary-fact" key={fact.label}>
                    <div className="target-summary-fact-label">
                      {fact.label} <span aria-hidden="true">{ARROW}</span>
                    </div>
                    <div className="target-summary-fact-title">{fact.title}</div>
                    <p className="target-summary-fact-detail">{fact.detail}</p>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <section className="target-summary-section" aria-labelledby="targetSummaryCohort">
            <h4 id="targetSummaryCohort">How this target entered the cohort</h4>
            <div className="target-summary-card">
              <p className="target-summary-included">Included because:</p>
              <ul className="target-summary-list">
                {summary.admission.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      </aside>
    </>
  );
}

export function TargetProfile({
  symbol,
  onDashboard,
  onScatter,
}: {
  symbol: string;
  onDashboard: () => void;
  onScatter: () => void;
}) {
  if (symbol !== APP_PROFILE.symbol) {
    return (
      <div className="target-profile" data-target={symbol}>
        <TargetProfileTopbar onDashboard={onDashboard} onScatter={onScatter} />
        <div className="target-profile-scroll">
          <header className="target-profile-hero">
            <div className="target-profile-eyebrow">Target profile</div>
            <h1>{symbol}</h1>
            <p className="target-profile-empty">
              The archived capture contains the full profile for APP. Cohort facts for {symbol} are shown in
              the target summary.
            </p>
          </header>
        </div>
      </div>
    );
  }

  const profile = APP_PROFILE;
  return (
    <div className="target-profile" data-target={profile.symbol}>
      <TargetProfileTopbar onDashboard={onDashboard} onScatter={onScatter} />
      <div className="target-profile-scroll">
        <div className="target-profile-sticky">
          <header className="target-profile-hero">
            <div className="target-profile-eyebrow">Target profile</div>
            <h1>
              {profile.symbol} <span>{profile.protein}</span>
            </h1>
            <div className="target-profile-ids">
              GeneCards: <a href="#genecards">{profile.geneCards}</a>
              <span className="sep">|</span> Open Targets:{" "}
              <a href="#open-targets">{profile.openTargets}</a>
              <span className="sep">|</span> Ensembl: <a href="#ensembl">{profile.ensembl}</a>
            </div>
            <div className="target-profile-aliases">
              <strong>Also known as:</strong> {profile.aliases}
            </div>
            <div className="target-profile-admission">
              <strong>Included because:</strong>
              <ul>
                {APP_SUMMARY.admission.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            </div>
          </header>
        </div>

        <nav className="target-profile-nav" aria-label="On this page">
          <div className="target-profile-nav-heading">On this page</div>
          {[
            ["DS", "Executive Summary", "#profile-summary"],
            ["GEN", "Genetics", "#profile-genetics"],
            ["EX", "Baseline Expression", "#profile-baseline"],
            ["RP", "Reactome Pathways", "#profile-reactome"],
            ["CX", "CELLxGENE", "#profile-cellxgene"],
            ["PA", "AD Atlases", "#profile-ad-atlases"],
            ["CL", "Competitive Landscape", "#profile-competitive"],
            ["LR", "Literature", "#profile-literature"],
            ["SF", "Safety Profile", "#profile-safety"],
            ["GO", "Gaps & Opportunities", "#profile-gaps"],
          ].map(([icon, label, href]) => (
            <a className="target-profile-nav-card" href={href} key={label}>
              <span className="target-profile-nav-icon">{icon}</span>
              <span className="target-profile-nav-label">{label}</span>
            </a>
          ))}
        </nav>

        <main className="target-profile-content">
          <section className="target-profile-section" id="profile-summary">
            <div className="target-profile-section-head">
              <h2>Executive Summary</h2>
            </div>
            <div className="target-profile-body">
              <p className="target-profile-context">
                <strong>APP</strong> <span>Alzheimer&apos;s Disease</span> <span>{profile.protein}</span>
              </p>
              <dl className="target-profile-snapshot">
                {APP_SUMMARY.facts.map((fact) => (
                  <div className="target-profile-snapshot-row" key={fact.label}>
                    <dt>{fact.label} {ARROW}</dt>
                    <dd>
                      <strong>{fact.title}</strong>
                      <span>{fact.detail}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>

          <section className="target-profile-section" id="profile-genetics">
            <div className="target-profile-section-head">
              <h2>Genetics</h2>
              <span className="target-profile-source">
                Sources: <a href="#open-targets">Open Targets</a> · <a href="#genebass">Genebass</a> (UK
                Biobank) · <a href="#clingen">ClinGen</a> · published studies.
              </span>
            </div>
            <div className="target-profile-body">
              <div className="target-profile-group-head">
                <h3>Genetic evidence summary</h3>
                <span>Disease-specific component scores</span>
              </div>
              <h4 className="target-profile-disease">{profile.diseaseName}</h4>
              <div className="target-profile-score-grid">
                {profile.genetics.map((item) => (
                  <div className="target-profile-score-card" key={item.label}>
                    <div className="target-profile-score">
                      <div className="target-profile-score-label">{item.label}</div>
                      <div className="target-profile-score-value">{item.value}</div>
                    </div>
                    <div className="target-profile-score-copy">
                      {item.description.map((line) => (
                        <p key={line}>{line}</p>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <p className="target-profile-source-note">
                Source: Open Targets 26.09 · retrieved 2026-09-26
              </p>
              <details className="target-profile-methods">
                <summary>How calculated</summary>
                <ul>
                  <li>
                    <strong>Selection:</strong> Disease and quality filters apply. For GWAS, the gene
                    normally qualifies when it has the highest L2G score at the signal or L2G ≥ 0.5;
                    reviewed locus-specific exceptions may apply. Excluded evidence contributes nothing to
                    these scores.
                  </li>
                  <li>
                    <strong>Calculation:</strong> Sort each component’s eligible evidence scores from highest
                    to lowest, then apply Open Targets’ normalized harmonic sum:{" "}
                    <code>(first + second/4 + third/9 + …) ÷ 1.644924</code> (rounded denominator). GWAS
                    uses L2G as its input score.
                  </li>
                  <li>
                    <strong>Interpretation:</strong> Scores summarize genetic evidence, not disease risk or
                    treatment success. Records can include related analyses; they are not counts of
                    independent replications.
                  </li>
                </ul>
                <p className="target-profile-source-note">
                  Included disease terms: Alzheimer disease type 1; Alzheimer disease; late-onset Alzheimers
                  disease; early-onset autosomal dominant Alzheimer disease.
                </p>
              </details>

              <div className="target-profile-group-head target-profile-gwas-head">
                <h3>GWAS associations</h3>
                <span>Disease-matched Open Targets evidence</span>
              </div>
              <h4 className="target-profile-disease">{profile.diseaseName}</h4>
              <p className="target-profile-note">
                Open Targets 26.09: 15 evidence rows; 12 counted in the Atlas GWAS score. Rows from the same
                publication and lead variant are grouped; they may share participants or describe the same
                study on different disease terms.
              </p>
              <p className="target-profile-showall">
                <strong>Show</strong> All disease-matched associations (15)
              </p>
              <div className="target-profile-table-wrap">
                <table className="target-profile-table">
                  <thead>
                    <tr>
                      <th>Study / analysis</th>
                      <th>Lead variant</th>
                      <th>P value</th>
                      <th>Effect</th>
                      <th>Locus-to-gene</th>
                      <th>Atlas score</th>
                    </tr>
                  </thead>
                  <tbody>
                    {profile.gwasRows.map((row, index) => (
                      <tr key={row.variant + "-" + index}>
                        <td>{row.study}</td>
                        <td>{row.variant}</td>
                        <td>{row.p}</td>
                        <td>{row.effect}</td>
                        <td>{row.locus}</td>
                        <td>{row.score}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="target-profile-group-head">
                <h3>Rare and clinical variants</h3>
                <span>ClinVar and reviewed risk/protective findings</span>
              </div>
              <h4 className="target-profile-disease">Alzheimer's disease</h4>
              <p className="target-profile-note">
                16 variant entries. ClinVar condition assertions and reviewed literature share one entry when
                sequence identity matches. Rare risk and protective variants include disease modifiers;
                frequency varies by population. References may share participants and are not replication counts.
              </p>
              <div className="target-profile-table-wrap">
                <table className="target-profile-table">
                  <thead>
                    <tr>
                      <th>Variant / aliases</th>
                      <th>Disease-specific effect</th>
                      <th>Evidence strength</th>
                      <th>Annotation &amp; study details</th>
                      <th>Papers &amp; databases</th>
                    </tr>
                  </thead>
                  <tbody>
                    {RARE_VARIANTS.map((row, index) => (
                      <tr key={row.variant + "-" + index}>
                        <td>{row.variant}</td>
                        <td>{row.effect}</td>
                        <td>{row.strength}</td>
                        <td>{row.details}</td>
                        <td>{row.papers}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          <section className="target-profile-section" id="profile-baseline">
            <div className="target-profile-section-head">
              <h2>Baseline Tissue Expression</h2>
              <span className="target-profile-source">
                Source: GTEx median TPM (balanced organ panel) via Open Targets baseline expression.
              </span>
            </div>
            <div className="target-profile-body">
              <div className="target-profile-callout">
                <strong>Healthy baseline.</strong> Median expression across normal human organs (GTEx),
                independent of disease state — read alongside the disease-vs-normal single-cell section.
                Higher tissue specificity (Tau near 1) favours a narrower on-target safety footprint.
              </div>
              <div className="target-profile-card-grid">
                <ProfileCard label="Tissue Specificity (Tau)" value={profile.baseline.tau} note={profile.baseline.tauNote} />
                <ProfileCard label="Specificity Class" value={profile.baseline.specificityClass} note="GTEx log2-TPM Tau category" />
                <ProfileCard label="Top Tissue" value={profile.baseline.topTissue} note={profile.baseline.topTissueNote} />
                <ProfileCard label="Organs Expressed" value={profile.baseline.organs} note={profile.baseline.organsNote} />
              </div>
              <h4 className="target-profile-subtitle">Median expression by organ (healthy GTEx)</h4>
              <div className="target-profile-organ-grid">
                {profile.baseline.organRows.map(([organ, value]) => (
                  <div className="target-profile-organ-row" key={organ}>
                    <span>{organ}</span>
                    <span className="target-profile-organ-bar">
                      <i style={{ width: Math.max(2, (Number(value) / 548.2) * 100) + "%" }} />
                    </span>
                    <span className="target-profile-organ-value">{value}</span>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="target-profile-section" id="profile-reactome">
            <div className="target-profile-section-head">
              <h2>Reactome Pathways</h2>
              <span className="target-profile-source">
                Source: Reactome via Open Targets target.pathways.
              </span>
            </div>
            <div className="target-profile-body">
              <div className="target-profile-card-grid">
                <ProfileCard label="Reactome Pathways" value={profile.reactome.pathways} note="curated pathway memberships" />
                <ProfileCard label="Top-Level Areas" value={profile.reactome.areas} note="distinct Reactome areas" />
              </div>
              {profile.reactome.groups.map(([heading, items]) => (
                <div className="target-profile-pathway-group" key={heading}>
                  <h4 className="target-profile-subtitle">{heading}</h4>
                  <ul>
                    {items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>

          <section className="target-profile-section" id="profile-cellxgene">
            <div className="target-profile-section-head">
              <h2>Expression in DLPFC (CZI CELLxGENE scRNAseq)</h2>
              <span className="target-profile-source">Source: CELLxGENE Census</span>
            </div>
            <div className="target-profile-body">
              <div className="target-profile-meta-strip">
                <span><strong>Region:</strong> Dorsolateral Prefrontal Cortex</span>
                <span><strong>Normal:</strong> Normal cells: 21,155 / 10 donors</span>
                <span><strong>AD:</strong> AD cells: 15,852 / 10 donors</span>
                <span><strong>Census:</strong> 2025-11-08</span>
              </div>
              <div className="target-profile-card-grid">
                {profile.dlpfc.map(([label, value, note]) => (
                  <ProfileCard key={label} label={label} value={value} note={note} />
                ))}
              </div>

              <h4 className="target-profile-subtitle">Cell Type Expression Profile</h4>
              <p className="target-profile-note">
                Interpretation: Values are direct percent-expressing summaries from AD and normal brain
                single-cell/nucleus data. Dot size encodes the fraction of cells with non-zero expression;
                color encodes mean expression among expressing cells, scaled within this gene.
              </p>
              <div className="space-y-3">
                {EXPRESSION_PROFILE.map((row) => (
                  <div key={row.condition} className="flex items-start gap-3">
                    <div className="w-16 shrink-0 pt-2 text-xs font-medium">{row.condition}</div>
                    <div className="flex flex-wrap gap-3">
                      {row.cells.map((cell) => (
                        <div key={row.condition + cell.name} className="w-14 text-center" title={cell.name + ": " + cell.pct + " " + cell.mean}>
                          <div className="truncate text-[10px] text-muted-foreground">{cell.name}</div>
                          <div
                            className="mx-auto my-1 rounded-full opacity-80"
                            style={{
                              width: Number((cell.style.match(/width:\s*([\d.]+)px/) || [])[1] ?? 12) + "px",
                              height: Number((cell.style.match(/height:\s*([\d.]+)px/) || [])[1] ?? 12) + "px",
                              background: (cell.style.match(/background:\s*([^;]+)/) || [])[1] ?? "#d9d9d9",
                            }}
                          />
                          <div className="text-[10px] tabular-nums">{cell.pct}</div>
                          <div className="text-[9px] text-muted-foreground">{cell.mean}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="target-profile-section" id="profile-ad-atlases">
            <div className="target-profile-section-head">
              <h2>Published AD Atlas DEG Evidence</h2>
              <span className="target-profile-source">
                Sources: Mathys/Boix/Akay 2024 AD multiregion
              </span>
            </div>
            <div className="target-profile-body">
              <div className="target-profile-card-grid">
                {profile.publishedAtlas.map(([value, label]) => (
                  <ProfileCard key={label} label={label} value={value} />
                ))}
              </div>
              <p className="target-profile-note">
                Rows are counted only when the source col_nm field is 1 or 2, meaning Nebula and MAST are
                significant in the same direction.
              </p>
            </div>
          </section>

          <section className="target-profile-section" id="profile-competitive">
            <div className="target-profile-section-head">
              <h2>Competitive Landscape</h2>
              <span className="target-profile-source">
                Sources: Open Targets (ChEMBL); ClinicalTrials.gov
              </span>
            </div>
            <div className="target-profile-body">
              <p className="target-profile-note">
                Clinical-stage programs &amp; trials for Alzheimer&apos;s Disease include CRENEZUMAB and
                GANTENERUMAB. Registered trial sponsors include Genentech, Inc., Hoffmann-La Roche and Chugai
                Pharmaceutical. Asset ownership is not inferred from trial sponsorship.
              </p>
            </div>
          </section>

          <section className="target-profile-section" id="profile-literature">
            <div className="target-profile-section-head">
              <h2>Literature</h2>
              <span className="target-profile-source">
                Sources: broad literature search; full-text review where available
              </span>
            </div>
            <div className="target-profile-body">
              <p className="target-profile-note">
                73 study entries · 3 search matches withheld (target not confirmed) · 71 study entries
                assessed against primary sources (2 full-text assessments, 69 abstract assessments) · as of
                2026-09-26
              </p>
            </div>
          </section>

          <section className="target-profile-section" id="profile-safety">
            <div className="target-profile-section-head">
              <h2>Safety Profile</h2>
              <span className="target-profile-source">Source: Open Targets Platform</span>
            </div>
            <div className="target-profile-body">
              <div className="target-profile-card-grid">
                {profile.safety.map(([label, value]) => (
                  <ProfileCard key={label} label={label} value={value} />
                ))}
              </div>
            </div>
          </section>

          <section className="target-profile-section" id="profile-gaps">
            <div className="target-profile-section-head">
              <h2>Gaps &amp; Opportunities</h2>
            </div>
            <div className="target-profile-body">
              <h4 className="target-profile-subtitle">Key Gaps</h4>
              <ul className="target-profile-list">
                {profile.gaps.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <h4 className="target-profile-subtitle">Opportunities</h4>
              <ul className="target-profile-list">
                {profile.opportunities.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          </section>
        </main>
        <button
          type="button"
          className="target-profile-top"
          onClick={() => document.getElementById("profile-summary")?.scrollIntoView({ behavior: "smooth" })}
        >
          ▲ Top
        </button>
      </div>
    </div>
  );
}

function TargetProfileTopbar({
  onDashboard,
  onScatter,
}: {
  onDashboard: () => void;
  onScatter: () => void;
}) {
  return (
    <div className="target-profile-topbar">
      <a className="target-profile-brand" href="#profile-summary">
        Target Atlas
      </a>
      <nav className="target-profile-actions" aria-label="Target Atlas views">
        <button type="button" onClick={onDashboard}>
          Dashboard
        </button>
        <button type="button" onClick={onScatter}>
          2×2 View
        </button>
      </nav>
    </div>
  );
}

function ProfileCard({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="target-profile-card">
      <div className="target-profile-card-label">{label}</div>
      <div className="target-profile-card-value">{value}</div>
      {note ? <div className="target-profile-card-note">{note}</div> : null}
    </div>
  );
}
