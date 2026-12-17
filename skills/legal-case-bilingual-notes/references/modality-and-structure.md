# 情态强度与逻辑骨架

## 一、情态动词：先判功能，再选中文

英文情态动词在合同里至少有四种功能：**设定义务、授予权利、表示许可、表示条件或将来**。同一个 `shall` 在不同位置功能不同。

| 英文 | 功能 | 中文候选 | 强度 | 备注 |
| :--- | :--- | :--- | :--- | :--- |
| shall + 动词 | 设定义务 / 承诺 | 应、须、应当、有义务 | 强 | 合同常用「应/须」；法律法规用「应当」；不要译成「将」 |
| shall not | 禁止 | 不得、不应 | 强 | 「不得」强于「不应」 |
| must | 强制要求 | 必须 | 最强 | 中文法律文本中少用，出现时要保留其强调 |
| must not | 绝对禁止 | 不得、严禁 | 最强 | 按文体选 |
| may | 授予许可 / 裁量 | 可、可以、有权 | 中 | 不表示「可能」；「可能」是可能性，不是许可 |
| may not | 禁止（多数）或「可能不」（少数） | 不得 / 可能不 | 视上下文 | 看主语与语境；合同义务条款里通常是禁止 |
| should | 建议 / 软义务 | 宜、应当 | 弱至中 | 法规中少用；合同里常是软性要求 |
| will | 将来 / 声明 | 将 | 无义务强度 | 不译「应」；但 `will` 在某些合同里被当作承诺，需看定义条款 |
| shall be entitled to | 授权 | 有权 | 权利 | 与 `may` 接近，但更正式 |
| shall be deemed | 拟制 | 视为 | 强 | 不译「被认为」 |
| is required to | 义务 | 须、应 | 强 | 与 shall 同档 |
| undertakes to | 承诺 | 承诺、保证 | 强 | 注意与 warranty 区分 |

**关键陷阱：条件从句里的 shall。**
`If the Buyer shall fail to pay...` 里的 `shall` 不设定义务，而是条件句式的一部分，应译「若买方未能付款……」，不能译「若买方应未能付款……」。
判断方法：`shall` 出现在 `if / when / unless / until / in the event that` 引导的从句里，且主语不是义务主体时，按条件处理。

**中文体例一旦选定，全文统一。** 建议在术语表里单列一行 `情态映射`，例如：

```text
shall → 应（合同）/ 应当（法规）
shall not → 不得
may → 可
must → 必须
should → 宜
```

不要在同一份合同里「应」「须」「应当」混用表达同一强度。

## 二、逻辑标记：每个词都有固定功能

| 英文 | 功能 | 中文候选 | 常见误译 |
| :--- | :--- | :--- | :--- |
| provided that | 但书（限制主句）或条件（若） | 但……；若…… | 一律译「假如」，把但书变条件 |
| provided, however, that | 但书 | 但…… | 同上 |
| notwithstanding | 优先 / 不受……限制 | 尽管……；不受……限制 | 译「虽然」，削弱优先效力 |
| subject to | 以……为条件 / 受……约束 / 在……前提下 | 以……为条件；受……约束；遵守…… | 一律译「根据」 |
| save as / save for | 例外 | 除……外 | 译「节省」 |
| except as otherwise provided | 例外 | 除另有规定外 | 拆成两句，丢掉「另有」 |
| without prejudice to | 不影响（权利/主张） | 不影响…… | 译「没有偏见」 |
| to the extent that | 范围 / 条件 | 在……范围内；如果…… | 一律译「在一定程度上」，模糊范围 |
| in the event that | 条件 | 若、如 | 译「在事件中」 |
| unless | 否定条件 | 除非 | 译「如果不」，改变否定对象 |
| in respect of / with respect to | 对象 | 就……；关于…… | 译「尊敬」 |
| pursuant to | 依据 | 依据、按照 | 译「追求」 |
| hereunder / herein / hereof | 指代 | 本协议项下 / 本协议中 / 本协议的 | 译「在此之下」 |
| thereto / thereof | 指代 | 对此 / 其 | 指代不明时宁可重复名词 |
| as the case may be | 择一 | 视情况而定 | 译「按可能的情况」 |
| from time to time | 时间 | 不时 | 译「从时间到时间」 |
| including but not limited to | 开放列举 | 包括但不限于 | 删成「包括」，缩小范围 |

## 三、逻辑骨架写法

对每个长句，先用骨架记逻辑，再落中文：

```text
条件 A：
限制 B：
义务 / 权利 / 后果 C：
但书 D：
优先 E：
指代：
```

示例原文：

> Notwithstanding Clause 8, if the Seller fails to deliver the Goods by the Delivery Date, the Buyer may, subject to Clause 10, terminate this Agreement by notice, provided that such notice is given within thirty (30) days after the Delivery Date.

骨架：

```text
优先 E：Notwithstanding Clause 8（第 8 条不阻却本句）
条件 A：if the Seller fails to deliver by the Delivery Date
限制 B：subject to Clause 10（以第 10 条为条件）
权利 C：Buyer may terminate by notice
但书 D：provided that notice within 30 days after the Delivery Date
指代：such notice = the notice of termination
```

译文：

> 尽管有第 8 条，若卖方未在交付日交付货物，买方可在遵守第 10 条的前提下，经通知终止本协议，但该通知须在交付日后三十（30）日内发出。

回勾：E ✓ A ✓ B ✓ C ✓ D ✓ 指代 ✓。

## 四、拆句与归位

英文长句拆成中文短句时，按以下顺序归位：

1. **先定主句**：谁、做什么、什么法律效果。
2. **条件前置**：中文习惯「……的，……」或「若……，则……」，条件放前。
3. **例外与但书后置**：用「但……除外」「但……须……」接在主句后。
4. **优先条款置前**：`notwithstanding` 放在句首最清楚。
5. **指代显名**：`such notice`、`the foregoing`、`it` 在中文里宁可重复「该通知」「前述事项」，不要用多个「其」。

拆句后逐项检查：

- [ ] 条件是否带全了主体、时间、否定？
- [ ] 例外是指向整个主句，还是只修饰某个词？
- [ ] 但书是排除结果，还是附加条件？
- [ ] `notwithstanding` 的范围是整份协议、某一条，还是某一句？
- [ ] `subject to` 是优先适用，还是停止条件？
- [ ] 并列项是否共享同一个情态或条件？拆开后是否各自带上了？
- [ ] 代词指代是否唯一？
- [ ] 数字、期限、百分比、币种是否原样保留？

## 五、中文语序不是英文语序

英文法律句常把条件、例外、保留层层后置；中文如果照搬，会变成「一句话读到尾还不知道谁必须做什么」。可行的重排：

- `Notwithstanding E, if A, X shall do C, provided that D.`
  → 「尽管有 E，若 A，X 应做 C，但 D 除外。」
- `X shall, subject to B, do C.`
  → 「在遵守 B 的前提下，X 应做 C。」
- `X shall not do C except to the extent permitted by B.`
  → 「除 B 允许的范围外，X 不得做 C。」

重排只动语序，不动逻辑关系；每一项都要能在译文里找到对应位置。
