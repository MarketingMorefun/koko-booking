/************************************************************
 * MASTER FLOW
 *
 * 1) Candidates Decision=Selected -> upsert Outreach（不写 Deals）
 * 2) Outreach 若“是否探店”= 是：
 *    - 创建/更新 Deals（只按 Outreach.DealID 回写；空 DealID 时一律新建）
 *    - 写回 Outreach: DealID, SyncedToDealsAt
 *    - 写回 Candidates: SyncedAt
 * 3) Deals 若 Stage="Date Confirmed" 且 Visit Date & Time 不空：
 *    - 同步到每个店长表（Store_Links 中 Location+URL）
 *    - 店长表 tab 名固定 "new"
 *    - 同步时会清理：不再符合条件的 DealID 会从店长表删除
 *    - 同时写 Brand 列（店长表没有 Brand 列时自动在最后加一列）
 * 4) Master 内拆 tab（只按 Brand，全量，不要 Confirmed）：
 *    - Deals_<Brand>
 * 5) Blocklist：
 *    - Deals.Stage 或 Deals.QueueStatus 是 Lost/Block/Blocked -> 同步到 Blocklist tab（并清理）
 *
 * 自动：
 * - Installable onEdit trigger（菜单一键安装）
 * - 兜底：每10分钟回填 Candidates->Outreach
 * - 兜底：每小时全量同步（30天未回复 + Brand split + Store sync + Blocklist）
 ************************************************************/

const CFG = {
  sheets: {
    candidates: "Candidates",
    outreach: "Outreach",
    deals: "Deals",
    storeLinks: "Store_Links",
  },

  candidates: {
    decision: "Decision",
    selectedValue: "Selected",
    candidateId: "CandidateID",
    decisionAt: "DecisionAt",
    syncedAt: "SyncedAt",
  },

  outreach: {
    key: "SourceCandidateID",
    brand: "Brand",
    location: "Location",
    influencer: "InfluencerName",
    platform: "Platform",
    followers: "Followers",
    accountLink: "AccountLink",
    picker: "Picker",
    owner: "Owner",
    visitDecision: "是否探店",
    offerType: "OfferType",
    payment: "Payment",
    contactNote: "ContactNote",
    contacted: "是否已联系",
    contactedAt: "已联系日期",
    dealId: "DealID",
    syncedToDealsAt: "SyncedToDealsAt",
    updatedAt: "OutreachUpdatedAt",
    noReplyValue: "一个月不回复",
    staleContactDays: 30,
  },

  deals: {
    dealId: "DealID",
    sourceCandidateId: "SourceCandidateID",
    brand: "Brand",
    location: "Location",
    influencer: "InfluencerName",
    platform: "Platform",
    followers: "Followers",
    accountLink: "AccountLink",
    picker: "Picker",
    owner: "Owner",
    offerType: "OfferType",
    payment: "Payment",
    queueStatus: "QueueStatus",
    stage: "Stage",
    createdAt: "CreatedAt",
    updatedAt: "UpdatedAt",
    visitDateTime: "Visit Date & Time",
    package: "Package",
    telephone: "telephone",
    note: "Note",
  },

  dealDefaults: {
    queueStatus: "In Progress",
    stage: "Date Confirmed",
  },

  values: {
    yes: "是",
    no: "否",
  },

  storeLinks: {
    location: "Location",
    url: "URL",
  },

  storeSheet: {
    tabName: "new",
    influencer: "InfluencerName",
    telephone: "telephone",
    visitDateTime: "Visit Date&Time",
    package: "Package",
    platform: "Platform",
    accountLink: "AccountLink",
    note: "Note",
    dealId: "DealID",
    brand: "Brand", // NEW: 店长表的品牌列（Marketing Hub 用来区分 KOKO / Cityheroes 颜色）
  },

  sync: {
    requiredStage: "Date Confirmed",
  },
};

const SPLIT_CFG = {
  enabled: true,
  brandPrefix: "Deals_",
};

const BLOCK_CFG = {
  enabled: true,
  sheetName: "Blocklist",
  headers: ["DealID", "InfluencerName", "Platform", "Followers", "AccountLink", "Note"],
  keywords: ["lost", "block", "blocked"],
};

/***********************
 * Outreach follow-up reminders
 * 从「已联系日期」开始算天数；「是否探店」填了（是/否）就不再提醒。
 * 每一步做完后，在对应列写上日期（网页上点 Done 会自动写）。
 * Outreach 需要加这几列：CommentFollowUpAt, DM2At, EmailFollowUpAt, Email（没有这几列就只提醒、不能记录）
 ***********************/
const FOLLOWUP_CFG = {
  steps: [
    { key: "comment", label: "Comment on latest post", day: 3, col: "CommentFollowUpAt" },
    { key: "dm2", label: "Send 2nd DM", day: 7, col: "DM2At" },
    { key: "email", label: "Send email", day: 14, col: "EmailFollowUpAt" },
  ],
  emailCol: "Email",
  // 每天早上发一封待办汇总邮件，填收件人就开启，例如 ["someone@gmail.com"]；空数组 = 不发
  digestTo: ["marketing.morefungroup@gmail.com"],
  digestHour: 9,
};

const RUNTIME_KEYS = {
  installableOnEditFlag: "USE_INSTALLABLE_ONEDIT",
  dealSeqPrefix: "DEAL_SEQ_",
  debouncePrefix: "debounce",
  dealSyncPrefix: "SYNC_DEALS",
};

/***********************
 * MENU
 ***********************/
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Influencer System")
    .addItem("🌐 Open Influencer DB", "openWebApp")
    .addSeparator()
    .addItem("✅ Check Headers (no insert)", "checkHeadersOnly")
    .addSeparator()
    .addItem("Backfill Outreach from Candidates (Selected)", "backfillOutreachFromCandidates")
    .addItem("检查 Outreach 30天未回复", "syncOutreachNoReply30Days")
    .addSeparator()
    .addItem("Sync Brand Tabs (Deals_<Brand>)", "syncBrandTabsAll")
    .addItem("Sync ALL Stores (Date Confirmed)", "syncAllStores")
    .addItem("Sync Blocklist (Lost/Block)", "syncBlocklist")
    .addItem("🧮 Recalculate ALL Deals (Engagement / ER / Rate)", "recalcAllDealMetrics")
    .addItem("Sync EVERYTHING (Brand + Stores + Blocklist)", "syncEverything")
    .addToUi();
}

function syncEverything() {
  syncOutreachNoReply30Days(false);
  if (SPLIT_CFG.enabled) syncBrandTabsAll();
  syncAllStores();
  if (BLOCK_CFG.enabled) syncBlocklist();
}

/***********************
 * TRIGGERS
 ***********************/
function installOrResetTriggers() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const handlers = new Set([
    "installedOnEdit",
    "hourlySafetyFullSync",
    "safetyBackfillOutreachEvery10Min",
    "sendFollowUpDigest",
  ]);

  ScriptApp.getProjectTriggers().forEach(trigger => {
    if (handlers.has(trigger.getHandlerFunction())) {
      ScriptApp.deleteTrigger(trigger);
    }
  });

  PropertiesService.getDocumentProperties().setProperty(
    RUNTIME_KEYS.installableOnEditFlag,
    "1"
  );

  ScriptApp.newTrigger("installedOnEdit").forSpreadsheet(ss).onEdit().create();
  ScriptApp.newTrigger("safetyBackfillOutreachEvery10Min").timeBased().everyMinutes(10).create();
  ScriptApp.newTrigger("hourlySafetyFullSync").timeBased().everyHours(1).create();
  if (FOLLOWUP_CFG.digestTo.length > 0) {
    ScriptApp.newTrigger("sendFollowUpDigest").timeBased().atHour(FOLLOWUP_CFG.digestHour).everyDays(1).create();
  }

  ss.toast(
    "Triggers installed ✅（installable onEdit + 10min backfill + hourly full sync）",
    "Influencer System",
    7
  );
}

