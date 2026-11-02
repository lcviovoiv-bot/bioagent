/** JSON lexical traversal preserves object keys before JSON.parse can collapse them. */
export function parseAuthorityJson(text:string):unknown {
 let at=0;
 const bad=():never=>{throw Error("authority_json_invalid");};
 const space=()=>{while(at<text.length&&" \t\r\n".includes(text[at]))at++;};
 function string():string {
  if(text[at]!=="\"")return bad();
  const start=at++;
  while(at<text.length){
   const c=text[at++];
   if(c==="\\"){if(at>=text.length)return bad();at++;continue;}
   if(c==="\""){try{return JSON.parse(text.slice(start,at));}catch{return bad();}}
   if(c.charCodeAt(0)<32)return bad();
  }
  return bad();
 }
 function value(depth:number):void {
  if(depth>32)bad();space();
  if(text[at]==="{"){
   at++;space();const keys=new Set<string>();
   if(text[at]==="}"){at++;return;}
   while(at<text.length){
    space();const key=string();if(keys.has(key))bad();keys.add(key);space();
    if(text[at++]!==":")bad();value(depth+1);space();
    if(text[at]==="}"){at++;return;}
    if(text[at++]!==",")bad();
   }
   bad();
  }
  if(text[at]==="["){
   at++;space();if(text[at]==="]"){at++;return;}
   while(at<text.length){value(depth+1);space();if(text[at]==="]"){at++;return;}if(text[at++]!==",")bad();}
   bad();
  }
  if(text[at]==="\""){string();return;}
  for(const literal of ["true","false","null"]){if(text.startsWith(literal,at)){at+=literal.length;return;}}
  const number=/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(text.slice(at));
  if(!number)bad();at+=number![0].length;
 }
 value(0);space();if(at!==text.length)bad();
 return JSON.parse(text);
}
