const fs=require("fs");
const path="D:/Bioserver/_ui_capture/pages";
const HELP="\u5e2e\u52a9", DOCS="\u6587\u6863", SC="\u5feb\u6377\u952e", LAY="\u5e03\u5c40", MOD="\u6a21\u578b";
for (const slug of ["ui__help","ui__transfer","ui__layout","ui__model_picker"]) {
  const html=fs.readFileSync(path+"/"+slug+".html","utf8");
  const png=fs.statSync(path+"/"+slug+".png").size;
  const roles=(html.match(/role="(dialog|menu|listbox|combobox|alertdialog)"/g)||[]);
  const dataState=(html.match(/data-state="open"/g)||[]).length;
  const checks={
    help_docs:(html.split(DOCS).length-1),
    help_shortcuts:(html.split(SC).length-1),
    help_help:(html.split(HELP).length-1),
    transfer:(html.split("Transfer").length-1),
    layout:(html.split(LAY).length-1),
    standard:(html.split("Standard").length-1),
    hasClaude:/Claude/.test(html),
    hasGPT:/GPT/.test(html),
    hasGemini:/Gemini/.test(html),
    hasSonnet:/Sonnet/.test(html),
    hasOpus:/Opus/.test(html),
    hasModelZh:html.includes(MOD),
    hasDocs:html.includes(DOCS),
    hasShortcuts:html.includes(SC),
    hasLayout:html.includes(LAY),
    hasSplit:/Split|Columns|Sidebar|dual|pane/i.test(html),
    hasExport:/Export|Import|export|import/.test(html),
  };
  let openBits=[];
  const re=/<(?:div|section)[^>]*(?:role="dialog"|data-state="open"|data-radix-popper-content-wrapper)[^>]*>([\s\S]{0,600})/gi;
  let m,i=0; while((m=re.exec(html)) && i<4){ openBits.push(m[0].replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim().slice(0,180)); i++; }
  console.log(JSON.stringify({slug, htmlLen:html.length, png, roles, dataStateOpen:dataState, checks, openBits}, null, 2));
}