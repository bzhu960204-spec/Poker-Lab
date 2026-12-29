# Nutsight — 设计文档 (v0.2)

> Nutsight = **Nuts**（坚果牌）+ **Insight**（洞察）
> 状态：已确认，进入实施 ｜ 日期：2026-11-30
> 文档语言：中文；代码、标识符、UI 文案：英文

---

## 1. 目标与范围

### 1.1 项目目标

做一个本地运行的 Web 应用，用于**赛后复盘与学习**德州扑克（No-Limit Hold'em），主要功能：

1. 导入线上手牌历史（Hand History，HH），解析、存储、检索，并可以逐街回放。
2. 提供学习辅助工具：13×13 范围图、权益计算、Push/Fold Nash、ICM、HUD 统计、底池赔率等速算工具。
3. 把实际打法和参考范围做对比，自动标出偏离。
4. 支持把书籍或课程内容（如《Modern Poker Theory》里的范围图）用 AI 转成规定格式的 JSON 后导入。

### 1.2 非目标 / 合规边界（重要）

- **只做赛后复盘，不做实时辅助（RTA）。** PokerStars、GGPoker 等平台都明确禁止游戏过程中使用求解器、范围图建议、权益计算等实时辅助，违规可能封号。
  - 不读取客户端窗口或内存，也不监听客户端正在写入的 HH 目录。
  - 只支持用户**手动导入**文件或粘贴文本。
- **不内置受版权保护的书籍内容。** 例如 MPT 书中的范围图，由用户自行转换后导入本地使用。项目仓库和发布包里不包含这类数据。
- v1 只支持 No-Limit Hold'em；PLO 和 Limit 不在范围内（数据模型留了扩展余地）。

---

## 2. 调研结论摘要

