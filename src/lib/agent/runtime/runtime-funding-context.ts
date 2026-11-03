import type { FundingFixtureOptions } from "./runtime-funding-origin";

/** Server-owned binding. No production resolver/epoch authority exists yet. */
type Identity = Readonly<{runId:string;userId:string;projectId:string}>;
type FixtureContext = {epochId:string;options:FundingFixtureOptions};
type FixtureResolver = (identity:Identity)=>Promise<FixtureContext>;
let fixtureResolver:FixtureResolver|undefined;
function fixtureGate():boolean {return process.env.NODE_ENV==="test" && process.env.BIOGENIUS_TEST_MODE==="1" && process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE==="1";}
/** Test harness only; no HTTP input can install or select this resolver. */
export function setFundingFixtureResolverForTests(resolver:FixtureResolver|undefined):void {
 if(!fixtureGate()) throw Error("funding_epoch_unverified");
 fixtureResolver=resolver;
}
export async function resolveFundingContext(identity:Identity):Promise<FixtureContext> {
 // Always recheck mode; changing env after a test install cannot enable production.
 if(!fixtureGate() || !fixtureResolver) throw Error("funding_epoch_unverified");
 const result=await fixtureResolver(Object.freeze({...identity}));
 if(!result || typeof result.epochId!=="string" || !result.epochId || typeof result.options?.testOnlyVerifier!=="function") throw Error("funding_epoch_unverified");
 return result;
}