function installedOnEdit(e) {
  onEditRouter_(e);
}

function hourlySafetyFullSync() {
  try {
    syncEverything();
  } catch (err) {
    console.error(err);
  }
}

function safetyBackfillOutreachEvery10Min() {
  try {
    backfillOutreachFromCandidates();
  } catch (err) {
    console.error(err);
  }
}

/***********************
 * SIMPLE onEdit
 ***********************/
function onEdit(e) {
  const flag = PropertiesService.getDocumentProperties().getProperty(
    RUNTIME_KEYS.installableOnEditFlag
  );
  if (flag === "1") return;
  onEditRouter_(e);
}

/***********************
 * MAIN ROUTER
 ***********************/
function onEditRouter_(e) {
  if (!e || !e.range) return;

  const sheet = e.range.getSheet();
  const sheetName = sheet.getName();
  const row = e.range.getRow();

  if (shouldSkipByDebounce_(sheetName, row, 2)) return;

  if (sheetName === CFG.sheets.candidates) handleCandidatesEdit_(e);
  if (sheetName === CFG.sheets.outreach) handleOutreachEdit_(e);
  if (sheetName === CFG.sheets.deals) handleDealsEdit_(e);
}

function shouldSkipByDebounce_(sheetName, row, seconds) {
  const cache = CacheService.getDocumentCache();
  const key = `${RUNTIME_KEYS.debouncePrefix}:${sheetName}:${row}`;
  if (cache.get(key)) return true;
  cache.put(key, "1", seconds);
  return false;
}

/***********************
 * CHECK HEADERS
 ***********************/
function checkHeadersOnly() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const candidates = mustGetSheet_(ss, CFG.sheets.candidates);
  const outreach = mustGetSheet_(ss, CFG.sheets.outreach);
  const deals = mustGetSheet_(ss, CFG.sheets.deals);
  const storeLinks = mustGetSheet_(ss, CFG.sheets.storeLinks);

  assertHeadersOnSheet_(
    candidates,
    [
      CFG.candidates.decision,
      CFG.candidates.candidateId,
      CFG.candidates.decisionAt,
      CFG.candidates.syncedAt,
      "Brand",
      "Location",
      "InfluencerName",
      "Platform",
      "Followers",
      "AccountLink",
      "Picker",
    ],
    "Candidates"
  );

  assertHeadersOnSheet_(
    outreach,
    [
      CFG.outreach.key,
      CFG.outreach.brand,
      CFG.outreach.location,
      CFG.outreach.influencer,
      CFG.outreach.platform,
      CFG.outreach.followers,
      CFG.outreach.accountLink,
      CFG.outreach.picker,
      CFG.outreach.owner,
      CFG.outreach.visitDecision,
      CFG.outreach.offerType,
      CFG.outreach.payment,
      CFG.outreach.contactNote,
      CFG.outreach.dealId,
      CFG.outreach.syncedToDealsAt,
      CFG.outreach.updatedAt,
    ],
    "Outreach"
  );

  assertHeadersOnSheet_(
    deals,
    [
      CFG.deals.dealId,
      CFG.deals.sourceCandidateId,
      CFG.deals.brand,
      CFG.deals.location,
      CFG.deals.influencer,
      CFG.deals.platform,
      CFG.deals.followers,
      CFG.deals.accountLink,
      CFG.deals.picker,
      CFG.deals.owner,
      CFG.deals.offerType,
      CFG.deals.payment,
      CFG.deals.queueStatus,
      CFG.deals.stage,
      CFG.deals.createdAt,
      CFG.deals.updatedAt,
      CFG.deals.visitDateTime,
      CFG.deals.package,
    ],
    "Deals"
  );

  assertHeadersOnSheet_(
    storeLinks,
    [CFG.storeLinks.location, CFG.storeLinks.url],
    "Store_Links"
  );

  ss.toast("Headers OK ✅", "Influencer System", 4);
}

/***********************
 * Candidates -> Outreach
 ***********************/
function handleCandidatesEdit_(e) {
  if (e.range.getRow() === 1) return;

  const sheet = e.range.getSheet();
  const map = getHeaderMap_(sheet);
  const decisionIdx0 = map[toHeaderKey_(CFG.candidates.decision)];
  if (decisionIdx0 === undefined) return;

  if (e.range.getColumn() - 1 !== decisionIdx0) return;

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const outreach = mustGetSheet_(ss, CFG.sheets.outreach);
  const oMap = getHeaderMap_(outreach);
  if (oMap[toHeaderKey_(CFG.outreach.key)] === undefined) {
    throw new Error(`Outreach 缺少表头：${CFG.outreach.key}`);
  }

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);

  try {
    const now = new Date();
    const startRow = e.range.getRow();
    const numRows = e.range.getNumRows();
    const rows = sheet.getRange(startRow, 1, numRows, sheet.getLastColumn()).getValues();

    const idIdx0 = map[toHeaderKey_(CFG.candidates.candidateId)];
    const decisionAtIdx0 = map[toHeaderKey_(CFG.candidates.decisionAt)];
    if (idIdx0 === undefined || decisionAtIdx0 === undefined) {
      throw new Error("Candidates 缺少 CandidateID 或 DecisionAt 表头");
    }

    rows.forEach((row, index) => {
      const rowNum = startRow + index;
      const decision = String(row[decisionIdx0] || "").trim();
      if (decision !== CFG.candidates.selectedValue) return;

      let candidateId = String(row[idIdx0] || "").trim();
      if (!candidateId) {
        candidateId = `C-${Utilities.getUuid()}`;
        sheet.getRange(rowNum, idIdx0 + 1).setValue(candidateId);
      }

      sheet.getRange(rowNum, decisionAtIdx0 + 1).setValue(now);
      upsertOutreachFromCandidate_(outreach, candidateId, row, map);
    });
  } finally {
    lock.releaseLock();
  }
}

function upsertOutreachFromCandidate_(outreachSheet, candidateId, candidateRow, candidateMap) {
  const outreachMap = getHeaderMap_(outreachSheet);
  const keyCol = outreachMap[toHeaderKey_(CFG.outreach.key)] + 1;
  const existingRow = findRowByValue_(outreachSheet, keyCol, candidateId);

  const payload = {
    [CFG.outreach.key]: candidateId,
    [CFG.outreach.brand]: getByHeader_(candidateRow, candidateMap, "Brand"),
    [CFG.outreach.location]: getByHeader_(candidateRow, candidateMap, "Location"),
    [CFG.outreach.influencer]: getByHeader_(candidateRow, candidateMap, "InfluencerName"),
    [CFG.outreach.platform]: getByHeader_(candidateRow, candidateMap, "Platform"),
    [CFG.outreach.followers]: normalizeFollowers_(getByHeader_(candidateRow, candidateMap, "Followers")),
    [CFG.outreach.accountLink]: getByHeader_(candidateRow, candidateMap, "AccountLink"),
    [CFG.outreach.picker]: getByHeader_(candidateRow, candidateMap, "Picker"),
    [CFG.outreach.updatedAt]: new Date(),
  };

  const targetRow = existingRow || findOrMakeWritableRow_(outreachSheet, keyCol);
  Object.entries(payload).forEach(([header, value]) => {
    setIfExists_(outreachSheet, outreachMap, targetRow, header, value);
  });
}

/***********************
 * Outreach -> Deals
 ***********************/
