import Link from 'next/link';
import { requirePageUser } from '@/lib/session';
import { readings, READING_GROUPS } from '@/server/content/readings';
import { LAW_SOURCE_NOTE } from '@/server/content/legal-library';
import { listLawLibrary } from '@/server/modules/laws';
import { ReadingShelf } from '@/components/reading-shelf';
import { LawTreeMini } from '@/components/law-tree-mini';

export const dynamic = 'force-dynamic';
export const metadata = { title: '推荐阅读 · LexiNote' };

export default async function ReadingsPage() {
  await requirePageUser();
  const library = listLawLibrary();

  // 与其他内容页同一套页头：标题、一句说明、右侧计数。
  // 书架在 page 版式下不再自带标题，标题只出现一次。
  return (
    <div className="wrap">
      <header className="head">
        <div>
          <h1 className="head__title">推荐阅读</h1>
          <p className="head__sub">按用途分组的法学英语书单；点目录跳组，或按书名、作者、出版社、ISBN 检索。</p>
        </div>
        <div className="head__actions">
          <span className="shelf__count">{readings.length} 种</span>
        </div>
      </header>

      <ReadingShelf books={readings} groups={READING_GROUPS} variant="page" />

      <section className="section lawtile-wrap" id="laws" aria-labelledby="laws-title">
        <div className="section__head">
          <h2 className="section__title" id="laws-title">
            {LAW_SOURCE_NOTE.title}
          </h2>
          <Link className="section__hint" href="/readings/laws">
            查看全部 {library.totalDocs} 篇
          </Link>
        </div>

        <p className="lawtile__lead">
          书单之外的另一半：中国现行法律的英文官方译本，按部门法分 {library.categories.length} 类归档，
          正文进站可读，点术语即看释义。查条文、找译名、练长句，都在这一处。
        </p>

        <LawTreeMini
          categories={library.categories}
          totalDocs={library.totalDocs}
          totalWords={library.totalWords}
        />

        <p className="ln-hint" style={{ marginTop: 14 }}>
          {LAW_SOURCE_NOTE.disclaimer}
        </p>
      </section>
    </div>
  );
}
