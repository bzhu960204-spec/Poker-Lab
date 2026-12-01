# 用 AI 把书中的范围图转换成可导入的 JSON

这个文件夹中的三个文件，配合任意一个支持看图的 AI（ChatGPT、Claude、Copilot 等），可以把书籍或课程中的翻前范围图转成 Nutsight 能导入的文件：

| 文件 | 用途 |
|---|---|
| [chart-library.schema.json](./chart-library.schema.json) | JSON Schema。规定格式，由 `npm run gen:schemas` 自动生成 |
| [chart-library.example.json](./chart-library.example.json) | 完整示例，覆盖所有字段的用法（范围仅为演示，不是策略建议） |
| 本文件 | 操作步骤和提示词模板 |

> ⚠️ 版权提醒：书籍里的图表受版权保护。转换出的 JSON 只能自己学习使用，不要分享或提交到公开仓库。

## 操作步骤

1. 截图或拍照书中的一张或多张范围图。一次 3–6 张效果最好。
2. 打开 AI 对话，先上传 `chart-library.schema.json` 和 `chart-library.example.json`（或者把内容粘贴进去），再上传图片。
3. 复制下面的提示词，按图表实际情况修改方括号里的内容。
4. 把 AI 输出的 JSON 保存成 `.json` 文件，在 Nutsight 的 **Ranges → Import JSON** 中导入。
5. 导入时如有警告（未知手牌、频率超过 100% 等），按提示修正后重新导入。重复导入同一个库，会覆盖同 id 的图表。

## 提示词模板

```text
You are converting poker preflop range charts from the attached images into JSON.

Output ONLY one JSON object that validates against the attached JSON Schema
(chart-library.schema.json). Follow the attached example for style.

Rules:
- Top level: "kind": "chart-library", "version": 1, "name": "[Library name, e.g. MPT 6max 100bb]",
  "source": "[Book title, chapter/page]".
- One chart per image/diagram. Give each chart a stable "id" (kebab-case) and a descriptive "name".
- context:
  - gameType: [cash | mtt | sng | spin]; tableSize: [6]; effectiveStackBB: [100] (or [min, max]).
  - heroPosition: the player whose decision the chart shows. Use only:
    UTG, UTG1, UTG2, UTG3, LJ, HJ, CO, BTN, SB, BB.
    (For 6-max: UTG, HJ, CO, BTN, SB, BB. If the book says "LJ" for 6-max first position, use UTG.)
  - preflopLine: actions before hero's decision, folds omitted, as "POS:action[:size]".
    [] means hero opens first in (RFI). ["CO:raise:2.5bb"] means hero faces a CO open.
- actions: list every non-fold action shown in the legend, in legend order, with the chart's colors
  as "#RRGGBB" if visible. Keys must be fold|check|call|limp|raise|allin with an optional size,
  e.g. "raise:2.5bb", "raise:11bb", "allin". Never list fold; fold is implicit.
- rangeText: for each action, the hands in standard notation, as compact as possible:
  "TT+", "A5s-A2s", "ATs+", "KQo", "AKs:0.5". Suited hands are above the diagonal, offsuit below.
- Mixed cells: give the frequency of each action, e.g. "A5s:0.5" in one action and
  "A5s:0.25" in another. Frequencies of one hand across actions must sum to <= 1.
  If a cell is hard to express in rangeText, use "cells": { "A5o": { "raise:2.5bb": 0.5, "call": 0.25 } }.
- Read colors carefully cell by cell. Do not invent hands that are not in the image.
- If something is ambiguous, still output valid JSON and add a short explanation in the chart's "notes".
```

## 常见问题

- **混合频率读不准？** 可以让 AI 先按行输出 13×13 网格的识别结果，你核对后再让它生成 JSON。
- **同一张图里有多种加注尺度？** 每种尺度单独作为一个 action，例如 `raise:2.5bb` 和 `raise:3bb`。
- **按筹码深度分段的推/弃图（例如 8–12bb）？** 用 `"effectiveStackBB": [8, 12]`，动作用 `allin`。