function handleOutreachEdit_(e) {
  if (e.range.getRow() === 1) return;

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const outreach = e.range.getSheet();
  const deals = mustGetSheet_(ss, CFG.sheets.deals);
  const candidates = mustGetSheet_(ss, CFG.sheets.candidates);

  const outreachMap = getHeaderMap_(outreach);
  const dealsMap = getHeaderMap_(deals);
  const candidateMap = getHeaderMap_(candidates);
  const visitDecisionIdx0 = outreachMap[toHeaderKey_(CFG.outreach.visitDecision)];
  const dealIdIdx0 = outreachMap[toHeaderKey_(CFG.outreach.dealId)];
  const contactedIdx0 = outreachMap[toHeaderKey_(CFG.outreach.contacted)];
  const contactedAtIdx0 = outreachMap[toHeaderKey_(CFG.outreach.contactedAt)];
  const editedCol0 = e.range.getColumn() - 1;

  const rowNum = e.range.getRow();
  const row = outreach.getRange(rowNum, 1, 1, outreach.getLastColumn()).getValues()[0];

  maybeStampOutreachContactDate_(outreach, outreachMap, rowNum, row, editedCol0, contactedIdx0, contactedAtIdx0);

  const sourceId = String(getByHeader_(row, outreachMap, CFG.outreach.key) || "").trim();
  if (!sourceId) return;

  setIfExists_(outreach, outreachMap, rowNum, CFG.outreach.updatedAt, new Date());

  const visitDecision = String(getByHeader_(row, outreachMap, CFG.outreach.visitDecision) || "").trim();
  const outreachDealId = dealIdIdx0 === undefined ? "" : String(row[dealIdIdx0] || "").trim();
  const oldDecision = String(e.oldValue || "").trim();

  const isEditingVisitDecision = editedCol0 === visitDecisionIdx0;
  const transitionedToYes =
    visitDecision === CFG.values.yes &&
    (oldDecision === "" || oldDecision === CFG.values.no);
  const shouldCreateFromDecision =
    isEditingVisitDecision && transitionedToYes && !outreachDealId;
  const shouldSyncExistingDeal = Boolean(outreachDealId);

  // 关键规则：
  // - 只有把“是否探店”从空白/否改成“是”时，才允许 Outreach 首次进入 Deals
  // - 如果这条 Outreach 已经绑定 DealID，后续再改这一行别的字段，才更新现有 Deal
  // - 因此，不会出现“这行还没确认探店，但改了别的列也进 Deals”的情况
  // - 也不会因为把已经是“是”的单元格重复点一遍，再新开一条 Deal
  if (!shouldCreateFromDecision && !shouldSyncExistingDeal) return;
  if (visitDecision !== CFG.values.yes) return;

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);

  try {
    const now = new Date();
    const forceCreateNewDeal = shouldCreateFromDecision;

    const dealRowNum = ensureDealFromOutreach_(
      deals,
      dealsMap,
      row,
      outreachMap,
      sourceId,
      now,
      forceCreateNewDeal
    );

    setIfExists_(deals, dealsMap, dealRowNum, CFG.deals.offerType, getByHeader_(row, outreachMap, CFG.outreach.offerType));
    setIfExists_(deals, dealsMap, dealRowNum, CFG.deals.payment, getByHeader_(row, outreachMap, CFG.outreach.payment));
    setIfExists_(deals, dealsMap, dealRowNum, CFG.deals.owner, getByHeader_(row, outreachMap, CFG.outreach.owner));
    setIfExists_(deals, dealsMap, dealRowNum, CFG.deals.location, getByHeader_(row, outreachMap, CFG.outreach.location));
    setIfExists_(deals, dealsMap, dealRowNum, CFG.deals.queueStatus, CFG.dealDefaults.queueStatus);
    setIfExists_(deals, dealsMap, dealRowNum, CFG.deals.stage, CFG.dealDefaults.stage);
    setIfExists_(deals, dealsMap, dealRowNum, CFG.deals.updatedAt, now);

    const dealId = deals
      .getRange(dealRowNum, dealsMap[toHeaderKey_(CFG.deals.dealId)] + 1)
      .getValue();
    setIfExists_(outreach, outreachMap, rowNum, CFG.outreach.dealId, dealId);
    setIfExists_(outreach, outreachMap, rowNum, CFG.outreach.syncedToDealsAt, now);

    const candidateIdCol = candidateMap[toHeaderKey_(CFG.candidates.candidateId)] + 1;
    const candidateRowNum = findRowByValue_(candidates, candidateIdCol, sourceId);
    if (candidateRowNum) {
      setIfExists_(candidates, candidateMap, candidateRowNum, CFG.candidates.syncedAt, now);
    }

    if (SPLIT_CFG.enabled) {
      const brand = String(getByHeader_(row, outreachMap, CFG.outreach.brand) || "").trim();
      if (brand) syncBrandTabOne_(brand);
    }
  } finally {
    lock.releaseLock();
  }
}

function ensureDealFromOutreach_(
  dealsSheet,
  dealsMap,
  outreachRow,
  outreachMap,
  sourceId,
  now,
  forceCreateNewDeal
) {
  const sourceIdx0 = dealsMap[toHeaderKey_(CFG.deals.sourceCandidateId)];
  const dealIdIdx0 = dealsMap[toHeaderKey_(CFG.deals.dealId)];
  if (sourceIdx0 === undefined || dealIdIdx0 === undefined) {
    throw new Error("Deals 必须有 DealID 和 SourceCandidateID 表头");
  }

  // 规则：
  // - 同一条 Outreach 行后续再编辑，应继续更新它自己绑定的 DealID
  // - 新一轮邀请即使是同一个达人 / 同品牌 / 同门店，也不能并单
  // - 当“是否探店”这一格被重新改成“是”时，强制新建 Deal
  const outreachDealId = forceCreateNewDeal
    ? ""
    : String(getByHeader_(outreachRow, outreachMap, CFG.outreach.dealId) || "").trim();
  if (outreachDealId) {
    const foundRow = findRowByValue_(dealsSheet, dealIdIdx0 + 1, outreachDealId);
    if (foundRow) return foundRow;
  }

  const out = new Array(dealsSheet.getLastColumn()).fill("");
  const set = (header, value) => {
    const idx0 = dealsMap[toHeaderKey_(header)];
    if (idx0 !== undefined) out[idx0] = value;
  };

  set(CFG.deals.dealId, makeDealIdDaily_());
  set(CFG.deals.createdAt, now);
  set(CFG.deals.updatedAt, now);
  set(CFG.deals.brand, getByHeader_(outreachRow, outreachMap, CFG.outreach.brand));
  set(CFG.deals.location, getByHeader_(outreachRow, outreachMap, CFG.outreach.location));
  set(CFG.deals.influencer, getByHeader_(outreachRow, outreachMap, CFG.outreach.influencer));
  set(CFG.deals.platform, getByHeader_(outreachRow, outreachMap, CFG.outreach.platform));
  set(CFG.deals.followers, normalizeFollowers_(getByHeader_(outreachRow, outreachMap, CFG.outreach.followers)));
  set(CFG.deals.accountLink, getByHeader_(outreachRow, outreachMap, CFG.outreach.accountLink));
  set(CFG.deals.picker, getByHeader_(outreachRow, outreachMap, CFG.outreach.picker));
  set(CFG.deals.owner, getByHeader_(outreachRow, outreachMap, CFG.outreach.owner));
  set(CFG.deals.queueStatus, CFG.dealDefaults.queueStatus);
  set(CFG.deals.stage, CFG.dealDefaults.stage);
  set(CFG.deals.sourceCandidateId, sourceId);

  const rowNum = findOrMakeWritableRow_(dealsSheet, dealIdIdx0 + 1);
  dealsSheet.getRange(rowNum, 1, 1, out.length).setValues([out]);
  return rowNum;
}

