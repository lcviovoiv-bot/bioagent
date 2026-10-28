import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
const require=createRequire('C:/Users/LC/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/package.json');
const {chromium}=require('playwright-core');
const account=JSON.parse(readFileSync(process.argv[2],'utf8'));
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try {
const context=await browser.newContext();
await context.addCookies([{name:'zs_session',value:account.tokens['admin-a'],url:'http://127.0.0.1:44031',httpOnly:true,sameSite:'Lax'}]);
const page=await context.newPage();
page.on('pageerror',error=>console.log('pageerror',error.message));
page.on('requestfailed',req=>console.log('failed',new URL(req.url()).pathname,req.failure()?.errorText));
page.on('response',res=>console.log('response',res.status(),new URL(res.url()).pathname));
await page.goto('http://127.0.0.1:44031/workbench/settings/team',{waitUntil:'domcontentloaded'});
await page.getByRole('region',{name:'组织成员管理'}).waitFor({timeout:30000});
console.log('owner region ready');
} finally {await browser.close();}
