# 订单详情页（合并进 party-planning）· 前后端分工方案

## 1. 目标

客人从**确认短信**或**前一天提醒短信**里点链接，打开一个页面就能看到自己的订单详情，以及到店须知和常见问题。

- 不新建页面，直接用现有的 `https://www.kokoamusement.com.au/booking/party-planning`。
- **不带随机码**打开：和现在完全一样，是所有人都能看的派对规划指南。
- **带随机码**打开：页面顶部多出「我的订单」，邀请函自动填好；如果是团体单，就换成团体单的内容。

**分工**
- **前端（ChatGPT）**：一个 `koko-booking-details.js`（需要的话再加一个 `.css`），放进这个仓库，在 Webflow 页面里通过 jsDelivr 引用。
- **后端（Claude）**：每张订单的随机码、`BookingDetails` 接口，以及在短信里加上链接。

前端可以先用第 4 节的示例数据开发，不用等后端。

---

## 2. 链接格式

```
https://www.kokoamusement.com.au/booking/party-planning#t=<token>
```

- `token` 是每张订单一个的随机码，24 位，只包含字母、数字、`-` 和 `_`。
- **随机码一定要放在 `#` 后面，不能用 `?t=`。** 页面装了 Google Analytics 和 Microsoft Clarity，`?` 后面的内容会被记进统计后台，`#` 后面的不会。
- 不要用订单号当链接参数。订单号是连续的，别人改一个数字就能看到别人的订单。

---

## 3. 后端接口（Claude 负责）

```
POST https://x8ki-letl-twmt.n7.xano.io/api:KARDPSrJ/BookingDetails
Content-Type: application/json

{ "t": "<token>" }
```

- 不需要任何密钥，页面直接调用就行。
- 只返回页面需要的字段，**不返回**邮箱、电话、推荐码、付款链接或内部记录。
- 状态对应：
  - `deposit_paid`、`paid`、`confirmed`（发票单）→ `"status": "confirmed"`
  - `cancelled`、`refunded` → `"status": "cancelled"`
  - 其他情况（未付款、已过期）、随机码不对、随机码为空，一律返回 **404** `{ "ok": false }`，不说明原因。

### 返回字段

| 字段 | 类型 | 说明 |
|---|---|---|
| `ok` | bool | 成功时为 `true` |
| `booking.reference` | string | 订单号，比如 `"537"` |
| `booking.type` | `"birthday_party"` \| `"group_booking"` | |
| `booking.status` | `"confirmed"` \| `"cancelled"` | |
| `booking.greeting_name` | string | 称呼。生日单取联系人的名（first name）；团体单用完整联系人名称，因为常常是学校或公司 |
| `booking.child_name` | string \| null | 只有生日单有 |
| `booking.start` / `booking.end` | string | ISO 8601 格式，带悉尼时区偏移，比如 `2026-11-28T16:30:00+11:00` |
| `booking.guests` | int | |
| `booking.room` | string \| null | 派对房名称，比如 `"Town Hall Grande"`；团体单为 null |
| `booking.location.id` | int | Xano 门店 ID，前端用它查第 5.4 节的门店资料表 |
| `booking.location.name` | string | 显示用的门店名，比如 `"KOKO Hornsby"` |
| `booking.location.address` | string | |
| `booking.location.phone` | string | 比如 `"(02) 9059 8236"` |
| `booking.package.name` | string | 比如 `"KOKO Party Max"` |
| `booking.package.free_play_minutes` | int | 游戏时间（分钟），刷红色和黄色读卡器的机器 |
| `booking.package.party_room_minutes` | int | 团体单为 0 |
| `booking.package.claw_games` | int | 每人抓娃娃和奖品游戏次数 |
| `booking.package.feature_games` | int | 每人特色游戏次数 |
| `booking.package.preloaded_tickets` | int | 每人彩票数 |
| `booking.package.celebrant_bonus_tickets` | int | 寿星额外彩票，团体单为 0 |
| `booking.addons[]` | array | 加购项目，每项是 `{ name, qty, option_label, line_total_cents }` |
| `booking.payment.package_cents` | int | 套餐金额 |
| `booking.payment.addons_cents` | int | 加购合计 |
| `booking.payment.total_cents` | int | 总价 = 套餐 + 加购，还没减折扣 |
| `booking.payment.discount_cents` | int | 没有折扣时为 0 |
| `booking.payment.discount_label` | string | 比如 `"Referral discount"`、`"Returning customer discount"`、`"Promo code BLACKFRIDAY"`；没有折扣时为 `""` |
| `booking.payment.paid_cents` | int | 已经付了多少（定金或全款），不含手续费 |
| `booking.payment.fee_cents` | int | Booking fee；发票单为 0 |
| `booking.payment.balance_cents` | int | 余额 = 总价 − 折扣 − 已付 |
| `booking.payment.method` | `"deposit"` \| `"full"` \| `"invoice"` | |