/***********************
 * Deals -> Store / Brand / Blocklist
 ***********************/
function handleDealsEdit_(e) {
  if (e.range.getRow() === 1) return;

  const sheet = e.range.getSheet();
  fillDealMetrics_(sheet, e.range.getRow(), e.range.getNumRows());
  const dealsMap = getHeaderMap_(sheet);

  const idxLocation = dealsMap[toHeaderKey_(CFG.deals.location)];
  const idxBrand = dealsMap[toHeaderKey_(CFG.deals.brand)];
  const idxStage = dealsMap[toHeaderKey_(CFG.deals.stage)];
  const idxVisitDateTime = dealsMap[toHeaderKey_(CFG.deals.visitDateTime)];
  const idxDealId = dealsMap[toHeaderKey_(CFG.deals.dealId)];
  const idxQueueStatus = dealsMap[toHeaderKey_(CFG.deals.queueStatus)];

  if (
    idxLocation === undefined ||
    idxBrand === undefined ||
    idxStage === undefined ||
    idxVisitDateTime === undefined ||
    idxDealId === undefined
  ) {
    return;
  }

  const editedCol0 = e.range.getColumn() - 1;
  const watchCols = new Set(
    [idxLocation, idxBrand, idxStage, idxVisitDateTime, idxDealId, idxQueueStatus].filter(
      idx => idx !== undefined
    )
  );
  if (!watchCols.has(editedCol0)) return;

  const row = sheet.getRange(e.range.getRow(), 1, 1, sheet.getLastColumn()).getValues()[0];
  const location = String(row[idxLocation] || "").trim();
  const brand = String(row[idxBrand] || "").trim();

  const cache = CacheService.getDocumentCache();
  const key = `${RUNTIME_KEYS.dealSyncPrefix}_${normalizeKey_(location)}_${normalizeKey_(brand)}`;
  if (cache.get(key)) return;
  cache.put(key, "1", 20);

  try {
    if (location) syncOneStoreByLocation_(location);
    if (SPLIT_CFG.enabled && brand) syncBrandTabOne_(brand);
    if (BLOCK_CFG.enabled) syncBlocklist();
  } catch (err) {
    console.error(err);
  }
}

/***********************
 * Deals metrics: Engagement total / ER / Rate 自动计算
 * - Engagement total = Likes + Comments + Shares+Saves+Repost
 * - ER = Engagement total / Views
 * - Rate = 播放分 + ER 分（和表里的 Rate 公式一致，满分 100）
 * 列名按前缀匹配（Views_14d、Likes_14d、ER_7d…）。
 * 如果某一列里已经有公式（比如 Rate 的整列 MAP 公式），就不写这一列，交给公式算。
 ***********************/
const DEAL_METRIC_HEADERS = {
  views: /^views/i,
  likes: /^likes/i,
  comments: /^comments/i,
  shares: /^shares/i,
  eng: /^engagement/i,
  er: /^er([_ ]|$)/i,
  rate: /^rate$/i,
};

function fillDealMetrics_(sheet, startRow, numRows) {
  if (startRow < 2) {
    numRows -= 2 - startRow;
    startRow = 2;
  }
  if (numRows < 1) return;

  const lastCol = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(h => String(h).trim());
  const col = {};
  Object.entries(DEAL_METRIC_HEADERS).forEach(([key, re]) => {
    col[key] = headers.findIndex(h => re.test(h));
  });
  if (col.views < 0) return;

  const writable = ["eng", "er", "rate"].filter(key => col[key] >= 0 && !columnHasFormula_(sheet, col[key] + 1));
  if (writable.length === 0) return;

  const rows = sheet.getRange(startRow, 1, numRows, lastCol).getValues();
  rows.forEach((row, index) => {
    const num = key => (col[key] < 0 ? NaN : toMetricNumber_(row[col[key]]));
    const parts = [num("likes"), num("comments"), num("shares")];
    const hasParts = parts.some(n => !isNaN(n));
    const eng = hasParts ? parts.reduce((sum, n) => sum + (isNaN(n) ? 0 : n), 0) : num("eng");
    const views = num("views");
    const er = views > 0 && !isNaN(eng) ? eng / views : NaN;
    const rowNum = startRow + index;

    if (writable.includes("eng") && hasParts) sheet.getRange(rowNum, col.eng + 1).setValue(eng);
    if (writable.includes("er") && !isNaN(er)) sheet.getRange(rowNum, col.er + 1).setValue(Math.round(er * 10000) / 10000);
    if (writable.includes("rate") && views > 0) sheet.getRange(rowNum, col.rate + 1).setValue(dealRateScore_(views, er));
  });
}

// 一次性把所有旧 Deal 的 Engagement total / ER / Rate 算好（整列批量写，几千行也很快）
function recalcAllDealMetrics() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = mustGetSheet_(ss, CFG.sheets.deals);
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    ss.toast("Deals 没有数据", "Influencer System", 4);
    return;
  }

  const lastCol = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(h => String(h).trim());
  const col = {};
  Object.entries(DEAL_METRIC_HEADERS).forEach(([key, re]) => {
    col[key] = headers.findIndex(h => re.test(h));
  });
  if (col.views < 0) throw new Error("Deals 找不到 Views 开头的列");

  const writable = ["eng", "er", "rate"].filter(key => col[key] >= 0 && !columnHasFormula_(sheet, col[key] + 1));
  if (writable.length === 0) {
    ss.toast("Engagement / ER / Rate 都是公式列，不需要重算", "Influencer System", 5);
    return;
  }

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const rows = sheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
    const out = {};
    writable.forEach(key => { out[key] = rows.map(row => [row[col[key]]]); });
    let changed = 0;

    rows.forEach((row, index) => {
      const num = key => (col[key] < 0 ? NaN : toMetricNumber_(row[col[key]]));
      const parts = [num("likes"), num("comments"), num("shares")];
      const hasParts = parts.some(n => !isNaN(n));
      const eng = hasParts ? parts.reduce((sum, n) => sum + (isNaN(n) ? 0 : n), 0) : num("eng");
      const views = num("views");
      const er = views > 0 && !isNaN(eng) ? eng / views : NaN;

      const next = {};
      if (hasParts) next.eng = eng;
      if (!isNaN(er)) next.er = Math.round(er * 10000) / 10000;
      if (views > 0) next.rate = dealRateScore_(views, er);

      writable.forEach(key => {
        if (next[key] === undefined || out[key][index][0] === next[key]) return;
        out[key][index][0] = next[key];
        changed += 1;
      });
    });

    writable.forEach(key => {
      sheet.getRange(2, col[key] + 1, rows.length, 1).setValues(out[key]);
    });

    const names = writable.map(key => headers[col[key]]).join(" / ");
    ss.toast(`重算完成 ✅ ${names}，更新了 ${changed} 个格子`, "Influencer System", 8);
  } finally {
    lock.releaseLock();
  }
}

function columnHasFormula_(sheet, col) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return false;
  return sheet.getRange(2, col, lastRow - 1, 1).getFormulas().some(r => r[0]);
}

function toMetricNumber_(value) {
  if (typeof value === "number") return value;
  const str = String(value || "").trim().replace(/,/g, "");
  if (!str) return NaN;
  const n = Number(str.replace(/%$/, ""));
  if (isNaN(n)) return NaN;
  return /%$/.test(str) ? n / 100 : n;
}

