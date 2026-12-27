/**
 * 型號到貨風險判斷：資料同步（Gmail 每週 LG 庫存表 → Supabase）
 *
 * 安裝（與「LG 產品同步」「到貨同步」放在同一個 Apps Script 專案，共用密鑰與寄件者設定，不需要新增指令碼屬性）：
 *   Apps Script → 左側「檔案」旁的 ＋ → 指令碼 → 命名 RiskSync → 貼上本檔 → 儲存
 *   選擇函式 riskSyncSetup → 執行（第一次會一併匯入最近 5 週的庫存表，建立「上一期」比較基準）
 *   之後每 1 小時自動檢查一次；也可以手動執行 riskSyncNow
 *
 * 沒寄到信箱的庫存表：放進雲端硬碟資料夾「LG庫存表補匯入」（riskSyncSetup 會自動建立），
 *   下一次檢查就會和信件一起依日期排序匯入；比雲端最新一期還舊的檔案會略過（結果顯示 older）
 *
 * 讀取的工作表（含隱藏工作表）：LGmmdd庫存表、訂單狀況、庫存表、供貨計劃表、分配量、集雅社庫存
 * 不讀取：寄庫倉
 *
 * 個資保護
 * - 「訂單狀況」只取：Sold-to Name（通路）、型號、Sales Document No、Item、Sub Status、Order Qty、
 *   Order Date、Invoice Date、Promised Arrival Date、Appointment Date、狀態
 * - Receiver Name（收貨人）、Receiver Address1（地址）、Picking / Shipping Remark（備註，可能有電話）、
 *   Ship-to Name、Customer Reference 一律不取、不送出
 * - 已開發票（已出貨）的訂單只送「型號 × 通路 × 發票日」的數量合計，不送訂單編號
 * - 未出貨訂單才送訂單編號（追蹤交期延後用）；出貨或取消後，雲端在下次同步時刪除
 * - 伺服器端白名單：出現任何其他欄位整批拒絕
 * - 密鑰只存在 Script Properties（PRODUCT_SYNC_SECRET），不寫在程式碼裡
 */

var RS_SUBJECT_KEYWORD = '庫存表';
var RS_CHECK_HOURS = 1;
var RS_LOOKBACK_DAYS = 35;
var RS_MAX_PER_RUN = 5;
var RS_DONE_KEY = 'RISK_SYNC_DONE_IDS';
var RS_LAST_KEY = 'RISK_SYNC_LAST_RESULT';
var RS_DRIVE_FOLDER = 'LG庫存表補匯入';
var RS_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9.\-_/+ ]{0,59}$/;

// ---------------------------------------------------------------------------
// 安裝與執行
// ---------------------------------------------------------------------------
function riskSyncSetup() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('PRODUCT_SYNC_SECRET')) throw new Error('請先完成「LG 產品同步」的設定（需要 PRODUCT_SYNC_SECRET）');
  if (!riskSyncUrl_()) throw new Error('找不到同步網址：請確認指令碼屬性 PRODUCT_SYNC_URL 已設定');
  if (!riskSender_()) throw new Error('請先在「專案設定 → 指令碼屬性」設定 STOCK_SYNC_SENDER（庫存表寄件者的 Email）');
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'riskSyncScheduled') ScriptApp.deleteTrigger(t);
  });
  if (!DriveApp.getFoldersByName(RS_DRIVE_FOLDER).hasNext()) DriveApp.createFolder(RS_DRIVE_FOLDER);
  ScriptApp.newTrigger('riskSyncScheduled').timeBased().everyHours(RS_CHECK_HOURS).create();
  var r = riskSyncRun_();
  Logger.log('風險判斷同步已安裝（每 ' + RS_CHECK_HOURS + ' 小時檢查一次）。首次結果：' + JSON.stringify(r));
  return r;
}
function riskSyncScheduled() { riskSyncRun_(); }
function riskSyncNow() { var r = riskSyncRun_(); Logger.log(JSON.stringify(r)); return r; }
function riskSyncShowLast() { Logger.log(PropertiesService.getScriptProperties().getProperty(RS_LAST_KEY) || '尚未同步過'); }

