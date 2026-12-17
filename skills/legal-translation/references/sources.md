# 分级术语源与查证方法

## 一、先定域，再定级

同一个词在不同法域里不是同一个术语。查源之前先回答：**这份文书受哪一法域管辖、属于哪一类文本**。域不匹配的权威条目，比没有条目更危险。

| 文本类型 | 首选来源 | 说明 |
| :--- | :--- | :--- |
| 国际公法、条约、联合国文件 | UNTERM | 联合国六种正式语文，含中文；机构译法优先 |
| 中国法律、行政法规 | 全国人大官方英文译本 + flk.npc.gov.cn 中文原本 | 同一部法的官方译本在译法上优先参照；官网注明仅供参考、不具法律效力，引用条文以中文原本为准 |
| 香港普通法、香港条例、合约 | 香港律政司《法律词汇合并版》 + HKeL 双语条例 | 普通法概念的中文对应最完整；注意繁体与香港用法 |
| 英美合同、判例、法学教材 | Black's Law Dictionary + 元照英美法词典 | 释义锚点；两书均需订阅或纸本，不能假装查过 |
| 中国法特有概念 | 全国人大官方译本 + 权威学术译法 | 如「土地使用权出让」按官方/学界通行译法，不逐字直译 |
| 通用法律套语 | HK 双语条例、EUR-Lex | EUR-Lex 无中文，只能看英文用法，不能当中英对应 |

## 二、查询入口（本地优先，网络可选；2026-11-15 实测）

默认路径，不需要 API key，也不需要配置：

```text
lookup  → 香港英汉/汉英 → 中国法律中文原本 → 中英对照条文 → 美国法词库 → UNTERM 本地缓存 → 人大英文法律库 → （可选）UNTERM 实时
extract → 香港英汉/汉英 + 美国法词库
```

只有需要国际法术语补充、或核对中国法律中文原本时才联网。

### 1. UNTERM（T1，含中文）

- 网页：<https://unterm.un.org/>
- 接口：`POST https://conferences.unite.un.org/untermapi/api/Term/search?query=<term>&page=1&pageSize=10`
- 请求体：`{}` 或 `{"searchLanguages":["en","zh"],"languages":["en","zh"]}`，`Content-Type: application/json`
- 返回：`results[].english.terms[].term`、`results[].chinese.terms[].term`、`results[].subjects`、`results[].recordID`
- 覆盖强弱：国际法、条约、联合国机构文件强；商事合同术语弱且易跑偏（如 `consideration` 命中「审议/审议事项」）。**必须看 subjects 判断域是否匹配。**
- 本地缓存：`data/legal-terms.unterm.jsonl`（129 个检索词，471 条记录，33 个检索词无命中；字段 `query / en / zh / subjects / recordID`），用 `scripts/fetch-unterm.mjs` 抓取，无需 key。缓存是常用术语子集，不代替实时查询。
- 引用格式：`【T1-UNTERM｜recordID｜en: force majeure event｜zh: 不可抗力事件】`

### 2. 全国人大国家法律法规数据库（T1，中文原本）

- 网页：<https://flk.npc.gov.cn/>
- 检索：`POST https://flk.npc.gov.cn/law-search/search/list`
- 请求体（JSON）：

```json
{
  "searchRange": 1,
  "sxrq": [],
  "gbrq": [],
  "searchType": 2,
  "sxx": [],
  "gbrqYear": [],
  "flfgCodeId": [],
  "zdjgCodeId": [],
  "searchContent": "民法典",
  "pageNum": 1,
  "pageSize": 10
}
```

- 返回：`rows[].title`、`rows[].bbbs`、`rows[].gbrq`、`rows[].sxrq`、`rows[].sxx`
- 详情：`GET https://flk.npc.gov.cn/law-search/search/flfgDetails?bbbs=<bbbs>`
  - 返回目录树 `data.content` 与 `data.ossFile`（docx / pdf 路径）；正文需按目录节点或下载文件取，接口不直接给全文。
- 用途：核对中文原本的条号、生效日期、修订沿革；引用条文以中文正式文本为准。
- 限制：只按中文检索；实测英文标题（如 `Civil Code`）返回 0。批量取 154 部法的中文原本，需要先有中文标题清单。

### 3. 中国法律中文原本（本地 T1，375 部）

