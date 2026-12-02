# Morefun Marketing Hub

门店每日清单 + Marketing 派任务的网页。每家门店用自己的 PIN 登录，看到当天要做的事（预订、网红到店、活动、Marketing 派的任务），做完就勾选或标记结果；Marketing 能看到所有门店的进度，也能派任务、同步网红表格。

- **线上地址**：https://claude.ai/artifact/HDj2Rs1bq9a8zCfM7fsJy9
- **托管方式**：claude.ai Artifact（私有，归 Zimo 的 claude.ai 账号所有）
- **本地源码**：本文件夹 `marketing-hub/`
- **相关脚本**：项目根目录的 [`InfluencerMaster.gs`](../InfluencerMaster.gs)（Influencer Deals Master 的 Apps Script）

---

## 1. 谁用、怎么登录

| 登录身份 | 看到什么 | PIN |
|---|---|---|
| 门店（505、Town Hall 614、Haymarket、Hurstville、Hornsby、Bankstown、Burwood、Joystick、Gangnam、KOBE、Century Bar、Capsule Hotel） | 自己门店当天的清单、To-do、网红记录、预订记录 | 见 `data/pins.json` |
| Marketing team (all stores) | 所有门店进度、网红总表、预订总表、派任务、同步表格 | 见 `data/pins.json` |

- 一家店一个登录。KOKO 和 Cityheroes 在同一家店里共用一个登录，靠颜色区分：**KOKO 黄色 #F5D949**，**Cityheroes 蓝色 #003DA0**。
- 登录时可以填名字，勾选时会显示「谁 · 几点」完成的。
- PIN 只是用来把门店分开，不是真正的安全措施（会看网页源码的人可以绕过）。真正决定谁能打开、谁能保存的是 claude.ai 的分享权限，见下面第 4 节。
- `data/pins.json` 是明文 PIN，已经写进 `.gitignore`，不会提交到 git。网页里只放 PIN 的哈希值。

---

## 2. 门店端功能

**Today（今天）**
- 顶部：日期切换（‹ ›、Today 按钮）和完成进度条。
- **Schedule**：当天的预订、网红到店、活动开始/结束（开始当天布置物料、结束当天撤物料；有设备的活动要逐项勾选设备是否到货）、有日期的提醒。
- **Tasks and deliveries**：Marketing 派的任务，一直显示到完成为止；过了截止日会标红显示 Overdue。
- **Campaigns running**：正在进行的活动，点开能看到规则、要做的事、Notion brief 链接。
- **Coming up**：未来 7 天的安排。

**To-do**：所有 Marketing 派的任务，按 Overdue / To do / Starting later / Done 分组。

**Influencers**：本店所有网红记录（Upcoming / Past），点开能看到套餐、账号链接、联系人、Deal ID、Marketing 备注、要做的事，也能贴发布链接。

**Bookings**：本店所有预订（套餐、人数、房间、时间）。

**不同类型怎么标记完成**

| 类型 | 操作 |
|---|---|
| 普通任务 / 提醒 / 活动布置 | 左边勾选框 |
| 网红到店 | Came / No-show |
| 预订 | Arrived / No-show |
| 领奖（Prize pickup） | Picked up |
| 物资配送（Delivery） | 每样东西逐项勾选 → All received；有问题点 Report a problem |
| 所有项目 | 展开后可以写 “Note for Marketing” |

---

## 3. Marketing 端功能

- **Store progress**：12 家店当天的完成情况，有逾期或问题会标红；点进任意一家店，看到的和门店看到的一样。
- **Influencers**：所有门店的网红记录，最上面是 **Sync from sheets** 同步条（见第 5 节）。
- **Bookings**：所有门店的预订。
- **Assign tasks**：派任务
  - 类型：Task（任务/提醒）、Delivery（物资配送，一行一样东西）、Prize pickup（领奖）、Influencer visit（手动加网红到店）
  - 品牌：KOKO / Cityheroes / Other（决定颜色）
  - 门店：可以多选，也可以用 “All stores / All KOKO stores / All Cityheroes stores” 一键选
  - Show from（哪天开始显示）、Due date（截止日）、Repeat every day until（每天重复，只有 Task 有）
  - 下面的 **Assigned** 列表显示每家店的状态（✓ / overdue / !），可以删除（要点两次确认）