function riskSender_() {
  var s = String(PropertiesService.getScriptProperties().getProperty('STOCK_SYNC_SENDER') || '').trim().toLowerCase();
  return /^[^\s@"]+@[^\s@"]+$/.test(s) ? s : null;
}
function riskSyncUrl_() {
  var props = PropertiesService.getScriptProperties();
  var u = props.getProperty('RISK_SYNC_URL');
  if (u) return u;
  var p = props.getProperty('PRODUCT_SYNC_URL');
  return p ? p.replace(/product-sync\/?$/, 'risk-sync') : null;
}

/**
 * 由舊到新匯入還沒匯入過的庫存表（第一次會補最近幾週，之後通常每週一封）
 * 來源：Gmail（寄件者 STOCK_SYNC_SENDER）＋ Google 雲端硬碟資料夾「LG庫存表補匯入」
 * 兩種來源一起依日期排序，所以沒寄到信箱的那一週，把檔案放進資料夾就能補上，順序也不會亂
 */
function riskSyncRun_() {
  var props = PropertiesService.getScriptProperties();
  var sender = riskSender_();
  if (!sender) return { at: new Date().toISOString(), found: 0, results: [{ code: 0, error: '尚未設定 STOCK_SYNC_SENDER' }] };
  var done = JSON.parse(props.getProperty(RS_DONE_KEY) || '[]');
  var items = riskMailItems_(sender).concat(riskDriveItems_());
  items.sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : 0; });
  var todo = items.filter(function (x) { return done.indexOf(x.id) < 0; }).slice(-RS_MAX_PER_RUN);
  var results = [];
  for (var i = 0; i < todo.length; i++) {
    var it = todo[i], r;
    try {
      r = riskSend_(it.build());
    } catch (e) {
      r = { code: 0, error: String(e && e.message || e) };
    }
    r.source = it.label;
    results.push(r);
    if (r.code !== 200) break; // 依序匯入：失敗就停，下次再從這份開始
    done.push(it.id);
  }
  props.setProperty(RS_DONE_KEY, JSON.stringify(done.slice(-80)));
  var summary = { at: new Date().toISOString(), found: items.length, results: results };
  props.setProperty(RS_LAST_KEY, JSON.stringify(summary).slice(0, 8000));
  return summary;
}

/** 排序用日期：名稱裡的 LGyymmdd 優先，沒有就用收信／上傳日期 */
function riskSortKey_(name, date) {
  var m = /LG(\d{2})(\d{2})(\d{2})/.exec(String(name || ''));
  var d = m ? riskIso_(2000 + Number(m[1]), Number(m[2]), Number(m[3])) : Utilities.formatDate(date, 'Asia/Taipei', 'yyyy-MM-dd');
  return d + ' ' + date.toISOString();
}

function riskMailItems_(sender) {
  var out = [];
  GmailApp.search('from:' + sender + ' subject:' + RS_SUBJECT_KEYWORD + ' has:attachment newer_than:' + RS_LOOKBACK_DAYS + 'd', 0, 20).forEach(function (th) {
    th.getMessages().forEach(function (m) {
      if (String(m.getFrom() || '').toLowerCase().indexOf(sender) < 0) return;
      if (String(m.getSubject() || '').indexOf(RS_SUBJECT_KEYWORD) < 0) return;
      out.push({
        id: m.getId(), label: '信件：' + m.getSubject(),
        key: riskSortKey_(m.getSubject() + ' ' + m.getAttachments().map(function (a) { return a.getName(); }).join(' '), m.getDate()),
        build: function () {
          var att = riskPickAttachment_(m.getAttachments());
          return riskBuildPayload_(att.parsed, m.getSubject(), att.name, m.getDate(), m.getId());
        },
      });
    });
  });
  return out;
}

/** 雲端硬碟「LG庫存表補匯入」資料夾裡的 .xlsx（只讀你自己的這個資料夾，不會動到檔案） */
function riskDriveItems_() {
  var out = [];
  var it = DriveApp.getFoldersByName(RS_DRIVE_FOLDER);
  while (it.hasNext()) {
    var files = it.next().getFiles();
    while (files.hasNext()) {
      (function (f) {
        if (!/\.xlsx$/i.test(f.getName()) || f.isTrashed()) return;
        var id = 'd_' + f.getId();
        out.push({
          id: id, label: '雲端硬碟：' + f.getName(), key: riskSortKey_(f.getName(), f.getDateCreated()),
          build: function () {
            return riskBuildPayload_(riskParseXlsx_(f.getBlob()), '', f.getName(), f.getDateCreated(), id);
          },
        });
      })(files.next());
    }
  }
  return out;
}

