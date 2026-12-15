import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat, access } from 'node:fs/promises';
import { nameHash, decodeNames } from '../js/data.js';
import { readCache } from '../scripts/fetch-data.mjs';
const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8').then(JSON.parse);
const manifest = await read('data/eligibility/index.json');
const chunks = new Map(), nameGroups = new Map();

test('all published chunks stay <=300KB; all indexed names resolve once and all references are valid', async () => {
  let pairCount = 0;
  for (const [branch, config] of Object.entries(manifest.branches)) {
    pairCount += config.specialties.length;
    const names = new Set();
    for (const [type, parts] of Object.entries(config.nameFiles)) {
      const group = new Set();
      for (const part of parts) {
        const body = await readFile(new URL(`data/${part.path}`, root), 'utf8');
        assert.equal(Buffer.byteLength(body), part.bytes); assert(part.bytes <= 100000);
        const values = decodeNames(JSON.parse(body).names);
        assert.equal(values.length, part.count);
        for (const name of values) { assert(!group.has(name)); group.add(name); names.add(name); }
      }
      nameGroups.set(JSON.stringify([branch, type]), group);
    }
    let indexed = 0;
    for (let n = 0; n < config.bucketCount; n++) {
      const path = `data/eligibility/${branch}/${n}.json`;
      assert((await stat(new URL(path, root))).size <= 300000);
      const chunk = await read(path);
      chunks.set(`${branch}/${n}`, chunk);
      for (const [name, setId] of Object.entries(chunk.details)) {
        assert.equal(nameHash(name) % config.bucketCount, n);
        assert(names.has(name)); assert(chunk.detailSets[setId]?.length); indexed++;
      }
      for (const set of chunk.detailSets) for (const [pair, type] of set) {
        assert(config.specialties[pair]); assert(chunk.detailTypes[type]);
        assert(Array.isArray(chunk.guidelines[chunk.detailTypes[type][3]]));
      }
    }
    assert.equal(indexed, names.size);
    await assert.rejects(access(new URL(`data/eligibility/${branch}.json`, root)));
  }
  const report = await read('data/join-report.json');
  assert.equal(pairCount, report.total.d2Pairs); // 결합 보고서의 D2 특기 쌍 수와 같아야 한다(값은 자료 갱신마다 바뀜).
  assert(pairCount > 0);
  await assert.rejects(access(new URL('data/eligibility.json', root)));
});

let hasCache = true;
try { await access(new URL('data/raw/d2/manifest.json', root)); } catch { hasCache = false; }
test('when local raw cache exists, every D2 row agrees with chunks and no extra name edges appear', { skip: !hasCache }, async () => {
  const expected = new Map(), helpers = new Map();
  for (const [key, chunk] of chunks) helpers.set(key, {
    types: new Map(chunk.detailTypes.map((type, i) => [JSON.stringify(type), i])),
    sets: chunk.detailSets.map(set => new Set(set.map(([pair, type]) => `${pair}:${type}`))),
  });
  const pairs = Object.fromEntries(Object.entries(manifest.branches).map(([branch, config]) => [branch, new Map(config.specialties.map((pair, i) => [JSON.stringify(pair), i]))]));
  let count = 0;
  const meta = await readCache('d2', rows => {
    for (const row of rows) {
      const branch = row.gtcdNm1, name = row.gtcdNm2;
      const key = `${branch}/${nameHash(name) % manifest.branches[branch].bucketCount}`;
      const chunk = chunks.get(key), helper = helpers.get(key);
      const type = helper.types.get(JSON.stringify([row.gubun, row.jjganjeopGbcd ?? '', row.jgmyeonheoDg ?? '', row.gsjichimId ?? '']));
      const pair = pairs[branch].get(JSON.stringify([row.gsteukgiCd, row.gsteukgiNm]));
      const edge = `${pair}:${type}`;
      assert(helper.sets[chunk.details[name]]?.has(edge));
      assert(chunk.guidelines[row.gsjichimId ?? ''].includes(row.gsjichimNm ?? ''));
      assert(nameGroups.get(JSON.stringify([branch, row.gubun])).has(name));
      const nameKey = JSON.stringify([branch, name]);
      if (!expected.has(nameKey)) expected.set(nameKey, new Set());
      expected.get(nameKey).add(edge); count++;
    }
  });
  assert.equal(count, manifest.meta.totalCount); assert.deepEqual(meta, manifest.meta);
  for (const [key, chunk] of chunks) for (const [name, setId] of Object.entries(chunk.details)) {
    const branch = key.split('/')[0];
    assert.equal(expected.get(JSON.stringify([branch, name])).size, chunk.detailSets[setId].length);
  }
});
