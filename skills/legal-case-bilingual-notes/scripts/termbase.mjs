#!/usr/bin/env node
/**
 * legal-translation / termbase.mjs
 *
 * 三个子命令：
 *   extract  从原文抽候选术语，并与本地词库比对
 *   lookup   查一个词：UNTERM + 本地词库 + 人大英文法律库语境
 *   check    按术语表校验译文的术语一致性、禁用译法、情态与逻辑标记
 *
 * 只依赖 Node 内置模块。Node >= 20。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../../..');
const DEFAULT_GLOSSARY = path.join(ROOT, 'data', 'glossary.zhang-falian.json');
const DEFAULT_HK_TERMS = path.join(ROOT, 'data', 'legal-terms.hk-doj.jsonl');
const DEFAULT_HK_CE_TERMS = path.join(ROOT, 'data', 'legal-terms.hk-doj.ce.jsonl');
const DEFAULT_UNTERM_TERMS = path.join(ROOT, 'data', 'legal-terms.unterm.jsonl');
const DEFAULT_ZH_LAWS = path.join(ROOT, 'data', 'npc-laws-zh.jsonl');
const DEFAULT_ALIGNED = path.join(ROOT, 'data', 'aligned', 'all.jsonl');
const DEFAULT_CORPUS = path.join(ROOT, 'sources', 'npc-laws-en');
const UNTERM_ENDPOINT = 'https://conferences.unite.un.org/untermapi/api/Term/search';

const STOPWORDS = new Set(
  `a an the and or but if then than that this these those of to in on at by for with from as is are was were be been being
   shall may must should will would can could do does did not no nor so such any all each other another same
   he she it they them their its his her we our you your i me my who whom whose which what when where why how
   herein hereof hereunder hereto therein thereof thereto whereby wherein hereinafter aforesaid
   party parties section sections article articles clause clauses agreement agreements provision provisions
   provided provide providing pursuant accordance accordance respect thereof within without upon under over
   before after during between among per via etc including include includes`
    .split(/\s+/)
    .filter(Boolean),
);

const BOILERPLATE_TERMS = new Set(
  `article articles section sections clause clauses paragraph paragraphs chapter chapters
   agreement agreements party parties provision provisions law laws regulation regulations rule rules term terms`
    .split(/\s+/)
    .filter(Boolean),
);
const ZH_STOPWORDS = new Set(
  `尽管 虽然 但是 如果 若 则 并且 或者 以及 对于 关于 根据 依据 按照 遵守 发出 前提
   情况 任何 全部 相关 有关 应当 可以 不得 必须 予以 进行 本条 本款 本项 其中 由于
   除外 因此 所以 除非 否则 同时`
    .split(/\s+/)
    .filter(Boolean),
);

const MODAL_ZH_RE = /不得|必须|应当|须|应|可以|可|宜/g;
const STRUCTURE_MARKERS = [
  { label: 'provided that', en: /\bprovided\s+(?:further\s+)?that\b/gi, zh: /但|除外|条件是/g },
  { label: 'notwithstanding', en: /\bnotwithstanding\b/gi, zh: /尽管|不受.{0,12}限制/g },
  { label: 'subject to', en: /\bsubject\s+to\b/gi, zh: /以.{0,20}为条件|受.{0,20}约束|在.{0,20}前提下|遵守/g },
  { label: 'save as / save for', en: /\bsave\s+(?:as|for)\b/gi, zh: /除.{0,20}外/g },
  { label: 'without prejudice to', en: /\bwithout\s+prejudice\s+to\b/gi, zh: /不影响/g },
  { label: 'unless', en: /\bunless\b/gi, zh: /除非/g },
  { label: 'to the extent that', en: /\bto\s+the\s+extent\s+that\b/gi, zh: /在.{0,20}范围内|如果/g },
];

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        out[key] = next;
        i += 1;
      } else {
        out[key] = true;
      }
    } else {
      out._.push(arg);
    }
  }
  return out;
}

function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeTerm(value) {
  return String(value || '')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function normalizeZhSense(value) {
  return String(value || '')
    .replace(/\s*[※☛][\s\S]*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function countOccurrences(text, term) {
  const needle = String(term || '').trim();
  if (!needle) return 0;
  if (/[\u3400-\u9fff]/.test(needle)) {
    let count = 0;
    let index = 0;
    while ((index = text.indexOf(needle, index)) !== -1) {
      count += 1;
      index += needle.length;
    }
    return count;
  }
  const pattern = escapeRegExp(needle).replace(/\s+/g, '\\s+');
  const re = new RegExp(`(?<![A-Za-z])${pattern}(?![A-Za-z])`, 'gi');
  return (text.match(re) || []).length;
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (inQuotes) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else if (char !== '\r') {
      field += char;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((item) => item.some((cell) => String(cell).trim() !== ''));
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function toCsv(rows) {
  return '\uFEFF' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function loadGlossary(file) {
  if (!fs.existsSync(file)) {
    console.error(`[warn] 本地词库不存在：${file}`);
    return [];
  }
  const raw = JSON.parse(readText(file));
  const list = Array.isArray(raw) ? raw : Array.isArray(raw.entries) ? raw.entries : [];
  return list
    .map((item) => ({
      term: String(item.term || '').trim(),
      zh: String(item.definitionZh || '').trim(),
      en: String(item.definitionEn || '').trim(),
    }))
    .filter((item) => item.term);
}

function loadHkTerms(file) {
  const target = file || DEFAULT_HK_TERMS;
  if (!fs.existsSync(target)) return [];
  const lines = fs.readFileSync(target, 'utf8').split('\n');
  const entries = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const item = JSON.parse(line);
      if (item.en && ((item.zh && item.zh.length) || (item.zhTrad && item.zhTrad.length))) {
        entries.push(item);
      }
    } catch {
      // 跳过损坏行，不因一行坏数据中断整个词库
    }
  }
  return entries;
}

function buildHkIndex(entries) {
  const byEn = new Map();
  const byZh = new Map();
  for (const entry of entries) {
    const key = normalizeTerm(entry.en);
    const list = byEn.get(key) || [];
    list.push(entry);
    byEn.set(key, list);
    for (const rawSense of entry.zh || []) {
      const zhKey = normalizeZhSense(rawSense);
      if (!zhKey) continue;
      const zhList = byZh.get(zhKey) || [];
      if (!zhList.includes(entry)) zhList.push(entry);
      byZh.set(zhKey, zhList);
    }
  }
  return { byEn, byZh };
}

function loadHkCeTerms(file) {
  const target = file || DEFAULT_HK_CE_TERMS;
  if (!fs.existsSync(target)) return [];
  const entries = [];
  for (const line of fs.readFileSync(target, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const item = JSON.parse(line);
      if (item.zh && Array.isArray(item.en) && item.en.length > 0) entries.push(item);
    } catch {
      // 跳过损坏行
    }
  }
  return entries;
}

function buildHkCeIndex(entries) {
  const byZh = new Map();
  for (const entry of entries) {
    const key = normalizeZhSense(entry.zh);
    if (!key) continue;
    const list = byZh.get(key) || [];
    list.push(entry);
    byZh.set(key, list);
  }
  return { byZh };
}

function loadUntermTerms(file) {
  const target = file || DEFAULT_UNTERM_TERMS;
  if (!fs.existsSync(target)) return [];
  const entries = [];
  for (const line of fs.readFileSync(target, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const item = JSON.parse(line);
      if ((item.en && item.en.length) || (item.zh && item.zh.length)) entries.push(item);
    } catch {
      // 跳过损坏行
    }
  }
  return entries;
}

function loadZhLaws(file) {
  const target = file || DEFAULT_ZH_LAWS;
  if (!fs.existsSync(target)) return [];
  const records = [];
  for (const line of fs.readFileSync(target, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const item = JSON.parse(line);
      if (item.text) records.push(item);
    } catch {
      // 跳过损坏行
    }
  }
  return records;
}

function loadAligned(file) {
  const target = file || DEFAULT_ALIGNED;
  if (!fs.existsSync(target)) return [];
  const pairs = [];
  for (const line of fs.readFileSync(target, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const item = JSON.parse(line);
      if (item.zh && item.en) pairs.push(item);
    } catch {
      // 跳过损坏行
    }
  }
  return pairs;
}

function pickSenses(entry, limit) {
  return [...(entry.zh || [])]
    .filter(Boolean)
    .sort((a, b) => a.length - b.length)
    .slice(0, limit);
}

function formatHkEntry(entry, limit = 8) {
  const senses = pickSenses(entry, limit).join('；');
  const more = (entry.zh || []).length > limit ? ` …共 ${entry.zh.length} 个义项` : '';
  return `- ${entry.en} → ${senses}${more}\n  来源：${entry.source}`;
}
function tokenizeEnglish(text) {
  return (text.toLowerCase().replace(/[‘’]/g, "'").match(/[a-z][a-z'’\-]*/g) || [])
    .map((word) => word.replace(/^['-]+|['-]+$/g, ''))
    .filter((word) => word.length > 1);
}

