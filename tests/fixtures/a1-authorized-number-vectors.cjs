// Real Node JSON.stringify oracle; random nonfinite values are rejected and
// replaced, so exactly 512 finite random values plus ten named edges remain.
const fs=require('node:fs');
const required=[['0.1',0.1],['1e-7',1e-7],['1e-6',1e-6],['1e20',1e20],['1e21',1e21],['negative-zero',-0],['min',Number.MIN_VALUE],['max',Number.MAX_VALUE],['large-integer',1000000000000000128],['rounding',333333333.33333329]];
function vector(name,n){const b=Buffer.alloc(8);b.writeDoubleBE(n);return {name,hex:b.toString('hex'),expected:JSON.stringify(n)};}
const vectors=required.map(([name,n])=>vector(name,n));
let state=0x12345678, rejectedNonfinite=0, accepted=0;
function next(){state=(Math.imul(state,1664525)+1013904223)>>>0;return state;}
while(accepted<512){const b=Buffer.alloc(8);b.writeUInt32BE(next(),0);b.writeUInt32BE(next(),4);const n=b.readDoubleBE();if(!Number.isFinite(n)){rejectedNonfinite++;continue;}vectors.push(vector('random-'+accepted++,n));}
fs.writeFileSync('authorized-number-vectors.json',JSON.stringify({generator:'node-json-stringify',expectedCount:522,randomFiniteCount:512,rejectedNonfinite,required:required.map(([name])=>name),vectors}));