function riskSend_(payload) {
  var secret = PropertiesService.getScriptProperties().getProperty('PRODUCT_SYNC_SECRET');
  var body = JSON.stringify(payload);
  var ts = String(Date.now());
  var rid = Utilities.getUuid().replace(/-/g, '');
  var sig = Utilities.computeHmacSha256Signature('risk.' + ts + '.' + rid + '.' + body, secret, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
  var res = UrlFetchApp.fetch(riskSyncUrl_(), {
    method: 'post', contentType: 'application/json', payload: body, muteHttpExceptions: true,
    headers: { 'X-Sync-Timestamp': ts, 'X-Sync-Request-Id': rid, 'X-Sync-Signature': sig },
  });
  var text = res.getContentText();
  var json = null;
  try { json = JSON.parse(text); } catch (e) { /* 非 JSON */ }
  return { code: res.getResponseCode(), body: json || text.slice(0, 300), models: payload.models.length, orders: payload.orders.length, report_date: payload.report_date };
}

function riskPickAttachment_(atts) {
  var xs = atts.filter(function (a) { return /\.xlsx$/i.test(a.getName()); });
  if (!xs.length) throw new Error('找不到 .xlsx 附件');
  xs.sort(function (a, b) { return (/庫存/.test(b.getName()) ? 1 : 0) - (/庫存/.test(a.getName()) ? 1 : 0); });
  var errors = [];
  for (var i = 0; i < xs.length; i++) {
    try { return { name: xs[i].getName(), parsed: riskParseXlsx_(xs[i].copyBlob()) }; }
    catch (e) { errors.push(xs[i].getName() + '：' + String(e && e.message || e)); }
  }
  throw new Error('附件中沒有 LG 庫存表｜' + errors.join('｜').slice(0, 1500));
}

// ---------------------------------------------------------------------------
// 快照日期：信件主旨或檔名的 LGyymmdd 優先；都沒有才用工作表名稱 LGmmdd（年份取最接近收信日）
// ---------------------------------------------------------------------------
function riskBuildPayload_(parsed, subject, fileName, date, messageId) {
  var fromText = function (s) { var m = /LG(\d{2})(\d{2})(\d{2})/.exec(String(s || '')); return m ? riskIso_(2000 + Number(m[1]), Number(m[2]), Number(m[3])) : null; };
  var sheetDate = parsed.sheetMd ? riskNearestYear_(parsed.sheetMd.m, parsed.sheetMd.d, date) : null;
  var reportDate = fromText(subject) || fromText(fileName) || sheetDate || Utilities.formatDate(date, 'Asia/Taipei', 'yyyy-MM-dd');
  return {
    report_date: reportDate,
    sheet_date: sheetDate,
    message_id: String(messageId),
    received_at: date.toISOString(),
    week_dates: riskWeekDates_(parsed.weekMds, reportDate),
    models: parsed.models,
    orders: parsed.orders,
  };
}
function riskIso_(y, m, d) { return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2); }
function riskNearestYear_(m, d, near) {
  var y = near.getUTCFullYear(), best = null;
  [y - 1, y, y + 1].forEach(function (yy) {
    var t = Date.UTC(yy, m - 1, d);
    if (best === null || Math.abs(t - near.getTime()) < Math.abs(best - near.getTime())) best = t;
  });
  return new Date(best).toISOString().slice(0, 10);
}
/** 週次日期：第一欄取最接近快照日的年份（年份打錯也會補正），之後每欄依序不倒退 */
function riskWeekDates_(mds, reportDate) {
  var ref = Date.parse(reportDate + 'T00:00:00Z'), prev = null;
  return mds.map(function (md) {
    var y;
    if (prev === null) {
      y = new Date(ref).getUTCFullYear() - 1;
      while (Date.UTC(y, md.m - 1, md.d) < ref - 60 * 86400000) y++;
    } else {
      y = prev.getUTCFullYear() - 1;
      while (Date.UTC(y, md.m - 1, md.d) < prev.getTime() - 7 * 86400000) y++;
    }
    prev = new Date(Date.UTC(y, md.m - 1, md.d));
    return prev.toISOString().slice(0, 10);
  });
}

