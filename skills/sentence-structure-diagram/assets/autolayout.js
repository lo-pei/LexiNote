/* 标签自动排布
   1) 逐个单词块按从左到右放置成分标签；
   2) 与已放标签横向相撞时下移一档（--d 0→1）；
   3) 越出左右边界时用 margin-left 拉回；
   4) 最后把文档总高写入 <html data-h>，供外部截图脚本读取。

   注意：画布可能被 .tree{zoom:N} 放大过。getBoundingClientRect 返回的是放大后的
   坐标，而 margin-left 是子树内的 CSS px，所以要除以 zoom 才能换算回同一尺度；
   否则越界修正会被放大 N 倍，把标签推到别处。 */
(function () {
  var GAP = 5;        /* 两个标签之间至少留 5px */
  var MAXD = 1;       /* 只有 0 / 1 两档，与样式表 padding-bottom 对应 */

  /* 树被放大的倍数，未设置时为 1 */
  function treeZoom() {
    try {
      var v = getComputedStyle(document.documentElement)
        .getPropertyValue('--tree-zoom');
      var z = parseFloat(v);
      return z > 0 ? z : 1;
    } catch (e) { return 1; }
  }

  function rects(list, r) {
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (!(r.right <= p.left - GAP || r.left >= p.right + GAP)) return true;
    }
    return false;
  }

  function layout() {
    var lines = document.querySelectorAll('.ln');
    var dmax = 0;
    var z = treeZoom();

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var segs = [].slice.call(line.children).filter(function (el) {
        return el.classList && el.classList.contains('s');
      });
      if (!segs.length) continue;

      var lineRect = line.getBoundingClientRect();
      var items = segs.map(function (s) {
        return { s: s, l: s.querySelector('.l') };
      }).filter(function (o) { return o.l; });

      items.sort(function (a, b) {
        return a.s.getBoundingClientRect().left - b.s.getBoundingClientRect().left;
      });

      var placed = [[], []];
      var deepest = 0;
      items.forEach(function (o) {
        var d = 0, r;
        for (d = 0; d <= MAXD; d++) {
          o.s.style.setProperty('--d', d);
          r = o.l.getBoundingClientRect();
          if (!rects(placed[d], r)) break;
        }
        if (d > MAXD) d = MAXD;
        o.s.style.setProperty('--d', d);
        r = o.l.getBoundingClientRect();

        var shift = 0;
        if (r.left < lineRect.left) shift = lineRect.left - r.left;
        if (r.right > lineRect.right) shift = lineRect.right - r.right;
        if (shift) {
          /* rect 是放大后的屏幕坐标，margin-left 是子树内 CSS px，要除掉 zoom */
          shift = shift / z;
          var cur = parseFloat(o.l.style.marginLeft || '0');
          o.l.style.marginLeft = (cur + shift) + 'px';
          r = o.l.getBoundingClientRect();
        }

        placed[d].push(r);
        if (d > dmax) dmax = d;
        if (d > deepest) deepest = d;
      });

      /* 整行标签都在第一档时，不需要预留第二档的高度 */
      if (deepest === 0) line.classList.add('flat');
    }

    var root = document.documentElement;
    root.setAttribute('data-dmax', String(dmax));
    /* 用 body 的矩形高度，而不是 scrollHeight：
       scrollHeight 在内容不足一屏时会返回视口高度，导致所有图被拉成同一高度。 */
    var h = Math.ceil(document.body.getBoundingClientRect().height);
    root.setAttribute('data-h', String(h));
    root.setAttribute('data-vh', String(document.documentElement.clientHeight));
  }

  /* 量「树」的实际右边界，以及页眉左右两块并排所需的最小宽度。
     树的行是硬断的，一行就是一整排片段，所以取所有单词块与标签的最右值，
     就是树真正占到的位置；overview / notes 是通栏文字段落，会随画布宽度
     自动折行，不参与计算——若把它们算进去，会把整段撑满而掩盖真正的空白。 */
  function measureExtent() {
    var max = 0;

    function add(r) {
      if (r && r.width > 0.5 && r.right > max) max = r.right;
    }

    var list = document.querySelectorAll('.ln .s, .ln .s .l');
    for (var i = 0; i < list.length; i++) add(list[i].getBoundingClientRect());
    var treeRight = max;

    /* 页眉是 space-between：标题块与右侧案名不能相撞，两者宽度之和即下限 */
    var h1 = document.querySelector('.hd h1');
    var rr = document.querySelector('.hd .r');
    var headerNeed = 0;
    if (h1 && rr) {
      headerNeed = h1.getBoundingClientRect().width
                 + rr.getBoundingClientRect().width + 24;
    }

    return { tree: Math.ceil(treeRight), header: Math.ceil(headerNeed) };
  }

  function run() {
    try {
      layout();
      var ext = measureExtent();
      document.documentElement.setAttribute('data-tw', String(ext.tree));
      document.documentElement.setAttribute('data-hw', String(ext.header));
    } catch (e) {
      document.documentElement.setAttribute('data-error', String(e).slice(0, 120));
      var hh = Math.ceil(document.body.getBoundingClientRect().height);
      document.documentElement.setAttribute('data-h', String(hh));
      document.documentElement.setAttribute('data-vh', String(document.documentElement.clientHeight));
    }
  }

  if (document.readyState === 'complete') run();
  else window.addEventListener('load', run);
})();
