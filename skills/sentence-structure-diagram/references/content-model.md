# 内容模型 · JSON 字段与断句规范

## 一、顶层字段

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `header.title` | string | 是 | 页眉主标题，如「长难句结构拆分」 |
| `header.subtitle` | string | 否 | 紧随标题的浅色副题，如「· 主句 + 三层从句」 |
| `header.right` | string | 否 | 右上角小字，默认 `SENTENCE STRUCTURE` |
| `overview` | string（**原始 HTML**） | 否 | 原句总览。可用 `<span class="mk">1</span>` 插编号、`<i>` 斜体、`<b>` 加粗（`<b>` 在样式里是常规字重+深色，用于轻度强调） |
| `zones.overview` | string | 否 | 总览区标题，默认「原　句」 |
| `zones.tree` | string | 否 | 拆解区标题，默认「逐层拆解」 |
| `tree` | array | 是 | 拆分树，见下 |
| `notes` | array | 否 | 页脚条目 `[{"k":"读　法","v":"..."}]`，`k` 会加粗，条目之间自动换行 |

## 二、树节点（tree[] 的元素）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `no` | string | 层级编号，画成描边圆圈。**留空则不画圆**，标题自动缩进对齐（用于「句首状语」这类不编号的层） |
| `label` | string | 层级名：主句 / 定语从句 / 原因状语从句 / 条件状语从句 / 宾语从句 / 非限制性定语 … |
| `note` | string | 层级名后的灰色说明，**写「修饰谁」**：`修饰 Jackson——说明"该案要求什么"` |
| `lines` | array[array[seg]] | 该层的文本行。**一行一个数组**，未超宽就不要拆行 |
| `children` | array[node] | 子层。子层整体缩进并生成一条左侧竖线，天然形成树形。建议不超过 4 层 |

## 三、片段（seg）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `text` | string | 英文原文片段，**含标点**。词间用普通空格，不要首尾空格 |
| `label` | string | 成分名，画在小圆角框里。见下方命名表 |
| `em` | bool | 斜体，用于案名（`United States v. Jackson`）、书名、拉丁词 |
| `lft` | bool | 标签左对齐到单词起点。用在**行首窄词**（which / because / if），否则标签会向左侧溢出压住层级竖线 |

### 成分命名表

统一用这几种，括号里补关键信息：

| 类别 | 写法 |
| --- | --- |
| 句子成分 | 主语 / 谓语 / 宾语 / 宾语补足语 / 表语 |
| 修饰成分 | 定语（后置定语） / 状语（时间状语、方式状语、条件状语） / 同位语 |
| 连接词 | 从属连词 / 并列连词 / 关系代词 |
| 特殊 | 插入语 / 引证（同位语） / 独立主格 |

括号补充示例：`宾语（案名）`、`宾语（指 Jackson）`、`后置定语（修饰 invalidation）`、`方式状语（by + 名词）`。

## 四、断句四条硬规矩

1. **一条 line 只放一层**，不要把两层挤在同一行。
2. **一行 3–5 个片段最舒服**，超过 6 个必然标签打架，拆行。
3. **断行只断在成分边界**，绝不断在词组中间（`of the North Carolina / statutory framework` 是错的）。
4. **每个片段必须能在原文中被一条下划线连续覆盖**，跨行的片段说明切分点选错了。

## 五、从原文到 tree 的映射（以示例句为例）

```
In reaching its conclusion,            → 独立节点（无编号）：时间状语
the Court of Appeals … (1968),         → 节点 1：主语 / 谓语 / 宾语 / 同位语
  which the court read to require …    → 节点 2（children of 1）：修饰 Jackson
    because North Carolina statutes …  → 节点 3（children of 2）：说明为何应认定无效
      if a guilty plea was offered …   → 节点 4（children of 3）：限定 the promise
```

判断"挂在哪"的方法：把从句去掉，看剩下哪句话读不通——读不通的那个成分就是它的宿主。
`which` 从句去掉后 "relied on Jackson" 仍成立，说明它补充的是 Jackson 而非主句动作；
`because` 从句去掉后 "require invalidation" 缺少理由，所以挂在 invalidation 上。

## 六、总览（overview）写法

一句话原样排印，不删词、不改标点，只在每个从句起始处插编号：

```html
<span class="mk">1</span>In reaching its conclusion, the Court of Appeals relied heavily on
<i>United States v. Jackson</i>, 390 U. S. 570 (1968),
<span class="mk">2</span>which the court read to require …
```

编号必须与 `tree` 里的 `no` 一一对应，读者才能把总览和拆解对上。

## 七、批次文件（--batch 的输入）

```json
{
  "name": "long-sentences-demo",
  "items": [ { 完整 doc 1 }, { 完整 doc 2 } ]
}
```

| 字段 | 说明 |
| --- | --- |
| `name` | 批次名，同时是**默认文件前缀**（可用 `--prefix` 覆盖） |
| `items` | 文档数组，**数组顺序 = 出图顺序 = 文件名序号**，中途不要插入或删除已交付的条目 |
| `items[].slug` | 可选。给该张加可读后缀：`前缀-02-eighth-amendment.png`。序号始终在最前，不影响排序 |
| `items[].source` | 可选。原句纯文本，只用于写进 `manifest.csv` 的「句子」列，不参与排版 |

顶层也可以直接是数组（没有 `name`），此时批次名取文件名。

`--dir` 模式不需要批次文件：目录里的每个 `*.json` 就是一份 doc，按文件名自然序读取，
文件名本身不参与命名规则，产物一律重新按 `前缀-序号` 编号。
