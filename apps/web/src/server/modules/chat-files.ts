import JSZip from 'jszip';
import { HttpError } from '../http';

/**
 * 附件正文提取。
 *
 * 支持范围是按「学生手上真有的东西」定的：课件导出的 txt、自己整理的 md、
 * 判例的 docx。**PDF 与图片明确不支持**——PDF 的正文要解析字体编码与文本算子，
 * 用正则硬抠会在中文与双栏排版上错得没法看，宁可说清楚转化方式，
 * 也不要给出半截错误的内容喂给模型。
 *
 * 附件只取正文，原始文件不落盘：这一层的产物是一个字符串。
 */

/** 单份附件的原始大小上限。2MB 的纯文本约 60 万字，远超一堂课的阅读量 */
export const ATTACHMENT_MAX_BYTES = 2 * 1024 * 1024;

/** 存进库的正文上限：还要留出截断余量，不必存整本教材 */
export const ATTACHMENT_STORE_MAX = 40_000;

export const SUPPORTED_EXT = ['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'docx'] as const;

export function extOf(name: string): string {
  const match = /\.([a-zA-Z0-9]+)$/.exec(name.trim());
  return match?.[1] ? match[1].toLowerCase() : '';
}

const decode = (buffer: Buffer): string => {
  // 先按 UTF-8 解；含替换符就退回 GB18030——Windows 上导出的 txt 常是 GBK
  const utf8 = buffer.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8.replace(/^\uFEFF/, '');
  try {
    return new TextDecoder('gb18030').decode(buffer);
  } catch {
    return utf8.replace(/^\uFEFF/, '');
  }
};

/** docx 的正文在 word/document.xml 里，段落是 <w:p>，文本节点是 <w:t> */
async function readDocx(buffer: Buffer): Promise<string> {
  const zip = await JSZip.loadAsync(buffer);
  const entry = zip.file('word/document.xml');
  if (!entry) throw new HttpError(400, 'BAD_FORMAT', '这个 docx 里没有正文，可能是空文件或已损坏。');
  const xml = await entry.async('string');
  const paragraphs = xml.split(/<w:p[ >]/).slice(1);
  const lines = paragraphs.map((chunk) => {
    const texts = [...chunk.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)].map((m) => m[1]);
    return texts
      .join('')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'");
  });
  return lines.join('\n');
}

/**
 * 把上传的文件转成纯文本。失败一律抛 HttpError ——
 * 这一层是用户直接看到结果的，错误信息必须说人话。
 */
export async function extractText(name: string, buffer: Buffer): Promise<string> {
  if (buffer.byteLength > ATTACHMENT_MAX_BYTES) {
    throw new HttpError(400, 'FILE_TOO_LARGE', `文件超过 ${Math.round(ATTACHMENT_MAX_BYTES / 1024 / 1024)}MB，请截取要讨论的部分。`);
  }
  const ext = extOf(name);
  if (!ext) throw new HttpError(400, 'BAD_FORMAT', '文件没有扩展名，无法判断格式。');

  if (ext === 'pdf') {
    throw new HttpError(
      400,
      'UNSUPPORTED',
      '暂不支持 PDF。请用 Word 打开后另存为 .docx，或把要讨论的段落复制成 .txt 再上传。',
    );
  }
  if (!SUPPORTED_EXT.includes(ext as (typeof SUPPORTED_EXT)[number])) {
    throw new HttpError(400, 'UNSUPPORTED', `暂不支持 .${ext}。可上传 ${SUPPORTED_EXT.join('、')}。`);
  }

  let text = '';
  if (ext === 'docx') {
    text = await readDocx(buffer);
  } else {
    text = decode(buffer);
  }

  text = text.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim();
  if (!text) throw new HttpError(400, 'EMPTY_FILE', '这个文件里没有可读的文字。');
  // 控制字符会让 SQLite 与前端渲染都出问题，只留换行与制表
  text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  return text.slice(0, ATTACHMENT_STORE_MAX);
}