function dealRateScore_(views, er) {
  const v = views;
  const viewScore =
    v >= 100000 ? 50 : v >= 80000 ? 48 : v >= 60000 ? 46 : v >= 40000 ? 44 : v >= 30000 ? 42 :
    v >= 20000 ? 40 : v >= 15000 ? 38 : v >= 10000 ? 36 : v >= 7000 ? 34 : v >= 5000 ? 32 :
    v >= 3000 ? 28 : v >= 2000 ? 24 : v >= 1000 ? 20 : v >= 500 ? 14 : 10;
  const e = isNaN(er) ? 0 : er;
  const erScore =
    e >= 0.12 ? 50 : e >= 0.1 ? 46 : e >= 0.08 ? 42 : e >= 0.06 ? 38 :
    e >= 0.045 ? 32 : e >= 0.03 ? 24 : e >= 0.02 ? 16 : 10;
  return viewScore + erScore;
}

/***********************
 * Store Sync
 ***********************/
function syncAllStores() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const storeLinks = mustGetSheet_(ss, CFG.sheets.storeLinks);
  const storeLinksMap = getHeaderMap_(storeLinks);

  assertHeaders_(storeLinksMap, [CFG.storeLinks.location, CFG.storeLinks.url], "Store_Links");

  const rowCount = Math.max(storeLinks.getLastRow() - 1, 0);
  if (rowCount === 0) {
    ss.toast("Store_Links 没有数据", "Influencer System", 4);
    return;
  }

  const rows = storeLinks.getRange(2, 1, rowCount, storeLinks.getLastColumn()).getValues();
  let ok = 0;
  let skipped = 0;
  let failed = 0;

  rows.forEach(row => {
    const location = String(getByHeader_(row, storeLinksMap, CFG.storeLinks.location) || "").trim();
    const url = String(getByHeader_(row, storeLinksMap, CFG.storeLinks.url) || "").trim();
    if (!location || !url) {
      skipped += 1;
      return;
    }

    try {
      syncOneStoreByLocation_(location);
      ok += 1;
    } catch (err) {
      failed += 1;
      console.error(`Store sync failed: ${location}`, err);
    }
  });

  ss.toast(`All stores sync ✅ ok=${ok} skipped=${skipped} failed=${failed}`, "Influencer System", 6);
}

function syncOneStoreByLocation_(location) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const deals = mustGetSheet_(ss, CFG.sheets.deals);
  const storeLinks = mustGetSheet_(ss, CFG.sheets.storeLinks);
  const storeLinksMap = getHeaderMap_(storeLinks);

  assertHeaders_(storeLinksMap, [CFG.storeLinks.location, CFG.storeLinks.url], "Store_Links");

  const url = findStoreUrlByLocation_(storeLinks, storeLinksMap, location);
  if (!url) return;

  const eligibleDeals = readEligibleDealsByLocation_(deals, location);
  upsertAndCleanupStoreByUrl_(url, eligibleDeals);
}

function findStoreUrlByLocation_(storeLinksSheet, storeLinksMap, location) {
  const locationIdx0 = storeLinksMap[toHeaderKey_(CFG.storeLinks.location)];
  const urlIdx0 = storeLinksMap[toHeaderKey_(CFG.storeLinks.url)];
  const lastRow = storeLinksSheet.getLastRow();
  if (lastRow < 2) return "";

  const target = normalizeKey_(location);
  const values = storeLinksSheet
    .getRange(2, 1, lastRow - 1, storeLinksSheet.getLastColumn())
    .getValues();

  for (const row of values) {
    const currentLocation = normalizeKey_(row[locationIdx0]);
    if (currentLocation && currentLocation === target) {
      return String(row[urlIdx0] || "").trim();
    }
  }
  return "";
}

function readEligibleDealsByLocation_(dealsSheet, locationValue) {
  const dealsMap = getHeaderMap_(dealsSheet);
  assertHeaders_(
    dealsMap,
    [
      CFG.deals.location,
      CFG.deals.stage,
      CFG.deals.visitDateTime,
      CFG.deals.dealId,
      CFG.deals.influencer,
      CFG.deals.platform,
      CFG.deals.accountLink,
      CFG.deals.package,
      CFG.deals.telephone,
    ],
    "Deals"
  );

  const lastRow = dealsSheet.getLastRow();
  if (lastRow < 2) return [];

  const values = dealsSheet.getRange(2, 1, lastRow - 1, dealsSheet.getLastColumn()).getValues();
  const targetLocation = normalizeKey_(locationValue);

  return values.reduce((out, row) => {
    const location = normalizeKey_(getByHeader_(row, dealsMap, CFG.deals.location));
    if (location !== targetLocation) return out;

    const stage = String(getByHeader_(row, dealsMap, CFG.deals.stage) || "").trim();
    const visitDateTime = getByHeader_(row, dealsMap, CFG.deals.visitDateTime);
    if (stage !== CFG.sync.requiredStage || isBlank_(visitDateTime)) return out;

    const dealId = String(getByHeader_(row, dealsMap, CFG.deals.dealId) || "").trim();
    if (!dealId) return out;

    const note =
      dealsMap[toHeaderKey_(CFG.deals.note)] !== undefined
        ? String(getByHeader_(row, dealsMap, CFG.deals.note) || "").trim()
        : "";

    out.push({
      dealId,
      influencerName: String(getByHeader_(row, dealsMap, CFG.deals.influencer) || "").trim(),
      telephone: String(getByHeader_(row, dealsMap, CFG.deals.telephone) || "").trim(),
      visitDateTime: toDateTime_(visitDateTime),
      pkg: String(getByHeader_(row, dealsMap, CFG.deals.package) || "").trim(),
      platform: String(getByHeader_(row, dealsMap, CFG.deals.platform) || "").trim(),
      accountLink: String(getByHeader_(row, dealsMap, CFG.deals.accountLink) || "").trim(),
      note,
      brand: String(getByHeader_(row, dealsMap, CFG.deals.brand) || "").trim(), // NEW
    });
    return out;
  }, []);
}

function upsertAndCleanupStoreByUrl_(url, eligibleDeals) {
  const storeSpreadsheet = SpreadsheetApp.openByUrl(url);
  const storeSheet = mustGetSheet_(storeSpreadsheet, CFG.storeSheet.tabName);
  let storeMap = getHeaderMap_(storeSheet); // NEW: const -> let（下面可能补 Brand 表头）

  assertHeaders_(
    storeMap,
    [
      CFG.storeSheet.influencer,
      CFG.storeSheet.telephone,
      CFG.storeSheet.visitDateTime,
      CFG.storeSheet.package,
      CFG.storeSheet.platform,
      CFG.storeSheet.accountLink,
      CFG.storeSheet.note,
      CFG.storeSheet.dealId,
    ],
    `Store tab "${CFG.storeSheet.tabName}"`
  );

  // NEW: 店长表没有 Brand 列时，在最后一列后面自动加上表头（只加表头，不动其他列）
  if (storeMap[toHeaderKey_(CFG.storeSheet.brand)] === undefined) {
    const brandCol = storeSheet.getLastColumn() + 1;
    ensureSheetSize_(storeSheet, 1, brandCol);
    storeSheet.getRange(1, brandCol).setValue(CFG.storeSheet.brand);
    storeMap = getHeaderMap_(storeSheet);
  }

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);

  try {
    const dealIdCol = storeMap[toHeaderKey_(CFG.storeSheet.dealId)] + 1;
    const lastRow = storeSheet.getLastRow();
    const existingRows = new Map();

    if (lastRow >= 2) {
      const ids = storeSheet.getRange(2, dealIdCol, lastRow - 1, 1).getValues();
      ids.forEach((idRow, index) => {
        const dealId = String(idRow[0] || "").trim();
        if (dealId) existingRows.set(dealId, index + 2);
      });
    }

    (eligibleDeals || []).forEach(deal => {
      const rowNum = existingRows.get(deal.dealId) || findOrMakeWritableRow_(storeSheet, dealIdCol);
      writeStoreRow_(storeSheet, storeMap, rowNum, deal);
      existingRows.set(deal.dealId, rowNum);
    });

    const keepIds = new Set((eligibleDeals || []).map(deal => String(deal.dealId).trim()));
    cleanupStoreByDealId_(storeSheet, dealIdCol, keepIds);
  } finally {
    lock.releaseLock();
  }
}