只有 **Owner 和 Editor** 能派任务、同步表格（数据库规则限制）。

---

## 4. 分享与权限（门店员工怎么用）

在网页右上角 **Share** 里加人：

| 权限 | 能做什么 |
|---|---|
| Viewer / Commenter | 只能看，不能勾选 |
| **Contributor** | 能勾选、标记、贴链接、写备注（门店员工用这个） |
| Editor | 再加上派任务、同步表格、发布新版本（Marketing 用这个） |

注意：
- 员工需要有 claude.ai 账号，并用受邀的邮箱登录。
- 如果是个人方案，或者员工不在你的 claude.ai 组织里，外部受邀的人可能只有「只能看」的权限，这时只能设成 Editor 才能勾选。建议先邀请一位店长测试：勾一个任务后刷新，勾还在就说明可以。

---

## 5. 数据从哪来

| 内容 | 来源 | 会自动更新吗 |
|---|---|---|
| 门店列表、活动、预订、提醒 | `data/hub-data.json`（从原 Marketing Hub 导出的快照，日期 2026-11-30） | **不会**，要更新需要重新导出并发布 |
| 网红到店 | 各店 Google 表格的 **“new”** 标签页 | **会**，Marketing 打开时同步 |
| 勾选、标记、备注、发布链接、派的任务 | 网页自带的数据库 | 实时，所有人看到同一份 |

### 网红同步流程

```
Influencer Deals Master（Deals 表）
   │  Apps Script（InfluencerMaster.gs）：Stage = Date Confirmed 且有到店时间
   │  每小时自动 / 编辑时触发 / 菜单 Sync ALL Stores
   ▼
各店表格的 “new” 标签页（含 Brand 列）
   │  网页通过 Marketing 的 Google Drive 连接只读读取
   │  Marketing 登录时（距上次超过 30 分钟）自动 / 点 Sync from sheets
   ▼
网页数据库 inf/<门店>  →  门店在 Hub 里看到
```

- 网页对表格**只读**（只申请了 Google Drive 的 `read_file_content`），不会改动或删除表格。
- 读取规则：找名为 `new` 的标签页，按表头取 InfluencerName、Visit Date&Time、Package、Platform、AccountLink、Note、DealID、Telephone、**Brand**；如果有 Post Link / Link of post 列，也会显示为发布链接。
- 没有 Brand 时，按 Package 开头判断（“Cityheroes…” → Cityheroes，“KOKO…” → KOKO），否则用门店的第一个品牌。
- 以表格为准：未来的到店以 “new” 为准，被脚本移出 “new” 的会在下次同步后消失；过去的记录保留。门店标的 Came / No-show、发布链接、备注按 Deal ID 存，同步不会覆盖。
- 读取的是哪些表：`data/hub-data.json` 里的 `storeLinks`（10 家店；505 和 Bankstown 没有表）。
- 同步出错时网页会直接说原因（没连 Google Drive、需要重新连接、没有 “new” 标签页、只读到一部分等）。

### Apps Script 改动（InfluencerMaster.gs）

在原脚本上只新增、不删除，改动处都标了 `// NEW`：
1. `CFG.storeSheet.brand = "Brand"`
2. `readEligibleDealsByLocation_` 多读 Deals 的 Brand
3. `writeStoreRow_` 多写 Brand
4. `upsertAndCleanupStoreByUrl_`：“new” 没有 Brand 列时自动在最后加表头（`storeMap` 从 `const` 改成 `let`）

2026-12-02 已替换上线，Sync ALL Stores 已在各店 “new” 加好 Brand 列。