// ---------------------------------------------------------------------------
// Excel 解析
// ---------------------------------------------------------------------------
function riskParseXlsx_(blob) {
  var book = riskOpenBook_(blob);
  var mainName = null;
  book.names.forEach(function (n) { if (!mainName && /^LG\d{3,4}/.test(n) && n.indexOf('庫存表') > 0) mainName = n; });
  if (!mainName) throw new Error('找不到「LGmmdd庫存表」主表；工作表：' + book.names.join('、'));
  var md = /^LG(\d{1,2})(\d{2})/.exec(mainName);
  var sheetMd = null;
  if (md) {
    var four = /^LG(\d{2})(\d{2})/.exec(mainName);
    sheetMd = { m: Number(four[1]), d: Number(four[2]) };
  }
  var models = {};
  var get = function (model) {
    if (!models[model]) models[model] = { model: model, m: null, inv: null, plan: null, res: {}, jys: null, ch: {}, invd: {} };
    return models[model];
  };
  var main = riskParseMain_(book, mainName, get);
  if (book.has('庫存表')) riskParseInventory_(book.grid('庫存表'), get);
  if (book.has('供貨計劃表')) riskParsePlan_(book.grid('供貨計劃表'), get);
  if (book.has('分配量')) riskParseAlloc_(book.grid('分配量'), get);
  if (book.has('集雅社庫存')) riskParseJys_(book.grid('集雅社庫存'), get);
  var orders = book.has('訂單狀況') ? riskParseOrders_(book.grid('訂單狀況'), get) : [];
  var list = Object.keys(models).map(function (k) { return models[k]; });
  if (!list.length) throw new Error('沒有任何型號資料');
  return { sheetMd: sheetMd, weekMds: main.weekMds, models: list, orders: orders };
}

/** 主表：第 1 列分組標題、第 2 列欄名（以「型號」所在列為準） */
function riskParseMain_(book, name, get) {
  var grid = book.grid(name);
  var hr = riskFindRow_(grid, function (h) { return h === '型號'; }, 12);
  if (hr < 0) throw new Error('主表找不到「型號」欄');
  var head = grid[hr];
  var col = {};
  var want = { '型號': 'model', '狀態': 'status', '庫存': 'stock', '百貨': 'dept', '待出貨': 'pending', '已有訂單': 'ordered', '本月比例': 'ratio_m', '次月比例': 'ratio_n', '本週寄庫': 'weekly' };
  for (var c = 0; c < head.length; c++) {
    var h = riskNorm_(head[c]);
    if (want[h] && col[want[h]] == null) col[want[h]] = c;
    if (h.indexOf('新下單預計可出貨日') >= 0 && col.next == null) col.next = c;
    if (h.indexOf('可再供貨') >= 0 && col.resupply == null) col.resupply = c;
  }
  var group = (grid[hr - 1] || []).slice();
  book.merges(name).forEach(function (mg) {
    if (mg.r1 !== hr - 1) return;
    for (var k = mg.c1; k <= mg.c2; k++) group[k] = group[mg.c1];
  });
  // 預計到店日（集雅社分配量）：群組標題在合併儲存格，或只標在第一欄 → 從第一個符合的欄位往右取連續的日期標題
  var weekCols = [], start = -1;
  for (var c2 = 0; c2 < head.length; c2++) if (/到店|集雅社/.test(String(group[c2] == null ? '' : group[c2]))) { start = c2; break; }
  if (start >= 0) {
    // 群組標題可能標在日期欄前一格（例如「12月可再供貨」上方）：往右找到第一個日期欄開始
    var c3 = start;
    while (c3 < head.length && !riskMd_(head[c3], book.date1904)) c3++;
    for (; c3 < head.length && weekCols.length < 8; c3++) {
      var md = riskMd_(head[c3], book.date1904);
      if (!md) break;
      weekCols.push({ col: c3, md: md });
    }
  }
  if (!weekCols.length) throw new Error('主表找不到「預計到店日（集雅社分配量）」日期欄');
  for (var r = hr + 1; r < grid.length; r++) {
    var row = grid[r];
    if (!row) continue;
    var model = riskModel_(row[col.model]);
    if (!model) continue;
    var it = get(model);
    if (it.m) continue; // 重複型號：只取第一筆
    var st = col.status == null ? null : String(row[col.status] == null ? '' : row[col.status]).trim().slice(0, 10) || null;
    if (st && /\d/.test(st)) st = null;
    it.m = {
      status: st,
      stock: riskNumAt_(row, col.stock),
      dept: riskNumAt_(row, col.dept),
      next_ship: col.next == null ? null : riskDate_(row[col.next], book.date1904),
      pending: riskNumAt_(row, col.pending),
      ordered: riskNumAt_(row, col.ordered),
      ratio_m: riskRatio_(row, col.ratio_m),
      ratio_n: riskRatio_(row, col.ratio_n),
      weekly: riskNumAt_(row, col.weekly),
      resupply: riskNumAt_(row, col.resupply),
      alloc: weekCols.map(function (w) { var v = riskNum_(row[w.col]); return v === null ? 0 : Math.round(v); }),
    };
  }
  return { weekMds: weekCols.map(function (w) { return w.md; }) };
}