function storeEnglishText_(value, kind) {
  const text = String(value == null ? "" : value).trim();
  const containsNonLatinLetters = Array.from(text).some(character =>
    /\p{Letter}/u.test(character) && !/\p{Script=Latin}/u.test(character));
  if (!containsNonLatinLetters) return text;
  if (kind === "note" && /^(?:预订成功|预定成功|已预订|已预定)[。.!！]*$/.test(text)) return "Booking confirmed.";
  return kind === "package"
    ? "Please confirm package details with Marketing."
    : "Please check booking instructions with Marketing.";
}

function writeStoreRow_(sheet, storeMap, rowNum, deal) {
  setIfExists_(sheet, storeMap, rowNum, CFG.storeSheet.influencer, deal.influencerName);
  setIfExists_(sheet, storeMap, rowNum, CFG.storeSheet.telephone, deal.telephone || "");
  setIfExists_(sheet, storeMap, rowNum, CFG.storeSheet.visitDateTime, toDateTime_(deal.visitDateTime));
  setIfExists_(sheet, storeMap, rowNum, CFG.storeSheet.package, storeEnglishText_(deal.pkg, "package"));
  setIfExists_(sheet, storeMap, rowNum, CFG.storeSheet.platform, deal.platform);
  setIfExists_(sheet, storeMap, rowNum, CFG.storeSheet.accountLink, deal.accountLink);
  setIfExists_(sheet, storeMap, rowNum, CFG.storeSheet.note, storeEnglishText_(deal.note, "note"));
  setIfExists_(sheet, storeMap, rowNum, CFG.storeSheet.dealId, deal.dealId);
  setIfExists_(sheet, storeMap, rowNum, CFG.storeSheet.brand, deal.brand || ""); // NEW
}

function cleanupStoreByDealId_(sheet, dealIdCol, keepSet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  const ids = sheet.getRange(2, dealIdCol, lastRow - 1, 1).getValues();
  for (let index = ids.length - 1; index >= 0; index -= 1) {
    const dealId = String(ids[index][0] || "").trim();
    if (!dealId) continue;
    if (!keepSet.has(dealId)) sheet.deleteRow(index + 2);
  }
}

/***********************
 * Brand split tabs
 ***********************/
function syncBrandTabsAll() {
  if (!SPLIT_CFG.enabled) return;

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const deals = mustGetSheet_(ss, CFG.sheets.deals);
  const dealsMap = getHeaderMap_(deals);
  const brandIdx0 = dealsMap[toHeaderKey_(CFG.deals.brand)];
  if (brandIdx0 === undefined) {
    throw new Error("Deals 缺少 Brand 表头，无法拆分");
  }

  const lastRow = deals.getLastRow();
  const lastCol = deals.getLastColumn();
  if (lastRow < 2) return;

  const header = deals.getRange(1, 1, 1, lastCol).getValues()[0];
  const values = deals.getRange(2, 1, lastRow - 1, lastCol).getValues();
  const groups = new Map();

  values.forEach(row => {
    const brand = String(row[brandIdx0] || "").trim();
    if (!brand) return;
    if (!groups.has(brand)) groups.set(brand, []);
    groups.get(brand).push(row);
  });

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);

  let ok = 0;
  let failed = 0;
  try {
    Array.from(groups.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .forEach(([brand, rows]) => {
        try {
          syncBrandTabWrite_(ss, brand, header, rows);
          ok += 1;
          Utilities.sleep(250);
        } catch (err) {
          failed += 1;
          console.error(`Brand tab sync failed: ${brand}`, err);
        }
      });
  } finally {
    lock.releaseLock();
  }

  ss.toast(`Brand tabs synced ✅ ok=${ok} failed=${failed}`, "Influencer System", 6);
}

function syncBrandTabOne_(brand) {
  if (!SPLIT_CFG.enabled) return;

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const deals = mustGetSheet_(ss, CFG.sheets.deals);
  const dealsMap = getHeaderMap_(deals);
  const brandIdx0 = dealsMap[toHeaderKey_(CFG.deals.brand)];
  if (brandIdx0 === undefined) return;

  const lastRow = deals.getLastRow();
  const lastCol = deals.getLastColumn();
  if (lastRow < 2) return;

  const header = deals.getRange(1, 1, 1, lastCol).getValues()[0];
  const values = deals.getRange(2, 1, lastRow - 1, lastCol).getValues();
  const brandRows = values.filter(row => String(row[brandIdx0] || "").trim() === brand);

  syncBrandTabWrite_(ss, brand, header, brandRows);
}

function syncBrandTabWrite_(ss, brand, headerRow, rows) {
  const tabName = makeSafeSheetName_(`${SPLIT_CFG.brandPrefix}${brand}`);

  if (!ss.getSheetByName(tabName)) {
    const sheetCount = ss.getSheets().length;
    if (sheetCount >= 195) {
      throw new Error(`Sheet 数量接近上限（当前 ${sheetCount}）。无法继续为品牌创建新 tab：${tabName}`);
    }
  }

  let sheet = ss.getSheetByName(tabName);
  if (!sheet) sheet = ss.insertSheet(tabName);

  const width = headerRow.length;
  const data = normalizeRowsToWidth_(rows || [], width);

  ensureSheetSize_(sheet, 1 + data.length + 5, width);
  sheet.getRange(1, 1, 1, width).setValues([headerRow]);

  const existingRows = Math.max(sheet.getLastRow() - 1, 0);
  if (existingRows > 0) {
    sheet.getRange(2, 1, existingRows, width).clearContent();
  }

  if (data.length > 0) {
    writeInChunks_(sheet, 2, 1, data, width, 2000);
  }
}

function normalizeRowsToWidth_(rows, width) {
  return rows.map(row => {
    if (!row) return new Array(width).fill("");
    if (row.length === width) return row;
    if (row.length > width) return row.slice(0, width);

    const out = new Array(width).fill("");
    for (let i = 0; i < row.length; i += 1) {
      out[i] = row[i];
    }
    return out;
  });
}

function writeInChunks_(sheet, startRow, startCol, rows, width, chunkSize) {
  for (let index = 0; index < rows.length; index += chunkSize) {
    const chunk = rows.slice(index, index + chunkSize);
    sheet.getRange(startRow + index, startCol, chunk.length, width).setValues(chunk);
    Utilities.sleep(120);
  }
}

/***********************
 * Blocklist
 ***********************/
