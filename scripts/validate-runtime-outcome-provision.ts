/** Offline validation only: no DB writes, key generation, environment defaults or secrets. */
import { readFileSync } from "node:fs";
import { runtimeOutcomeSpkiSha256 } from "../src/lib/agent/runtime/a1-runtime-outcome-registry";
const path=process.argv[2];
if(process.argv.length!==3||!path) throw Error("usage: tsx scripts/validate-runtime-outcome-provision.ts approved-public-key.json");
const bytes=readFileSync(path);
if(bytes.length>4096) throw Error("provision_file_too_large");
const row=JSON.parse(bytes.toString("utf8"));
const fields=["kid","deploymentId","signerId","publicKeyPem","spkiSha256","status","notBeforeMs","notAfterMs"];
if(!row||typeof row!=="object"||Array.isArray(row)||Object.keys(row).length!==fields.length||Object.keys(row).some(k=>!fields.includes(k))) throw Error("provision_fields_invalid");
if([row.kid,row.deploymentId,row.signerId].some(v=>typeof v!=="string"||!/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/.test(v)) || row.status!=="active"
 || !Number.isSafeInteger(row.notBeforeMs)||row.notBeforeMs<0||Object.is(row.notBeforeMs,-0)||!Number.isSafeInteger(row.notAfterMs)||row.notAfterMs<=row.notBeforeMs
 || runtimeOutcomeSpkiSha256(row.publicKeyPem)!==row.spkiSha256) throw Error("provision_invalid");
console.log(JSON.stringify({validated:true,kid:row.kid,spkiSha256:row.spkiSha256,writePerformed:false}));
