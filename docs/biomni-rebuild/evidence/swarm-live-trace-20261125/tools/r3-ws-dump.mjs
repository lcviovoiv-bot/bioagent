import fs from "node:fs";
const R = "E:/tmp/biomni-swarm-20261125";
const j = JSON.parse(fs.readFileSync(R + "/workspace/r3.json", "utf8"));
console.log("root:", j.root_session_id);
console.log("folders:", JSON.stringify(j.folders, null, 1));
console.log("files:", j.files.length);
for (const f of j.files) {
  const sz = String(f.size).padStart(7);
  const t = f.mtime || f.last_modified || "";
  console.log(sz, t, f.path || f.name);
}
console.log("\n--- keys of file[0]:", Object.keys(j.files[0]).join(","));
console.log(JSON.stringify(j.files[0], null, 1));
