#!/usr/bin/env node
/**
 * 把中国法律中文原本与全国人大官方英文译本按条号对齐。
 *
 * 用法：
 *   node .trae/skills/legal-translation/scripts/align-npc-zh-en.mjs
 *   node ... --only criminal-law
 *
 * 输入：
 *   data/npc-laws-zh.jsonl          中文原本（import-npc-zh.mjs 产出）
 *   sources/npc-laws-en/ 下的 .md    英文译本
 *   data/civil-code-en.txt          民法典英文 PDF 抽取文本
 *
 * 输出：
 *   data/aligned/<slug>.jsonl       每条：{ article, zh, en }
 *   data/aligned/index.json         每部法的条数、对齐数、覆盖率
 *   data/aligned/all.jsonl          全部条文对照，供 lookup 检索
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../../..');
const ZH_FILE = path.join(ROOT, 'data', 'npc-laws-zh.jsonl');
const EN_DIR = path.join(ROOT, 'sources', 'npc-laws-en');
const OUT_DIR = path.join(ROOT, 'data', 'aligned');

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

const CORE_LAWS = [
  {
    slug: 'civil-code',
    zh: '中华人民共和国民法典',
    date: '2020-05-28',
    enText: 'data/civil-code-en.txt',
  },
  {
    slug: 'criminal-law',
    zh: '中华人民共和国刑法',
    date: '2020-12-26',
    enText: 'data/criminal-law-en-full.txt',
  },
  { slug: 'legislation-law', zh: '中华人民共和国立法法', date: '2023-03-13', enKeyword: 'Legislation Law' },
  {
    slug: 'securities-law',
    zh: '中华人民共和国证券法',
    date: '2019-12-28',
    enText: 'data/securities-law-en-full.txt',
  },
  {
    slug: 'personal-information-protection-law',
    zh: '中华人民共和国个人信息保护法',
    date: '2021-08-20',
    enKeyword: 'Personal Information Protection Law',
  },
  {
    slug: 'foreign-investment-law',
    zh: '中华人民共和国外商投资法',
    date: '2019-03-15',
    enKeyword: 'Foreign Investment',
  },
  { slug: 'data-security-law', zh: '中华人民共和国数据安全法', date: '2021-06-10', enKeyword: 'Data Security Law' },
  { slug: 'anti-monopoly-law', zh: '中华人民共和国反垄断法', date: '2022-06-24', enKeyword: 'Anti-Monopoly Law' },
];

const DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const UNITS = { 十: 10, 百: 100, 千: 1000 };

function chineseNumber(value) {
  if (/^\d+$/.test(value)) return Number(value);
  let total = 0;
  let section = 0;
  let digit = 0;
  for (const char of value) {
    if (DIGITS[char] !== undefined) {
      digit = DIGITS[char];
    } else if (UNITS[char] !== undefined) {
      const unit = UNITS[char];
      if (digit === 0) digit = 1;
      section += digit * unit;
      digit = 0;
    }
  }
  return section + digit;
}

function normalizeText(value) {
  return String(value || '')
    .replace(/\r\n/g, '\n')
    .replace(/[\t\u3000]+/g, ' ')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitChinese(text) {
  const normalized = text.replace(/\r\n/g, '\n');
  const pattern = /^[ \t\u3000]*第([一二三四五六七八九十百千零〇两0-9]+)条(?:之([一二三四五六七八九十]+))?/gm;
  const matches = [...normalized.matchAll(pattern)];
  const articles = new Map();
  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    const base = chineseNumber(match[1]);
    const suffix = match[2] ? `-${chineseNumber(match[2])}` : '';
    const key = `${base}${suffix}`;
    const start = match.index + match[0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : normalized.length;
    const body = normalizeText(normalized.slice(start, end));
    if (body) articles.set(key, body);
  }
  return articles;
}

function splitEnglish(text) {
  const normalized = text
    .replace(/\r\n/g, '\n')
    .replace(/^\s*\d{1,3}\s*$/gm, '')
    .replace(/\n{3,}/g, '\n\n');
  const pattern = /^[ \t]*Article\s+(\d+)(?:\s*[-–—.]\s*(\d+)|([A-Za-z]))?/gm;
  const matches = [...normalized.matchAll(pattern)];
  const articles = new Map();
  for (let i = 0; i < matches.length; i += 1) {
    const match = matches[i];
    let suffix = '';
    if (match[2]) suffix = `-${Number(match[2])}`;
    else if (match[3]) suffix = `-${match[3].toUpperCase().charCodeAt(0) - 64}`;
    const key = `${Number(match[1])}${suffix}`;
    const start = match.index + match[0].length;
    const end = i + 1 < matches.length ? matches[i + 1].index : normalized.length;
    const body = normalizeText(normalized.slice(start, end));
    if (body) articles.set(key, body);
  }
  return articles;
}

function findZhRecord(records, config) {
  return (
    records.find((record) => record.title === config.zh && (!config.date || record.date === config.date)) ||
    records.find((record) => record.title === config.zh) ||
    records.find((record) => record.title.includes(config.zh))
  );
}

function findEnglishFile(config) {
  if (config.enText) {
    const target = path.resolve(ROOT, config.enText);
    return fs.existsSync(target) ? target : null;
  }
  const files = fs
    .readdirSync(EN_DIR, { recursive: true })
    .map((item) => String(item))
    .filter((item) => item.endsWith('.md'));
  const keyword = config.enKeyword.toLowerCase();
  const candidates = files.filter((file) => path.basename(file).toLowerCase().includes(keyword));
  if (candidates.length === 0) return null;
  if (config.date) {
    const dated = candidates.find((file) => path.basename(file).startsWith(config.date));
    if (dated) return path.join(EN_DIR, dated);
  }
  return path.join(EN_DIR, candidates[0]);
}

function toRanges(keys) {
  const numbers = [...new Set(keys.map((key) => Number(key.split('-')[0])).filter(Number.isFinite))].sort(
    (a, b) => a - b,
  );
  const ranges = [];
  let start = null;
  let previous = null;
  for (const number of numbers) {
    if (start === null) {
      start = number;
      previous = number;
      continue;
    }
    if (number === previous + 1) {
      previous = number;
      continue;
    }
    ranges.push(start === previous ? `${start}` : `${start}-${previous}`);
    start = number;
    previous = number;
  }
  if (start !== null) ranges.push(start === previous ? `${start}` : `${start}-${previous}`);
  return ranges;
}

function main() {
  if (!fs.existsSync(ZH_FILE)) {
    throw new Error(`中文语料不存在：${ZH_FILE}`);
  }
  const zhRecords = fs
    .readFileSync(ZH_FILE, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const only = args.get('only');
  const selected = only ? CORE_LAWS.filter((law) => law.slug === only) : CORE_LAWS;
  const index = [];
  const allPairs = [];

  for (const config of selected) {
    const zhRecord = findZhRecord(zhRecords, config);
    const enFile = findEnglishFile(config);
    if (!zhRecord) {
      console.log(`[skip] ${config.slug}：中文原本未找到`);
      index.push({ slug: config.slug, status: 'missing-zh' });
      continue;
    }
    if (!enFile) {
      console.log(`[skip] ${config.slug}：英文译本未找到`);
      index.push({ slug: config.slug, status: 'missing-en' });
      continue;
    }

    const zhArticles = splitChinese(zhRecord.text);
    const enArticles = splitEnglish(fs.readFileSync(enFile, 'utf8'));
    const pairs = [];
    const missing = [];

    for (const [key, zh] of zhArticles) {
      const en = enArticles.get(key);
      if (!en) {
        missing.push(key);
        continue;
      }
      pairs.push({ article: key, zh, en });
    }

    pairs.sort((a, b) => Number(a.article.split('-')[0]) - Number(b.article.split('-')[0]));
    fs.writeFileSync(
      path.join(OUT_DIR, `${config.slug}.jsonl`),
      pairs.map((pair) => JSON.stringify(pair)).join('\n') + '\n',
      'utf8',
    );
    for (const pair of pairs) {
      allPairs.push({ law: zhRecord.title, slug: config.slug, ...pair });
    }

    const coverage = zhArticles.size ? pairs.length / zhArticles.size : 0;
    index.push({
      slug: config.slug,
      status: coverage >= 0.9 ? 'ok' : 'partial',
      zhTitle: zhRecord.title,
      enFile: path.relative(ROOT, enFile),
      zhArticles: zhArticles.size,
      enArticles: enArticles.size,
      aligned: pairs.length,
      coverage: Number(coverage.toFixed(3)),
      missingSample: missing.slice(0, 12),
      missingRanges: toRanges(missing),
    });
    console.log(
      `${config.slug}: 中文 ${zhArticles.size} 条 / 英文 ${enArticles.size} 条 / 对齐 ${pairs.length} 条（${(coverage * 100).toFixed(1)}%）`,
    );
    if (coverage < 0.9) {
      console.log(`  未对齐区间：${toRanges(missing).join(', ')}`);
    }
  }

  fs.writeFileSync(
    path.join(OUT_DIR, 'index.json'),
    JSON.stringify(index, null, 2) + '\n',
    'utf8',
  );
  fs.writeFileSync(
    path.join(OUT_DIR, 'all.jsonl'),
    allPairs.map((pair) => JSON.stringify(pair)).join('\n') + '\n',
    'utf8',
  );
  console.log(`\n输出：${OUT_DIR}`);
  console.log(`条文对：${allPairs.length}`);
}

try {
  main();
} catch (error) {
  console.error(`[error] ${error.message}`);
  process.exitCode = 1;
}