- 来源：用户提供的 `C:\Users\lenovo\OneDrive\Desktop\法律` 目录，375 个 `.docx`（约 11.2 MB），抽取为纯文本。
- 落盘：`data/npc-laws-zh.jsonl`（一行一部法：`title / date / file / chars / articles / text`，10.1 MB）、`data/npc-laws-zh/`（375 个 `.txt`）、`data/npc-laws-zh.meta.json`。
- 抽取脚本：`scripts/import-npc-zh.mjs --source <目录>`。只读 `.docx`；`.doc` 旧格式跳过（当前 2 个）。
- 规模：3,817,738 字；民法典 111,318 字（约 1,322 处「第…条」字样）。
- 用途：查中文术语的官方条文语境；`lookup` 对中文词返回最多 5 部法的命中次数与上下文。
- 限制：按字面检索，同义表达可能不命中（如「情势变更」在民法典中写作「基础条件发生重大变化」）；引用条文以 flk 正式文本为准。
- 跳过项：
  - `全国人民代表大会常务委员会关于《中华人民共和国刑法》有关文物的规定适用于具有科学价值的古脊椎动物化石、古人类化石的解释_20051229.doc`
  - `全国人民代表大会常务委员会关于《中华人民共和国香港特别行政区基本法》第二十二条第四款和第二十四条第二款第（三）项的解释_19990626.doc`

### 3.1 中英条号对齐（8 部核心法）

- 输出：`data/aligned/all.jsonl`（2,352 条）、`data/aligned/<slug>.jsonl`、`data/aligned/index.json`。
- 覆盖：

| 法律 | 条文 | 覆盖率 |
| :--- | ---: | ---: |
| 民法典 | 1,260 | 100% |
| 刑法 | 505 | 100% |
| 立法法 | 120 | 100% |
| 证券法 | 226 | 100% |
| 个人信息保护法 | 74 | 100% |
| 外商投资法 | 42 | 100% |
| 数据安全法 | 55 | 100% |
| 反垄断法 | 70 | 100% |

- 英文来源修复：
  - 刑法：原 Markdown 只有 92 条（缺第 2–15 页），从全国人大英文站抓 16 页合并为 `data/criminal-law-en-full.txt`（505 条）。
  - 证券法：原 Markdown 213 条，抓 5 页合并为 `data/securities-law-en-full.txt`（226 条）。
  - 民法典：英文 PDF 抽为 `data/civil-code-en.txt`（1,260 条），抽取脚本 `scripts/extract-pdf.py`（依赖 PyMuPDF）。
- 对齐脚本：`scripts/align-npc-zh-en.mjs`；中文「第 X 条」对英文「Article X」，支持「之一」与 17a 之类的后缀。
- 限制：自动按条号对齐，版本与条号可能有差异；引用前核对。公司法、劳动合同法、民事诉讼法、刑事诉讼法暂无官方英文译本入库，未对齐。

### 4. 香港律政司《法律词汇合并版》（T1，英汉/汉英，普通法）

- 网页：<https://www.glossary.doj.gov.hk/?la=eng>
- 规模：英汉 66,278 行 → 55,388 个英文词条；汉英 78,882 行 → 39,786 个中文词条（均为页面计数，2026-11-15 抓取）。来源含民事、宪制、国际法、法律草拟、法改会、刑事检控六个组别，以及香港条例逐条对应。
- 本地批量文件：
  - `data/legal-terms.hk-doj.jsonl`（英汉，8.4 MB；字段 `en / zh / zhTrad / source / defEn`）
  - `data/legal-terms.hk-doj.ce.jsonl`（汉英，4.8 MB；字段 `zh / en / zhTrad / source`）
  - 各自 `.meta.json` 记录抓取日期、行数、来源与字段说明。
- 抓取脚本：`scripts/fetch-hk-doj.mjs`（默认英汉，`--version ce` 抓汉英）。一次运行，无需 key；分页 2,000 条，页间等待 400ms，自动刷新会话。
- 查询路由：英文词查英汉库；中文词查汉英库；汉英库无命中时才回退到英汉库反向结果。
- 特点：免费、官方；网页可复核，本地文件可离线检索。
- 限制：香港用法与内地不同（`indemnify → 弥偿`、`consideration → 代价`）；商事交易术语（如 `material adverse change`）仍可能缺位，不能替代项目术语表。
- 引用格式：`【T1-HK DOJ｜source 字段｜en → zh】`，例如 `【T1-HK DOJ｜英汉民商事法律词汇｜indemnify → 弥偿】`。
- 条例来源的 `source` 形如「第71章，第9(1)条」，可在 HKeL 按章号/条号复核中英原文。

### 5. 香港 e-Legislation（T1，双语条例）

- 网页：<https://www.elegislation.gov.hk/>
- 用途：查某一条例的中英对照原文；普通法成文法的中文对应以它为准。
- 使用方式：按条例编号（Cap.）检索，切换中英文版本对照。
- 自动抓取：站点有客户端配置校验，脚本请求会被重置；目前按需手动下载，或在浏览器中导出 PDF 后交给 skill 处理。

### 6. 本机资源（离线可用）

