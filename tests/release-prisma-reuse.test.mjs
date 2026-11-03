import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cachedPrismaSchemaIdentity as identity} from '../deploy/tencent-cloud/release-provenance.mjs';
const original = 'model Order {\n id String @id\n note String @default("a b")\n @@index([id])\n @@unique([note])\n}';
test('installed schema compatibility accepts formatting and index order only within a block',()=>{
 assert.equal(identity(original),identity('model Order {\n @@unique([note])\n id  String @id // formatter\n @@index([id])\n note String @default("a b")\n}'));
});
test('different quoted defaults, types, and model ownership reject reuse',()=>{
 for(const other of [original.replace('"a b"','"ab"'),original.replace('note String','note Int'),original.replace('Order','Other')])assert.notEqual(identity(original),identity(other));
 assert.notEqual(identity('model A {\n x String\n}\nmodel B {\n y Int\n}'),identity('model A {\n y Int\n}\nmodel B {\n x String\n}'));
});
test('truncated or unsupported schemas fail closed',()=>{
 for(const value of ['',original.slice(0,-1),'unexpected'])assert.throws(()=>identity(value),/release_cached_prisma_schema_invalid/);
});

test('lexical token boundaries distinguish field and enum identities',()=>{
 const enums='enum AB {\n one\n}\nenum B {\n one\n}\n';
 assert.notEqual(identity(enums+'model T {\n x AB\n}'),identity(enums+'model T {\n xA B\n}'));
});