function syncBlocklist() {
  if (!BLOCK_CFG.enabled) return;

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const deals = mustGetSheet_(ss, CFG.sheets.deals);

  let blocklist = ss.getSheetByName(BLOCK_CFG.sheetName);
  if (!blocklist) blocklist = ss.insertSheet(BLOCK_CFG.sheetName);

  ensureSheetSize_(blocklist, 2, BLOCK_CFG.headers.length);
  blocklist.getRange(1, 1, 1, BLOCK_CFG.headers.length).setValues([BLOCK_CFG.headers]);

  const dealsMap = getHeaderMap_(deals);
  assertHeaders_(
    dealsMap,
    [
      CFG.deals.dealId,
      CFG.deals.influencer,
      CFG.deals.platform,
      CFG.deals.followers,
      CFG.deals.accountLink,
    ],
    "Deals"
  );

  const idxDealId = dealsMap[toHeaderKey_(CFG.deals.dealId)];
  const idxInfluencer = dealsMap[toHeaderKey_(CFG.deals.influencer)];
  const idxPlatform = dealsMap[toHeaderKey_(CFG.deals.platform)];
  const idxFollowers = dealsMap[toHeaderKey_(CFG.deals.followers)];
  const idxAccountLink = dealsMap[toHeaderKey_(CFG.deals.accountLink)];
  const idxNote = dealsMap[toHeaderKey_(CFG.deals.note)];
  const idxStage = dealsMap[toHeaderKey_(CFG.deals.stage)];
  const idxQueueStatus = dealsMap[toHeaderKey_(CFG.deals.queueStatus)];

  const lastRow = deals.getLastRow();
  if (lastRow < 2) return;

  const values = deals.getRange(2, 1, lastRow - 1, deals.getLastColumn()).getValues();
  const keepIds = new Set();
  const rowsOut = [];

  values.forEach(row => {
    const dealId = String(row[idxDealId] || "").trim();
    if (!dealId) return;

    const stage = idxStage !== undefined ? row[idxStage] : "";
    const queueStatus = idxQueueStatus !== undefined ? row[idxQueueStatus] : "";
    if (!isBlockedValue_(stage) && !isBlockedValue_(queueStatus)) return;

    keepIds.add(dealId);
    rowsOut.push([
      dealId,
      String(row[idxInfluencer] || "").trim(),
      String(row[idxPlatform] || "").trim(),
      row[idxFollowers],
      String(row[idxAccountLink] || "").trim(),
      idxNote !== undefined ? String(row[idxNote] || "").trim() : "",
    ]);
  });

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);

  try {
    const existing = new Map();
    const blocklistLastRow = blocklist.getLastRow();
    if (blocklistLastRow >= 2) {
      const ids = blocklist.getRange(2, 1, blocklistLastRow - 1, 1).getValues();
      ids.forEach((idRow, index) => {
        const dealId = String(idRow[0] || "").trim();
        if (dealId) existing.set(dealId, index + 2);
      });
    }

    rowsOut.forEach(row => {
      const dealId = String(row[0]).trim();
      const rowNum = existing.get(dealId) || findOrMakeWritableRow_(blocklist, 1);
      blocklist.getRange(rowNum, 1, 1, BLOCK_CFG.headers.length).setValues([row]);
      existing.set(dealId, rowNum);
    });

    const latestLastRow = blocklist.getLastRow();
    if (latestLastRow >= 2) {
      const ids = blocklist.getRange(2, 1, latestLastRow - 1, 1).getValues();
      for (let index = ids.length - 1; index >= 0; index -= 1) {
        const dealId = String(ids[index][0] || "").trim();
        if (!dealId) continue;
        if (!keepIds.has(dealId)) blocklist.deleteRow(index + 2);
      }
    }
  } finally {
    lock.releaseLock();
  }

  ss.toast(`Blocklist synced ✅ (${rowsOut.length})`, "Influencer System", 4);
}

function isBlockedValue_(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) return false;
  return BLOCK_CFG.keywords.some(keyword => normalized === keyword || normalized.includes(keyword));
}

/***********************
 * Backfill
 ***********************/
function backfillOutreachFromCandidates() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const candidates = mustGetSheet_(ss, CFG.sheets.candidates);
  const outreach = mustGetSheet_(ss, CFG.sheets.outreach);

  const candidateMap = getHeaderMap_(candidates);
  const decisionIdx0 = candidateMap[toHeaderKey_(CFG.candidates.decision)];
  const candidateIdIdx0 = candidateMap[toHeaderKey_(CFG.candidates.candidateId)];
  if (decisionIdx0 === undefined || candidateIdIdx0 === undefined) {
    throw new Error("Candidates 缺少 Decision 或 CandidateID 表头");
  }

  const lastRow = candidates.getLastRow();
  if (lastRow < 2) return;

  const rows = candidates.getRange(2, 1, lastRow - 1, candidates.getLastColumn()).getValues();
  rows.forEach(row => {
    const decision = String(row[decisionIdx0] || "").trim();
    const candidateId = String(row[candidateIdIdx0] || "").trim();
    if (decision !== CFG.candidates.selectedValue || !candidateId) return;
    upsertOutreachFromCandidate_(outreach, candidateId, row, candidateMap);
  });

  ss.toast("Backfill Outreach ✅", "Influencer System", 4);
}

/***********************
 * Outreach stale contact follow-up
 ***********************/
function syncOutreachNoReply30Days(showToast) {
  const shouldToast = showToast !== false;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const outreach = mustGetSheet_(ss, CFG.sheets.outreach);
  const outreachMap = getHeaderMap_(outreach);

  const contactedIdx0 = outreachMap[toHeaderKey_(CFG.outreach.contacted)];
  const contactedAtIdx0 = outreachMap[toHeaderKey_(CFG.outreach.contactedAt)];
  const visitDecisionIdx0 = outreachMap[toHeaderKey_(CFG.outreach.visitDecision)];
  const updatedAtIdx0 = outreachMap[toHeaderKey_(CFG.outreach.updatedAt)];

  if (
    contactedIdx0 === undefined ||
    contactedAtIdx0 === undefined ||
    visitDecisionIdx0 === undefined
  ) {
    if (shouldToast) {
      ss.toast(
        `Outreach 缺少表头：${CFG.outreach.contacted} / ${CFG.outreach.contactedAt}，已跳过`,
        "Influencer System",
        5
      );
    }
    return;
  }

  const lastRow = outreach.getLastRow();
  if (lastRow < 2) {
    if (shouldToast) ss.toast("Outreach 没有数据", "Influencer System", 4);
    return;
  }

  const now = new Date();
  const rows = outreach.getRange(2, 1, lastRow - 1, outreach.getLastColumn()).getValues();
  let updatedCount = 0;

  rows.forEach((row, index) => {
    const contacted = String(row[contactedIdx0] || "").trim();
    const visitDecision = String(row[visitDecisionIdx0] || "").trim();
    if (contacted !== CFG.values.yes) return;
    if (!isBlank_(visitDecision)) return;

    const contactedAt = toDateTime_(row[contactedAtIdx0]);
    if (!(contactedAt instanceof Date) || isNaN(contactedAt.getTime())) return;

    if (diffDays_(contactedAt, now) < CFG.outreach.staleContactDays) return;

    const targetRow = index + 2;
    outreach.getRange(targetRow, visitDecisionIdx0 + 1).setValue(CFG.outreach.noReplyValue);
    if (updatedAtIdx0 !== undefined) {
      outreach.getRange(targetRow, updatedAtIdx0 + 1).setValue(now);
    }
    updatedCount += 1;
  });

  if (shouldToast) {
    ss.toast(`30天未回复检查完成 ✅ 更新 ${updatedCount} 行`, "Influencer System", 5);
  }
}

/***********************
 * Follow-up digest (daily email)
 ***********************/
function getDueFollowUps_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const outreach = mustGetSheet_(ss, CFG.sheets.outreach);
  const map = getHeaderMap_(outreach);
  const lastRow = outreach.getLastRow();
  if (lastRow < 2) return [];

  const rows = outreach.getRange(2, 1, lastRow - 1, outreach.getLastColumn()).getValues();
  const now = new Date();
  const due = [];

  rows.forEach(row => {
    if (String(getByHeader_(row, map, CFG.outreach.contacted) || "").trim() !== CFG.values.yes) return;
    if (!isBlank_(getByHeader_(row, map, CFG.outreach.visitDecision))) return;
    const contactedAt = toDateTime_(getByHeader_(row, map, CFG.outreach.contactedAt));
    if (!(contactedAt instanceof Date) || isNaN(contactedAt.getTime())) return;

    const days = diffDays_(contactedAt, now);
    FOLLOWUP_CFG.steps.forEach(step => {
      if (days < step.day) return;
      if (!isBlank_(getByHeader_(row, map, step.col))) return;
      due.push({
        step: step.label,
        late: days - step.day,
        name: String(getByHeader_(row, map, CFG.outreach.influencer) || "").trim(),
        brand: String(getByHeader_(row, map, CFG.outreach.brand) || "").trim(),
        location: String(getByHeader_(row, map, CFG.outreach.location) || "").trim(),
        owner: String(getByHeader_(row, map, CFG.outreach.owner) || "").trim(),
        link: String(getByHeader_(row, map, CFG.outreach.accountLink) || "").trim(),
        email: String(getByHeader_(row, map, FOLLOWUP_CFG.emailCol) || "").trim(),
      });
    });
  });

  return due.sort((a, b) => b.late - a.late);
}

