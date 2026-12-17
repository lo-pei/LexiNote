#!/usr/bin/env node
/**
 * 抓取香港律政司《法律词汇合并版》英汉词库（官方、免费、无需 API key）。
 *
 * 输出：
 *   data/legal-terms.hk-doj.jsonl   一行一个英文词条，含简体/繁体中文对应与来源词汇表
 *   data/legal-terms.hk-doj.meta.json  抓取时间、来源、条数等溯源信息
 *
 * 用法：
 *   node .trae/skills/legal-translation/scripts/fetch-hk-doj.mjs                 # 英汉（E-C）
 *   node .trae/skills/legal-translation/scripts/fetch-hk-doj.mjs --version ce    # 汉英（C-E）
 *   node .trae/skills/legal-translation/scripts/fetch-hk-doj.mjs --out data/xxx.jsonl
 *
 * 说明：网站用会话绑定的 CSRF token；脚本自动取 token 与 Cookie，分页抓取，
 * 每页 2,000 条，页间等待 400ms，避免给对方服务器造成压力。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../../..');
const BASE = 'https://www.glossary.doj.gov.hk';
const PAGE_SIZE = 2000;
const DELAY_MS = 400;

const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  const arg = process.argv[i];
  if (!arg.startsWith('--')) continue;
  const value = process.argv[i + 1];
  if (value && !value.startsWith('--')) {
    args.set(arg.slice(2), value);
    i += 1;
  } else {
    args.set(arg.slice(2), true);
  }
}

const VERSION = String(args.get('version') || 'ec').toLowerCase();
if (!['ec', 'ce'].includes(VERSION)) {
  throw new Error('--version 只能是 ec（英汉）或 ce（汉英）');
}
const DEFAULT_OUT = path.join(
  ROOT,
  'data',
  VERSION === 'ce' ? 'legal-terms.hk-doj.ce.jsonl' : 'legal-terms.hk-doj.jsonl',
);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getSession() {
  const response = await fetch(`${BASE}/index.php?la=eng`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (legal-translation-skill/1.0)' },
    redirect: 'follow',
    signal: AbortSignal.timeout(30000),
  });
  const cookie = (response.headers.getSetCookie?.() ?? [])
    .map((item) => item.split(';')[0])
    .join('; ');
  const html = await response.text();
  const token = html.match(/name="csrf_token"\s+value="([^"]+)"/)?.[1];
  if (!token) throw new Error('未取到 csrf_token；页面结构可能已变。');
  return { cookie, token };
}

async function fetchPage(session, start, length) {
  const body = new URLSearchParams({
    draw: '1',
    start: String(start),
    length: String(length),
    csrf_token: session.token,
    byDivision: 'N',
    combinedResult: 'Y',
    showCD: 'Y',
    showLPD: 'Y',
    showILD: 'Y',
    showLDD: 'Y',
    showLRC: 'Y',
    showPD: 'Y',
    headword: '',
    expression: '',
    allColumn: '',
    filterChar: '',
    pointTo: '',
    hideHeadword: 'N',
    cumText: '',
    cumTextFilter: 'contains',
    cumMatchCase: 'N',
    cumStemming: 'N',
    currentDisplayVersion: VERSION.toUpperCase(),
  });
  const response = await fetch(`${BASE}/function/getGlossaryList.php`, {
    method: 'POST',
    headers: {
      'User-Agent': 'Mozilla/5.0 (legal-translation-skill/1.0)',
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'X-Requested-With': 'XMLHttpRequest',
      Referer: `${BASE}/index.php?la=eng`,
      Cookie: session.cookie,
    },
    body,
    signal: AbortSignal.timeout(60000),
  });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`返回不是 JSON（HTTP ${response.status}）：${text.slice(0, 120)}`);
  }
  if (!Array.isArray(json.data)) {
    throw new Error(`返回缺少 data 数组：${text.slice(0, 160)}`);
  }
  return json;
}

function clean(value) {
  return String(value ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

function groupRows(rows, version) {
  if (version === 'ce') {
    const groups = new Map();
    let currentZh = '';
    for (const row of rows) {
      const headword = clean(row.headwordEng);
      if (headword) currentZh = headword;

      const zhSimp = clean(row.chineseSimDef) || currentZh;
      const zhTrad = clean(row.chineseDef) || currentZh;
      if (!zhSimp && !zhTrad) continue;

      const en = clean(row.englishDef);
      if (!en) continue;

      const source = clean(row.sourceSim || row.source);
      const key = `${zhSimp || zhTrad}\u0000${source}`;
      const existing = groups.get(key) || {
        zh: zhSimp || zhTrad,
        source,
        en: [],
        zhTrad: [],
      };
      if (!existing.en.includes(en)) existing.en.push(en);
      if (zhTrad && !existing.zhTrad.includes(zhTrad)) existing.zhTrad.push(zhTrad);
      groups.set(key, existing);
    }
    return [...groups.values()];
  }

  const groups = new Map();
  let currentHeadword = '';
  for (const row of rows) {
    const headword = clean(row.headwordEng);
    if (headword) currentHeadword = headword;

    let en = currentHeadword;
    if (!en && row.englishDef) {
      en = clean(row.englishDef).split(/\s*\[/)[0].trim();
    }
    if (!en) continue;

    const zhSimp = clean(row.chineseSimDef);
    const zhTrad = clean(row.chineseDef);
    if (!zhSimp && !zhTrad) continue;

    const source = clean(row.sourceSim || row.source);
    const key = `${en.toLowerCase()}\u0000${source}`;
    const existing = groups.get(key) || {
      en,
      source,
      zh: [],
      zhTrad: [],
      defEn: clean(row.englishDef).slice(0, 600),
    };
    if (zhSimp && !existing.zh.includes(zhSimp)) existing.zh.push(zhSimp);
    if (zhTrad && !existing.zhTrad.includes(zhTrad)) existing.zhTrad.push(zhTrad);
    groups.set(key, existing);
  }
  return [...groups.values()];
}

async function main() {
  const outFile = path.resolve(args.get('out') || DEFAULT_OUT);
  const metaFile = outFile.replace(/\.jsonl$/, '.meta.json');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });

  console.log(`获取会话与 CSRF token（${VERSION.toUpperCase()}）…`);
  let session = await getSession();

  console.log('读取首页，确认总条数…');
  let first = await fetchPage(session, 0, PAGE_SIZE);
  const total = Number(first.recordsTotal || 0);
  if (!total) throw new Error('未取到 recordsTotal。');
  console.log(`官方词库总条数：${total}`);

  const allRows = [...first.data];
  let start = first.data.length;
  console.log(`已取 ${allRows.length} / ${total}`);

  while (start < total) {
    await sleep(DELAY_MS);
    let json;
    try {
      json = await fetchPage(session, start, PAGE_SIZE);
    } catch (error) {
      console.log(`分页失败（${error.message}），刷新会话后重试一次…`);
      session = await getSession();
      await sleep(800);
      json = await fetchPage(session, start, PAGE_SIZE);
    }
    if (!Array.isArray(json.data) || json.data.length === 0) {
      throw new Error(`分页 ${start} 返回空数据，已中止。`);
    }
    allRows.push(...json.data);
    start += json.data.length;
    console.log(`已取 ${allRows.length} / ${total}`);
  }

  if (allRows.length < total) {
    throw new Error(`抓取不完整：${allRows.length} / ${total}`);
  }

  const grouped = groupRows(allRows, VERSION);
  const lines = grouped.map((item) => JSON.stringify(item)).join('\n') + '\n';
  const tempFile = `${outFile}.tmp`;
  fs.writeFileSync(tempFile, lines, 'utf8');
  fs.renameSync(tempFile, outFile);

  const fields =
    VERSION === 'ce'
      ? {
          zh: '简体中文词头',
          en: '英文对应（可多个）',
          zhTrad: '繁体中文词头',
          source: '来源（词汇表或条例章/条）',
        }
      : {
          en: '英文词条',
          zh: '简体中文对应（可多个义项）',
          zhTrad: '繁体中文对应（可多个义项）',
          source: '来源（词汇表或条例章/条）',
          defEn: '英文释义（截断至 600 字符）',
        };

  const meta = {
    source: 'Hong Kong Department of Justice — Combined DoJ Glossaries of Legal Terms',
    url: `${BASE}/?la=eng`,
    version: VERSION.toUpperCase(),
    fetchedAt: new Date().toISOString().slice(0, 10),
    rows: allRows.length,
    entries: grouped.length,
    fields,
    note: '官方免费词库，供检索与译法参照；不构成法律意见。',
  };
  fs.writeFileSync(metaFile, JSON.stringify(meta, null, 2) + '\n', 'utf8');

  console.log(`完成：${grouped.length} 个词条 / ${allRows.length} 行`);
  console.log(`- ${outFile}`);
  console.log(`- ${metaFile}`);
}

main().catch((error) => {
  console.error(`[error] ${error.message}`);
  process.exitCode = 1;
});