/** 庫存表（LG 系統庫存）：第 1 列欄名、第 2 列總計；同型號多列（不同 Plant）加總 */
function riskParseInventory_(grid, get) {
  var hr = riskFindRow_(grid, function (h) { return h === 'Model'; }, 5);
  if (hr < 0) return;
  var col = riskCols_(grid[hr], { 'Model': 'model', 'Avail.Qty': 'avail', 'CYStock': 'cy', 'SeaStock': 'sea', 'SeaStockW1': 'w1', 'SeaStockW2': 'w2', 'SeaStockW3': 'w3', 'SeaStockW4': 'w4', 'SeaStockW5': 'w5', 'SeaStockNoETA': 'noeta', 'POOrdered': 'po' });
  if (col.model == null) return;
  for (var r = hr + 1; r < grid.length; r++) {
    var row = grid[r];
    if (!row) continue;
    var model = riskModel_(row[col.model]);
    if (!model) continue; // 總計列沒有型號
    var it = get(model);
    if (!it.inv) it.inv = { avail: 0, cy: 0, sea: 0, w: [0, 0, 0, 0, 0], noeta: 0, po: 0 };
    it.inv.avail += riskNumAt_(row, col.avail) || 0;
    it.inv.cy += riskNumAt_(row, col.cy) || 0;
    it.inv.sea += riskNumAt_(row, col.sea) || 0;
    ['w1', 'w2', 'w3', 'w4', 'w5'].forEach(function (k, i) { it.inv.w[i] += riskNumAt_(row, col[k]) || 0; });
    it.inv.noeta += riskNumAt_(row, col.noeta) || 0;
    it.inv.po += riskNumAt_(row, col.po) || 0;
  }
}

/** 供貨計劃表：第 3 列欄名，後面接沒有標題的週欄位（只供對照預估怎麼算） */
function riskParsePlan_(grid, get) {
  var hr = riskFindRow_(grid, function (h) { return h === 'Model'; }, 8);
  if (hr < 0) return;
  var head = grid[hr], col = {}, last = -1;
  for (var c = 0; c < head.length; c++) {
    var h = riskNorm_(head[c]);
    if (!h) continue;
    last = c;
    if (h === 'Model') col.model = c;
    else if (h.indexOf('CurrentO/H') === 0) col.oh = c;
    else if (h === 'CYStock') col.cy = c;
    else if (h === 'SeaStocks' || h === 'SeaStock') col.sea = c;
    else if (h === 'POQty') col.po = c;
    else if (h === 'W/H/in') col.wh = c;
  }
  for (var r = hr + 1; r < grid.length; r++) {
    var row = grid[r];
    if (!row) continue;
    var model = riskModel_(row[col.model]);
    if (!model) continue;
    var it = get(model);
    if (it.plan) continue;
    var weeks = [];
    for (var k = last + 1; k < last + 13; k++) { var v = riskNum_(row[k]); weeks.push(v === null ? 0 : v); }
    while (weeks.length && weeks[weeks.length - 1] === 0) weeks.pop();
    it.plan = { oh: riskNumAt_(row, col.oh), cy: riskNumAt_(row, col.cy), sea: riskNumAt_(row, col.sea), po: riskNumAt_(row, col.po), wh: riskNumAt_(row, col.wh), w: weeks };
  }
}