| 主题 | 结论 | 对设计的影响 |
|---|---|---|
| 手牌历史标准 | 没有被各平台普遍采用的标准。**Open Hand History (OHH)**（[hh-specs.handhistory.org](https://hh-specs.handhistory.org/)）是唯一公开的 JSON 规范，但原生支持它的平台很少 | 内部模型**以 OHH 为基础**；PokerStars 和 GG 的文本都转成 OHH，也支持导入和导出 OHH JSON |
| PHH 格式 | **Poker Hand History (PHH)**（[phh.readthedocs.io](https://phh.readthedocs.io/)）是多伦多大学提出的 TOML 格式，学术和开源数据集（[uoftcprg/phh-dataset](https://github.com/uoftcprg/phh-dataset)，含 WSOP 名局、Pluribus 对局及大量匿名线上牌局）都用它；单手 `.phh`，多手 `.phhs` | 只导入、转换成 OHH；用 `smol-toml` 解析 TOML；只支持德州（`NT` / `FT`） |
| PokerStars HH | 文本格式，多年稳定。结构依次是：Header、Table、Seat、Blinds、`*** HOLE CARDS ***`、各街、`*** SUMMARY ***` | 用逐行状态机解析 |
| GGPoker HH | 和 PokerStars 类似（`Poker Hand #HD…` / `#TM…`）。对手名是哈希，Hero 显示为 `Hero`；有 Rake、Jackpot / Cash Drop、Run-it-twice、保险等额外行；通过 PokerCraft 导出 | 单独写一个解析器，与 PokerStars 共用基类；**需要真实样本**才能开发 |
| 开源 HH 解析器 | 没有维护良好的 TypeScript 版 PokerStars/GG 解析器（现有的不是过期就是只支持 Bovada） | 自己实现 |
| 牌力评估 | pokersolver 太慢；Two-Plus-Two 查表要约 130MB，不适合浏览器；PokerHandEvaluator 是 C++ 实现 | 自己用 TypeScript 写位运算 + 查表的 7 张牌评估器，目标 ≥ 5M evals/s |
| 求解器 | postflop-solver / wasm-postflop 是 AGPL-3.0 且已停更；TexasSolver 是 AGPL-3.0，仍在维护；没有成熟的开源翻前求解器 | v1 只自己实现 Push/Fold Nash；翻后求解放到后期，可选 |
| 范围语法 | 通用文本语法：`TT+, AKs, A5s-A2s, KQo, AhKh`；带权重的写法有 `AKs:0.5` 和 `[50]AKs[/50]` 两种 | 写一个宽松的解析器，统一转成 169 格 / 1326 组合的权重表 |
| HUD 统计 | 以 PT4 / HEM 的定义为准，边界情况（walk、limp 等）各工具不完全一致 | 文档中明确我们自己的口径（见 §8） |

---

## 3. 技术选型

| 层 | 选型 | 理由 |
|---|---|---|
| 语言 | **TypeScript**（strict） | 前端和计算核心用同一种语言；核心库可以在 Web Worker 里运行 |
| 工程结构 | **npm workspaces** monorepo | 把纯逻辑核心和 UI 分开，核心可以独立测试；不需要额外安装 pnpm |
| 前端 | **React 19 + Vite** | 生态成熟，开发体验好 |
| UI | **Tailwind CSS v4**（以后按需引入 shadcn/ui） | 写起来快 |
| 状态 | **Zustand** | 轻量 |
| 路由 | **React Router** | — |
| 本地存储 | **SQLite 文件**（Node 自带的 `node:sqlite`），由本地服务 `apps/server` 读写 | 数据是一个真实文件（`~/Nutsight/nutsight.db`），不受浏览器清理、换浏览器或换端口影响，复制即备份；服务只监听 127.0.0.1，数据仍只留在本机；无需编译原生依赖 |
| 重计算 | **Web Worker**（通过 **Comlink**） | 权益计算和 Nash 求解不会卡住 UI |
| 校验 | **Zod** + 导出的 **JSON Schema** | 导入时校验 JSON；JSON Schema 可以直接交给 AI 作为转换模板 |
| 测试 | **Vitest**；E2E 测试后期用 Playwright | — |
| 代码规范 | ESLint + Prettier | — |

> 只有一个本地服务（`apps/server`），负责数据库读写、快照，以及在生产模式下提供前端页面；所有计算仍在浏览器里完成。以后如果要做桌面版（Tauri），可以沿用同一个 SQLite 文件和表结构。（v0.2 初版用的是浏览器 IndexedDB，见决策记录 #6。）

---

## 4. 总体架构

```
┌────────────────────────── apps/web (React) ──────────────────────────┐
│ Pages: Import │ Hands │ Replayer │ Ranges │ Equity │ Nash/ICM │ Stats │ Tools │
│        └── query cache (useApi) ── fetch /api ── Web Workers          │
└──────────────┬────────────────────────────────────┬──────────────────┘
               │ imports                            │ HTTP /api (127.0.0.1)
               │                  ┌─────────── apps/server (Node) ──────────┐
               │                  │ api.ts     JSON API                     │
               │                  │ store.ts   SQLite (~/Nutsight/*.db)     │
               │                  │ snapshots  backups/ (auto + manual)     │
               │                  │ static.ts  serves apps/web/dist (prod)  │
               │                  └─────────────────────┬───────────────────┘
               │                                        │ imports (types)
┌──────────────┴───────── packages/core (pure TS) ──────┴──────────────┐
│ cards/      Card, Deck, combos (1326), hand classes (169)            │
│ eval/       7-card evaluator                                          │
│ range/      range parser/serializer, weighted ranges, chart model     │
│ equity/     hand-vs-hand / range-vs-range (enum + Monte Carlo)        │
│ hh/         model (OHH-based), parsers: pokerstars, ggpoker, ohh, phh │
│ replay/     hand state machine (pot, stacks, positions per action)    │
│ stats/      HUD stat engine                                           │
│ icm/        Malmuth-Harville ICM                                      │
│ nash/       push/fold solver                                          │
│ analysis/   hand-vs-chart deviation detection                         │
│ library/    shared storage types (import batches, backups)            │
│ math/       pot odds, MDF, alpha, SPR, bluff ratio                    │
│ schema/     Zod schemas + JSON Schema export                          │
└──────────────────────────────────────────────────────────────────────┘
```

### 4.1 目录结构

```
Texas Poker/
├─ docs/
│  ├─ design.md
│  └─ import-formats/          # JSON Schema + example JSON + AI prompt templates
├─ packages/
│  └─ core/
│     ├─ src/<modules above>
│     └─ test/fixtures/hh/     # HH samples (pokerstars/, ggpoker/, phh/)
├─ apps/
│  ├─ server/                  # local API + SQLite store + snapshots
│  └─ web/
├─ scripts/                    # offline generation (e.g. preflop equity matrix)
├─ package.json                # npm workspaces root
└─ vitest.config.ts
```

---

## 5. 数据模型

### 5.1 牌与组合

- `Card`：用整数 `0..51` 表示，`rank * 4 + suit`；rank 0..12 对应 `2..A`，suit 0..3 对应 `c d h s`。文本形式为 `"Ah"`。
- `Combo`：两张牌，索引 `0..1325`。
- `HandClass`：169 种起手牌类别（`"AA"`、`"AKs"`、`"AKo"`），对应 13×13 网格：对角线是对子，右上是同花，左下是非同花。

### 5.2 手牌（以 OHH 为基础）

内部类型和 OHH v1 字段一一对应，额外信息统一放在 `ext` 下：

```ts
interface Hand {
  id: string;                    // `${site}:${game_number}`
  ohh: OhhHand;                  // spec-compliant object
  ext: {
    sourceFormat: 'pokerstars' | 'ggpoker' | 'ohh' | 'phh' | 'manual';
    rawText?: string;            // original text, for debugging/re-parse
    importedAt: string;
    tags: string[];
    notes?: string;
    // derived (cached) fields for fast queries:
    heroPosition?: Position;     // 'UTG' | ... | 'BTN' | 'SB' | 'BB'
    heroCards?: [string, string];
    heroNetBB?: number;
    effectiveStackBB?: number;
    preflopScenario?: string;    // e.g. 'RFI', 'vs-RFI', 'vs-3bet', '3bet-pot'
    runItTwice?: boolean;
  };
}
```

**OHH 字段要点**（已对照规范核实）：

- **顶层字段**：`spec_version`, `site_name`, `game_number`, `start_date_utc`, `table_name`, `game_type`, `bet_limit`, `table_size`, `currency`, `dealer_seat`, `small_blind_amount`, `big_blind_amount`, `ante_amount`, `hero_player_id`, `tournament`, `tournament_info`, `players[]`, `rounds[]`, `pots[]`。
- **`action` 取值**：`Dealt Cards`, `Mucks Cards`, `Shows Cards`, `Post Ante`, `Post SB`, `Post BB`, `Straddle`, `Post Dead`, `Post Extra Blind`, `Fold`, `Check`, `Bet`, `Raise`, `Call`, `Added Chips`, `Sits Down`, `Stands Up`, `Add to Pot`, `Player Adjustment`。
- ⚠️ **`amount` 的语义**：记的是**本次动作新投入的筹码**，不是"加注到"的总额。例如对手下注 $50，玩家加注到 $150，`amount` 是 150；如果该玩家此前在本街已投入 $2，再加注到 $20，`amount` 是 18。PokerStars 文本里的 `raises $x to $y` 需要换算。
- 翻前不能出现 `Bet` 动作，翻前的第一次加注也记作 `Raise`。

### 5.3 范围与范围图（Chart）

```ts
type ActionKey = string;                 // 'fold' | 'call' | 'raise' | 'raise:2.5' | 'allin' | 'limp' | ...
type CellStrategy = Record<ActionKey, number>; // frequencies, sum ≤ 1 (remainder = fold)

interface RangeChart {
  id: string;
  name: string;                          // "6max 100bb CO RFI"
  source?: string;                       // "Modern Poker Theory, ch.X" (user-provided)
  tags: string[];
  context: ChartContext;
  actions: { key: ActionKey; label: string; color: string }[]; // legend
  cells: Partial<Record<HandClass, CellStrategy>>;             // 169 grid
  combos?: Partial<Record<string, CellStrategy>>;              // optional suit-specific overrides, key "AhKh"
}

interface ChartContext {
  gameType: 'cash' | 'mtt' | 'sng' | 'spin';
  tableSize: number;                     // 2..10
  effectiveStackBB: number | [number, number];   // exact or range
  anteBB?: number;
  heroPosition: Position;
  villainPosition?: Position;
  // normalized preflop action sequence leading to hero's decision,
  // e.g. [] = RFI; ['CO:raise'] = facing CO open; ['BTN:raise','SB:raise'] ...
  preflopLine: string[];
  icm?: boolean;
}
```

- 一个 `ChartLibrary` 是一组 `RangeChart`，加上可选的树形目录（`folders`）。
- 文本范围（`"TT+, AKs:0.5"`）和 `cells` 可以互相转换。

### 5.4 存储（SQLite）

数据库文件默认是 `~/Nutsight/nutsight.db`（环境变量 `NUTSIGHT_DATA_DIR` 可改目录），WAL 模式。记录以 JSON 存储，只把排序和查找用到的字段单独成列；表结构版本记在 `PRAGMA user_version`。

| 表 | 主键 | 单独成列 / 索引 | 说明 |
|---|---|---|---|
| `hands` | `id` | `start_date_utc`, `site_name`, `imported_at`, `match_id` | `data` 为不含原始文本和比赛 id 的 `Hand`；原始文本单独存在 `raw_text` 列，列出手牌时不读取；读出时 `match_id` 放回 `ext.matchId` |
| `matches` | `id`（随机 12 位 hex） | `name`, `updated_at` | `data` 为 `MatchRecord`（名称、备注、ICM 奖金、自动分组键 `keys`）。每场比赛至少有一手牌，变空的比赛会被自动删除 |
| `charts` | `id` | `name`, `library`, `updated_at` | `data` 为 `RangeChart` |
| `import_batches` | 自增 `id` | `imported_at`（唯一） | 导入日志、失败条目，以及新手牌进入了哪些比赛 |
| `drill_results` | `id`（随机 UUID） | `kind`、`created_at` | `data` 为 `DrillResult`：回放器"猜动作"（`kind: action`）和范围训练器（`kind: range`）的每一次回答。id 随机，所以合并备份时不会重复 |

表结构版本 3：版本 2 增加了 `matches` 表和 `hands.match_id` 列，版本 3 增加了 `drill_results` 表。从旧版本升级时，先用 `beforeMigrate` 回调做一份快照（`npm start` / 开发服务器会存为 manual 快照）；从版本 1 升级时，还会按自动分组规则把已有手牌分配到比赛。

界面偏好（BB/金额单位、偏离阈值）仍放在浏览器 localStorage。

**API**（`/api`，只监听 127.0.0.1）：

- 手牌：`GET|DELETE /hands`、`POST /hands/import`（服务端按 id 去重，新手牌按 `target` 放入比赛——`{ matchId }`、`{ newMatch: 名称 }`，或不传则自动分组——并记录导入批次）、`GET|PATCH|DELETE /hands/:id`（PATCH 可改 `tags`、`notes`）、`POST /hands/delete { ids }`、`GET /hands/:id/neighbors`。
- 比赛：`GET /matches`、`POST /matches { name, handIds }`（用这些手牌新建比赛，即拆分）、`GET|PATCH|DELETE /matches/:id`（PATCH 可改 `name`、`notes`、`payouts`；DELETE 连同手牌一起删除）、`POST /matches/:id/hands { handIds }`（移入）、`POST /matches/:id/merge { into }`。
- 训练：`GET /drills?kind=action|range`、`POST /drills { results }`（按 id 去重）、`DELETE /drills?kind=`（清空某类训练记录）。
- 其他：`GET /info`、`GET /import-batches`、`GET|PUT /charts`、`DELETE /charts/:id`、`GET /backup`、`POST /restore?mode=merge|replace`、`POST /snapshots`。

**请求检查**（防止浏览器里打开的其他网页调用本地 API）：

- `Host` 必须是 `localhost` / `127.0.0.1` / `[::1]`，否则返回 421，以防 DNS rebinding。
- 带 `Origin` 的请求，其来源必须是这几个本机名，否则返回 403。
- POST / PUT / PATCH 必须是 `Content-Type: application/json`，否则返回 415。这样跨站请求一定会触发 CORS 预检，而服务不响应预检。

**条件请求**：

- 所有 GET 都带 `ETag`，值为"服务启动 id + 写入次数"。成功的写入会让它变化；失败的写入不变，因为存储写入都在事务里。
- 前端 `api.ts` 为每个 GET 路径记住上一次的 ETag 和数据，下次带上 `If-None-Match`。服务返回 304 时直接沿用原来的对象，所以窗口获得焦点时的刷新几乎不产生流量，依赖这些数据的 memo 也不会重新计算。

**前端数据层**：`useApi(key, fetcher, tags)` 是一个小型查询缓存。写入后按标签（`hands` / `charts` / `batches` / `matches`）失效并重新获取；比赛记录在 `hands` 失效时也会重新获取。窗口重新获得焦点时也会刷新（借助条件请求，没有变化时只返回 304），以便看到其他标签页的修改。服务暂时连不上时，页面会显示提示并自动重试。

**备份**：

- **快照**：`VACUUM INTO` 生成完整的数据库副本，存到 `~/Nutsight/backups/`，分三类：
  - `auto-`：服务运行期间每小时检查一次，距上次快照超过 24 小时就生成一份，保留 10 份。
  - `manual-`：手动生成，或在 "replace" 恢复、表结构升级之前生成，不会自动删除。
  - `safety-`：在删除比赛、一次删除 ≥ 20 手、删除全部手牌之前生成；10 分钟内已有快照则跳过；保留 20 份。
- **JSON 备份**：`kind: "nutsight-backup"`，包含全部手牌（含原始文本和所属比赛）、比赛、范围图、训练记录和导入日志，可以下载，也可以恢复：
  - merge：缺少的手牌、比赛和日志会补上（已有手牌保留原来的比赛）；范围图只在缺少或更新时写入。
  - replace：先清空，再导入。
  - 旧备份没有 `matches` 时，手牌按自动分组规则放入比赛。
- 手牌也可以单独导出为 OHH 格式。

**运行方式**：

- 开发：Vite 插件随开发服务器启动 API 子进程（端口 = 网页端口 + 1000），转发 `/api`；`apps/server` 或 `packages/core` 改动后自动重启子进程。
- 生产：`npm start` / `start-prod.cmd` 启动一个 Node 进程，同时提供 API 和 `apps/web/dist`。

**旧数据迁移**：

- 旧版本把数据存在浏览器 IndexedDB（`nutsight` 库）。在同一个网址第一次打开新版本时，会自动以 merge 方式迁移到数据库，并显示提示。
- 迁移完成后，在 localStorage 记录 `nutsight.legacyMigratedAt`，避免重复迁移。
- 浏览器里的副本会保留，直到用户在页面上手动删除。

---

## 6. 功能模块设计

### 6.1 导入（Import）

- **入口**：拖拽 `.txt` / `.json` / `.ohh` / `.phh` / `.phhs` 文件或文件夹，或者粘贴文本。
- **格式识别**：按首行特征判断：
  - 含 `variant = "…"` 和 `actions = …` 两行的 TOML → PHH（最先判断，因为 `.phhs` 以 `[1]` 开头，会被误认成 JSON 数组）
  - `PokerStars Hand #` → PokerStars
  - `Poker Hand #` → GG
  - JSON 中包含 `ohh` 键 → OHH
  - JSON 中包含 `kind` 键 → 学习数据（见 §7）
- **解析器接口**：

  ```ts
  interface HhParser { canParse(text): boolean; split(text): string[]; parse(handText): ParseResult<Hand>; }
  ```

  解析失败的单手牌会记录到 `importBatches`（含行号和原因），不影响整批导入。
- **去重**：以 `site + game_number` 去重。
- **性能**：在 Worker 中批量解析；目标是 10,000 手牌在 10 秒内完成。
- **样本**：开发阶段需要你提供真实的 PokerStars 和 GG 手牌文本（Cash 和 MTT 各若干，最好包含 all-in、run-it-twice、边池、摊牌等情况）作为测试用例。

**实现约定（M2）**：

- **未跟注退回**：不依赖文本里的 `Uncalled bet` 行，而是在每条街结束时，把最高投入者超出第二高投入者的部分算作退回。这样 OHH 来源的手牌也能正确计算；文本中如果有 `Uncalled bet` 行，只用来交叉校验，对不上会记为警告。
- **加注换算**：`raises X to Y` 换算成 OHH 的 `amount`，即 `Y − 本街已投入`（盲注计入本街投入，前注和死盲不计入）。
- **摊牌**：`Shows/Mucks` 统一移到 `Showdown` 轮。GG 在全下时会提前亮牌，同样移过去。
- **多次发牌（run-it-twice 等）**：第一次发牌的牌面作为正常的 Flop/Turn/River 轮；全部牌面另存到 `ext.boards`，同时设置 `ext.runItTwice = true`。
- **GG 的额外抽水**：`Jackpot / Bingo / Fortune / Tax` 合计后记入主池的 `jackpot` 字段。
- **时间**：PokerStars 取方括号中的 ET 时间，并按美国夏令时规则换算成 UTC；GG 的时间没有时区，暂时按 UTC 处理（拿到真实样本后再确认）。
- **位置**：按座位顺时针排列，从按钮后一位开始依次为 SB、BB、中间位置……、BTN（单挑时为 BB、BTN）。不同人数下的中间位置如下：

  | 中间位置人数 | 位置 |
  |---|---|
  | 1 | CO |
  | 2 | HJ, CO |
  | 3（6 人桌） | UTG, HJ, CO |
  | 4 | UTG, LJ, HJ, CO |
  | 5 | UTG, UTG1, LJ, HJ, CO |
  | 6（9 人桌） | UTG, UTG1, UTG2, LJ, HJ, CO |
- **校验**：每手牌都要满足两条账目：
  - 投入 − 退回 = 底池合计；
  - 底池合计 = 赢取 + 抽水 + jackpot。

  不满足的不会拒绝导入，而是写进 `ext.warnings`，并在详情页显示。

**PHH 导入约定**（`packages/core/src/hh/phh.ts`）：

- **文件**：`.phh` 是一手牌；`.phhs` 是多手牌，每手放在 `[1]`、`[2]`…… TOML 表里。每手单独转换，失败的手牌记入失败列表，不影响其他手牌。
- **玩法**：只支持 `NT`（无限注德州，`bet_type = NL`）和 `FT`（限注德州，`FL`）。其他玩法（PLO、短牌、Stud、Draw 等）和多公共牌（`starting_board_count > 1`）报错。
- **玩家与座位**：PHH 按位置排列玩家（p1 = SB … pN = BTN），player id 取 1…N。有 `seats` 就用它，否则座位依次编为 1…N；按钮在 pN 的座位；`table_size = max(seat_count, 人数, 最大座位号)`。名字取 `players`，缺省时为 `p1`、`p2`……
- **单挑**：按规范，`antes` 和 `blinds_or_straddles` 在单挑时要倒过来分配：p1 是 BB，p2 是按钮兼 SB。
- **强制下注**：PHH 不写这些动作，由转换器补上：先 `Post Ante`，再 `Post SB`、`Post BB`，第 3 位以后的非零值记为 `Straddle`。筹码不够时只投入剩余筹码，并标记 all-in。
- **动作换算**：`cbr X` 是本街"下注/加注到 X"，换算成 OHH 的 `amount = X − 本街已投入`；翻前或本街已有人下注时记为 `Raise`，否则记为 `Bet`。`cc` 根据是否需要补筹码，分别记为 `Check` 或 `Call`（不够时只跟到 all-in）。`d db` 依次开始 Flop / Turn / River。
- **底牌和亮牌**：`d dh` 中完全已知的底牌记为 `Dealt Cards`，`????` 不记录。`sm` 统一移到 `Showdown` 轮：带牌记为 `Shows Cards`（`-` 表示与发到的底牌相同），不带牌记为 `Mucks Cards`，表示放弃底池；`sm ????` 既不算亮牌也不算弃牌。
- **底池和赢家**：先按各玩家的实际投入（扣除未跟注退回）分出主池和边池，再按以下顺序确定赢家：
  1. 有 `winnings` 时直接使用。各边池从最后一个开始分配，多出的部分记为主池的 `rake`。
  2. 否则，如果有 `finishing_stacks` 且所有起始筹码已知，用"结束筹码 − 起始筹码 + 投入"算出每人赢取。
  3. 否则自己判定：一个池只有一人有资格时直接归他；有多人时，在公共牌发满 5 张、所有有资格者的底牌都已知的情况下用牌力评估器比较。平分时按最小单位（整数筹码或 0.01）分配，零头给按钮后最靠前的玩家。无法判定时写入警告。
- **未知起始筹码**（`inf`）：取所有已知筹码中的最大值（没有已知值时取 100BB），且不小于该玩家的实际投入，同时写入警告。
- **标识与去重**：PHH 不保证手牌编号唯一（比如 Pluribus 每个场次都从 0 开始编号），所以 `game_number = "<hand>-<内容哈希>"`（没有 `hand` 字段时只用哈希）。`site_name` 取 `venue`，缺省为 `PHH`。重复导入同一手牌会得到相同 id，从而被去重。
- **元数据**：时间由 `year/month/day/time` 组成，有 `time_zone`（IANA 时区）或常见时区缩写时换算成 UTC，否则按 UTC 处理；没有日期时用导入时间。`table` 或 `event` 记为桌名。有 `level`，或者 `event` 看起来像锦标赛（如 WSOP、`Event #`）时，标记为锦标赛，并把 `event` 记为比赛名称。
- **Hero**：PHH 没有 Hero 的概念，所以 `hero_player_id = null`，依赖 Hero 的统计不会计算这些手牌，但回放和手牌列表可以正常使用。
- **原始文本**：单手文件保存原文；`.phhs` 中的每手牌用 TOML 重新序列化后保存。

### 6.2 手牌列表与筛选（Hands）

- 表格列：收藏（☆/★，点击切换）、日期、站点、级别或比赛、所属比赛（链接到比赛页）、位置、手牌、翻前场景、净盈亏（BB）、标签、是否有偏离标记。
- 默认只显示"我的手牌"（有 Hero 的手牌）；没有 Hero 的手牌（如 PHH 公开比赛记录）去 Matches 浏览，取消勾选 "Only my hands" 也可以在这里显示。盈亏汇总和 BB/100 只按有 Hero 的手牌计算。
- 筛选条件：搜索（玩家名、手牌号、桌名、比赛名、备注）、日期、站点、cash/mtt、比赛、位置、起手牌（可以在 13×13 网格上点选）、场景、盈亏区间、收藏、标签、"有偏离"。筛选条件和页码都保存在 URL 中（`/hands?q=Ivey&starred=1&page=2`），从手牌详情返回时保持不变，也可以直接分享链接。
- 手牌详情页：收藏、备注（可被搜索）、所属比赛链接、删除该手。
- **玩家视角**（`/hands?as=<玩家名>`，页头的 "View as" 输入框）：用 core 的 `asPlayer(hand, name)` 把该玩家当作 Hero 重新推导位置、底牌（发牌或摊牌时亮出的）、盈亏、翻前场景和图表偏离。只列出该玩家参与的手牌；可以从 Stats 页、比赛页的玩家链接跳转过来。
- **底池与排序**：Pot 列显示最终底池（BB 或金额），底池类型作为小字附在后面；日期、底池、盈亏三列可以点击表头排序（`sort=pot&dir=asc`，同样保存在 URL 中）。缺少数值的手牌（例如没有 Hero 的手牌的盈亏）总是排在最后。
- **日期**：PHH 文件没有日期时，`start_date_utc` 用导入时间代替（保持顺序），并记 `ext.dateUnknown`；列表、详情、回放器和比赛页显示为 "date unknown"。旧数据按"日期恰好等于导入时间"来识别（`isDateUnknown`）。日期范围筛选按本地日期，日期未知的手牌不参与。
- 汇总：盈利曲线（含 all-in EV 调整线；all-in EV 依赖 §6.4 的权益计算）。

### 6.3 回放器（Replayer）

- `replay/` 模块把 OHH 转成一系列 `TableState` 快照，每个快照包含：底池、边池、各玩家筹码、本街已投入、当前行动者、公共牌、可见底牌。
- UI 部分：
  - 椭圆牌桌布局，支持 2–10 人；
  - 控制：上一步、下一步、播放、暂停、调速、跳到某一街；
  - 金额显示可在 BB 和货币之间切换；
  - 可选择显示或隐藏对手底牌（仅限摊牌时已亮出的牌）。
- 侧栏随回放显示：底池赔率、SPR、Hero 对当前估计范围的权益（可选）、该决策点的参考范围图和偏离标记。
- Run-it-twice：显示两套公共牌，分别结算。

**实现约定（M3）**：

- `buildReplay(ohh)` 生成快照数组，每个动作一步。步骤包括：开始、每个动作、每条街发牌、未跟注退回、亮牌、最终结算。
- 每步带有结构化的 `event`，由 UI 按当前单位（BB/货币）渲染文字。
- 每步还附带 `next`：下一个下注决策的跟注额、底池赔率、SPR，供侧栏显示。侧栏中的 MDF 按 `1 − toCall / pot` 计算，面对加注时只是近似值。
- 牌桌布局：Hero 固定在底部；`table_size` 个座位均匀分布在椭圆上，空座不显示。
- 可见性：对手底牌默认背面朝上，摊牌时才翻开；勾选 "Reveal known cards" 后，会提前显示本手中最终亮出过的牌。没有 Hero 的手牌（如 PHH 公开记录）默认勾选；两种情况分别记住用户的选择。
- 快捷键：← → 单步，Space 播放/暂停，Home/End 跳到开头/结尾，PgUp/PgDn 切换上一手/下一手（按时间顺序；比赛模式下在比赛内切换）。
- 牌桌显示：每位可见底牌的玩家显示当前牌型；至少两名未弃牌玩家底牌可见且公共牌未发完时，显示各自的全下权益（翻前用固定种子的蒙特卡洛，结果缓存）。结算步骤高亮赢家用到的五张牌。

### 6.3.1 比赛（Matches）

把属于同一场比赛的手牌串起来，从第一手连续看到最后一手。**手牌属于哪场比赛**存储在数据库中（`matches` 表 + `hands.match_id`），因此比赛可以改名、写备注、合并、拆分和删除；比赛的**统计数据**（筹码、淘汰、关键手等）仍由前端根据手牌实时推导（`packages/core/src/match` 的 `buildMatches(hands, records)`），不会和手牌数据不一致。

- **自动分组规则**（`matchGroupKey` / `groupHands`，导入时由服务端的 `planMatches` 使用）：
  - 有 `tournament_number` 的锦标赛：`站点 + 比赛编号`。
  - PHH：`站点 + 赛事名（event）或桌名`；两者都没有时（如 Pluribus），同一次导入的手牌为一组，名称为 `站点 import 本地时间`。
  - 其他（现金局）：`站点 + 桌名`，相邻两手间隔超过 30 分钟就拆成新的一场。
  - 新导入的手牌如果和已有比赛的分组键相同，会加入该比赛（现金局还要求时间在 30 分钟间隔内），即使该比赛已改名；否则新建比赛。合并比赛后，目标比赛继承被合并比赛的分组键。
  - 导入页可以改为“全部放入一个新比赛（自定义名称）”或“全部加入某个已有比赛”。已在库中的重复手牌会被跳过，保持原来的比赛。
- **排序**：先按开始时间，时间相同（PHH 常常只有日期）时按手牌编号的数值（`game_number` 开头、后跟 `-` 或结尾的数字），所以 2 排在 10 前面。PHH 没有 `hand` 字段时 `game_number` 是内容哈希，不算手牌编号。
- **固定座位**：PHH 没有 `seats` 时，导入器按位置编座位号，同一玩家每手的座位都不同。比赛中如果检测到座位不稳定，就把每手的顺时针座次合并成一个环，给每位玩家一个固定座位（最多 10 人）；回放时用 `applySeats` 改座位并保持按钮在同一玩家身上。某手的顺时针顺序和环冲突时，该手保持原座位，避免位置算错。
- **推导数据**：每手开始时各玩家筹码（最后附加一项为最后一手结束后的筹码）；淘汰（锦标赛中筹码归零的玩家，以及该手赢得筹码的玩家）；关键手标签：`elimination`、`all-in`（全下且至少两人亮牌）、`big-pot`（底池 ≥ 40BB）、`showdown`。
- **界面**：
  - `/matches`：比赛列表（默认隐藏只有一手的组），可按名称、站点、玩家、备注搜索。
  - `/matches/:id`：可改名；"Notes & manage" 中写备注、合并到另一场比赛、删除比赛（连同手牌）；筹码走势图（点击跳到该手回放）、淘汰时间线、关键手列表、全部手牌表。手牌表可勾选多手，移到另一场或新比赛（拆分），或删除。
  - 回放器比赛模式（`/replayer/:id?m=<比赛 id>`）：显示比赛名、第几手 / 共几手、盲注和人数；上一手/下一手限于本场；可选只看"见过翻牌的手"或"关键手"；开启"自动下一手"后，一手播完会自动进入下一手继续播放。
  - 普通回放时，如果这手属于一场多手的比赛，会显示"Watch as match"入口。
- **全下复盘**（`packages/core/src/match/allin.ts` 的 `reviewAllIns`）：检查每个全下决策，包括全下（shove），以及面对全下、或跟注就会全下时的跟注 / 弃牌。分两种独立的评价：
  - **Nash（决策质量）**：只用于"弃牌到小盲、单挑、有效筹码 ≤ 25BB"的局面。小盲全下对照 Nash 全下频率，大盲跟注 / 弃牌对照 Nash 跟注频率。按"该做的那个动作"的频率评级：≥ 90% 为 Good，≤ 10% 为 Mistake，其余为 Close。所有前注平摊给两名玩家，作为单挑模型的每人前注。解按有效筹码（0.5BB 精度）和前注缓存。
  - **vs actual（事后结果）**：用真实底牌算跟注者对实际参与底池的对手的权益，和所需权益比较（跟注者跟不上的那部分下注不计入底池），给出 Right / Close（差距 < 2%）/ Wrong。这只说明对着对手的真实手牌是否赚钱，不代表决策好坏，因为做决定时看不到对手的牌。
  - **ICM**：锦标赛中，如果用户在比赛页填写了奖金（按名次，支持 `1.2M 800k`、`50 30 20`、`1,000,000; 600,000` 等写法，随比赛保存在数据库中），就用该手开始时本桌各玩家的筹码，计算行动者对主要对手的泡沫因子（bubble factor），把所需权益换算为 ICM 所需权益。只知道本桌筹码，所以最适合决赛桌。
  - **界面**：比赛页的 "All-in decisions" 表（可只看 Nash Mistake 和 Wrong；全下手超过 40 手时点击后才计算），点击跳到回放器中对应的那一步（`&step=`）；回放器侧栏的 "All-in check" 列出本手的全下决策，当前步骤高亮。

### 6.3.2 猜动作训练（Train as a player）

在回放器里选 "Train as <玩家>"（URL `?train=<名字>`；比赛页每位玩家旁边有 "train" 链接），按该玩家的视角回放：

- **显示**：用 `asPlayer` 把手牌转成该玩家为 Hero，所以只显示他的底牌（对手底牌要到摊牌才翻开，"Reveal known cards" 被禁用）；行动日志强制 spoiler-free，图表偏离和全下检查也只显示已经发生的动作。
- **提问**：`guessSpots(steps, playerId, bb)`（`packages/core/src/drill/actionGuess.ts`）找出该玩家每一个下注决策（弃牌 / 过牌 / 跟注 / 下注 / 加注）。播放到决策前一步会自动停下；向前单步、拖动进度条或跳到某一街都会停在第一个没回答的决策上。可选项只包括当时可行的动作：面对下注才能弃牌，跟注后还有筹码才能加注。
- **尺度**：选下注 / 加注后再选尺度：
  - 下注：底池的 33% / 50% / 67% / 100% / 150%。
  - 翻前开池：2 / 2.5 / 3 / 4 BB。
  - 其他加注：当前下注的 2.5x / 3x / 4x。
  - 每种情况都带 All-in；超过全下的预设会合并为 All-in。实际动作对应到对数距离最近的预设，全下对应 All-in。
- **评分**（`gradeGuess`）：动作类别（fold / check·call / bet·raise）一致算对；类别对且是下注 / 加注时，再看尺度是否选中了最近的预设。快捷键：F 弃牌，C / K 跟注或过牌，R / B 下注或加注，1–9 选尺度。
- **记录**：每次回答存为 `ActionDrillResult`（`drill_results` 表），带手牌 id、比赛 id、玩家、`actionNumber`、猜测和实际动作。面板显示本手成绩和本场成绩（每个决策取最近一次回答，`latestDrillAnswers`）。上一手 / 下一手和自动下一手都会保持训练状态。
- **比赛页 "Training"**：按玩家列出已回答的决策数、正确率和尺度正确数，可以展开答错的决策；点击后用 `?train=&action=<actionNumber>` 回到那个决策重新回答。

### 6.3.3 范围训练器（Range Trainer，`/drill`）

- **出题**（`pickRangeQuestion`，`packages/core/src/drill/rangeDrill.ts`）：先从选定范围（全部 / 某个图库 / 某张图）中抽一张图，答错越多的图越容易被抽到；再按权重抽一类手牌，并随机取它的一个组合（显示具体花色）。手牌类权重（`classWeights`）：
  - 基础 0.1；
  - 图里有非弃牌动作 +1；
  - 混合策略（没有任何动作 ≥ 95%）+1.5；
  - 自身弃牌但上下左右相邻的格子有非弃牌动作（范围边缘）+1；
  - 这张图里上次答错 +2。
- **选项**：图里的动作加上弃牌，可以按 1–n 快捷键回答，Enter 进入下一题。
- **评分**（`gradeRangeAnswer`）：选中频率最高的动作为 Best；所选动作频率 ≥ 20% 为 OK（也算对）；否则为 Mistake。答完显示各选项的频率，以及这张图的 13×13 网格并高亮这手牌。
- **记录**：存为 `RangeDrillResult`。页面显示本次练习得分、所选范围内每类手牌最近一次回答的正确率，以及按图统计的正确率和仍然答错的手牌；可以清空训练器记录。
- 没有范围图时会提示：在 Nash 页一键生成单挑推 / 弃图，或导入范围图。

### 6.4 权益计算（Equity）

- **模式**：手牌对手牌、手牌对范围、范围对范围，最多 6 方；可指定公共牌和死牌。
- **算法**：
  - 预估枚举量 `组合对数 × 剩余公共牌组合` ≤ 阈值（默认 5M）时，**精确枚举**；
  - 否则用**蒙特卡洛**：固定随机种子，输出标准误差，达到精度（如 ±0.1%）或时间上限后停止；
  - 处理卡牌移除（blocker）效应。
- **预计算**：169×169 翻前全下权益矩阵，由离线脚本精确枚举生成后随应用分发（约 28k 个数，体积很小）。Nash 求解和快速查询都会用到它。
- **评估器**：7 张牌评估，结合 rank 位掩码、flush 查表和 unique5 / 对子类查表，用 Vitest 跑基准测试。

**实现约定（M5）**：

- 所有玩家统一用 `ComboWeights` 表示，单个手牌就是只含一个组合的范围。
- **方法选择**：上界估算 = 各玩家组合数之积 × 剩余公共牌组合数。不超过 300 万时精确枚举，否则用蒙特卡洛。
- **蒙特卡洛抽样**：先按权重为每个玩家抽一个组合；若与其他玩家冲突，整组拒绝重抽，这样联合分布是精确的。然后抽取剩余公共牌。
- **蒙特卡洛停止条件**：玩家 1 权益的标准误差 ≤ 0.05%，或达到 200 万样本。
- **翻前矩阵**：每对类别用 20 万样本的蒙特卡洛估算（1σ ≈ 0.11%），8 线程约 3.5 分钟。数据以 base64 编码的 Uint16 存放（约 76 KB）。
  - 之所以不做精确枚举：169×169 对类别穷举所有公共牌，需要约 10¹¹ 次评估，太慢。
  - 如需更高精度，可运行 `npm run gen:preflop -- <样本数> <线程数>` 重新生成。

### 6.5 范围图（Ranges）

- **13×13 网格查看器**：每格按各动作频率堆叠着色（和 MPT、GTO Wizard 的风格一致）；悬停时显示组合数和频率。
- **编辑器**：
  - 拖动刷选；
  - 用"画笔"设置某个动作的频率（0/25/50/75/100 或自定义）；
  - 一键加入或移除一类牌（对子、同花 A 等）；
  - 撤销和重做；
  - 可以直接粘贴文本范围。
- **统计**：总组合数、所占百分比、各动作的组合数。
- **管理**：按 `ChartContext` 组织成树形目录（游戏类型 → 筹码深度 → 场景 → 位置）；支持搜索、复制、对比两张图（差异热力图）。
- **对比**（已实现）：在范围图页选中一张图，再在 "Compare with" 中选另一张（URL `?vs=<id>`）。`compareCharts`（`packages/core/src/chart/compare.ts`）把动作归为三组——fold、call（check / call / limp）、raise（raise / allin），所以不同尺度的同一种动作视为相同。
  - 热力图可以切换 "Played（非弃牌）"、"Raise / all-in"、"Call / check"，按 B − A 的频率差着色：绿色表示 B 更多，红色表示 B 更少，格子里显示百分点。
  - 旁边列出两张图各组的组合数及差值，以及按组合计的一致率 Σ min(A, B)。
- **数据来源**：
  - (a) 用户自己创建；
  - (b) JSON 导入（§7）；
  - (c) 程序生成，例如 §6.6 的 Push/Fold Nash 结果，可一键保存为范围图。

### 6.6 Push/Fold Nash 与 ICM

- **ICM**：Malmuth-Harville 算法，对子集做记忆化，复杂度 O(n·2ⁿ)，最多支持 10 人；超过 10 人用蒙特卡洛近似。界面上做一个独立的 ICM 计算器：输入筹码和奖金结构，输出每人的 $EV。
  - 实现（M6）：精确算法支持到 16 人（O(2ⁿ·n²)），更多人用按筹码加权抽取名次顺序的蒙特卡洛。
  - **泡沫因子**：BF = 输掉全下（金额为两人较小的筹码）时损失的 $ ÷ 赢下时获得的 $。
  - **ICM 下跟注所需权益**：设 chip-EV 下的风险/回报比为 r，则所需权益 = r·BF / (r·BF + 1)。这是简化模型，忽略了已在底池中的盲注和前注。
- **Push/Fold 求解器**：
  - **v1**：单挑（SB vs BB），参数为有效筹码 1–25bb、前注；输出 SB 的全下范围和 BB 的跟注范围。用 169×169 权益矩阵配合 fictitious play 或 best-response 迭代求解，在浏览器里几百毫秒内完成。
  - **v1.1**：多人首入全下（first-in jam），对抗各个可能的跟注者，支持 chip-EV 和 ICM 两种模式。多方跟注的权益用蒙特卡洛近似。
- 预生成常用的 Nash 表（单挑 1–20bb，每 0.5bb 一档），以内置范围图形式提供。这些是我们自己计算的数据，没有版权问题。

**实现约定（M7）**：

- **模型**：两人起始筹码都是 S bb（盲注和前注都从中扣除）。SB 弃牌的 EV 为 −(0.5 + ante)，BB 弃牌的 EV 为 −(1 + ante)；被跟注时 EV = equity·2S − S。按 chip-EV 计算，不含 ICM。
- **牌的阻挡**：两类手牌之间的对局，按"两手牌没有冲突的组合对数"加权，胜率取自 M5 的翻前矩阵。
- **求解**：虚拟对局，3000 次迭代，单次求解约 0.25 秒。频率接近纯策略（>0.97 或 <0.03）时取整，处于临界点的手牌保留混合频率。用可剥削度验证收敛。
- **内置图表**：改为运行时按需生成（Worker 中约 5 秒算完 38 档），而不是随应用分发数据文件。存入图库后，库名为 "Nash HU push/fold"，SB 图的 `preflopLine=[]`，BB 图的 `preflopLine=["SB:allin"]`。
- **待做（v1.1）**：多人首入全下、ICM 模式。

### 6.7 HUD 统计（Stats）

- 统计对象：Hero 自己（重点），以及数据里出现过的对手。GG 的对手是哈希名，同桌期间仍然可以区分。
- 统计口径见 §8；支持按日期、站点、游戏类型、比赛筛选，筛选条件保存在 URL 中。
- **玩家视角**：页头可以选择任意玩家（默认是 Hero）。Worker 对筛选后的手牌调用 `asPlayer`，所以 Hero 区块、结果曲线、按位置统计和图表偏离都按该玩家计算。没有 Hero 的牌库（如 PHH 公开牌局）也会显示玩家表，点击某行即切换到该玩家的视角。玩家按名字跨站点合并。
- 报表：按位置统计（VPIP/PFR/盈亏，单位 bb/100）、各场景的频率，以及和参考范围的总体偏离率。

### 6.8 打法对比与偏离检测（Analysis）

1. 对每手牌，把 Hero 的翻前决策点归一化成 `ChartContext`：位置、有效筹码、前面的行动线、游戏类型。
2. 在范围图库里按"最接近"原则匹配：位置和行动线必须完全一致，有效筹码取最近的一档。
3. 查 Hero 起手牌在图中的策略，和实际动作比较：
   - 实际动作在图中的频率为 0：标为 **Error**；
   - 频率在 0 到 15% 之间：标为 **Inaccuracy**（阈值可配置）；
   - 加注尺度不同：单独标为 "sizing deviation"。
4. 偏离标记会显示在手牌列表、回放器和统计报表中。
5. 翻后 v1 只提供参考数据（权益、赔率、MDF），不做"对错"判断；以后接入求解器后再扩展。

**实现约定（M9）**：

- **按需计算，不落库**：范围图随时可能被编辑或重新导入，所以偏离结果在页面和 Stats Worker 中实时计算（`analysis/`：`heroPreflopSpots` → `createChartMatcher` → `analyzeHand`），不写入 `hands` 表。
- **决策点**：Hero 在翻前的每一次决策都单独评估（例如先开池、再面对 3bet）。行动线 = Hero 决策前的所有非弃牌动作，记为 `POS:limp|call|raise|allin`（含 Hero 自己之前的动作；全下的加注记为 `allin`）。有 straddle / 额外盲注的手牌跳过。
- **有效筹码**：Hero 筹码与决策时尚未弃牌的对手中最大筹码取小值（起始筹码，单位 BB）。
- **匹配**：
  - 必须一致：单挑与否（`tableSize = 2` 的图只匹配 2 人手牌，反之亦然）、Hero 位置、归一化后的行动线（去掉尺度后缀；首次加注前的 `call` 视为 `limp`）。单挑时按钮位记作 SB。
  - 依次择优：游戏类型（cash 与 mtt/sng/spin 区分）→ 筹码距离（按比值，落在 `[min, max]` 区间内为 0）→ 前注差。筹码相差超过 1.5 倍的图不参与匹配。
- **评级**：按 Hero 所用组合的策略（含组合级覆盖）取实际动作类别的频率：
  - fold = 1 − 各动作之和；check = check + 剩余部分（可免费过牌时，隐含的 fold 即 check）；call 与 limp 合并；raise 与 allin 合并为"加注"类。
  - 频率 = 0 → Error；< 阈值（默认 15%，可在 Stats 页调整，存于 localStorage）→ Inaccuracy；加注类频率 > 0 但没有尺度匹配的 key → Sizing；否则 OK。
  - 尺度后缀 `2.5bb` / `2.5` 按"加注到"的 BB 数比较，`3x` 按"加注到 ÷ 所面对的下注"比较，相对误差 ≤ 15% 视为一致；无后缀或无法识别的后缀匹配任意尺度。
- **显示**：手牌列表的 Chart 列与筛选（`/hands?deviation=error` 等可直接跳转）、手牌详情与回放器的 "Preflop vs chart" 面板（行动日志上带标记）、Stats 页的偏离率及按场景/位置的分布。

### 6.9 速算工具（Tools）

| 工具 | 公式 |
|---|---|
| Pot odds（跟注所需权益） | `call / (pot + call)` |
| MDF（最小防守频率） | `pot / (pot + bet)` |
| Alpha（诈唬所需弃牌率） | `bet / (pot + bet)` |
| 河牌最优诈唬比例 | `bet / (pot + 2·bet)` |
| SPR | `effectiveStack / pot`（翻牌时） |
| 组合数计算 | 给定范围和公共牌，计算阻挡效应后的剩余组合数 |
| 下注尺度 ↔ 底池比例 | 互相换算 |

这些工具既有独立页面，也嵌入在回放器的侧栏里。

### 6.10 后期可选：翻后求解（Phase 2+）

- **方案 A**：自己用 TypeScript 或 Rust→WASM 实现 DCFR，只支持小规模的河牌或转牌子博弈，许可证由我们自己决定。
- **方案 B**：集成 wasm-postflop 或 TexasSolver。这两个都是 **AGPL-3.0**，集成后整个项目也必须开源，并使用兼容的许可证。
- 需要你来决定（见 §11）。

---

## 7. 学习数据 JSON 格式（供 AI 转换书籍内容）

为了让 AI 能稳定地把书籍或课程里的图表转成可导入的数据，我们会提供：

1. `docs/import-formats/*.schema.json`：由 Zod 自动生成的 JSON Schema；
2. 示例 JSON；
3. **AI 转换 Prompt 模板**：把 Schema、示例和"把下面这张图转成 JSON"一起交给 AI。

> ✅ 已实现，见 [import-formats/README.md](./import-formats/README.md)。Schema 用 `npm run gen:schemas` 重新生成；单元测试会检查仓库中的 Schema 是否与代码同步，以及示例文件能否无警告导入。
>
> 实现细节：
> - **action key**：必须以 `fold|check|call|limp|raise|allin` 开头，可带尺度后缀（如 `raise:2.5bb`），以便 M9 偏离检测时按基础动作匹配。
> - **频率**：超过 1 的数值视为百分比；同一手牌各动作频率之和超过 100% 时，按比例缩放并给出警告。
> - **范围图 id**：`<库名 slug>:<chart id>`，重复导入同一个库会覆盖同 id 的图。

### 7.1 顶层封装

```json
{
  "kind": "chart-library",
  "version": 1,
  "name": "My MPT Notes - 6max 100bb",
  "source": "Personal notes",
  "charts": [ /* RangeChart[] */ ]
}
```

`kind` 的可选值：

| `kind` | 内容 |
|---|---|
| `chart-library` | 一组范围图 |
| `hand-examples` | 书中的例题手牌，格式为 OHH 加注释 |
| `quiz` | 练习题：给定场景，选择动作，系统给出答案 |

### 7.2 范围图示例

```json
{
  "id": "6max-100bb-co-rfi",
  "name": "6max 100bb CO RFI",
  "tags": ["cash", "6max", "100bb", "RFI"],
  "context": {
    "gameType": "cash", "tableSize": 6, "effectiveStackBB": 100,
    "heroPosition": "CO", "preflopLine": []
  },
  "actions": [
    { "key": "raise:2.3", "label": "Raise 2.3bb", "color": "#e5484d" },
    { "key": "fold", "label": "Fold", "color": "#3b82f6" }
  ],
  "rangeText": { "raise:2.3": "22+, A2s+, K9s+, Q9s+, J9s+, T8s+, 97s+, 87s, 76s, 65s, ATo+, KJo+, QJo" },
  "cells": { "A5o": { "raise:2.3": 0.5 } }
}
```

> 上面的范围只是格式示例，不是策略建议。
> - `rangeText` 和 `cells` 可以同时存在，`cells` 中的值覆盖 `rangeText` 的同名格子。AI 生成时 `rangeText` 更省 token。
> - 没有列出的格子、以及频率之和不足 1 的部分，都视为 fold。

### 7.3 范围文本语法（宽松解析）

| 写法 | 例子 |
|---|---|
| 单个类别 | `AA`, `AKs`, `AKo`, `AK`（= s + o） |
| 加号 | `TT+`, `ATs+`, `KTo+` |
| 区间 | `AA-TT`, `A5s-A2s` |
| 具体组合 | `AhKh` |
| 权重 | `AKs:0.5`、`AKs:50%`、`[50]AKs,AQs[/50]` |
| 分隔符 | 逗号或空格 |

---

## 8. HUD 统计口径

| 统计 | 定义（分子 / 分母） |
|---|---|
| VPIP | 翻前主动投入筹码的手数（call/raise，不含盲注和 BB 过牌） / 发到牌的手数（不含 walk，即其他人都弃牌、BB 不战而胜的手牌） |
| PFR | 翻前有加注的手数 / 发到牌的手数（不含 walk） |
| RFI% (分位置) | 首入加注次数 / 首入机会（前面所有人弃牌） |
| ATS | 在 CO、BTN、SB 首入加注 / 在这些位置的首入机会 |
| 3Bet% | 3bet 次数 / 面对一次加注（未被 3bet 前）的机会 |
| Fold to 3Bet | 加注后面对 3bet 时弃牌 / 加注后面对 3bet 的次数 |
| 4Bet% / Fold to 4Bet | 同理 |
| Flop C-bet | 翻前最后加注者在翻牌圈首个下注 / 该玩家有下注机会（前面无人下注） |
| Fold to C-bet | 面对 C-bet 时弃牌 / 面对 C-bet 的次数 |
| WTSD | 进入摊牌 / 看到翻牌 |
| W$SD | 在摊牌中赢得筹码 / 进入摊牌 |
| WWSF | 看到翻牌后赢得底池 / 看到翻牌 |
| AF | 翻后 (bet + raise) / call |
| AFq | 翻后 (bet + raise) / (bet + raise + call + fold) |
| bb/100 | 净盈亏（BB） / 手数 × 100；另提供 all-in EV 调整版本 |

每项统计都要配套单元测试，测试数据是人工构造的 OHH 手牌。

**实现补充（M8）**：

- **RFI**：只计"前面没人加注、也没人溜入"的首次决策；溜入不算 RFI。ATS 是 RFI 中位于 CO/BTN/SB 的那部分。
- **3Bet / 4Bet 的机会**：面对恰好 1 次（或 2 次）加注时的决策，不包括自己就是那次加注的人。
- **Fold to 3Bet / 4Bet**：自己做了第 1 次（或第 2 次）加注后，面对再加注时的下一次决策。
- **C-bet**：翻前最后一个加注者在翻牌圈的第一次决策，且此前无人下注。Fold to C-bet：c-bet 之后、尚无人加注时，其他玩家的第一次决策。
- **全下 EV 调整**：只处理单挑、单个底池、河牌前全下、双方手牌已知、且没有 run-it-twice 的情况。
  - 计算公式：EV = 全下时的胜率 × (底池 − 抽水 − jackpot) − Hero 投入。
  - 翻前全下用 3 万次模拟，翻牌和转牌全下用精确枚举。
  - 其余情况按实际结果计。
- **对手识别**：按 `站点:名字` 区分。GG 的名字是哈希，跨牌局不一定稳定。

---

## 9. 质量与测试

- `packages/core` 的单元测试覆盖率目标 ≥ 85%。
- 解析器做"黄金文件"测试：真实 HH 解析后的 OHH 与提交在仓库里的快照对比；再加一项不变量检查：所有玩家投入之和 = 所有底池之和 + rake + jackpot。
- 评估器：与已知结果对照，例如全部 C(52,5) = 2,598,960 种 5 张牌组合按牌型分类的计数必须精确。
- 权益：与 Equilab / PokerStove 的公开数据对照，比如 AA vs KK ≈ 81.9%。
- Nash：与公开的单挑 push/fold 表抽样对照，确认结果在合理误差内。
- **CI**：`.github/workflows/ci.yml` 在每次 push 和 PR 时用 Node 24 运行 `npm ci`、`npm run lint`、`npm run typecheck`、`npm test`。
- **前端加载**：各页面在 `router.tsx` 中用 `React.lazy` 按需加载，主包只包含布局和公共代码。

---

## 10. 里程碑（实施顺序）

| # | 里程碑 | 交付物 | 验收标准 |
|---|---|---|---|
| M0 | 工程脚手架 ✅ | monorepo、Vite+React、Tailwind、Vitest、ESLint、`git init` | `npm run dev` / `npm test` 都能跑通 |
| M1 | Core 基础 ✅ | cards/combos/handClass、7 张牌评估器、范围文本解析器、范围编辑页 | 牌型计数测试通过；评估器实测约 9.7M evals/s |
| M2 | HH 导入 ✅ | OHH 模型与 Zod、PokerStars 解析器、GG 解析器、PHH（`.phh` / `.phhs`）导入、Dexie 存储、导入页、手牌列表、单手详情页 | 构造样例全部解析成功，不变量检查通过（等真实样本补充验证） |
| M3 | 回放器 ✅ | replay 状态机（`buildReplay`）+ 椭圆牌桌 UI + 播放控制/快捷键/动作日志/决策面板 | 每一步筹码守恒，结束筹码 = 起始 + 净盈亏；能回放边池和 run-it-twice 的手牌 |
| M4 | 范围图 ✅ | 多动作网格查看/编辑器（画笔、撤销/重做）、图库目录与搜索、学习数据 JSON 导入/导出、Schema + 示例 + AI Prompt（`docs/import-formats/`） | 示例库导入无警告；导入→导出→再导入结果一致 |
| M5 | 权益计算 ✅ | `createEquityCalc`（精确枚举 / 带种子的蒙特卡洛，可分步运行）、Worker、权益页（最多 6 人、从范围图填充、牌面选择器、169×169 热力图）、回放器 "Equity ↗" 跳转、`npm run gen:preflop` 矩阵生成脚本 | AA vs 随机手牌 ≈ 85.2%、AA vs KK ≈ 82%，精确与蒙特卡洛在 4σ 内一致；精确枚举约 22M 次评估/秒 |
| M6 | 速算工具 + ICM ✅ | Tools 页（下注尺度、跟注决策/隐含赔率、补牌概率、SPR、组合数与阻挡）、ICM 计算器（精确算法 ≤16 人，更多人用蒙特卡洛）、泡沫因子矩阵、ICM 下跟注所需权益 | 公式测试通过；ICM 与逐一枚举名次顺序的暴力算法一致 |
| M7 | Push/Fold Nash ✅ | 单挑推/弃求解器（虚拟对局迭代）、13×13 推/跟图、Nash 阈值图（1.5–20bb）、一键存入范围图库（76 张）、支持前注 | 10bb 时推 58.4% / 跟 37.4%，与常见的单挑 Nash 数值一致；可剥削度 < 0.001 BB |
| M8 | HUD 统计 ✅ | 逐手统计提取 + 汇总（Hero、分位置、对手）、全下 EV 调整、Stats 页（筛选、结果曲线、HUD、位置表、可排序的对手表），在 Worker 中计算 | 用样例手牌构造的测试全部通过 |
| M9 | 偏离检测 ✅ | 翻前决策点归一化、图表匹配（位置/行动线/筹码深度/游戏类型）、Error/Inaccuracy/Sizing 评级；手牌列表列与筛选、手牌详情与回放器面板、Stats 偏离率 | 在列表和回放器中正确显示；构造用例测试通过 |
| M10 | 增强（可选） | 多人 ICM push/fold、quiz 模式、翻后求解、Tauri 打包 | 待定 |
| M11 | 本地持久化 ✅ | `apps/server`（SQLite 存储、JSON API、快照）、前端数据层替换 Dexie、旧 IndexedDB 数据自动迁移、Import 页 Database 区（位置、备份下载、恢复、快照）、开发/生产启动方式 | 重启后数据仍在；去重、备份→恢复往返、快照轮换有测试；端到端验证导入、迁移、恢复、生产模式 |

每个里程碑完成后，我们一起验收，再进入下一个。

---

## 11. 决策记录

| # | 问题 | 决定 |
|---|---|---|
| 1 | 真实 HH 样本 | 暂时没有。先按公开格式构造样例作为测试数据；以后拿到真实手牌（可替换玩家名），放进 `packages/core/test/fixtures/hh/real/` 补充测试。⚠️ GG 解析器在拿到真实样本前属于"尽力而为"。 |
| 2 | 许可证 | **私有，暂不开源**。不引入 AGPL 代码，翻后求解用方案 A 自研（§6.10）。以后想开源可以随时选 MIT。 |
| 3 | 项目名称 | **Nutsight**，npm scope 为 `@nutsight/*` |
| 4 | 金额单位 | 默认按 **BB** 显示，可切换为货币或筹码 |
| 5 | 偏离阈值 | 频率 = 0 标为 Error；0 到 15% 之间标为 Inaccuracy；可在设置中调整 |
| 6 | 数据持久化 | 从浏览器 IndexedDB 改为**本地服务 + SQLite 文件**（`~/Nutsight/nutsight.db`）。原因：浏览器数据和浏览器、端口绑定，清理网站数据就会丢失，也不方便备份。仍然不使用云端，数据只在本机。服务端是唯一数据源，不在浏览器里保留双份；旧的浏览器数据会在首次打开时迁移一次。 |
