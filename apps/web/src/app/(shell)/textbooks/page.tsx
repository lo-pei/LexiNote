import Link from 'next/link';
import { requirePageUser } from '@/lib/session';
import { listTextbooks } from '@/server/modules/textbooks';

export const dynamic = 'force-dynamic';
export const metadata = { title: '教材 · LexiNote' };

const fmt = (n: number): string => n.toLocaleString('zh-CN');

export default async function TextbooksPage() {
  await requirePageUser();
  const books = listTextbooks();

  const chapters = books.reduce((sum, book) => sum + book.chapterCount, 0);
  const words = books.reduce((sum, book) => sum + book.wordCount, 0);

  return (
    <div className="wrap">
      <header className="head">
        <div>
          <h1 className="head__title">教材</h1>
        </div>
        <div className="head__actions">
          <span className="shelf__count">
            {books.length} 部、{chapters} 篇、约 {fmt(Math.round(words / 10000))} 万字
          </span>
        </div>
      </header>

      {books.length ? (
        <ul className="shelf__grid">
          {books.map((book, index) => (
            <li className="shelf__card" key={book.id}>
              {/* 原先这里有一条 3px 竖线贴在卡片左缘当「书脊」。
                  卡片本身已有封面、序号、书名三层信息，再加一条边线只是在
                  封面旁边重复一次边界；这类「圆角盒子单边竖条」也是常见模板痕迹。
                  书的身份由封面和书名表达，够了。 */}
              <div className="shelf__cardbody">
                <div className="shelf__idx">{String(index + 1).padStart(2, '0')}</div>
                <h2 className="shelf__name">
                  <Link href={`/textbooks/${book.id}`}>{book.title}</Link>
                </h2>
                {book.subtitle ? <p className="shelf__meta">{book.subtitle}</p> : null}
                <p className="shelf__meta">{book.author}</p>
                <p className="shelf__meta">
                  {book.publisher}
                  {book.edition ? ` · ${book.edition}` : ''}
                  {book.year ? ` · ${book.year}` : ''}
                </p>
              </div>
              <div className="shelf__foot">
                <span className="shelf__isbn">
                  {book.chapterCount} 篇 · {fmt(book.wordCount)} 字
                </span>
                {book.isbn ? <span className="shelf__tag">ISBN {book.isbn}</span> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <div className="empty">还没有教材。教材由导入流程生成，请在部署机上运行导入脚本。</div>
      )}
    </div>
  );
}