金额全部以**分**为单位（整数）。

---

## 4. 示例数据（前端开发用）

**生日单（付了定金、用了折扣）**
```json
{
  "ok": true,
  "booking": {
    "reference": "537",
    "type": "birthday_party",
    "status": "confirmed",
    "greeting_name": "Emily",
    "child_name": "Stacey",
    "start": "2026-11-28T16:30:00+11:00",
    "end": "2026-11-28T17:30:00+11:00",
    "guests": 12,
    "room": "Hornsby Party Room",
    "location": { "id": 5, "name": "KOKO Hornsby", "address": "Shop 4000 / 236 Pacific Highway, Hornsby NSW 2077", "phone": "(02) 9059 8236" },
    "package": { "name": "KOKO Party Max", "free_play_minutes": 90, "party_room_minutes": 60, "claw_games": 8, "feature_games": 5, "preloaded_tickets": 500, "celebrant_bonus_tickets": 1500 },
    "addons": [
      { "name": "$60 KOKO Card", "qty": 1, "option_label": "", "line_total_cents": 6000 },
      { "name": "Decoration-Fun", "qty": 1, "option_label": "", "line_total_cents": 2000 }
    ],
    "payment": { "package_cents": 38400, "addons_cents": 8000, "total_cents": 46400, "discount_cents": 3000, "discount_label": "Referral discount", "paid_cents": 5000, "fee_cents": 150, "balance_cents": 38400, "method": "deposit" }
  }
}
```

**团体单（已付清）**
```json
{
  "ok": true,
  "booking": {
    "reference": "654",
    "type": "group_booking",
    "status": "confirmed",
    "greeting_name": "St Mary's OSHC",
    "child_name": null,
    "start": "2026-11-28T16:30:00+11:00",
    "end": "2026-11-28T17:30:00+11:00",
    "guests": 16,
    "room": null,
    "location": { "id": 1, "name": "KOKO Town Hall", "address": "614 George Street, Sydney NSW 2000", "phone": "(02) 5657 3322" },
    "package": { "name": "KOKO Team Fun 60", "free_play_minutes": 60, "party_room_minutes": 0, "claw_games": 5, "feature_games": 3, "preloaded_tickets": 500, "celebrant_bonus_tickets": 0 },
    "addons": [],
    "payment": { "package_cents": 48000, "addons_cents": 0, "total_cents": 48000, "discount_cents": 0, "discount_label": "", "paid_cents": 48000, "fee_cents": 864, "balance_cents": 0, "method": "full" }
  }
}
```

**已取消**：和上面一样，只是 `"status": "cancelled"`。

**找不到**：HTTP 404，返回 `{ "ok": false }`。

---

## 5. 前端要求（ChatGPT 负责）

### 5.1 交付方式
- 交付一个 `koko-booking-details.js`（需要的话再加一个 `koko-booking-details.css`），放进这个仓库。Webflow 通过 jsDelivr 引用，**网址里一定要写 commit hash**（`@<commit>`），不能写 `@main`。
- 只在这一个页面上运行。网址里没有 `#t=` 时，**什么都不做**，页面和现在一模一样。
- **不要改、不要替换**页面上现有的 4 个邀请函脚本（`koko_party_invitation`、`koko_invitation_renderer`、`koko_invitation_pdf`、`koko_branded_invitation_layout`），也不要改其他全站脚本。
- 不要用 `ChatGPT/koko website/booking-details/assets/invitation-art.js`（2.6MB）。邀请函继续用线上现有的那套。

### 5.2 现有页面结构（Webflow，不要改动）
1. 开头 hero：Your KOKO party starts here
2. `#party-checklist`：派对清单
3. 当天时间安排（没有 id）
4. `#planning-venues`：三家店的说明
5. `#invitation`：邀请函编辑器，可编辑的字段是 `.kbi-field.kbi-name`、`.kbi-field.kbi-location`、`.kbi-field.kbi-date`
6. 需要帮助：链到 `/contact` 和 `/faqs`

