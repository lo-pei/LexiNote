#!/usr/bin/env node
/**
 * 抓取 UNTERM 的常用国际法术语，落到本地缓存（官方、免费、无需 API key）。
 *
 * 输出：
 *   data/legal-terms.unterm.jsonl
 *   data/legal-terms.unterm.meta.json
 *
 * 用法：
 *   node .trae/skills/legal-translation/scripts/fetch-unterm.mjs
 *
 * 说明：UNTERM 覆盖国际公法、条约、联合国文件；商事合同术语覆盖弱。
 * 每条保留 subjects 与 recordID，使用时先看领域是否匹配。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../../..');
const OUT_FILE = path.join(ROOT, 'data', 'legal-terms.unterm.jsonl');
const META_FILE = path.join(ROOT, 'data', 'legal-terms.unterm.meta.json');
const ENDPOINT = 'https://conferences.unite.un.org/untermapi/api/Term/search';
const DELAY_MS = 250;

const QUERIES = [
  'treaty', 'convention', 'protocol', 'ratification', 'accession', 'reservation',
  'entry into force', 'state party', 'contracting state', 'state responsibility',
  'sovereignty', 'sovereign immunity', 'diplomatic immunity', 'consular immunity',
  'human rights', 'refugee', 'asylum', 'stateless person', 'sanctions', 'embargo',
  'use of force', 'self-defence', 'collective security', 'peacekeeping', 'ceasefire',
  'aggression', 'genocide', 'war crime', 'crime against humanity', 'extradition',
  'mutual legal assistance', 'territorial sea', 'exclusive economic zone',
  'continental shelf', 'high seas', 'innocent passage', 'nationality', 'statelessness',
  'succession of states', 'recognition of states', 'pacta sunt servanda', 'jus cogens',
  'customary international law', 'general principles of law', 'good faith',
  'proportionality', 'necessity', 'reparation', 'restitution', 'compensation',
  'satisfaction', 'dispute settlement', 'arbitration', 'adjudication', 'mediation',
  'conciliation', 'negotiation', 'countermeasures', 'neutrality', 'occupation',
  'annexation', 'self-determination', 'trusteeship', 'protectorate', 'uti possidetis',
  'terra nullius', 'freedom of the seas', 'flag state', 'port state', 'coastal state',
  'landlocked state', 'archipelagic state', 'transit passage', 'disarmament',
  'non-proliferation', 'safeguards', 'verification', 'compliance', 'material breach',
  'suspension', 'termination', 'invalidity', 'void', 'voidable',
  'fundamental change of circumstances', 'force majeure', 'state of necessity',
  'distress', 'consent', 'attribution', 'ultra vires', 'due diligence', 'complicity',
  'diplomatic protection', 'exhaustion of local remedies', 'international court',
  'International Court of Justice', 'International Criminal Court', 'tribunal',
  'World Trade Organization', 'most-favoured-nation', 'national treatment', 'tariff',
  'quota', 'subsidy', 'dumping', 'safeguard', 'regional trade agreement',
  'customs union', 'free trade area', 'intellectual property', 'TRIPS', 'investment',
  'expropriation', 'nationalization', 'fair and equitable treatment',
  'investor-state arbitration', 'ICSID', 'New York Convention',
  'recognition and enforcement', 'arbitral award', 'public policy', 'act of state',
  'comity', 'conflict of laws', 'choice of law', 'renvoi', 'mandatory rule',
  'ordre public',
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function search(term) {
  const url = `${ENDPOINT}?query=${encodeURIComponent(term)}&page=1&pageSize=5`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'legal-translation-skill/1.0',
    },
    body: JSON.stringify({ searchLanguages: ['en', 'zh'], languages: ['en', 'zh'] }),
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function main() {
  const records = new Map();
  const misses = [];

  for (let i = 0; i < QUERIES.length; i += 1) {
    const term = QUERIES[i];
    let data;
    try {
      data = await search(term);
    } catch (error) {
      await sleep(800);
      try {
        data = await search(term);
      } catch (secondError) {
        misses.push({ query: term, reason: secondError.message });
        continue;
      }
    }

    const results = data.results || [];
    if (results.length === 0) {
      misses.push({ query: term, reason: '无命中' });
    }
    for (const record of results) {
      const en = (record.english?.terms || []).map((item) => item.term).filter(Boolean);
      const zh = (record.chinese?.terms || []).map((item) => item.term).filter(Boolean);
      if (en.length === 0 && zh.length === 0) continue;
      const key = record.recordID || `${term}\u0000${en.join('|')}`;
      if (!records.has(key)) {
        records.set(key, {
          query: term,
          en,
          zh,
          subjects: record.subjects || [],
          recordID: record.recordID || '',
        });
      }
    }

    if ((i + 1) % 10 === 0 || i === QUERIES.length - 1) {
      console.log(`已查 ${i + 1} / ${QUERIES.length}，词条 ${records.size}`);
    }
    await sleep(DELAY_MS);
  }

  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(
    OUT_FILE,
    [...records.values()].map((item) => JSON.stringify(item)).join('\n') + '\n',
    'utf8',
  );
  fs.writeFileSync(
    META_FILE,
    JSON.stringify(
      {
        source: 'UN Terminology Database (UNTERM)',
        url: 'https://unterm.un.org/',
        fetchedAt: new Date().toISOString().slice(0, 10),
        queries: QUERIES.length,
        entries: records.size,
        misses,
        fields: {
          query: '检索词',
          en: '英文术语（可多个）',
          zh: '中文术语（可多个）',
          subjects: 'UNTERM 主题领域，用于判断域是否匹配',
          recordID: 'UNTERM 记录号',
        },
        note: 'UNTERM 在国际公法、条约、联合国文件上覆盖强；商事合同术语弱，域不匹配时不得引用。',
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  console.log(`完成：${records.size} 条，未命中 ${misses.length} 个检索词`);
  console.log(`- ${OUT_FILE}`);
  console.log(`- ${META_FILE}`);
}

main().catch((error) => {
  console.error(`[error] ${error.message}`);
  process.exitCode = 1;
});
