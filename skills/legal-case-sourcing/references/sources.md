# 来源清单与实测状态

> 本表所有状态均为 **2026-11-16 实测**。判例收录情况变化快，用前对关键来源做一次 `HEAD` 复核。
> 记号：200=可用；302→error=结构对但该案未收录；403=拦截；410=已下线。

## 一、美国最高法院（`卷 判例集缩写 页`，如 400 U.S. 25）

| 来源 | URL 构造 | 实测 | 可否作底本 | 说明 |
|---|---|---|---|---|
| **GovInfo** | `govinfo.gov/content/pkg/USREPORTS-{vol}/pdf/USREPORTS-{vol}-{page}.pdf` | **200** | ✅ 首选 | 美国政府出版局（GPO）官方电子版。**页码不补零**：`-25`、`-1` 有效，`-5` 若该卷未收该页则 302→`/error` |
| **LOC（国会图书馆）** | `tile.loc.gov/storage-services/service/ll/usrep/usrep{vol:03d}/usrep{vol:03d}{page:03d}/usrep{vol:03d}{page:03d}.pdf` | **200** | ⚠️ 次选 | 官方扫描件。**卷与页均补零至 3 位**（`usrep400/usrep400025`）。实测页码标记严重失真：16 页只检出 2 处，多处误作 25 |
| GovInfo 详情页 | `govinfo.gov/app/details/USREPORTS-{vol}/USREPORTS-{vol}-{page}` | 200 | — | 给人看的页面，含元数据 |
| GovInfo MODS | `govinfo.gov/metadata/pkg/USREPORTS-{vol}/mods.xml` | 200 | — | 整卷书目元数据（245KB/卷），可取正式案名与判决日期 |
| **康奈尔 LII** | `law.cornell.edu/supremecourt/text/{vol}/{page}` | 200 | ❌ | 正文在 `div.bodytext` 内的 `<p>` 序列，可抽 65 段。**无页码、无脚注标记**，不能做 pin cite |
| **Harvard CAP** | `static.case.law/us/{vol}/cases/{page:04d}-01.json` | 200 | ❌ | 结构化 JSON：`casebody.head_matter` + `opinions[]`（含 `type`/`author`/`text`）。**页码为 4 位补零**。文本最干净（0.9763）但无页码无脚注 |
| CAP 卷内清单 | `static.case.law/us/{vol}/CasesMetadata.json` | 200 | — | 2.1MB/卷，1567 条，含 `file_name` 与全部平行引注。**这是定位的最可靠入口** |
| Justia | `supreme.justia.com/cases/federal/us/{vol}/{page}/` | **403** | ❌ | 全站拦非浏览器 UA |
| CourtListener | `courtlistener.com/opinion/{id}/{slug}/` | **202 空 body** | ❌ | Cloudflare 挑战。API v4 匿名亦 401 |
| WorldLII | `worldlii.org/us/cases/federal/USSC/{year}/{n}.html` | **403** | ❌ | — |
| Casetext | `casetext.com/case/{slug}` | **410 Gone** | ❌ | 已并入 Thomson Reuters，**不要再列进结果** |
| SooperKanoon | `sooperkanoon.com/case/createfile/...` | **403** | ❌ | — |
| supremecourt.gov 滑页 | `supremecourt.gov/opinions/slipopinion/{term}` | **403** | ❌ | 最新_term 亦 403，需交互 |
| 合订本 | `supremecourt.gov/opinions/boundvolumes/{vol}bv.pdf` | **403** | ❌ | — |
| **Burger Court DB（WUSTL）** | `supremecourtopinions.wustl.edu/files/opinion_pdfs/{year}/{docket}.pdf` | 200（**需 Referer**） | ❌ **非判决** | 缺 `Referer: http://supremecourtopinions.wustl.edu/` 返回 **0 字节**。内容是**首席大法官办公室信件与会议备忘录**，属学术研究材料 |

### 1.1 一条最容易被误判的坑

`69-50.pdf`（North Carolina v. Alford 在 WUSTL 的档）首段是：

```
The Burger Court Opinion Writing Database
North Carolina v. Alford
400 U.S. 25 (1970)
```

看起来像判决书封面，第二页起才是 `CHAMBERS OF THE CHIEF JUSTICE` 的手写体信件扫描（`Re: No. 50 - North Carolina v. Alford / Dear Byron: Please join me.`）。**它是草案流转记录，不是判决正文。** 判定依据：与判决正文的同源度仅 **0.045–0.049**（实测），且不含 syllabus、不含正式判词结构。

### 1.2 「三源齐缺」= 该卷未收录，不是脚本错

`597 U.S. 215`（Dobbs v. Jackson Women's Health Org., 2022）在本轮的实测结果是**三家官方源全空**：

| 源 | 结果 |
|---|---|
| GovInfo | `USREPORTS-597-215.pdf` → 302 → `/error`（HTTP 200） |
| LOC | `usrep597215.pdf` → 404 |
| CAP | `us/597/cases/0215-01.json` → 404 |

**判读**：这不是 URL 构造有误，而是 2022 年这一卷尚未进入 GPO 定稿流程（U.S. Reports 出书滞后于判决数年）。**遇到三源一致缺，先查卷年 vs 判决年，不要反复改 URL 试错。**

**兜底可用**：CourtListener 的**静态存储直链**可下，且是本轮唯一成功的 Dobbs 来源——

```
https://storage.courtlistener.com/pdf/{yyyy}/{mm}/{dd}/{case_slug}.pdf
→ 200 / 1,222,520B / 213 页 slip opinion
```

注意与检索页的差别：`storage.courtlistener.com/pdf/...` **200 可用**，而 `courtlistener.com/opinion/...` 页面 202 空 body、`/api/rest/v4/search/` 匿名 401。**只有存储直链这一条路是通的。**