### 5.3 带随机码时的行为
1. **加载中**：在 hero 下方插入「我的订单」区块，先显示加载状态。
2. **调用接口**：调用第 3 节的 `BookingDetails`，网络出错时显示「重试」按钮。
3. **找不到（404）**：显示一句友好的提示，比如 "We couldn't find this booking. Please check the link in your SMS or email, or contact us."，下面的公共指南照常显示。
4. **生日单（confirmed）**：
   - 显示订单卡片：时间、门店和房间、套餐内容（用第 3 节的数字拼成文字）、人数、加购、付款明细（**一定要有折扣那一行**，否则总价减已付对不上余额）。
   - 显示「加到日历」（Google 和 Apple .ics）、路线（Google Maps）、打电话给门店。
   - 显示订单相关的常见问题。
   - **邀请函预填**：把孩子名、门店名、日期时间填进 `.kbi-name`、`.kbi-location`、`.kbi-date`，客人还能再改。
   - 隐藏 `#planning-venues`，因为已经知道客人订的是哪家店。
5. **团体单（confirmed）**：显示订单卡片和团体相关的常见问题；隐藏派对清单、派对房相关内容和邀请函；标题改成团体的说法。
6. **已取消**：只显示「这张订单已取消」和原订单的基本信息，以及联系方式；不显示日历、路线和余额。
7. 付款方式的文字：
   - `deposit`：显示 Deposit paid，余额到店当天付清。
   - `full`：显示 Paid in full。
   - `invoice`：显示 Invoice，按发票上的条款付款，不显示 Booking fee。

### 5.4 门店资料（前端维护）
用 `location.id` 查一张对照表，内容包括：官网门店页链接、到店提示、公共交通、停车，Hornsby 还要写清楚是 Level 4 还是 Level 2。这些是给客人看的说明文字，放在前端维护就行。

| id | 门店 |
|---|---|
| 1 | Town Hall（614 George St） |
| 3 | Burwood |
| 4 | Hurstville |
| 5 | Hornsby Level 4（Westfield，影院楼层） |
| 6 | Haymarket |
| 11 | KOKO & Cityheroes Hornsby（Level 2） |

### 5.5 隐私
- 「我的订单」区块的最外层加上 `data-clarity-mask="true"`，否则客人的名字和金额会出现在 Clarity 的录像里。
- 不要把订单数据写进 `localStorage`，也不要发给 Google Analytics 或 dataLayer。
- 不要用 `?t=`，见第 2 节。

### 5.6 其他
- 手机优先：大部分客人是从短信点进来的。
- 所有时间都按悉尼时区（`Australia/Sydney`）显示。
- 联系邮箱统一用 `marketing@kokoamusement.com.au`。

---

## 6. 后端任务（Claude）

**进度（2026-11-26）**
- 已上线：`details_token` 列、`ensure_details_token` 函数、`BookingDetails` 接口（[BookingDetails.txt](BookingDetails.txt)）。用 5 张真实订单测过：生日单、团体定金、团体付清、有折扣、已取消；返回的字段全部通过前端的校验，金额对得上（总价 − 折扣 − 已付 = 余额）。
- 只改了本地、还没部署：短信加链接（[send_booking_sms.txt](send_booking_sms.txt)）。发送时才生成随机码，链接放在短信最后，关闭 Mobile Message 的短链接功能，以免 `#t=` 被弄丢。
- Xano 免费版整个工作区限制为每 20 秒 10 次请求，超出时返回 429。前端把它当作「加载失败」，显示「重试」按钮，这样处理就可以。

原定任务：

1. 在 `bookings` 表新增 `details_token` 列。
2. 订单付款成功时（`apply_stripe_checkout`）生成随机码；员工把订单改成 `confirmed`（发票单）时也生成。
3. 给现有已付款、未来日期的订单补上随机码。
4. 新建 `BookingDetails` 接口，按第 3 节的格式返回。
5. 在确认短信和前一天提醒短信里加上链接。之后要不要也加进确认邮件，再决定。
6. 更新 README 和 WORKFLOW，把线上版本同步回仓库。

---

## 7. 待确认（用户）

- 你的详情页里有几条在线上网站找不到出处，要和门店确认：
  - 取消要提前 **48 小时**通知
  - 定金写成 "**generally** non-refundable"（FAQ 写的是 non-refundable，不退）
  - 派对房有**冰箱**
- **KOKO & Cityheroes Hornsby（Level 2）** 的电话：目前写的是 Hornsby 的 (02) 9059 8236。
- 加上链接后的短信最终文案：加了链接之后每条短信大约 260 字符，按 2 条收费。
