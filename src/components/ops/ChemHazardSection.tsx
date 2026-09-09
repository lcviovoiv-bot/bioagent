"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";

type Stats = {
  total: number;
  byCode: Record<string, number>;
  labels: Record<string, string>;
  iecscCoverageComplete: boolean;
  disclaimer: string;
};

type Entry = {
  id: string;
  listCode: string;
  casNormalized: string;
  nameZh: string;
  nameAliases: string[];
  category: string;
  hazardClass: string;
  controlLevel: string;
  version: string;
};

type Lookup = {
  cas: string;
  tags: string[];
  riskLabel: string;
  possiblyNewChemical: boolean;
  matches: { listCode: string; label: string; nameZh: string; controlLevel: string }[];
  disclaimer: string;
};

const LIST_ORDER = ["JUDU", "TEGUAN", "YZD", "YZB", "WHP", "IECSC"];

export function ChemHazardSection() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [listCode, setListCode] = useState("");
  const [q, setQ] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [total, setTotal] = useState(0);
  const [casQ, setCasQ] = useState("67-64-1");
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [loading, setLoading] = useState(false);

  const loadStats = useCallback(async () => {
    const res = await fetch("/api/chem-hazard?stats=1");
    if (res.ok) setStats(await res.json());
  }, []);

  const loadBrowse = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ browse: "1", limit: "30" });
      if (listCode) params.set("listCode", listCode);
      if (q.trim()) params.set("q", q.trim());
      const res = await fetch(`/api/chem-hazard?${params}`);
      if (res.ok) {
        const data = await res.json();
        setEntries(data.entries || []);
        setTotal(data.total || 0);
      }
    } finally {
      setLoading(false);
    }
  }, [listCode, q]);

  useEffect(() => {
    void loadStats();
    void loadBrowse();
  }, [loadStats, loadBrowse]);

  async function onLookup() {
    const params = new URLSearchParams();
    const v = casQ.trim();
    if (/\d-\d/.test(v)) params.set("cas", v);
    else params.set("name", v);
    const res = await fetch(`/api/chem-hazard?${params}`);
    if (res.ok) setLookup(await res.json());
  }

  return (
    <div>
      <SectionHeader
        title="危化目录"
        description="国家公开目录导入：危化 / 易制毒 / 易制爆 / 剧毒 / 特别管控 / IECSC 子集。按 CAS 或中文名匹配，用于商品危险程度标签。仅供运营辅助，非法律意见。"
      />

      <div className="space-y-6">
        <SettingsGroup title="目录规模">
          {stats ? (
            <>
              <SettingsRow
                title="条目合计"
                description={stats.disclaimer}
                control={<span className="text-sm font-medium text-neutral-700">{stats.total}</span>}
              />
              {LIST_ORDER.map((code) => (
                <SettingsRow
                  key={code}
                  title={stats.labels[code] || code}
                  description={`${code}${code === "IECSC" && !stats.iecscCoverageComplete ? " · 子集未标全量" : ""}`}
                  control={
                    <span className="text-sm text-neutral-700">{stats.byCode[code] ?? 0}</span>
                  }
                />
              ))}
            </>
          ) : (
            <SettingsRow title="加载中…" description="读取 ChemInventoryEntry 统计。" />
          )}
        </SettingsGroup>

        <SettingsGroup title="CAS / 品名判定">
          <SettingsRow
            title="查询"
            description="例如 67-64-1（丙酮）或 氰化钾。"
            control={
              <Button size="sm" variant="secondary" className="h-8 rounded-[7px] px-3" onClick={onLookup}>
                判定
              </Button>
            }
          >
            <Input
              className="max-w-md rounded-[7px] bg-white"
              value={casQ}
              onChange={(e) => setCasQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void onLookup();
              }}
              placeholder="CAS 或中文名"
            />
          </SettingsRow>
          {lookup && (
            <SettingsRow
              title={lookup.riskLabel}
              description={
                [
                  lookup.cas ? `CAS ${lookup.cas}` : null,
                  lookup.tags.join(" · ") || "无标签",
                  lookup.possiblyNewChemical ? "可能新化学物质" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")
              }
              control={
                <span className="max-w-xs text-right text-[12px] text-neutral-500">
                  {lookup.matches
                    .slice(0, 4)
                    .map((m) => m.label + (m.controlLevel ? `(${m.controlLevel})` : ""))
                    .join("、") || "—"}
                </span>
              }
            />
          )}
        </SettingsGroup>

        <SettingsGroup title="浏览">
          <SettingsRow
            title="筛选"
            description={`共 ${total} 条${loading ? "（加载中）" : ""}`}
            control={
              <Button size="sm" variant="secondary" className="h-8 rounded-[7px] px-3" onClick={() => void loadBrowse()}>
                检索
              </Button>
            }
          >
            <div className="flex max-w-md flex-wrap gap-2">
              <select
                className="h-9 rounded-[7px] border border-neutral-200 bg-white px-2 text-sm"
                value={listCode}
                onChange={(e) => setListCode(e.target.value)}
              >
                <option value="">全部目录</option>
                {LIST_ORDER.map((c) => (
                  <option key={c} value={c}>
                    {stats?.labels[c] || c}
                  </option>
                ))}
              </select>
              <Input
                className="min-w-[10rem] flex-1 rounded-[7px] bg-white"
                placeholder="品名 / CAS"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void loadBrowse();
                }}
              />
            </div>
          </SettingsRow>
          {entries.length === 0 ? (
            <SettingsRow title="无命中" description="先执行 npm run db:import-chem-lists，或换关键词。" />
          ) : (
            entries.map((e) => (
              <SettingsRow
                key={e.id}
                title={e.nameZh}
                description={`${e.listCode} · ${e.casNormalized || "无CAS"} · ${e.category || e.controlLevel || e.hazardClass || e.version}`}
              />
            ))
          )}
        </SettingsGroup>
      </div>
    </div>
  );
}
