import type { ReactNode } from 'react';
import { PrintButton } from './print-button';

/**
 * 独立文档窗口的版式：一条细顶栏 + 居中的单栏正文。
 *
 * 顶栏只放三样东西：品牌、这份文档的名字、打印按钮。
 * 不再有左侧「设置与帮助」入口表与章节目录——窗口本身就是为这一份文档开的，
 * 换文档回设置里点另一个按钮即可。
 */
export function DocWindow({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="docwin">
      <header className="docwin__bar">
        <span className="docwin__brand">
          <span className="docwin__mark" aria-hidden="true">
            L
          </span>
          <span className="docwin__name">LexiNote</span>
        </span>
        <span className="docwin__sep" aria-hidden="true">
          /
        </span>
        <span className="docwin__doctitle">{title}</span>
        <span className="docwin__acts">
          <PrintButton />
        </span>
      </header>
      <main className="docwin__body">{children}</main>
    </div>
  );
}