| 路径 | 内容 | 用法 |
| :--- | :--- | :--- |
| `data/legal-terms.hk-doj.jsonl` | 英汉 55,388 个词条，含简体/繁体对应与逐条来源 | 英文查词与英文术语抽取的第一来源 |
| `data/legal-terms.hk-doj.ce.jsonl` | 汉英 39,786 个词条，含英文对应与逐条来源 | 中文查词与中文术语反查的第一来源 |
| `data/legal-terms.unterm.jsonl` | UNTERM 常用国际法术语 471 条，含 subjects 与 recordID | 国际法术语的离线参考；域不匹配时不得引用 |
| `data/npc-laws-zh.jsonl` | 375 部中国法律中文原本，3,817,738 字 | 中文查词的官方条文语境；按字面检索 |
| `data/npc-laws-zh/` | 375 个纯文本文件 | 可直接 grep 或导入其他工具 |
| `data/aligned/all.jsonl` | 8 部核心法 2,352 条中英对照 | 中文查词时给出官方条文与英文译本 |
| `data/glossary.zhang-falian.json` | 2,208 条，字段 `term / phonetic / definitionZh / definitionEn` | 美国法术语的定义与中文释义；**是释义，不是合同语境译法**，不能直接当锁定译法 |
| `sources/npc-laws-en/` | 154 份全国人大官方英文译本，按 7 类归档 | 查中国法概念的官方英文表达与英文语境；`index.csv` 可检索 |
| `sources/npc-laws-en/_pdf/` | 民法典、生态环境法典 PDF | 大部头检索用 PDF 全文 |

以上资源都在 `.gitignore` 内，换机器需自备；香港词库可用 `fetch-hk-doj.mjs` 重抓。

**真实性与完整性核验**：

- 原始返回英汉 66,278 行、汉英 78,882 行，均与网页计数一致；合并后分别为 55,388 / 39,786 个词条。
- UNTERM 本地缓存 471 条，来自 129 个检索词；未命中的 33 个词记录在 `data/legal-terms.unterm.meta.json` 的 `misses` 中。
- 中国法律中文原本：375 个 `.docx` 全部抽取成功，0 失败；2 个 `.doc` 旧格式跳过；合计 3,817,738 字。
- 核心法对齐：8 部、2,352 条、覆盖率 100%；刑法、证券法补齐了原抓取缺失的分页。
- 每条保留 `source` 字段；脚本只做 HTML 清理、同一词条多义项合并，不改写中英文内容。
- 抓取日期、行数、词条数与字段说明写入 `data/legal-terms.hk-doj.meta.json`，可复核。
- 抽查 `indemnify`、`terminate`、`force majeure`、`consideration`、`notice` 等词条，与网页检索结果一致。
- 美国法词库来自自备电子版，含个别 OCR 残行（如「使免千受罚」），只作释义参考，不作锁定译法；发现错拼以教材或词典为准。

## 三、明确不能作为中文依据的来源

| 来源 | 问题 | 正确用法 |
| :--- | :--- | :--- |
| IATE | 欧盟 24 种官方语言，**不含中文**；旧 `em-api` 路径实测 404 | 只用于英文术语在欧盟语境下的义项辨析，或查英/法/德对应 |
| EUR-Lex | 欧盟法，**不含中文** | 只用于英文法律套语的实际用法参照 |
| Black's Law Dictionary | 版权作品，无免费 API | 有订阅/纸本时人工查证并注明版次；没有就写「未核」 |
| 元照英美法词典 | 版权作品，无免费 API | 同上；注明「薛波主编，潘汉典总审订」及版次 |
| 机器翻译/模型记忆 | 无法追溯，术语易漂移 | 只能作为候选，不得作为来源引用 |

## 四、冲突怎么裁

1. **同一文书的官方译本优先参照。** 翻译中国法条文时，全国人大译本对该条文的译法有优先参照价值（但仅供参考，不具法律效力）；翻译香港条例时，HKeL 双语文本优先。
2. **域匹配优先于层级。** UNTERM 的 T1 条目若 subjects 明显不属于合同/商事，不得引用；此时 T2 的专业词典或 T3 的域内平行语料更可靠。
3. **两条 T1 冲突时，看管辖法。** 受香港法管辖的合同用香港用法；受内地法管辖的合同用内地通行译法；两条都记进模块 3。
4. **词典义与语境功能译法分开记。** 术语表里 `definition` 写词典义，`target_term` 写本文书锁定译法；两者不同不算矛盾。
5. **仍无法判断时，保留原文并加括注**，例如 `consideration（对价，普通法合同要件）`，不要用一个看似通顺但法律效果不同的词掩盖。
6. **香港词库是 T1，但香港用法不等于内地用法。** 对内地文书，优先内地通行译法；把香港对应记进模块 3（如 `indemnify`：香港「弥偿」，内地「赔偿」）。

## 五、引用纪律

- 只写**实际打开过**的来源。没查到就不写编号、不写页码、不写链接。
- 术语表 `source_ref` 至少能定位到：recordID / 条号 / 词汇表名 + 词条 / 本机文件路径 + 行号。
- 离线时来源栏统一写 `离线未核`，并在模块 3 列出需要联网复核的词。
- 同一术语在全文只允许一个 `locked` 译法；语境变体必须写清触发条件，不能随手换。
- 引用香港词库时注明：香港特别行政区政府律政司《法律词汇合并版》，并保留条目的 `source` 字段。
