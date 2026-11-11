import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";

/**
 * Deployed build identity, for the settings footer.
 *
 * The release version and `.next/BUILD_ID` only existed in the source tree, so
 * nobody could tell which build the running site was serving. Read them from the
 * deployed directory (the deploy script writes VERSION next to .next) and never
 * cache the answer.
 */
async function readText(path: string): Promise<string> {
  try {
    return (await readFile(path, "utf8")).trim();
  } catch {
    return "";
  }
}

export async function GET() {
  const root = process.cwd();
  const [version, buildId] = await Promise.all([
    readText(join(root, "VERSION")),
    readText(join(root, ".next", "BUILD_ID")),
  ]);
  return NextResponse.json(
    { version: version || "unknown", buildId: buildId || "unknown", node: process.version },
    { headers: { "Cache-Control": "no-store" } },
  );
}
