# 最终版审阅记录

审阅对象：`sample/North Carolina v. Alford, 400 U.S. 25 (1970) 判决文书英汉对照翻译.docx`（与工作区同名文件一致）。

## 0. 双文件交付

- 原件：`判例_North Carolina v. Alford, 400 U.S. 25 (1970) 判决书（美国最高法院判决书）.pdf`
- 译文：`North Carolina v. Alford, 400 U.S. 25 (1970) 判决文书英汉对照翻译.docx`
- 源文件闸门：无源文件/URL/文本时不翻译；`scripts/intake_source.py` 负责提取。

## 1. 页面与总体

| 项目 | 结果 |
| :--- | :--- |
| 页数 | 26 页 |
| 空白页 | 0 |
| 纸张/页边距 | A4；左 2.4cm，右/上/下 2.2cm |
| 首页 | 封面 + 底部四色图例 |
| 正文起始 | 第 2 页，`正文` 标题后接 ¶1 |
| 页眉 | `NORTH CAROLINA v. ALFORD · 400 U.S. 25 (1970)　|　英汉对照 · 刑诉术语详注` |
| 页脚 | `— N —` |

## 2. 结构计数

| 项目 | 结果 |
| :--- | :--- |
| 段落总数 | 225 |
| 表格 | 2（附录一术语表、附录二通俗化自检表） |
| 真实脚注 | 14 条 |
| 英文原文下划线 | 0 |
| `[G#]` 角标 | 0 |
| “附录四” | 0 |
| “词义辨析” | 0（旧表已删，红块无此条） |
| 405 F. 2d 引注红块 | 0 |
| 附录 | 附录一、附录二、附录三（连续） |
| 附录三长难句 | 20 句；先按难度选最难，最终按 ¶ 顺序排列 |
| 绿色词汇块 | 19 个 |
| 蓝块单字术语 | 0（单字词均已移入绿块） |
| 绿块“日常义”/¶ 出处 | 0 |
| 英文段 >250 词 | 0 |

## 3. 正文与注释

- ¶1 起为英文段 + 中文段；英文段首 `¶  N　`，中文段不重复 ¶ 号。
- 英文 11pt `#555555`，中文 11pt 宋体黑色；行距 1.3；英文段前 6pt/段后 2pt，中文段后 8pt。
- 术语只在首次解释处加粗并加上标 ①②；后文重复不再加粗/加上标。
- 蓝块：只收两个及以上单词的术语；单字词（indictment、prosecutor、panel、affirm、jury、sentence、dictum、misdemeanor、statute、judgment、duress）已移入绿块。
- 红块：`①难句：` + 完整英文句子 + 语法分析；无下划线、无省略号截断、无“词义辨析”。
- 绿块：`词汇` 标题 + `①...` 每条一行；只写 IPA、词性、法律义、用法；不写日常义、不写 ¶ 出处；同一词只出现一次。
- 绿块校订：每条必须在本段英文中有对应词形；序号按本段首次出现位置排列。counterproductive、arid 从 ¶15 移到 ¶25；¶15 改为 entered→rational→affirmance；¶14 改为 coercion→find/finding；¶14 第二部分改为 panel→invalidation→offer→impermissibly；¶17 改为 judgment→conviction；¶18 改为 negatived→observe；¶24 第一部分单列 entry；¶30 改为 unconstitutional→albeit。
- 蓝色标签校订：capital crime / capital offense；amici curiae（复数）；effective assistance of counsel；总检察长改为代表上诉人。
- 蓝块序号校订：¶1 按段内首次出现重排为 capital crime→life imprisonment→death penalty→guilty plea→trial court→habeas corpus，并同步中英文上标。
- 红块引文校订：¶4 引文 `crime; or` 按原文改为 `crime, or`；其余红块引文与所在英文段逐字一致。
- enter 家族覆盖：¶14 第二部分、¶17、¶18、¶21、¶24 第二部分、¶30、¶31 的绿块均补入本段语境条目；`check_docx.py` 逐段检查 enter/entered/entering/entry 覆盖。
- 块顺序：每段绿→蓝→红；¶14 第一部分块在 C1 后，第二部分块在 C2 后；¶24 第一部分绿/蓝块在 C1 后，第二部分绿/蓝/红块在 C2 后。
- 新增词汇：coercion（¶14）、took the stand（¶13）、in light of（¶24）；¶20 删除重复 coercion。
- enter：¶2 绿块汇总全部法律搭配；¶15 绿块新增 entered 语境条目；¶24 绿块新增 entry 名词条目。
- 脚注：真实页底脚注，正文 `[N]` 与页底 `[N]` 一致；14 条。

## 4. 段落拆分

| 段 | 原词数 | 拆分后 | 中文 |
| :--- | :--- | :--- | :--- |
| ¶14 | 412 | 201 + 216 | 同步拆分，逐字比对一致 |
| ¶20 | 337 | 166 + 171 | 同步拆分，逐字比对一致 |
| ¶24 | 254 | 126 + 135 | 同步拆分，逐字比对一致 |

- 顺序：英文上、中文上、英文下、中文下。
- 块按拆分部分分别放在各中文段之后；每部分内部顺序为绿→蓝→红。
- `E1+E2` 与原文英文逐字一致；`C1+C2` 与原文中文逐字一致。

## 5. 关键位置

- 封面图例：第 1 页底部；`图例　　■ 蓝色：术语　■ 浅红：语法／难句　■ 浅绿：词汇　■ 深红：[1] 脚注`。
- `brief` 绿块：位于 ¶10 中文译文/法庭之友术语块之后、`MR. JUSTICE WHITE delivered the opinion...` 之前（第 5 页底部；意见声明在第 6 页）。
- 附录三：第 25 页起；标题下边框与其他附录一致（`#1F3864`、sz 10）。
- 附录三 20 句顺序（¶ 非降序）：¶1、¶2、¶3、¶4、¶14（That court）、¶14（In reaching）、¶14（By this standard）、¶15（That he would）、¶15（The standard）、¶20、¶21（In Lynch）、¶21（The Court expressly refused）、¶22（The issue）、¶22（Implicit）、¶24（Nor can）、¶24（When his plea）、¶25、¶30（Last Term）、¶31（And, without）、¶31（With these factors）。

## 6. 2(a) 译文

> （a）体现被告在现有可选方案中作出**自愿且明智的选择**①的**有罪答辩**——尤其是在被告有**合格律师**②代理的情况下——即使该答辩是为避免可能的死刑而作出，也不属于**第五修正案**③意义上的“受强迫”。布雷迪诉美国案，397 U. S. 742。见第 31 页。

## 7. 结论

- 结构、颜色、字号、脚注、附录、拆分、命名均符合用户最新要求。
- `scripts/check_docx.py` 全部通过。
- 唯一需注意：工作区仍保留多份旧版本；正式交付以规范命名的 `North Carolina v. Alford, 400 U.S. 25 (1970) 判决文书英汉对照翻译.docx` 为准。
