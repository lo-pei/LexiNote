#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Audit a bilingual case-note DOCX produced by this skill.

Usage:
    python check_docx.py "North Carolina v. Alford, 400 U.S. 25 (1970).docx"

Exit code 0 = all checks passed; 1 = at least one check failed.
"""
import re
import sys
import docx
from docx.enum.text import WD_ALIGN_PARAGRAPH


def audit(path):
    d = docx.Document(path)
    ps = d.paragraphs
    failures = []

    def shade_of(p):
        try:
            pPr = p._p.pPr
            if pPr is None:
                return ''
            m = re.search(r'w:fill="([0-9A-Fa-f]{6})"', pPr.xml)
            return m.group(1) if m else ''
        except Exception:
            return ''

    def check(name, ok, detail=''):
        print(('PASS' if ok else 'FAIL'), name, detail)
        if not ok:
            failures.append(name)

    footnotes = d.element.body.xml.count('footnoteReference')
    underlines = sum(1 for x in ps for r in x.runs if r.underline)
    gmarks = sum(x.text.count('[G') for x in ps)
    a4 = sum(1 for x in ps if '附录四' in x.text)
    cy = sum(1 for x in ps if '词义辨析' in x.text)
    red405 = sum(1 for x in ps if x.text.strip().startswith('①难句：“405 F. 2d'))

    check('footnotes > 0', footnotes > 0, f'count={footnotes}')
    check('no underline', underlines == 0, f'count={underlines}')
    check('no [G#] markers', gmarks == 0, f'count={gmarks}')
    check('no 附录四', a4 == 0, f'count={a4}')
    check('no 词义辨析', cy == 0, f'count={cy}')
    check('no 405 citation red block', red405 == 0, f'count={red405}')

    apps = [x.text.strip() for x in ps if x.text.strip().startswith('附录')]
    check('appendices sequential', apps == ['附录一　刑事诉讼术语对照表',
                                            '附录二　翻译节点说明与自检',
                                            '附录三　长难句汇总（完整句）'] if apps else False,
          str(apps))

    items = [x for x in ps if x.text[:2].isdigit() and '\u3000¶' in x.text]
    check('long-sentence appendix <= 20', 0 < len(items) <= 20, f'count={len(items)}')

    refs = []
    for x in items:
        m = re.search(r'¶\s*(\d+)', x.text)
        if m:
            refs.append(int(m.group(1)))
    check('long-sentence appendix in paragraph order', refs == sorted(refs), str(refs))

    # 绿色词汇块按底色识别（新规范不显示「词汇」二字；旧样张带「词汇」标题也可识别）
    vocab = [x for x in ps if shade_of(x) == 'E8F5E9' or x.text.strip().startswith('词汇')]
    check('green vocabulary blocks exist', len(vocab) > 0, f'count={len(vocab)}')

    bad_green = [x.text[:60] for x in vocab if '日常义' in x.text or '¶' in x.text]
    check('green blocks: no 日常义 / no ¶ refs', not bad_green, str(bad_green[:3]))

    singles = []
    for x in ps:
        t = x.text.strip()
        if t and t[0] in '①②③④⑤⑥⑦⑧⑨⑩' and '）：' in t and '难句' not in t[:14]:
            for line in t.split('\n'):
                m = re.match(r'^[①②③④⑤⑥⑦⑧⑨⑩]\s*.+?（(.+?)）：', line)
                if m:
                    en = m.group(1)
                    words = re.findall(r"[A-Za-z][A-Za-z’'\-]*", en)
                    if len(words) <= 1 and 'Term (of Court)' not in en:
                        singles.append(en)
    check('no single-word entries in blue blocks', not singles, str(singles[:5]))

    long_en = []
    for x in ps:
        t = x.text.strip()
        if t.startswith('¶'):
            body = re.sub(r'¶\s*\d+', '', t)
            w = len(re.findall(r"[A-Za-z][A-Za-z’'\-]*", body))
            if w > 250:
                long_en.append((t[:20], w))
    check('no English paragraph > 250 words', not long_en, str(long_en))

    bi = ai = None
    for i, x in enumerate(ps):
        if (shade_of(x) == 'E8F5E9' or x.text.strip().startswith('词汇')) and 'brief' in x.text:
            bi = i
        if x.text.strip().startswith('MR. JUSTICE WHITE delivered the opinion'):
            ai = i
    check('brief block before opinion announcement',
          bi is not None and ai is not None and bi < ai, f'brief={bi} announcement={ai}')

    fills = {'E8F5E9': 0, 'EAF1F8': 1, 'FBE9E7': 2}

    def fill(p):
        if p._p.pPr is None:
            return ''
        m = re.search(r'w:fill="([0-9A-Fa-f]{6})"', p._p.pPr.xml)
        return m.group(1) if m else ''

    def is_en(p):
        t = p.text.strip()
        if not t or fill(p) in fills:
            return False
        letters = len(re.findall(r'[A-Za-z]', t))
        cjk = len(re.findall(r'[\u4e00-\u9fff]', t))
        return letters > cjk * 2 and letters > 30

    body_start = next((i for i, p in enumerate(ps) if p.text.strip() == '正文'), 0)
    appendix_start = next((i for i, p in enumerate(ps) if p.text.strip().startswith('附录一')), len(ps))
    eng_indices = [i for i, p in enumerate(ps)
                   if body_start < i < appendix_start
                   and (p.text.strip().startswith('¶') or is_en(p))]
    bad_order = []
    for k, e in enumerate(eng_indices):
        n = eng_indices[k + 1] if k + 1 < len(eng_indices) else appendix_start
        seq = [fill(p) for p in ps[e:n] if fill(p) in fills]
        if seq != sorted(seq, key=lambda x: fills[x]):
            bad_order.append((ps[e].text[:12], seq))
    check('block order green->blue->red', not bad_order, str(bad_order[:3]))

    def green_forms(text):
        body = re.sub(r'^[①②③④⑤⑥⑦⑧⑨⑩]\s*', '', text).strip()
        body = re.sub(r'^词汇\s*', '', body).strip()
        ipa = re.search(r'[ˈˌːəɪʊɛɔæɑɒʌɜθðʃʒŋɡ]', body)
        if ipa:
            slash = body.rfind(' /', 0, ipa.start())
            head = body[:slash] if slash >= 0 else body
        else:
            head = body.split(' / ')[0]
        forms = [s.strip() for s in head.split(' / ') if s.strip()]
        out = []
        for f in forms:
            f = re.sub(r'\s*(?:n|v|adj|adv|vt|vi|prep|conj|phr)\.\s*$', '', f).strip()
            if f and f != '词汇':
                out.append(f)
        return out

    bad_green_loc = []
    IRR = {
        'hold': ['held', 'holds', 'holding'],
        'find': ['found', 'finds', 'finding', 'findings'],
        'provide': ['provided', 'provides', 'providing'],
        'indict': ['indicted', 'indicts', 'indicting', 'indictment'],
        'waive': ['waived', 'waives', 'waiving', 'waiver'],
        'commit': ['committed', 'commits', 'committing'],
        'affirm': ['affirmed', 'affirms', 'affirming', 'affirmance'],
        'negatived': ['negative', 'negated', 'negates', 'negating'],
        'induce': ['induced', 'induces', 'inducing', 'inducement'],
        'observe': ['observed', 'observes', 'observing'],
        'indicated': ['indicate', 'indicates', 'indicating'],
        'offer': ['offered', 'offers', 'offering'],
        'conviction': ['convictions', 'convicted', 'convict'],
        'judgment': ['judgments'],
        'represent': ['represents', 'represented', 'representing'],
        'brief': ['briefs'],
        'file': ['filed', 'files', 'filing'],
        'record': ['records'],
        'panel': ['panels'],
        'statute': ['statutes', 'statutory'],
        'entry': ['entries'],
        'prosecutor': ['prosecutors'],
        'eyewitness': ['eyewitnesses'],
        'declaration': ['declarations'],
        'coercion': ['coerced', 'coerce', 'coercing'],
        'imposition': ['impose', 'imposed', 'imposing'],
        'invalidation': ['invalidate', 'invalidated'],
        'impermissibly': ['impermissible'],
        'substantial': ['substantially'],
    }

    def word_forms(w):
        w = w.lower().strip()
        out = {w}
        out.update(IRR.get(w, []))
        if ' ' in w:
            first, rest = w.split(' ', 1)
            for v in list(word_forms(first)):
                out.add(v + ' ' + rest)
            return out
        if w.endswith('e'):
            out.update({w + 'd', w + 's', w[:-1] + 'ing'})
        elif w.endswith('y'):
            out.update({w[:-1] + 'ies', w[:-1] + 'ied'})
        else:
            out.update({w + 's', w + 'ed', w + 'ing'})
        return out

    for i, p in enumerate(ps):
        if fill(p) != 'E8F5E9' or not (body_start < i < appendix_start):
            continue
        prev = [(j, q.text) for j, q in enumerate(ps)
                if body_start < j < i and fill(q) not in fills
                and (q.text.strip().startswith('¶') or is_en(q))]
        if not prev:
            continue
        etext = prev[-1][1]
        positions = []
        for entry in re.split(r'(?=[①②③④⑤⑥⑦⑧⑨⑩])', p.text):
            entry = entry.strip()
            if not entry:
                continue
            forms = green_forms(entry)
            if not forms:
                continue
            found = None
            for f in forms:
                for v in word_forms(f):
                    pat = r'(?<![A-Za-z])' + r'\s+'.join(re.escape(x) for x in v.split()) + r'(?![A-Za-z])'
                    m = re.search(pat, etext, re.I)
                    if m:
                        found = m.start()
                        break
                if found is not None:
                    break
            if found is None:
                bad_green_loc.append((i, forms[0], 'missing'))
            else:
                positions.append(found)
        if positions != sorted(positions):
            bad_green_loc.append((i, 'order', positions))
    check('green entries match paragraph and appear in order', not bad_green_loc, str(bad_green_loc[:3]))

    bad_blue_order = []
    for i, p in enumerate(ps):
        if fill(p) != 'EAF1F8' or not (body_start < i < appendix_start):
            continue
        prev = [(j, q.text) for j, q in enumerate(ps)
                if body_start < j < i and fill(q) not in fills
                and (q.text.strip().startswith('¶') or is_en(q))]
        if not prev:
            continue
        etext = prev[-1][1]
        positions = []
        for entry in re.split(r'(?=[①②③④⑤⑥⑦⑧⑨⑩])', p.text):
            entry = entry.strip()
            m = re.search(r'（([^）]+)）', entry)
            if not m:
                continue
            eng = re.sub(r'[/／].*$', '', m.group(1)).strip()
            full = r'\s+'.join(re.escape(x) for x in eng.replace('’', "'").split())
            mm = re.search(r'(?<![A-Za-z])' + full + r'(?![A-Za-z])', etext.replace('’', "'"), re.I)
            if mm:
                positions.append(mm.start())
                continue
            words = [w for w in re.findall(r"[A-Za-z]{3,}", eng)
                     if w.lower() not in {'the', 'and', 'of', 'for', 'with', 'court'}]
            hits = []
            for w in words:
                for v in word_forms(w):
                    pat = r'(?<![A-Za-z])' + re.escape(v) + r'(?![A-Za-z])'
                    mm = re.search(pat, etext, re.I)
                    if mm:
                        hits.append(mm.start())
                        break
            if hits:
                positions.append(min(hits))
        if positions != sorted(positions):
            bad_blue_order.append((i, positions))
    check('blue entries appear in paragraph order', not bad_blue_order, str(bad_blue_order[:3]))

    bad_enter = []
    for i, p in enumerate(ps):
        if not (body_start < i < appendix_start) or fill(p) in fills or not is_en(p):
            continue
        if not re.search(r'\b(enter|entered|entering|enters|entry)\b', p.text, re.I):
            continue
        nxt = next((j for j in range(i + 1, appendix_start)
                    if fill(ps[j]) not in fills
                    and (ps[j].text.strip().startswith('¶') or is_en(ps[j]))), appendix_start)
        gtext = '\n'.join(ps[j].text for j in range(i + 1, nxt)
                          if fill(ps[j]) == 'E8F5E9')
        if not re.search(r'(?m)^[①②③④⑤⑥⑦⑧⑨⑩]\s*(enter|entered|entering|enters|entry)\b',
                         gtext, re.I):
            bad_enter.append((i, p.text[:40]))
    check('enter-family words covered in each paragraph', not bad_enter, str(bad_enter[:3]))

    # ---- 新规则断言（v1.0.9 起）----
    old_vocab = [x for x in ps if x.text.strip() == '词汇']
    check('no 词汇 heading in green block', not old_vocab, f'count={len(old_vocab)}')

    sec = d.sections[0]
    try:
        fp_txt = ''.join(p.text for p in sec.first_page_footer.paragraphs)
    except Exception:
        fp_txt = ''
    check('first-page footer has date + legend', ('图例' in fp_txt and '年' in fp_txt), fp_txt[:24])
    body_footer_xml = sec.footer._element.xml
    check('footer has PAGE / NUMPAGES', ('NUMPAGES' in body_footer_xml and 'PAGE' in body_footer_xml))

    head_idx = [i for i, x in enumerate(ps)
                if re.match(r'^(MR|MRS)\.?\s+(CHIEF\s+)?JUSTICE\s+[A-Z]', x.text.strip())
                and not x.text.strip().startswith('¶')]
    head_bad = []
    for i in head_idx:
        p = ps[i]
        en_center = p.alignment == WD_ALIGN_PARAGRAPH.CENTER
        pbb = bool(p.paragraph_format.page_break_before)
        zh = ps[i + 1] if i + 1 < len(ps) else None
        zh_center = zh is not None and zh.alignment == WD_ALIGN_PARAGRAPH.CENTER
        if not (en_center and pbb and zh_center):
            head_bad.append((i, en_center, pbb, zh_center))
    check('section headings centered + page-break-before', bool(head_idx) and not head_bad,
          f'headings={len(head_idx)} bad={head_bad[:2]}')

    bold_runs = 0
    for x in ps:
        t = x.text.strip()
        if not t or shade_of(x) in ('E8F5E9', 'EAF1F8', 'FBE9E7'):
            continue
        if t.startswith('¶') or is_en(x):
            bold_runs += sum(1 for r in x.runs if r.font.bold)
    check('english terms bolded in EN paragraphs', bold_runs > 0, f'bold_runs={bold_runs}')

    split_nums = {}
    for x in ps:
        m = re.match(r'^¶\s*(\d+)\s*（(\d+)）', x.text.strip())
        if m:
            split_nums.setdefault(int(m.group(1)), []).append(int(m.group(2)))
    split_bad = {k: v for k, v in split_nums.items() if v != list(range(1, len(v) + 1))}
    check('split sub-numbers consecutive ¶N（1）（2）', not split_bad, str(split_bad))

    print('\nRESULT:', 'PASS' if not failures else f'FAIL ({len(failures)}): {failures}')
    return 0 if not failures else 1


if __name__ == '__main__':
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(2)
    sys.exit(audit(sys.argv[1]))