## 二、联邦上诉 / 地区法院

| 来源 | URL 构造 | 实测 |
|---|---|---|
| GovInfo USCOURTS | `govinfo.gov/content/pkg/USCOURTS-{court}-{docket}/pdf/USCOURTS-{court}-{docket}-0.pdf` | 结构可用；**未收录的案号 302→`/error`**，须先确认存在 |
| Harvard CAP | `static.case.law/{slug}/{vol}/cases/{page:04d}-01.json` | slug 实测：`f2d` `f3d` `f-supp` `f-supp-2d` `f-supp-3d` `s-ct` `l-ed-2d` 均 200；**`l-ed` 为 404**；**`ny-2d` 200**（见 2.1） |

### 2.1 CAP slug **不是**「去点号换连字符」——纽约州是反例

早期版本的本文件写过「判例集缩写去点号、去空格、全小写」，按此推导 `N.Y.2d` 应为 `n-y-2d` 或 `ny2d`。**实测四个候选全 404**：

| 尝试 | 结果 |
|---|---|
| `n-y-2d` | 404 |
| `n.y.2d` | 404 |
| `ny2d` | 404 |
| `new-york-2d` | 404 |
| **`ny-2d`** | **200**（`31 N.Y.2d 121` → 61,659B JSON） |

可用规律：`U.S.`→`us`、`F.3d`→`f3d`、`F. Supp. 3d`→`f-supp-3d`、`S. Ct.`→`s-ct` 确实按去点号拼接；但**纽约州把 `N.Y.` 压成 `ny` 再加序号后缀 `-2d`**。`CAP_SLUG` 已按实测补入 `n.y.2d` / `ny2d` / `ny.2d` → `ny-2d`，**未实测过的州 reporter 不要凭直觉填**，宁可先跑一次探活。

`N.Y.2d` 之外，CAP 对本轮的 `286 N.E.2d 454`（`ne-2d`）与 `335 N.Y.S.2d 64`（`n-y-s-2d` / `nys-2d`）**均 404**，即同一案只有官方引注那一个 reporter 有档，平行引注不能用来做交叉核验。

## 三、纽约州上诉法院（`卷 N.Y.2d 页`）

| 来源 | URL 构造 | 实测 |
|---|---|---|
| **nycourts 精选判例库** | `nycourts.gov/reporter/archives/{case_short}.htm` | 200，**但只收 102 个经典案例** |
| nycourts 3d series | `nycourts.gov/reporter/3dseries/{year}/{year}_{slipno:05d}.htm` | **基本不可用**（见 3.1） |
| Harvard CAP | `static.case.law/ny-2d/{vol}/cases/{page:04d}-01.json` | 200，全文完整但**无页码标记** |

### 3.1 nycourts 的 200 是假的：11,038B 外壳页

`archives.htm` 实测共 **102** 个链接，含 `babcock_jackson.htm`（32,131B，正文完整、含 `[*473]`–`[*487]` 页码标记、`FULD, J.` 署名），**不含 Neumeier**。

不存在的路径**不返回 404**，而是返回一个 **11,038B 的 404 外壳页且 HTTP 状态码仍是 200**：

- `archives/neumeier_kuehner.htm` → 11,038B
- `3dseries/1972/` 及 `1972_07200`–`1972_07299` 全段 → 均 11,038B
- `New_Search_Archives.shtml`、`3dseries/index.htm` → 亦 11,038B（这几个是本来就无效的猜路）

**判据只能是字节数或内容**，不能看状态码。可靠性排序：`>20,000B` 才可能是真页面；`11,038B` 一律视为不存在。这一点和 GovInfo 的 `302→/error`（状态 200）是同一类陷阱，但表现成固定字节数。

该站只提供 HTML，**没有 PDF**。要做 PDF 只能本地转（本机无 Chrome，用 Edge：`msedge --headless=new --no-pdf-header-footer --print-to-pdf=...`，注意 `--no-header-footer` 是无效参数，用了会把 URL 与日期打进页脚）。

## 四、英国 / 欧盟

| 来源 | URL | 实测 |
|---|---|---|
| **Find Case Law（国家档案馆）** | `caselaw.nationalarchives.gov.uk/{court}/{year}/{num}`，PDF 加 `/data.pdf` | 200；PDF 423KB 可下。标题在 `<h1>`，中立引注在 `.neutral-citation` 区 |
| BAILII | `bailii.org/uk/cases/{court}/{year}/{num}.html` | 200 |
| EUR-Lex | `eur-lex.europa.eu/legal-content/EN/TXT/PDF/?uri=CELEX:{celex}` | 200，1.7MB PDF |

英国判决以**中立引注**标识（`[2023] EWCA Civ 1`），它直接映射为 URL 路径 `/ewca/civ/2023/1`。欧盟用 CELEX 号（`62018CJ0311`）。

## 五、检索 API

| 接口 | 说明 |
|---|---|
| `POST https://api.govinfo.gov/search?api_key=KEY` | body 必含 `offsetMark`（首页写 `"*"`），缺了返回 **400**。`DEMO_KEY` 可试但限额极低 |
| `GET https://api.govinfo.gov/packages/USREPORTS-{vol}/summary?api_key=KEY` | 200，卷级元数据 |
| `GET https://api.case.law/v1/cases/?cite=...` | **301**，需正式 key |
| CourtListener API v4 | 匿名 **401** |

## 六、请求头要点

```
User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36
Accept-Language: en-US,en;q=0.9
Referer: http://supremecourtopinions.wustl.edu/   ← 仅学术站需要
```

裸 `python-requests/x.y` 的 UA 会触发 403 与「返回定制错误页」。抓完必查 `size > 0` 与 `Content-Type`。