'use client';

import { useMemo, useState } from 'react';
import type { ReadingGroupKey } from '@/server/content/readings';

export interface ShelfBook {
  id: string;
  group: ReadingGroupKey;
  title: string;
  author: string;
  publisher: string;
  year: string;
  isbn: string;
  note: string;
  tags: string[];
}

export interface ShelfGroup {
  key: ReadingGroupKey;
  title: string;
  lead: string;
}

/** 去掉连字符与空格，方便按 ISBN 检索 */
const digitsOf = (value: string): string => value.replace(/[^0-9xX]/g, '').toLowerCase();

/**
 * 推荐阅读：书目式列表。
 *
 * 这里只回答「有哪些书、谁写的、哪一版」。内容简介与分组说明都不写：
 * 简介把每行撑成三四行，十本书要滚两屏才看得完，真正选书时看的是书名与版次；
 * 分组名本身（精读教材／翻译与写作／听说训练／应试真题／工具书）已经说明用途。
 *
 * 目录做成一行横排的分组链接，而不是原先悬停才显形的圆点：
 * 圆点要先猜、再悬停，等于把目录藏起来了。
 */
export function ReadingShelf({
  books,
  groups,
  variant,
}: {
  books: ShelfBook[];
  groups: ShelfGroup[];
  variant?: 'page';
}) {
  const [query, setQuery] = useState('');
  const raw = query.trim();

  const list = useMemo(() => {
    if (!raw) return books;
    const asIsbn = digitsOf(raw);
    const onlyIsbn = /^[0-9xX\s-]+$/.test(raw) && asIsbn.length >= 6;
    const needle = raw.toLowerCase();

    return books.filter((book) => {
      if (onlyIsbn) return digitsOf(book.isbn).includes(asIsbn);
      const haystack = [book.title, book.author, book.publisher, book.year, book.note, ...book.tags]
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [books, raw]);

  // 检索时仍按分组归位，命中项少于一组的才会整组消失
  const sections = groups
    .map((group) => ({ ...group, items: list.filter((book) => book.group === group.key) }))
    .filter((group) => group.items.length);

  let seq = 0;

  return (
    <section className={`shelf${variant === 'page' ? ' shelf--page' : ''}`} aria-label="推荐阅读">
      {/* 独立成页时标题与总数由页面头（.head）负责，这里不再重复一遍 */}
      {variant === 'page' ? null : (
        <div className="shelf__head">
          <h2 className="shelf__title">推荐阅读</h2>
          <span className="shelf__count">
            {raw ? `${list.length} / ${books.length} 种` : `${books.length} 种`}
          </span>
        </div>
      )}

      <div className="shelf__top">
        <div className="shelf__search">
          <input
            className="ln-input shelf__input"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="书名 / 作者 / 出版社 / ISBN（可省连字符）"
            aria-label="按书名、作者、出版社或 ISBN 检索推荐读物"
            spellCheck={false}
          />
          {query ? (
            <button type="button" className="shelf__clear" onClick={() => setQuery('')} aria-label="清除检索">
              ×
            </button>
          ) : null}
        </div>

        {/* 目录：五组一览，点一下跳到该组。分组名本身就是内容，不再是圆点提示 */}
        <nav className="shelf__toc" aria-label="书单目录">
          {groups.map((group) => {
            const total = books.filter((book) => book.group === group.key).length;
            return (
              <a key={group.key} href={`#rg-${group.key}`} className="shelf__toclink">
                {group.title}
                <span className="shelf__toccount">{total}</span>
              </a>
            );
          })}
        </nav>
      </div>

      {/* 页头只报总数；正在检索时把命中数放在书单上方，改一个字都能看到变化 */}
      {raw ? (
        <p className="shelf__filtered" role="status">
          筛选出 {list.length} / {books.length} 种
        </p>
      ) : null}

      {sections.length ? (
        sections.map((group) => (
          <section className="shelf__group" key={group.key} aria-labelledby={`rg-${group.key}`}>
            <div className="shelf__grouphead">
              <h2 className="shelf__grouptitle" id={`rg-${group.key}`}>
                {group.title}
              </h2>
              <span className="shelf__groupcount">{group.items.length} 种</span>
            </div>

            <ol className="shelf__list">
              {group.items.map((book) => {
                seq += 1;
                return (
                  <li className="shelf__row" key={book.id}>
                    <span className="shelf__no" aria-hidden="true">
                      {String(seq).padStart(2, '0')}
                    </span>
                    <div className="shelf__main">
                      <h3 className="shelf__name">{book.title}</h3>
                      {/* 作者·出版社·年份改用间距分列，不再用中点串起来：
                          中点把三项糊成一句，读者得逐字断开才找得到作者。 */}
                      <p className="shelf__meta meta-set">
                        <span>{book.author}</span>
                        <span>{book.publisher}</span>
                        <span>{book.year}</span>
                      </p>
                    </div>
                    <span className="shelf__isbn">{book.isbn}</span>
                  </li>
                );
              })}
            </ol>
          </section>
        ))
      ) : (
        <p className="shelf__empty">
          没有匹配「{raw}」的书。换个书名关键词，或只输 ISBN 的后九位试试。
        </p>
      )}
    </section>
  );
}
