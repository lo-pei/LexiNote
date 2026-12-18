# materials/ · 本地工作材料（不入库）

本目录存放**不属于产品代码**的工作材料。`.gitignore` 里 `materials/*` 整体忽略，
只有本 README 入库——换句话说：除这一份说明外，这里的一切都不会被提交或推送。

## 当前内容（2026-12-17 整理）

| 子目录 | 内容 | 说明 |
| :--- | :--- | :--- |
| `判例测试产物/` | 4 份判决 docx（Joyvio ×2、North Carolina ×2） | skill 升级过程中的测试产物，确认无用后可整目录删除 |
| `skill安装包/` | `legal-translation-skill.zip`、`legal-case-bilingual-notes.zip`（旧版）；`legal-case-sourcing_v1.5.0.zip`、`legal-case-bilingual-notes_v1.0.11.zip`、`sentence-structure-diagram_v1.8.0.zip`（判例研读技能套件，2026-12-18） | 技能包的完整安装包原件（含语料与脚本）；产品内的「可选技能库」以 `skills/` 收录夹为准，这些留作离线分发 |
| `work_joyvio/` | Joyvio 判例翻译的 Python 脚本与中间稿 | 一次性翻译工作区，留档备查 |

## 收录规则

- 新的**临时材料**——判决测试稿、翻译中间产物、一次性脚本、外部下载——一律放这里，
  不要再堆到仓库根目录；
- 需要**跟随产品走**的技能文本放 `skills/` 收录夹（那部分入库，见 `skills/README.md`）；
- 需要入库的其余文档放 `docs/`；
- 本目录内的文件随时可以自行删除，不影响任何代码。