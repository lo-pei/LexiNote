'use client';

/** 文档窗口顶栏的「打印 / PDF」：交给浏览器打印，分页与边距沿用用户自己的设置。 */
export function PrintButton() {
  return (
    <button type="button" className="ln-btn ln-btn--quiet ln-btn--sm" onClick={() => window.print()}>
      打印 / PDF
    </button>
  );
}