/** 分配量：各通路（Sold-to Name）保留量，依型號加總 */
function riskParseAlloc_(grid, get) {
  var hr = riskFindRow_(grid, function (h) { return h === 'Sold-toName'; }, 5);
  if (hr < 0) return;
  var col = riskCols_(grid[hr], { 'Sold-toName': 'ch', 'Model': 'model', 'ReservedQty': 'res' });
  if (col.model == null || col.ch == null || col.res == null) return;
  for (var r = hr + 1; r < grid.length; r++) {
    var row = grid[r];
    if (!row) continue;
    var model = riskModel_(row[col.model]), ch = riskChannel_(row[col.ch]);
    if (!model || !ch) continue;
    var q = riskNumAt_(row, col.res) || 0;
    if (!q) continue;
    var it = get(model);
    it.res[ch] = (it.res[ch] || 0) + q;
  }
}

/** 集雅社庫存：第 1 列欄名，型號在 E 欄；-DEMO 陳列品列以 E 欄型號加總；同名欄位只取第一個（後面是金額） */
function riskParseJys_(grid, get) {
  var hr = riskFindRow_(grid, function (h) { return h === '總庫存'; }, 5);
  if (hr < 0) return;
  var head = grid[hr], col = {}, months = [];
  var want = { '總庫存': 'total', '備貨': 'stock', '陳列': 'display', '採購在途': 'transit', '受訂': 'orders', '扣先報': 'deduct' };
  // 「單價」之後是金額欄（總庫存、備貨、扣先報的金額）：數量欄只在單價之前找
  var price = -1;
  for (var c0 = 0; c0 < head.length; c0++) if (riskNorm_(head[c0]) === '單價') { price = c0; break; }
  for (var c = 0; c < head.length; c++) {
    var h = riskNorm_(head[c]);
    if (want[h] && col[want[h]] == null && (price < 0 || c < price)) col[want[h]] = c;
    // 12/26 起「扣先報」數量欄標題被寫成「受訂」：先報實銷的下一欄就是扣先報
    if (h === '先報實銷' && col.deduct == null && c + 1 < head.length && (price < 0 || c + 1 < price)) col.deductNext = c + 1;
    if (h.indexOf('逾期') >= 0 && col.overdue == null) col.overdue = c;
    else if (col.overdue != null && c > col.overdue && h.indexOf('受訂量') >= 0) months.push({ col: c, label: h.slice(0, 20) });
  }
  if (col.deduct == null && col.deductNext != null) col.deduct = col.deductNext;
  var mc = 4;
  for (var r = hr + 1; r < grid.length; r++) {
    var row = grid[r];
    if (!row) continue;
    var model = riskModel_(row[mc]);
    if (!model) continue;
    var it = get(model);
    if (!it.jys) it.jys = { total: 0, stock: 0, display: 0, transit: 0, orders: 0, deduct: 0, overdue: 0, months: months.map(function (m) { return [m.label, 0]; }) };
    ['total', 'stock', 'display', 'transit', 'orders', 'deduct', 'overdue'].forEach(function (k) { it.jys[k] += riskNumAt_(row, col[k]) || 0; });
    months.forEach(function (m, i) { it.jys.months[i][1] += riskNum_(row[m.col]) || 0; });
  }
}

/**
 * 訂單狀況：只取白名單欄位（以欄名定位，其他欄位不讀）
 * - Sub Status = INVO：已開發票 → 只累計「型號 × 通路 × 發票日」數量（不送訂單編號）
 * - 其他：未出貨 → 狀態「待出貨」計入 pending，其餘（已有訂單）計入缺貨 short；負數（拒收／退回）一併加總互相抵銷
 * - 未出貨且數量 > 0 的訂單送出明細（追蹤交期延後）
 */
