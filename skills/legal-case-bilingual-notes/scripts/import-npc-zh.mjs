#!/usr/bin/env node
/**
 * 把中国法律中文原本（.docx）抽成可检索的本地语料。
 *
 * 用法：
 *   node .trae/skills/legal-translation/scripts/import-npc-zh.mjs --source "C:\Users\lenovo\OneDrive\Desktop\法律"
 *   node ... --limit 3          # 只处理前 3 个，用于试跑
 *
 * 输出：
 *   data/npc-laws-zh/<文件名>.txt       每部法的纯文本
 *   data/npc-laws-zh.jsonl             一行一部法：title / date / file / chars / articles / text
 *   data/npc-laws-zh.meta.json         来源、数量、跳过项
 *
 * 只依赖 Node 内置模块；.doc（旧二进制格式）不支持，会在 meta 的 skipped 中列出。
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../../../..');
const OUT_DIR = path.join(ROOT, 'data', 'npc-laws-zh');
const OUT_JSONL = path.join(ROOT, 'data', 'npc-laws-zh.jsonl');
const META_FILE = path.join(ROOT, 'data', 'npc-laws-zh.meta.json');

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

const SOURCE_DIR = path.resolve(
  args.get('source') || 'C:\\Users\\lenovo\\OneDrive\\Desktop\\法律',
);
const LIMIT = Number(args.get('limit') || 0);

function findEndOfCentralDirectory(buffer) {
  const min = Math.max(0, buffer.length - 65558);
  for (let i = buffer.length - 22; i >= min; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

function readZipEntries(buffer) {
  const eocd = findEndOfCentralDirectory(buffer);
  if (eocd === -1) throw new Error('不是有效的 ZIP 文件');
  const count = buffer.readUInt16LE(eocd + 10);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  let offset = cdOffset;
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    entries.push({ name, method, compressedSize, uncompressedSize, localOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function readZipEntry(buffer, entry) {
  const header = entry.localOffset;
  if (buffer.readUInt32LE(header) !== 0x04034b50) throw new Error('ZIP 本地头损坏');
  const nameLength = buffer.readUInt16LE(header + 26);
  const extraLength = buffer.readUInt16LE(header + 28);
  const start = header + 30 + nameLength + extraLength;
  const data = buffer.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return data;
  if (entry.method === 8) return zlib.inflateRawSync(data);
  throw new Error(`不支持的压缩方式：${entry.method}`);
}

function decodeXml(text) {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function xmlToText(xml) {
  return decodeXml(
    xml
      .replace(/<w:instrText[\s\S]*?<\/w:instrText>/g, '')
      .replace(/<w:delText[\s\S]*?<\/w:delText>/g, '')
      .replace(/<w:tab[^>]*\/>/g, '\t')
      .replace(/<w:br[^>]*\/>/g, '\n')
      .replace(/<\/w:tc>/g, '\t')
      .replace(/<\/w:tr>/g, '\n')
      .replace(/<\/w:p>/g, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function readDocx(file) {
  const buffer = fs.readFileSync(file);
  const entries = readZipEntries(buffer);
  const document = entries.find((entry) => entry.name === 'word/document.xml');
  if (!document) throw new Error('缺少 word/document.xml');
  return xmlToText(readZipEntry(buffer, document).toString('utf8'));
}

function parseName(fileName) {
  const base = fileName.replace(/\.(docx|doc)$/i, '');
  const match = base.match(/^(.*?)_(\d{8})$/);
  if (!match) return { title: base, date: '' };
  return {
    title: match[1],
    date: `${match[2].slice(0, 4)}-${match[2].slice(4, 6)}-${match[2].slice(6, 8)}`,
  };
}

function countArticles(text) {
  const matches = text.match(/第[一二三四五六七八九十百千零〇0-9]+条/g);
  return matches ? matches.length : 0;
}

function safeName(name) {
  return name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 180);
}

function main() {
  if (!fs.existsSync(SOURCE_DIR)) {
    throw new Error(`源目录不存在：${SOURCE_DIR}`);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const files = fs
    .readdirSync(SOURCE_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();

  const docxFiles = files.filter((name) => /\.docx$/i.test(name));
  const docFiles = files.filter((name) => /\.doc$/i.test(name));
  const selected = LIMIT > 0 ? docxFiles.slice(0, LIMIT) : docxFiles;

  const records = [];
  const failed = [];

  for (let i = 0; i < selected.length; i += 1) {
    const fileName = selected[i];
    try {
      const text = readDocx(path.join(SOURCE_DIR, fileName));
      if (!text) throw new Error('抽取结果为空');
      const { title, date } = parseName(fileName);
      const outName = `${safeName(fileName.replace(/\.docx$/i, ''))}.txt`;
      fs.writeFileSync(path.join(OUT_DIR, outName), text, 'utf8');
      records.push({
        title,
        date,
        file: outName,
        chars: text.length,
        articles: countArticles(text),
        text,
      });
    } catch (error) {
      failed.push({ file: fileName, reason: error.message });
    }
    if ((i + 1) % 25 === 0 || i === selected.length - 1) {
      console.log(`已处理 ${i + 1} / ${selected.length}`);
    }
  }

  fs.writeFileSync(
    OUT_JSONL,
    records.map((record) => JSON.stringify(record)).join('\n') + '\n',
    'utf8',
  );
  fs.writeFileSync(
    META_FILE,
    JSON.stringify(
      {
        sourceDir: SOURCE_DIR,
        importedAt: new Date().toISOString().slice(0, 10),
        docxFound: docxFiles.length,
        docxExtracted: records.length,
        docSkipped: docFiles.map((name) => ({ file: name, reason: '.doc 旧格式，需先转 .docx' })),
        failed,
        totalChars: records.reduce((sum, record) => sum + record.chars, 0),
        note: '中文法律原本的纯文本语料；仅用于检索与对照，不构成法律意见。',
      },
      null,
      2,
    ) + '\n',
    'utf8',
  );

  console.log(`完成：${records.length} 部法 / ${docxFiles.length} 个 .docx`);
  console.log(`跳过 .doc：${docFiles.length} 个；失败：${failed.length} 个`);
  console.log(`- ${OUT_DIR}`);
  console.log(`- ${OUT_JSONL}`);
  console.log(`- ${META_FILE}`);
}

try {
  main();
} catch (error) {
  console.error(`[error] ${error.message}`);
  process.exitCode = 1;
}