function sendFollowUpDigest() {
  if (FOLLOWUP_CFG.digestTo.length === 0) return;
  const due = getDueFollowUps_();
  if (due.length === 0) return;

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const url = ScriptApp.getService().getUrl();
  const rows = due.map(d => `<tr>
      <td>${esc(d.step)}</td>
      <td>${d.link ? `<a href="${esc(d.link)}">${esc(d.name)}</a>` : esc(d.name)}</td>
      <td>${esc(d.brand)} ${esc(d.location)}</td>
      <td>${esc(d.owner)}</td>
      <td>${d.late === 0 ? "today" : d.late + "d late"}</td>
      <td>${d.email ? esc(d.email) : ""}</td>
    </tr>`).join("");

  MailApp.sendEmail({
    to: FOLLOWUP_CFG.digestTo.join(","),
    subject: `Influencer follow-ups due: ${due.length}`,
    htmlBody: `<p>${due.length} follow-up(s) are due.${url ? ` <a href="${url}#outreach">Open Influencer DB</a>` : ""}</p>
      <table border="1" cellpadding="6" style="border-collapse:collapse;font-family:sans-serif;font-size:13px">
        <tr><th>Step</th><th>Creator</th><th>Brand / location</th><th>Owner</th><th>Due</th><th>Email</th></tr>${rows}
      </table>`,
  });
}

/***********************
 * Helpers
 ***********************/
function mustGetSheet_(spreadsheet, name) {
  const sheet = spreadsheet.getSheetByName(name);
  if (!sheet) throw new Error(`Sheet not found: ${name}`);
  return sheet;
}

function getHeaderMap_(sheet) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const headerRow = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  const map = {};

  headerRow.forEach((header, index) => {
    const key = toHeaderKey_(header);
    if (key) map[key] = index;
  });

  return map;
}

function assertHeadersOnSheet_(sheet, headers, label) {
  assertHeaders_(getHeaderMap_(sheet), headers, label);
}

function assertHeaders_(headerMap, headers, label) {
  const missing = headers.filter(header => headerMap[toHeaderKey_(header)] === undefined);
  if (missing.length > 0) {
    throw new Error(`${label} missing headers: ${missing.join(", ")}`);
  }
}

function getByHeader_(row, headerMap, headerName) {
  const idx0 = headerMap[toHeaderKey_(headerName)];
  return idx0 === undefined ? "" : row[idx0];
}

function setIfExists_(sheet, headerMap, rowNum, headerName, value) {
  const idx0 = headerMap[toHeaderKey_(headerName)];
  if (idx0 === undefined) return;
  sheet.getRange(rowNum, idx0 + 1).setValue(value);
}

function findRowByValue_(sheet, col, value) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;

  const target = String(value).trim();
  const values = sheet.getRange(2, col, lastRow - 1, 1).getValues();
  for (let index = 0; index < values.length; index += 1) {
    if (String(values[index][0] || "").trim() === target) {
      return index + 2;
    }
  }
  return null;
}

function findOrMakeWritableRow_(sheet, keyCol) {
  const lastRow = Math.max(sheet.getLastRow(), 1);
  const maxRows = sheet.getMaxRows();

  if (lastRow >= 2) {
    const values = sheet.getRange(2, keyCol, Math.max(lastRow - 1, 1), 1).getValues();
    for (let index = 0; index < values.length; index += 1) {
      if (String(values[index][0] || "").trim() === "") {
        return index + 2;
      }
    }
  }

  const nextRow = lastRow + 1;
  if (nextRow <= maxRows) return nextRow;

  throw new Error(
    `Sheet "${sheet.getName()}" 没有可写空行（typed columns 不建议 appendRow）。请在表底部多加一些空行。`
  );
}

function ensureSheetSize_(sheet, needRows, needCols) {
  if (sheet.getMaxRows() < needRows) {
    sheet.insertRowsAfter(sheet.getMaxRows(), needRows - sheet.getMaxRows());
  }
  if (sheet.getMaxColumns() < needCols) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), needCols - sheet.getMaxColumns());
  }
}

function isBlank_(value) {
  if (value === null || value === undefined) return true;
  if (value instanceof Date) return false;
  return String(value).trim() === "";
}

function toDateTime_(value) {
  if (value instanceof Date) return value;
  const str = String(value || "").trim();
  if (!str) return "";
  const date = new Date(str);
  return isNaN(date.getTime()) ? value : date;
}

function diffDays_(fromDate, toDate) {
  const dayMs = 24 * 60 * 60 * 1000;
  return Math.floor((toDate.getTime() - fromDate.getTime()) / dayMs);
}

function normalizeKey_(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[’‘]/g, "'");
}

function makeSafeSheetName_(name) {
  let safeName = String(name || "").trim();
  safeName = safeName.replace(/[\[\]*\/\\?:]/g, "-");
  safeName = safeName.replace(/\s+/g, " ").trim();
  if (safeName.length > 100) safeName = safeName.slice(0, 100);
  return safeName || "Deals_Split";
}

function toHeaderKey_(value) {
  return String(value || "").trim().toLowerCase();
}

function makeDealIdDaily_() {
  const props = PropertiesService.getDocumentProperties();
  const timeZone = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone() || "GMT";
  const dayKey = Utilities.formatDate(new Date(), timeZone, "yyMMdd");
  const propKey = `${RUNTIME_KEYS.dealSeqPrefix}${dayKey}`;

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const current = Number(props.getProperty(propKey) || "0");
    const next = current + 1;
    props.setProperty(propKey, String(next));
    return `D${dayKey}-${String(next).padStart(3, "0")}`;
  } finally {
    lock.releaseLock();
  }
}

function normalizeFollowers_(value) {
  if (value === null || value === undefined) return "";
  const str = String(value).trim().toLowerCase();
  if (!str) return "";

  const wMatch = str.match(/^(\d+(\.\d+)?)\s*w$/);
  if (wMatch) return Math.round(parseFloat(wMatch[1]) * 10000);

  const kMatch = str.match(/^(\d+(\.\d+)?)\s*k$/);
  if (kMatch) return Math.round(parseFloat(kMatch[1]) * 1000);

  const numeric = str.replace(/,/g, "");
  if (!isNaN(Number(numeric))) return Number(numeric);

  return "";
}

function maybeStampOutreachContactDate_(
  outreachSheet,
  outreachMap,
  rowNum,
  row,
  editedCol0,
  contactedIdx0,
  contactedAtIdx0
) {
  if (contactedIdx0 === undefined || contactedAtIdx0 === undefined) return;
  if (editedCol0 !== contactedIdx0) return;

  const contacted = String(row[contactedIdx0] || "").trim();
  const contactedAt = row[contactedAtIdx0];
  if (contacted !== CFG.values.yes) return;
  if (!isBlank_(contactedAt)) return;

  setIfExists_(outreachSheet, outreachMap, rowNum, CFG.outreach.contactedAt, new Date());
}
