/**
 * Import processed Chinese chemical inventory JSON under data/chem-lists/ into ChemInventoryEntry.
 *
 * Usage: npx tsx scripts/import-chem-lists.ts
 * Or:    npm run db:import-chem-lists
 *
 * Re-build JSON from raw mirrors (optional): python3 scripts/build-chem-lists.py
 */
import { readFileSync, existsSync, readdirSync } from "fs";
import { join } from "path";
import { PrismaClient } from "@prisma/client";
import { normalizeCas } from "../src/lib/catalog-search";

const prisma = new PrismaClient();
const DATA_DIR = join(process.cwd(), "data", "chem-lists");

type RawEntry = {
  listCode: string;
  nameZh: string;
  nameAliases?: string[];
  casRaw?: string;
  casNormalized?: string;
  casAll?: string[];
  category?: string;
  hazardClass?: string;
  controlLevel?: string;
  source?: string;
  version?: string;
  remark?: string;
  extra?: Record<string, unknown>;
  seq?: string | number;
};

const FILES: { file: string; listCode: string }[] = [
  { file: "whp.json", listCode: "WHP" },
  { file: "yzd.json", listCode: "YZD" },
  { file: "yzb.json", listCode: "YZB" },
  { file: "judu.json", listCode: "JUDU" },
  { file: "teguan.json", listCode: "TEGUAN" },
  { file: "iecsc-subset.json", listCode: "IECSC" },
];

function loadJson(path: string): RawEntry[] {
  const data = JSON.parse(readFileSync(path, "utf-8"));
  return Array.isArray(data) ? data : [];
}

async function importList(listCode: string, entries: RawEntry[]) {
  await prisma.chemInventoryEntry.deleteMany({ where: { listCode } });
  const rows: {
    listCode: string;
    casNormalized: string;
    casRaw: string;
    nameZh: string;
    nameAliases: string;
    category: string;
    hazardClass: string;
    controlLevel: string;
    source: string;
    version: string;
    remark: string;
    extraJson: string;
  }[] = [];

  for (const e of entries) {
    const cases =
      (e.casAll && e.casAll.length ? e.casAll : null) ||
      (e.casNormalized ? [e.casNormalized] : []) ||
      [];
    const normalizedCases = [...new Set(cases.map((c) => normalizeCas(c)).filter(Boolean))];
    const aliases = Array.isArray(e.nameAliases) ? e.nameAliases : [];
    const base = {
      listCode,
      casRaw: String(e.casRaw || ""),
      nameZh: String(e.nameZh || "").trim() || "(未命名)",
      nameAliases: JSON.stringify(aliases),
      category: String(e.category || ""),
      hazardClass: String(e.hazardClass || ""),
      controlLevel: String(e.controlLevel || ""),
      source: String(e.source || ""),
      version: String(e.version || ""),
      remark: String(e.remark || ""),
      extraJson: JSON.stringify(e.extra || {}),
    };
    if (normalizedCases.length === 0) {
      rows.push({ ...base, casNormalized: "" });
    } else {
      for (const cas of normalizedCases) {
        rows.push({ ...base, casNormalized: cas });
      }
    }
  }

  const BATCH = 400;
  for (let i = 0; i < rows.length; i += BATCH) {
    await prisma.chemInventoryEntry.createMany({ data: rows.slice(i, i + BATCH) });
  }
  return rows.length;
}

async function main() {
  if (!existsSync(DATA_DIR)) {
    throw new Error(`Missing ${DATA_DIR}`);
  }
  console.log("Importing chem lists from", DATA_DIR);
  console.log(
    "files:",
    readdirSync(DATA_DIR)
      .filter((f) => f.endsWith(".json"))
      .join(", "),
  );

  const counts: Record<string, number> = {};
  for (const { file, listCode } of FILES) {
    const path = join(DATA_DIR, file);
    if (!existsSync(path)) {
      console.warn("skip missing", file);
      continue;
    }
    const entries = loadJson(path);
    const n = await importList(listCode, entries.map((e) => ({ ...e, listCode })));
    counts[listCode] = n;
    console.log(`${listCode} (${file}): ${n}`);
  }

  const total = await prisma.chemInventoryEntry.count();
  console.log("total ChemInventoryEntry:", total);
  console.log(JSON.stringify(counts, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
