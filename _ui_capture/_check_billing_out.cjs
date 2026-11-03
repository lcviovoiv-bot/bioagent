const fs = require("fs");
const path = "D:/Bioserver/_ui_capture/pages";
const slugs = ["settings__billing","ui__billing_coupon","ui__upgrade_pro_monthly","ui__upgrade_pro_yearly","ui__billing_details_portal","ui__pricing","ui__upgrade_dialog"];
for (const s of slugs) {
  const html = fs.readFileSync(path + "/" + s + ".html", "utf8");
  // crude text extract
  const text = html.replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim();
  const nodes = (html.match(/<[^/!][^>]*>/g) || []).length;
  console.log("\n##", s, "approxTags="+nodes, "htmlLen="+html.length);
  console.log(text.slice(0, 450));
}
// redact secrets in html/index
function redact(p) {
  if (!fs.existsSync(p)) return 0;
  let t = fs.readFileSync(p, "utf8");
  const n = (t.match(/secret=live_[A-Za-z0-9]+/g) || []).length;
  if (n) {
    t = t.replace(/secret=live_[A-Za-z0-9]+/g, "secret=REDACTED");
    fs.writeFileSync(p, t);
  }
  return n;
}
let total = 0;
for (const f of fs.readdirSync(path)) {
  if (!/\.(html|json)$/.test(f)) continue;
  total += redact(path + "/" + f);
}
console.log("\nREDACTED_SECRET_OCCURRENCES", total);