---

## 6. 数据库结构（网页自带数据库）

| 集合 | 一条文档 | 写入权限 |
|---|---|---|
| `days/<日期>_<门店>` | 当天每项的完成状态 `done.<itemKey> = {status, at, by, day, note, lines}` | Contributor 以上 |
| `days/open_<门店>` | 没有固定日期的任务（Marketing 派的、未定日期的提醒）的完成状态 | Contributor 以上 |
| `outcomes/<id>` | 网红/预订的结果和发布链接 `{status: came/noshow, posts: [{url, by, at}], note}`；id 有 Deal ID 时是 `d-<DealID>` | Contributor 以上 |
| `tasks/<id>` | Marketing 派的任务 `{kind, title, message, brand, units, start, due, end, time, items, package, link, by}` | **Owner / Editor** |
| `inf/<门店>` | 同步来的网红名单 `{store, syncedAt, by, rows, partial}` | **Owner / Editor** |

状态值：`done`、`came`、`noshow`、`picked`、`received`、`partial`、`issue`。

---

## 7. 文件结构

```
marketing-hub/
├── README.md                 ← 本文件
├── build.js                  ← 构建脚本：node build.js
├── src/template.html         ← 网页源码（HTML + CSS + JS，占位符 __DATA__ / __PINS__ / __LOGOS__）
├── data/hub-data.json        ← 门店、活动、预订、提醒、网红快照 + storeLinks（各店表格链接）
├── data/pins.json            ← 明文 PIN（不进 git）
├── logos/                    ← mf.png（白字，深色模式）、mf_dark.png（深字，白底）、koko.png、ch.png
├── dist/morefun-marketing-hub.html  ← 构建产物（发布的就是这个）
└── tests/parse-sheet.test.js ← 表格解析测试：node tests/parse-sheet.test.js
```

---

## 8. 怎么修改和发布

1. 修改 `src/template.html`（或 `data/`、`logos/`）。
2. 构建：
   ```bash
   cd marketing-hub && node build.js
   ```
3. 本地预览：在 Claude Code 里启动 `.claude/launch.json` 的 **marketing-hub-preview**（端口 8796，打开 `/morefun-marketing-hub.html`）。本地没有数据库，改动只保存在当前页面；本地中文和符号可能显示成乱码，是本地服务器没声明编码，线上正常。
4. 发布：让 Claude 用 Artifact 工具把 `dist/morefun-marketing-hub.html` 发布到**同一个链接**（上面的 URL）。发布时保留这些权限声明：
   ```json
   {
     "db": { "rules": [
       { "path": "tasks", "read": "view", "write": "admin" },
       { "path": "inf",   "read": "view", "write": "admin" }
     ] },
     "user": {},
     "mcp": { "servers": [ { "server": "Google Drive", "tools": ["read_file_content"] } ] }
   }
   ```
   同一个链接重新发布不会丢数据库里的数据。

**改 PIN**：改 `data/pins.json` → `node build.js` → 重新发布。
**加门店**：在 `data/hub-data.json` 的 `stores` 里加（`label` + `brands`），有网红表格就在 `storeLinks` 里加链接，再在 `pins.json` 加 PIN。

---

## 9. 已知限制

- **活动、预订、提醒是 2026-11-30 的快照**，不会自动更新；新的预订、活动需要重新导出 `hub-data.json` 再发布（或者以后接预订系统）。
- 网红同步要 **Marketing 在 claude.ai 里打开页面**才会跑；没人打开就不会更新。门店不能自己同步。
- 读表格用的是 Google Drive 连接返回的「表格内容摘要」，行数很多时可能读不全；网页会对比表格行数，读不全时提示 “Only part of the sheet could be read”。“new” 标签页一般行数不多。
- PIN 是轻量隔离，不是安全措施。
- 深色模式只做了配色，没有逐页检查。
- 页面不会自动生成封面图，需要的话在 Share 菜单里设置。