function isStopword(word) {
  return STOPWORDS.has(word);
}

function extractCandidates(text, glossary, top, hkIndex, hkCeIndex) {
  const words = tokenizeEnglish(text);
  if (words.length < 20) {
    return extractChineseCandidates(text, glossary, top, hkIndex, hkCeIndex);
  }

  const counts = new Map();
  const maxN = 4;
  for (let n = 1; n <= maxN; n += 1) {
    for (let i = 0; i + n <= words.length; i += 1) {
      const gram = words.slice(i, i + n);
      if (isStopword(gram[0]) || isStopword(gram[n - 1])) continue;
      if (n === 1 && (gram[0].length < 4 || isStopword(gram[0]) || BOILERPLATE_TERMS.has(gram[0]))) continue;
      const key = gram.join(' ');
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }

  const candidates = new Map();
  for (const [term, count] of counts) {
    const n = term.split(' ').length;
    if (n === 1 && count < 5) continue;
    if (n > 1 && count < 2) continue;
    candidates.set(term, {
      term,
      count,
      score: count * (1 + n * 0.8),
      zh: '',
      en: '',
      note: '仅频率候选',
    });
  }

  const glossaryHits = new Map();
  for (const entry of glossary) {
    if (!/^[A-Za-z][A-Za-z\s'’\-.()/&]*$/.test(entry.term)) continue;
    if (entry.term.length < 3) continue;
    const count = countOccurrences(text, entry.term);
    if (count === 0) continue;
    const key = normalizeTerm(entry.term);
    if (BOILERPLATE_TERMS.has(key)) continue;
    const hit = glossaryHits.get(key) || { term: entry.term, count: 0, zh: [], en: '' };
    hit.count = Math.max(hit.count, count);
    if (entry.zh && !hit.zh.includes(entry.zh)) hit.zh.push(entry.zh);
    if (!hit.en && entry.en) hit.en = entry.en;
    glossaryHits.set(key, hit);
  }

  for (const [key, hit] of glossaryHits) {
    const existing = candidates.get(key);
    const senses = hit.zh.slice(0, 3);
    candidates.set(key, {
      term: hit.term,
      count: hit.count,
      score: hit.count * 6,
      zh: senses.join(' / '),
      en: hit.en,
      note: senses.length > 1 ? '词库多义，按语境择一' : existing ? '词库释义 + 频率候选，需按语境定译法' : '词库释义，需按语境定译法',
    });
  }

  if (hkIndex && hkIndex.byEn.size > 0) {
    for (const [key, candidate] of candidates) {
      const hits = hkIndex.byEn.get(key);
      if (!hits || hits.length === 0) continue;
      const senses = [];
      for (const entry of hits.slice(0, 2)) {
        for (const sense of pickSenses(entry, 2)) {
          if (!senses.includes(sense)) senses.push(sense);
        }
      }
      if (senses.length === 0) continue;
      const hkText = senses.join('；');
      const hadLocal = Boolean(candidate.zh);
      candidate.zh = hadLocal ? `${hkText} / ${candidate.zh}` : hkText;
      candidate.en = candidate.en || hits[0].defEn || '';
      candidate.note = hadLocal ? 'HK DOJ 官方词库 + 本地词库' : 'HK DOJ 官方词库命中';
      candidate.score = Math.max(candidate.score, candidate.count * 8);
    }
  }

  return [...candidates.values()].sort((a, b) => b.score - a.score).slice(0, top);
}

function extractChineseCandidates(text, glossary, top, hkIndex, hkCeIndex) {
  const results = new Map();
  const hasHk = Boolean(hkIndex && hkIndex.byZh.size > 0);
  const hasHkCe = Boolean(hkCeIndex && hkCeIndex.byZh.size > 0);

  if (hasHk || hasHkCe) {
    const counts = new Map();
    let cleaned = text;
    for (const word of ZH_STOPWORDS) {
      cleaned = cleaned.split(word).join(' ');
    }
    for (const match of cleaned.matchAll(/[\u3400-\u9fff]{2,10}/g)) {
      const sequence = match[0];
      for (let n = 2; n <= Math.min(6, sequence.length); n += 1) {
        for (let i = 0; i + n <= sequence.length; i += 1) {
          const gram = sequence.slice(i, i + n);
          if (/^[的了和与及或在其该本条款项]/.test(gram)) continue;
          if (/[的了和与及或]$/.test(gram)) continue;
          if (ZH_STOPWORDS.has(gram)) continue;
          counts.set(gram, (counts.get(gram) || 0) + 1);
        }
      }
    }

    if (hasHkCe) {
      for (const [gram, count] of counts) {
        const hits = hkCeIndex.byZh.get(gram);
        if (!hits || hits.length === 0) continue;
        const enList = [];
        for (const hit of hits) {
          for (const en of hit.en || []) {
            if (!enList.includes(en)) enList.push(en);
          }
        }
        if (enList.length === 0) continue;
        results.set(gram, {
          term: gram,
          count,
          score: count * 10 + gram.length,
          zh: gram,
          en: enList.slice(0, 12).join('; '),
          note: 'HK DOJ 汉英词库直接对应',
        });
      }
    }

    if (hasHk) {
      for (const [gram, count] of counts) {
        if (results.has(gram)) continue;
        const hits = hkIndex.byZh.get(gram);
        const hasHit = Boolean(hits && hits.length > 0);
        if (count < 2 && gram.length < 4 && !hasHit) continue;
        if (!hasHit) continue;
        const enList = [...new Set(hits.map((entry) => entry.en))].slice(0, 12);
        results.set(gram, {
          term: gram,
          count,
          score: count * 8 + gram.length,
          zh: gram,
          en: enList.join('; '),
          note: enList.length > 1 ? 'HK DOJ 英汉反向命中，多义需按语境择一' : 'HK DOJ 英汉反向命中（中文→英文）',
        });
      }
    }
  }

  for (const entry of glossary) {
    const segments = entry.zh.split(/[；;，,、/]/).map((item) => item.trim());
    for (const segment of segments) {
      if (segment.length < 2 || segment.length > 10) continue;
      const count = countOccurrences(text, segment);
      if (count === 0) continue;
      const existing = results.get(segment);
      if (existing) continue;
      results.set(segment, {
        term: segment,
        count,
        score: count * 5,
        zh: entry.zh,
        en: entry.term,
        note: '本地词库释义反查（兜底）',
      });
    }
  }
  return [...results.values()].sort((a, b) => b.score - a.score).slice(0, top);
}

function writeExtract(args) {
  const source = args.text ? String(args.text) : args.source ? readText(args.source) : '';
  if (!source) {
    throw new Error('extract 需要 --source <原文文件> 或 --text "短文本"');
  }
  const glossary = loadGlossary(args.glossary || DEFAULT_GLOSSARY);
  const hkEntries = args['no-hk'] ? [] : loadHkTerms(args.hk);
  const hkIndex = buildHkIndex(hkEntries);
  const hkCeEntries = args['no-hk'] ? [] : loadHkCeTerms(args['hk-ce']);
  const hkCeIndex = buildHkCeIndex(hkCeEntries);
  const top = Number(args.top || 120);
  const rows = extractCandidates(source, glossary, top, hkIndex, hkCeIndex);
  if (rows.length === 0) {
    throw new Error('没有抽出候选术语；请确认原文语言与编码。');
  }
  const csv = toCsv([
    ['source_term', 'frequency', 'glossary_zh', 'glossary_en', 'note'],
    ...rows.map((row) => [row.term, row.count, row.zh, row.en, row.note]),
  ]);
  if (args.out) {
    fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
    fs.writeFileSync(path.resolve(args.out), csv, 'utf8');
    console.log(`已写出 ${rows.length} 条候选：${path.resolve(args.out)}`);
  } else {
    process.stdout.write(csv);
  }
  console.log('\n前 15 条：');
  for (const row of rows.slice(0, 15)) {
    const hint = row.zh ? `  → 词库：${row.zh.slice(0, 40)}` : '';
    console.log(`- ${row.term}（${row.count}）${hint}`);
  }
  console.log('\n下一步：筛选核心术语，补 target_term / 禁用译法 / 来源，存为术语表 CSV。');
}

async function fetchUnterm(term, limit) {
  const url = `${UNTERM_ENDPOINT}?query=${encodeURIComponent(term)}&page=1&pageSize=${limit}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'legal-translation-skill/1.0' },
    body: JSON.stringify({ searchLanguages: ['en', 'zh'], languages: ['en', 'zh'] }),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return response.json();
}

async function lookup(args) {
  const term = String(args.term || '').trim();
  if (!term) {
    throw new Error('lookup 需要 --term "术语"');
  }
  const limit = Number(args.limit || 5);
  console.log(`# 查词：${term}\n`);

  const isChinese = /[\u3400-\u9fff]/.test(term);
  console.log(
    isChinese
      ? '## 香港律政司《法律词汇合并版》· 汉英（本地 T1，普通法/香港用法）'
      : '## 香港律政司《法律词汇合并版》· 英汉（本地 T1，普通法/香港用法）',
  );
  const hkEntries = args['no-hk'] ? [] : loadHkTerms(args.hk);
  const hkCeEntries = args['no-hk'] ? [] : loadHkCeTerms(args['hk-ce']);
  if (hkEntries.length === 0 && hkCeEntries.length === 0) {
    console.log('（本地词库未找到：先运行一次 fetch-hk-doj.mjs，或加 --no-hk 跳过）');
  } else if (isChinese) {
    const matches = [];
    for (const entry of hkCeEntries) {
      const sense = normalizeZhSense(entry.zh);
      if (!sense.includes(term)) continue;
      const score = sense === term ? 0 : sense.startsWith(term) ? 1 : 2;
      matches.push({ entry, sense, score });
    }
    matches.sort((a, b) => a.score - b.score || a.sense.length - b.sense.length);
    if (matches.length > 0) {
      const seen = new Set();
      let shown = 0;
      for (const match of matches) {
        const unique = `${match.entry.zh}\u0000${match.entry.source}`;
        if (seen.has(unique)) continue;
        seen.add(unique);
        console.log(`- ${match.sense} → ${(match.entry.en || []).slice(0, 8).join('；')}`);
        console.log(`  来源：${match.entry.source}`);
        shown += 1;
        if (shown >= limit) break;
      }
      console.log('注：香港中文常用「弥偿」「代价」等，与内地用法不同；不要直接照搬。');
    } else {
      const reverse = [];
      for (const entry of hkEntries) {
        for (const raw of entry.zh || []) {
          const sense = normalizeZhSense(raw);
          if (!sense.includes(term)) continue;
          reverse.push({ entry, sense });
        }
      }
      if (reverse.length === 0) {
        console.log('（无命中）');
      } else {
        for (const item of reverse.slice(0, limit)) {
          console.log(`- ${item.entry.en} → ${item.sense}（英汉反向）`);
          console.log(`  来源：${item.entry.source}`);
        }
        console.log('注：汉英词库无直接命中，以上为英汉词库反向结果；请按语境复核。');
      }
    }
  } else {
    const key = normalizeTerm(term);
    let hits = hkEntries.filter((entry) => normalizeTerm(entry.en) === key);
    if (hits.length === 0) {
      hits = hkEntries.filter((entry) => normalizeTerm(entry.en).startsWith(key));
    }
    if (hits.length === 0 && key.includes(' ')) {
      hits = hkEntries.filter((entry) => normalizeTerm(entry.en).includes(key));
    }
    if (hits.length === 0) {
      console.log('（无命中）');
    } else {
      for (const entry of hits.slice(0, limit)) {
        console.log(formatHkEntry(entry, 8));
      }
      console.log('注：香港中文常用「弥偿」「代价」等，与内地用法不同；不要直接照搬。');
    }
  }

  if (isChinese) {
    console.log('\n## 中国法律中文原本（本地 T1，375 部）');
    const zhLaws = args['no-zh-laws'] ? [] : loadZhLaws(args['zh-laws']);
    if (zhLaws.length === 0) {
      console.log('（本地语料未找到：先运行一次 import-npc-zh.mjs）');
    } else {
      const hits = zhLaws
        .map((record) => ({
          record,
          count: (record.text.match(new RegExp(escapeRegExp(term), 'g')) || []).length,
        }))
        .filter((item) => item.count > 0)
        .sort((a, b) => b.count - a.count)
        .slice(0, 5);
      if (hits.length === 0) {
        console.log('（字面未命中；同义表达可能未出现该词）');
      } else {
        for (const item of hits) {
          const index = item.record.text.indexOf(term);
          const snippet = item.record.text
            .slice(Math.max(0, index - 50), index + term.length + 90)
            .replace(/\s+/g, ' ')
            .trim();
          console.log(`- ${item.record.title}（${item.count} 次）`);
          console.log(`  …${snippet}…`);
        }
        console.log('注：按字面检索；同义表达可能未命中（如「情势变更」在民法典中写作「基础条件发生重大变化」）。');
      }
    }
  }

  if (isChinese) {
    console.log('\n## 中英对照条文（本地，8 部核心法）');
    const aligned = args['no-aligned'] ? [] : loadAligned(args.aligned);
    if (aligned.length === 0) {
      console.log('（未找到：先运行一次 align-npc-zh-en.mjs）');
    } else {
      const hits = aligned.filter((pair) => pair.zh.includes(term)).slice(0, 3);
      if (hits.length === 0) {
        console.log('（无命中）');
      } else {
        for (const pair of hits) {
          const index = pair.zh.indexOf(term);
          const zhSnippet = pair.zh
            .slice(Math.max(0, index - 40), index + term.length + 70)
            .replace(/\s+/g, ' ')
            .trim();
          const enSnippet = pair.en.slice(0, 260).replace(/\s+/g, ' ').trim();
          console.log(`- ${pair.law} 第 ${pair.article} 条`);
          console.log(`  中：…${zhSnippet}…`);
          console.log(`  英：${enSnippet}${pair.en.length > 260 ? '…' : ''}`);
        }
        console.log('注：按条号自动对齐；引用前核对条号与译本版本。');
      }
    }
  }

  console.log('\n## 本地美国法词库（释义，不是锁定译法）');
  const glossary = loadGlossary(args.glossary || DEFAULT_GLOSSARY);
  const needle = normalizeTerm(term);
  const exact = glossary.filter((entry) => normalizeTerm(entry.term) === needle || entry.zh === term);
  const prefix = glossary.filter(
    (entry) => normalizeTerm(entry.term).startsWith(needle) || entry.zh.includes(term),
  );
  const local = (exact.length > 0 ? exact : prefix).slice(0, 10);
  if (local.length === 0) {
    console.log('（无命中）');
  } else {
    for (const entry of local) {
      console.log(`- ${entry.term}：${entry.zh}`);
      if (entry.en) console.log(`  英释：${entry.en.slice(0, 180)}`);
    }
  }

  console.log('\n## UNTERM 本地缓存（T1，国际法；看 subjects 判断领域）');
  const untermEntries = loadUntermTerms(args.unterm);
  if (untermEntries.length === 0) {
    console.log('（本地缓存未找到：运行一次 fetch-unterm.mjs，或忽略本段）');
  } else {
    const lower = term.toLowerCase();
    const hits = untermEntries
      .filter(
        (entry) =>
          String(entry.query || '').toLowerCase().includes(lower) ||
          (entry.en || []).some((item) => item.toLowerCase().includes(lower)) ||
          (entry.zh || []).some((item) => item.includes(term)),
      )
      .slice(0, limit);
    if (hits.length === 0) {
      console.log('（无命中）');
    } else {
      for (const hit of hits) {
        console.log(`- EN: ${(hit.en || []).join('; ') || '（无）'}`);
        console.log(`  ZH: ${(hit.zh || []).join('; ') || '（无）'}`);
        console.log(`  域: ${(hit.subjects || []).join(' / ') || '（未标）'} ｜ recordID: ${hit.recordID}`);
      }
    }
  }

  console.log('\n## UNTERM 实时（联网可选；需要补充时去掉 --offline）');
  if (args.offline) {
    console.log('（已跳过：--offline）');
  } else {
    try {
      const data = await fetchUnterm(term, limit);
      if (!data.results || data.results.length === 0) {
        console.log('（无命中）');
      } else {
        for (const record of data.results) {
          const en = (record.english?.terms || []).map((item) => item.term).join('; ');
          const zh = (record.chinese?.terms || []).map((item) => item.term).join('; ');
          const subjects = (record.subjects || []).join(' / ');
          console.log(`- EN: ${en || '（无英文）'}`);
          console.log(`  ZH: ${zh || '（无中文）'}`);
          console.log(`  域: ${subjects || '（未标）'} ｜ recordID: ${record.recordID}`);
        }
      }
    } catch (error) {
      console.log(`（UNTERM 不可用：${error.message}；来源请标「离线未核」）`);
    }
  }

  console.log('\n## 人大英文法律库（T3；英文语境，只作用法参照）');
  if (args['no-corpus']) {
    console.log('（已跳过：--no-corpus）');
  } else if (/[\u3400-\u9fff]/.test(term)) {
    console.log('（中文词不查英文语料；请用 flk.npc.gov.cn 查中文原本）');
  } else {
    const corpus = path.resolve(args.corpus || DEFAULT_CORPUS);
    if (!fs.existsSync(corpus)) {
      console.log(`（语料库不存在：${corpus}）`);
    } else {
      const files = fs.readdirSync(corpus, { recursive: true })
        .map((item) => String(item))
        .filter((item) => item.endsWith('.md') && !item.includes('_meta'));
      const hits = [];
      for (const relative of files) {
        if (hits.length >= 5) break;
        const full = path.join(corpus, relative);
        const text = readText(full);
        const lower = text.toLowerCase();
        const index = lower.indexOf(term.toLowerCase());
        if (index === -1) continue;
        const line = text.slice(index - 80, index + 120).replace(/\s+/g, ' ').trim();
        hits.push(`- ${relative}\n  …${line}…`);
      }
      console.log(hits.length ? hits.join('\n') : '（无命中）');
    }
  }

  console.log('\n提示：引用前确认域匹配；词典义与语境功能译法分开记录；查不到就标「待核」。');
}

function splitRenderings(locked, variants) {
  const values = [locked, variants]
    .flatMap((item) => String(item || '').split(/[|；;]/))
    .map((item) => String(item || '').replace(/[（(].*?[）)]/g, '').trim())
    .filter(Boolean);
  return [...new Set(values)];
}

function check(args) {
  const sourceFile = args.source;
  const targetFile = args.target;
  const termbaseFile = args.termbase;
  if (!sourceFile || !targetFile || !termbaseFile) {
    throw new Error('check 需要 --source <原文> --target <译文> --termbase <术语表.csv>');
  }
  const source = readText(sourceFile);
  const target = readText(targetFile);
  const rows = parseCsv(readText(termbaseFile));
  if (rows.length < 2) {
    throw new Error('术语表为空或缺少表头。');
  }
  const header = rows[0].map((cell) => String(cell).trim());
  const index = (name) => header.indexOf(name);
  for (const required of ['source_term', 'target_term']) {
    if (index(required) === -1) {
      throw new Error(`术语表缺少列：${required}`);
    }
  }
  const get = (row, name) => (index(name) === -1 ? '' : String(row[index(name)] || '').trim());

  const errors = [];
  const warnings = [];
  const infos = [];
  const table = [];

  for (const row of rows.slice(1)) {
    const status = get(row, 'status');
    if (status === '示例' || status === 'example') continue;
    const sourceTerm = get(row, 'source_term');
    if (!sourceTerm) continue;
    const locked = get(row, 'target_term');
    const sourceCount = countOccurrences(source, sourceTerm);
    if (sourceCount === 0) {
      infos.push(`源文未出现：${sourceTerm}（可能是变体或未使用）`);
      continue;
    }
    if (!locked) {
      errors.push(`术语未锁定译法：${sourceTerm}`);
      continue;
    }
    const renderings = splitRenderings(locked, get(row, 'context_variants'));
    const used = renderings
      .map((rendering) => ({ rendering, count: countOccurrences(target, rendering) }))
      .filter((item) => item.count > 0);
    const total = used.reduce((sum, item) => sum + item.count, 0);
    if (total === 0) {
      errors.push(`术语未按锁定译法出现：${sourceTerm} → ${locked}`);
    } else if (used.length > 1) {
      warnings.push(`同一术语出现多种译法：${sourceTerm} → ${used.map((item) => `${item.rendering}(${item.count})`).join('，')}`);
    }

    const forbidden = String(get(row, 'forbidden_renderings') || '')
      .split(/[|；;]/)
      .map((item) => item.trim())
      .filter(Boolean);
    for (const bad of forbidden) {
      const count = countOccurrences(target, bad);
      if (count > 0) {
        errors.push(`出现禁用译法：${sourceTerm} → ${bad}（${count} 次）`);
      }
    }

    table.push({
      sourceTerm,
      sourceCount,
      locked,
      usage: used.map((item) => `${item.rendering}(${item.count})`).join('，') || '0',
      status,
    });
  }

  const countModal = (text, word) => {
    const pattern = escapeRegExp(word).replace(/\s+/g, '\\s+');
    return (text.match(new RegExp(`(?<![A-Za-z])${pattern}(?![A-Za-z])`, 'gi')) || []).length;
  };
  const sourceModals = {
    'shall（含否定）': countModal(source, 'shall'),
    'shall not': countModal(source, 'shall not'),
    'may（含否定）': countModal(source, 'may'),
    'may not': countModal(source, 'may not'),
    'must（含否定）': countModal(source, 'must'),
    'must not': countModal(source, 'must not'),
    should: countModal(source, 'should'),
  };
  const zhModals = {};
  for (const match of target.match(MODAL_ZH_RE) || []) {
    zhModals[match] = (zhModals[match] || 0) + 1;
  }
  const zhObligation = (zhModals['应'] || 0) + (zhModals['应当'] || 0) + (zhModals['须'] || 0) + (zhModals['必须'] || 0);
  const zhPermission = (zhModals['可'] || 0) + (zhModals['可以'] || 0);
  const enObligation = sourceModals['shall（含否定）'] + sourceModals['must（含否定）'];
  if (enObligation > 0 && zhObligation === 0) {
    warnings.push('原文有义务性情态（shall/must），译文未见「应/应当/须/必须」，请确认是否改用「有义务/负责」等表达。');
  }
  if (sourceModals['may（含否定）'] > 0 && zhPermission === 0) {
    warnings.push('原文有 may，译文未见「可/可以」，请确认许可语气是否丢失。');
  }
  if (enObligation > 0 && zhObligation > enObligation * 2 + 3) {
    warnings.push(`译文义务性情态（${zhObligation}）明显多于原文（${enObligation}），注意是否过度义务化。中文计数为近似值。`);
  }

  const structure = [];
  for (const marker of STRUCTURE_MARKERS) {
    const sourceCount = (source.match(marker.en) || []).length;
    if (sourceCount === 0) continue;
    const targetCount = (target.match(marker.zh) || []).length;
    structure.push({ label: marker.label, sourceCount, targetCount });
    if (targetCount === 0) {
      warnings.push(`原文有 ${marker.label}（${sourceCount} 次），译文未见对应逻辑标记，请确认条件/例外/优先分支未丢失。`);
    }
  }

  console.log('# 术语与一致性检查\n');
  console.log(`- 原文：${path.resolve(sourceFile)}`);
  console.log(`- 译文：${path.resolve(targetFile)}`);
  console.log(`- 术语表：${path.resolve(termbaseFile)}\n`);

  console.log('## 术语');
  if (table.length === 0) {
    console.log('（术语表中没有在原文出现的锁定词条）');
  } else {
    console.log('| 源术语 | 源文次数 | 锁定译法 | 译文用法 | 状态 |');
    console.log('| :--- | ---: | :--- | :--- | :--- |');
    for (const item of table) {
      console.log(`| ${item.sourceTerm} | ${item.sourceCount} | ${item.locked} | ${item.usage} | ${item.status || 'locked'} |`);
    }
  }

  console.log('\n## 情态动词（中文计数为近似值）');
  console.log('| 原文 | 次数 |');
  console.log('| :--- | ---: |');
  for (const [key, value] of Object.entries(sourceModals)) {
    console.log(`| ${key} | ${value} |`);
  }
  console.log('\n译文情态：' + (Object.entries(zhModals).map(([key, value]) => `${key}(${value})`).join('，') || '（无）'));

  if (structure.length > 0) {
    console.log('\n## 逻辑标记');
    console.log('| 原文标记 | 原文次数 | 译文对应标记次数 |');
    console.log('| :--- | ---: | ---: |');
    for (const item of structure) {
      console.log(`| ${item.label} | ${item.sourceCount} | ${item.targetCount} |`);
    }
  }

  console.log('\n## 结论');
  if (errors.length === 0 && warnings.length === 0) {
    console.log('未发现术语或结构问题。仍需人工复核假朋友、情态强度与通俗化边界。');
  }
  for (const error of errors) console.log(`- 错误：${error}`);
  for (const warning of warnings) console.log(`- 提示：${warning}`);
  for (const info of infos) console.log(`- 信息：${info}`);

  if (errors.length > 0) {
    process.exitCode = 1;
  }
}

function help() {
  console.log(`用法：
  node fetch-hk-doj.mjs [--version ec|ce]              抓取香港律政司英汉/汉英词库（无需 API key）
  node fetch-unterm.mjs                                抓取 UNTERM 常用国际法术语到本地缓存（无需 API key）
  node import-npc-zh.mjs --source <docx 目录>           把中国法律中文原本 .docx 抽成本地语料
  node align-npc-zh-en.mjs                             把中文原本与人大英文译本按条号对齐
  node termbase.mjs extract --source <原文> [--out terms.csv] [--glossary <词库.json>] [--hk <词库.jsonl>] [--hk-ce <词库.jsonl>] [--no-hk] [--top 120]
  node termbase.mjs extract --text "短文本" [--out terms.csv]
  node termbase.mjs lookup --term "indemnify" [--offline] [--no-corpus] [--no-hk] [--no-zh-laws] [--no-aligned] [--unterm <词库.jsonl>] [--limit 5]
  node termbase.mjs check --source <原文> --target <译文> --termbase <术语表.csv>

说明：
  - extract 对英文原文抽 1–4 词候选，并匹配本地英汉香港词库与美国法词库；
    对中文原文用汉英香港词库直接反查，再用英汉词库兜底。
  - lookup 默认先查本地香港英汉/汉英词库、中国法律中文原本、中英对照条文、美国法词库、
    UNTERM 本地缓存、人大英文法律库；UNTERM 实时查询为联网可选，加 --offline 跳过。
  - check 校验锁定术语、禁用译法、情态强度与逻辑标记，错误时退出码为 1。
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const command = args._[0];
  if (!command || command === 'help' || args.help) {
    help();
    return;
  }
  if (command === 'extract') {
    writeExtract(args);
    return;
  }
  if (command === 'lookup') {
    await lookup(args);
    return;
  }
  if (command === 'check') {
    check(args);
    return;
  }
  throw new Error(`未知子命令：${command}`);
}

main().catch((error) => {
  console.error(`[error] ${error.message}`);
  process.exitCode = 1;
});