function riskParseOrders_(grid, get) {
  var hr = riskFindRow_(grid, function (h) { return h === 'Sold-toName'; }, 5);
  if (hr < 0) return [];
  var col = riskCols_(grid[hr], { 'Sold-toName': 'ch', 'Model(Prefix)': 'model', 'SalesDocumentNo': 'doc', 'Item': 'item', 'SubStatus': 'sub', 'OrderQty': 'qty', 'OrderDate': 'od', 'InvoiceDate': 'id', 'PromisedArrivalDate': 'pa', 'AppointmentDate': 'ap', '狀態': 'st' });
  if (col.model == null || col.ch == null || col.qty == null) return [];
  var out = [], seen = {};
  for (var r = hr + 1; r < grid.length; r++) {
    var row = grid[r];
    if (!row) continue;
    var model = riskModel_(row[col.model]), ch = riskChannel_(row[col.ch]);
    var qty = riskNumAt_(row, col.qty);
    if (!model || !ch || !qty) continue;
    var it = get(model);
    var sub = String(row[col.sub] == null ? '' : row[col.sub]).trim().slice(0, 20);
    var st = String(row[col.st] == null ? '' : row[col.st]).trim().slice(0, 10);
    if (sub.toUpperCase() === 'INVO') {
      var inv = riskDate_(row[col.id], false);
      if (!inv) continue;
      if (!it.invd[ch]) it.invd[ch] = {};
      it.invd[ch][inv] = (it.invd[ch][inv] || 0) + qty;
      continue;
    }
    if (!it.ch[ch]) it.ch[ch] = { short: 0, pending: 0 };
    if (st === '待出貨') it.ch[ch].pending += qty; else it.ch[ch].short += qty;
    var doc = String(row[col.doc] == null ? '' : row[col.doc]).trim(), item = String(row[col.item] == null ? '' : row[col.item]).trim();
    if (qty > 0 && /^\d{4,12}$/.test(doc) && /^\d{1,6}$/.test(item)) {
      var key = doc + '-' + item;
      if (seen[key]) continue;
      seen[key] = true;
      out.push({ k: key, model: model, ch: ch, qty: qty, sub: sub || null, st: st || null, od: riskDate_(row[col.od], false), pa: riskDate_(row[col.pa], false), ap: riskDate_(row[col.ap], false) });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 共用工具
// ---------------------------------------------------------------------------
function riskNorm_(v) { return String(v == null ? '' : v).replace(/[\s\u3000]/g, ''); }
function riskModel_(v) { var s = String(v == null ? '' : v).trim(); return s && RS_MODEL_RE.test(s) && /[A-Za-z]/.test(s) ? s : null; }
function riskChannel_(v) { var s = String(v == null ? '' : v).trim().replace(/\s+/g, ' '); return s && s.length <= 40 ? s : null; }
/** 數字：文字格式（尾端空白、千分位逗號）先清理再轉；空白或非數字回傳 null */
function riskNum_(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  var s = String(v).replace(/[\s\u3000,]/g, '');
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}
function riskNumAt_(row, c) { if (c == null) return null; var v = riskNum_(row[c]); return v === null ? null : Math.round(v); }
function riskRatio_(row, c) { if (c == null) return null; var v = riskNum_(row[c]); return v === null ? null : Math.round(v * 10000) / 10000; }
function riskFindRow_(grid, test, max) {
  for (var r = 0; r < Math.min(grid.length, max); r++) {
    var row = grid[r] || [];
    for (var c = 0; c < row.length; c++) if (test(riskNorm_(row[c]))) return r;
  }
  return -1;
}
function riskCols_(head, map) {
  var col = {};
  for (var c = 0; c < head.length; c++) { var k = map[riskNorm_(head[c])]; if (k && col[k] == null) col[k] = c; }
  return col;
}
/** 週次標題 → { m, d }（日期、Excel 序號、或「12/26」文字） */
function riskMd_(v, date1904) {
  var iso = riskDate_(v, date1904);
  if (iso) return { m: Number(iso.slice(5, 7)), d: Number(iso.slice(8, 10)) };
  var t = /^(\d{1,2})[/.-](\d{1,2})$/.exec(String(v == null ? '' : v).trim());
  if (!t) return null;
  var m = Number(t[1]), d = Number(t[2]);
  return m >= 1 && m <= 12 && d >= 1 && d <= 31 ? { m: m, d: d } : null;
}
function riskDate_(v, date1904) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') {
    if (v < 30000 || v > 80000) return null;
    var base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    return new Date(base + Math.round(v) * 86400000).toISOString().slice(0, 10);
  }
  var m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(String(v).trim());
  if (!m) return null;
  return riskIso_(Number(m[1]), Number(m[2]), Number(m[3]));
}

/** 開啟 .xlsx：依名稱讀任何工作表（含隱藏工作表） */
function riskOpenBook_(blob) {
  var files = {};
  var zip = typeof blob.setContentType === 'function' ? blob.setContentType('application/zip') : blob;
  Utilities.unzip(zip).forEach(function (b) { files[b.getName()] = b; });
  var text = function (name) { var b = files[name] || files['/' + name]; return b ? b.getDataAsString('UTF-8').replace(/<(\/?)[A-Za-z_][\w.-]*:/g, '<$1') : null; };
  var wb = text('xl/workbook.xml');
  if (!wb) throw new Error('不是有效的 Excel 檔');
  var date1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(wb);
  var rels = text('xl/_rels/workbook.xml.rels') || '';
  var relMap = {};
  (rels.match(/<Relationship\b[^>]*>/g) || []).forEach(function (tag) {
    var id = (/\bId="([^"]+)"/.exec(tag) || [])[1], target = (/\bTarget="([^"]+)"/.exec(tag) || [])[1];
    if (id && target) relMap[id] = target.replace(/^\//, '');
  });
  var sheets = {}, names = [];
  (wb.match(/<sheet\b[^>]*>/g) || []).forEach(function (tag) {
    var name = riskXmlText_((/\bname="([^"]*)"/.exec(tag) || [])[1] || '').trim();
    var id = (/\b(?:r:)?id="([^"]+)"/.exec(tag) || [])[1];
    if (!name || !id || !relMap[id]) return;
    var t = relMap[id];
    sheets[name] = t.indexOf('xl/') === 0 ? t : 'xl/' + t;
    names.push(name);
  });
  var shared = null, cache = {};
  var xmlOf = function (name) {
    if (!sheets[name]) throw new Error('找不到工作表：' + name);
    if (!(name in cache)) cache[name] = text(sheets[name]) || '';
    return cache[name];
  };
  return {
    names: names,
    date1904: date1904,
    has: function (name) { return !!sheets[name]; },
    grid: function (name) {
      if (shared === null) shared = riskSharedStrings_(text('xl/sharedStrings.xml') || '');
      return riskReadCells_(xmlOf(name), shared);
    },
    merges: function (name) {
      var out = [], re = /<mergeCell\b[^>]*ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g, m, x = xmlOf(name);
      while ((m = re.exec(x))) out.push({ c1: riskColIndex_(m[1]), r1: Number(m[2]) - 1, c2: riskColIndex_(m[3]), r2: Number(m[4]) - 1 });
      return out;
    },
  };
}
function riskXmlText_(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); })
    .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); })
    .replace(/&amp;/g, '&');
}
function riskSharedStrings_(xml) {
  var out = [], re = /<si\b[^>]*>([\s\S]*?)<\/si>/g, m;
  while ((m = re.exec(xml))) {
    var inner = m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
    var t = '', tr = /<t\b[^>]*>([\s\S]*?)<\/t>/g, x;
    while ((x = tr.exec(inner))) t += x[1];
    out.push(riskXmlText_(t));
  }
  return out;
}
function riskColIndex_(ref) {
  var letters = /^([A-Z]+)/.exec(ref)[1], n = 0;
  for (var i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return n - 1;
}
function riskReadCells_(xml, shared) {
  var grid = [];
  var rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g, rm;
  while ((rm = rowRe.exec(xml))) {
    var rn = /\br="(\d+)"/.exec(rm[1]);
    var ri = rn ? Number(rn[1]) - 1 : grid.length;
    var cells = [];
    var cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, cm, next = 0;
    while ((cm = cellRe.exec(rm[2] || ''))) {
      var attrs = cm[1], inner = cm[2] || '';
      var ref = /\br="([A-Z]+)\d*"/.exec(attrs);
      var ci = ref ? riskColIndex_(ref[1]) : next;
      next = ci + 1;
      var type = (/\bt="([^"]+)"/.exec(attrs) || [])[1] || 'n';
      var v = /<v>([\s\S]*?)<\/v>/.exec(inner);
      var val = null;
      if (type === 's') val = v ? shared[Number(v[1])] : null;
      else if (type === 'inlineStr') { var ts = '', tr2 = /<t\b[^>]*>([\s\S]*?)<\/t>/g, it; while ((it = tr2.exec(inner))) ts += it[1]; val = riskXmlText_(ts); }
      else if (type === 'str') val = v ? riskXmlText_(v[1]) : null;
      else if (type === 'd') val = v ? v[1] : null;
      else if (type === 'e') val = null;
      else if (type === 'b') val = v ? v[1] === '1' : null;
      else val = v ? Number(v[1]) : null;
      cells[ci] = val;
    }
    grid[ri] = cells;
  }
  return grid;
}
