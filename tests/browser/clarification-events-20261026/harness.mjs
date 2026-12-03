// Browser component harness: production components, synthetic routing adapter.
// No Next server, DB, auth, model, or worker. Output bundle stays outside repo.
import {createRequire} from 'node:module';
import {resolve, join} from 'node:path';
import {createServer} from 'node:http';
import {readFileSync, mkdirSync, writeFileSync} from 'node:fs';

// 这两个路径过去各写死过一台机器的绝对路径；缺变量当场报错，比静默写到死路径好。
function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

const root=process.cwd(), require=createRequire(join(root,'package.json'));
const {build}=require('esbuild');
const out=requiredEnv("BIOMNI_EVIDENCE_DIR");
mkdirSync(out,{recursive:true});
const nav=`export function usePathname(){return location.pathname}; export function useRouter(){return {push:go,replace:go,refresh:()=>{}}};function go(path){history.pushState({},'',path);window.dispatchEvent(new Event('fixture-navigation'))}`;
await build({stdin:{contents:`import React,{useState,useEffect} from 'react';import{createRoot}from'react-dom/client';import{ChatView}from'./src/components/workbench/biomni/BiomniWorkbench';import{ResearchRunPane}from'./src/components/workbench/ResearchRunPane';import{LocaleProvider}from'./src/lib/i18n';function App(){const[path,setPath]=useState(location.pathname);useEffect(()=>{const f=()=>setPath(location.pathname);addEventListener('fixture-navigation',f);return()=>removeEventListener('fixture-navigation',f)},[]);const go=p=>{history.pushState({},'',p);dispatchEvent(new Event('fixture-navigation'))};return <LocaleProvider><p>ISOLATED COMPONENT HARNESS: synthetic routing and all API responses</p><button onClick={()=>go('/workbench/t/A')}>Fixture task A</button><button onClick={()=>go('/workbench/t/B')}>Fixture task B</button><div style={{height:'90vh',display:'flex',flexDirection:'column'}}>{path.includes('research')?<ResearchRunPane/>:<ChatView conversationId={path.split('/').at(-1)} taskTitle="Fixture"/>}</div></LocaleProvider>};createRoot(document.getElementById('root')).render(<App/>);`,resolveDir:root,loader:'tsx'}, bundle:true,format:'esm',platform:'browser',jsx:'automatic',outfile:join(out,'harness-bundle.js'),plugins:[{name:'next-adapter',setup(b){b.onResolve({filter:/^next\/(navigation|link)$/},a=>({path:a.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path.endsWith('navigation')?nav:`import React from 'react';export default function Link({children,href,...p}){return React.createElement('a',{href,...p},children)}`,loader:'js',resolveDir:root}));}}]});
const server=createServer((req,res)=>{if(req.url==='/harness-bundle.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(join(out,'harness-bundle.js')))}else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><title>Fixture component harness</title><div id="root"></div><script type="module" src="/harness-bundle.js"></script>')}});
server.listen(4399,'127.0.0.1',()=>console.log('Component harness http://127.0.0.1:4399'));
