import { HttpError, guard, requireUser } from '@/server/http';
import { ATTACHMENT_MAX_COUNT, createAttachment } from '@/server/modules/chat';
import { extractText, extOf } from '@/server/modules/chat-files';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

/**
 * 上传一份提问附件。
 *
 * 用 multipart 而不是 base64 JSON：2MB 的文件转 base64 要多背 33% 的体积，
 * 而且 Next 的 body 解析对大 JSON 并不友好。
 *
 * 只回元信息与预览片段，**正文不回前端**——前端拿它没用，回传只是徒增体积。
 */
export async function POST(request: Request) {
  return guard(async () => {
    const user = await requireUser();

    const form = await request.formData().catch(() => null);
    if (!form) throw new HttpError(400, 'BAD_REQUEST', '上传内容无法解析，请重试。');

    const files = form.getAll('files').filter((item): item is File => item instanceof File);
    if (!files.length) throw new HttpError(400, 'BAD_REQUEST', '没有收到文件。');
    if (files.length > ATTACHMENT_MAX_COUNT) {
      throw new HttpError(400, 'TOO_MANY', `一次最多带 ${ATTACHMENT_MAX_COUNT} 份附件。`);
    }

    const out = [];
    for (const file of files) {
      const name = (file.name || '未命名').slice(0, 120);
      const buffer = Buffer.from(await file.arrayBuffer());
      const text = await extractText(name, buffer);
      const stored = createAttachment(user.id, {
        name,
        ext: extOf(name),
        size: buffer.byteLength,
        text,
      });
      out.push({
        id: stored.id,
        name: stored.name,
        ext: stored.ext,
        size: stored.size,
        chars: stored.chars,
        // 给界面显示一小段，让用户确认传对了文件
        preview: stored.text.replace(/\s+/g, ' ').slice(0, 80),
      });
    }

    return { attachments: out };
  });
}
