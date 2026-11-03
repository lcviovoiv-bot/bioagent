const fs=require("fs"); const path="D:/Bioserver/_ui_capture/pages";
const report=JSON.parse(fs.readFileSync(path+"/_recapture_4_report.json","utf8"));
const HELP="\u5e2e\u52a9", DOCS="\u6587\u6863", SC="\u5feb\u6377\u952e", LAY="\u5e03\u5c40";
for (const slug of ["ui__help","ui__transfer","ui__layout","ui__model_picker"]) {
  const html=fs.readFileSync(path+"/"+slug+".html","utf8");
  const st=fs.statSync(path+"/"+slug+".html");
  const png=fs.statSync(path+"/"+slug+".png").size;
  const checks={
    docs: html.includes(DOCS),
    shortcuts: html.includes(SC),
    chat: html.includes("\u5728\u7ebf\u804a\u5929") || html.includes("Slack"),
    layoutCfg: html.includes("\u5e03\u5c40\u914d\u7f6e"),
    max: html.includes("Max"),
    custom: html.includes("Custom"),
    modelsZh: html.includes("\u6a21\u578b"),
    transferCount: (html.split("Transfer").length-1),
  };
  console.log(JSON.stringify({slug, htmlLen:html.length, png, mtime:st.mtime.toISOString(), checks}, null, 2));
}
console.log("REPORT", JSON.stringify(report, null, 2));
const idx=JSON.parse(fs.readFileSync(path+"/index.json","utf8"));
for (const s of ["ui__help","ui__transfer","ui__layout","ui__model_picker"]) {
  const p=(idx.pages||[]).find(x=>x.slug===s);
  console.log("INDEX", s, p && {nodes:p.nodeCount, empty:p.empty, markerHits:p.markerHits, capturedAt:p.capturedAt});
}