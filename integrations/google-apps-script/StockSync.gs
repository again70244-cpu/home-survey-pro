/**
 * 集雅社到貨資訊同步（Gmail 每週庫存表 → Supabase）
 *
 * 安裝（與「LG 產品同步」放在同一個 Apps Script 專案，共用同一組密鑰，不需要新增指令碼屬性）：
 *   試算表 → 擴充功能 → Apps Script → 左側「檔案」旁的 ＋ → 指令碼 → 命名 StockSync → 貼上本檔 → 儲存
 *   專案設定 → 指令碼屬性 新增 STOCK_SYNC_SENDER = 庫存表寄件者的 Email（寄件者不寫在程式碼裡）
 *   選擇函式 stockSyncSetup → 執行 → 授權（會要求讀取 Gmail 和雲端硬碟：用來找每週的庫存表）
 *   之後每 1 小時自動檢查一次；也可以手動執行 stockSyncNow
 *   每次只採用「最新一份」庫存表，較舊的不處理
 *   信沒寄到時：把庫存表（檔名含 LGyymmdd）放進雲端硬碟資料夾「LG庫存表補匯入」，一小時內自動匯入
 *
 * 安全
 * - 只找指定寄件者（指令碼屬性 STOCK_SYNC_SENDER）、主旨含「庫存表」的信件附件
 * - Excel 只解析「第一個工作表」，而且只取：型號、狀態、新下單預計可出貨日、預計到店日（集雅社分配量）各週數量
 *   訂單狀況、寄庫倉（收貨人、地址）、分配量（其他通路）等工作表完全不解析，也不會送出
 * - 送出前再過一次白名單；伺服器端也會拒絕任何其他欄位
 * - 密鑰只存在 Script Properties（PRODUCT_SYNC_SECRET），不寫在程式碼裡
 */

var SS_SUBJECT_KEYWORD = '庫存表';
var SS_DRIVE_FOLDER = 'LG庫存表補匯入'; // 信沒寄到時，把庫存表放進這個雲端硬碟資料夾（和到貨判斷共用）
var SS_CHECK_HOURS = 1;
var SS_DONE_KEY = 'STOCK_SYNC_DONE_IDS';
var SS_LAST_KEY = 'STOCK_SYNC_LAST_RESULT';
var SS_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9.\-_/+ ]{0,59}$/;

// ---------------------------------------------------------------------------
// 安裝與執行
// ---------------------------------------------------------------------------
function stockSyncSetup() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('PRODUCT_SYNC_SECRET')) throw new Error('請先完成「LG 產品同步」的設定（需要 PRODUCT_SYNC_SECRET）');
  if (!stockSyncUrl_()) throw new Error('找不到同步網址：請確認指令碼屬性 PRODUCT_SYNC_URL 已設定');
  if (!stockSender_()) throw new Error('請先在「專案設定 → 指令碼屬性」設定 STOCK_SYNC_SENDER（庫存表寄件者的 Email）');
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'stockSyncScheduled') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('stockSyncScheduled').timeBased().everyHours(SS_CHECK_HOURS).create();
  var r = stockSyncRun_();
  Logger.log('到貨同步已安裝（每 ' + SS_CHECK_HOURS + ' 小時檢查一次）。首次結果：' + JSON.stringify(r));
  return r;
}
function stockSyncScheduled() { stockSyncRun_(); }
function stockSyncNow() { var r = stockSyncRun_(); Logger.log(JSON.stringify(r)); return r; }
function stockSyncShowLast() { Logger.log(PropertiesService.getScriptProperties().getProperty(SS_LAST_KEY) || '尚未同步過'); }

function stockSender_() {
  var s = String(PropertiesService.getScriptProperties().getProperty('STOCK_SYNC_SENDER') || '').trim().toLowerCase();
  return /^[^\s@"]+@[^\s@"]+$/.test(s) ? s : null;
}

function stockSyncUrl_() {
  var props = PropertiesService.getScriptProperties();
  var u = props.getProperty('STOCK_SYNC_URL');
  if (u) return u;
  var p = props.getProperty('PRODUCT_SYNC_URL');
  return p ? p.replace(/product-sync\/?$/, 'stock-sync') : null;
}

/**
 * 找出最近一份庫存表；還沒匯入過才匯入
 * 來源：Gmail（寄件者 STOCK_SYNC_SENDER）＋ 雲端硬碟資料夾「LG庫存表補匯入」（和到貨判斷共用）
 * 信沒寄到的那週，把檔案放進資料夾就會自動補上；兩種來源一起比日期，只用最新的一份
 */
function stockSyncRun_() {
  var props = PropertiesService.getScriptProperties();
  var sender = stockSender_();
  if (!sender) return { at: new Date().toISOString(), found: 0, results: [{ code: 0, error: '尚未設定 STOCK_SYNC_SENDER' }] };
  var done = JSON.parse(props.getProperty(SS_DONE_KEY) || '[]');
  var results = [];
  var items = stockMailItems_(sender).concat(stockDriveItems_());
  // 只用「最新一份」庫存表；較舊的一律略過（不解析、不送出）
  items.sort(function (a, b) { return a.key < b.key ? 1 : a.key > b.key ? -1 : 0; });
  var latest = items[0];
  if (latest && done.indexOf(latest.id) < 0) {
    var r;
    try {
      r = stockSend_(latest.build());
      if (r.code === 200) items.forEach(function (x) { if (done.indexOf(x.id) < 0) done.push(x.id); });
    } catch (e) {
      r = { code: 0, error: String(e && e.message || e) };
    }
    r.subject = latest.label;
    results.push(r);
  }
  props.setProperty(SS_DONE_KEY, JSON.stringify(done.slice(-40)));
  var summary = { at: new Date().toISOString(), found: items.length, latest: latest ? latest.label : null, results: results };
  props.setProperty(SS_LAST_KEY, JSON.stringify(summary).slice(0, 8000));
  return summary;
}

/** 排序用日期：名稱裡的 LGyymmdd 優先，沒有就用收信／上傳日期 */
function stockSortKey_(name, date) {
  var m = /LG(\d{2})(\d{2})(\d{2})/.exec(String(name || ''));
  var d = m ? '20' + m[1] + '-' + m[2] + '-' + m[3] : Utilities.formatDate(date, 'Asia/Taipei', 'yyyy-MM-dd');
  return d + ' ' + date.toISOString();
}

function stockMailItems_(sender) {
  var out = [];
  GmailApp.search('from:' + sender + ' subject:' + SS_SUBJECT_KEYWORD + ' has:attachment newer_than:21d', 0, 10).forEach(function (th) {
    th.getMessages().forEach(function (m) {
      var from = String(m.getFrom() || '').toLowerCase();
      if (from.indexOf(sender) < 0) return;
      if (String(m.getSubject() || '').indexOf(SS_SUBJECT_KEYWORD) < 0) return;
      out.push({
        id: m.getId(), label: m.getSubject(), key: stockSortKey_(m.getSubject(), m.getDate()),
        build: function () { return stockBuildPayload_(stockPickAttachment_(m.getAttachments()), m.getSubject(), m.getDate(), m.getId()); },
      });
    });
  });
  return out;
}

/** 雲端硬碟「LG庫存表補匯入」資料夾裡的 .xlsx（只讀這個資料夾，不會動到檔案） */
function stockDriveItems_() {
  var out = [];
  if (typeof DriveApp === 'undefined') return out;
  var it = DriveApp.getFoldersByName(SS_DRIVE_FOLDER);
  while (it.hasNext()) {
    var files = it.next().getFiles();
    while (files.hasNext()) {
      (function (f) {
        if (!/\.xlsx$/i.test(f.getName()) || f.isTrashed()) return;
        var id = 'd_' + f.getId();
        out.push({
          id: id, label: '雲端硬碟：' + f.getName(), key: stockSortKey_(f.getName(), f.getDateCreated()),
          build: function () { return stockBuildPayload_(stockParseXlsx_(f.getBlob()), f.getName(), f.getDateCreated(), id); },
        });
      })(files.next());
    }
  }
  return out;
}

function stockSend_(payload) {
  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty('PRODUCT_SYNC_SECRET');
  var body = JSON.stringify(payload);
  var ts = String(Date.now());
  var rid = Utilities.getUuid().replace(/-/g, '');
  var sig = Utilities.computeHmacSha256Signature('stock.' + ts + '.' + rid + '.' + body, secret, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
  var res = UrlFetchApp.fetch(stockSyncUrl_(), {
    method: 'post', contentType: 'application/json', payload: body, muteHttpExceptions: true,
    headers: { 'X-Sync-Timestamp': ts, 'X-Sync-Request-Id': rid, 'X-Sync-Signature': sig },
  });
  var text = res.getContentText();
  var json = null;
  try { json = JSON.parse(text); } catch (e) { /* 非 JSON */ }
  return { code: res.getResponseCode(), body: json || text.slice(0, 300), items: payload.items.length, report_date: payload.report_date };
}

/**
 * 信裡可能有好幾個 Excel（例如商品資料表）：檔名含「庫存」的優先，
 * 其餘依序嘗試，採用第一個有「型號」與「預計到店日（集雅社）」欄位的檔案
 */
function stockPickAttachment_(atts) {
  var xs = atts.filter(function (a) { return /\.xlsx$/i.test(a.getName()); });
  if (!xs.length) throw new Error('找不到 .xlsx 附件');
  xs.sort(function (a, b) { return (/庫存/.test(b.getName()) ? 1 : 0) - (/庫存/.test(a.getName()) ? 1 : 0); });
  var errors = [];
  for (var i = 0; i < xs.length; i++) {
    try { return stockParseXlsx_(xs[i].copyBlob()); }
    catch (e) { errors.push(xs[i].getName() + '：' + String(e && e.message || e)); }
  }
  throw new Error('附件中沒有庫存表（共 ' + xs.length + ' 個 Excel）｜' + errors.join('｜').slice(0, 1500));
}

// ---------------------------------------------------------------------------
// 整理成送出的資料（只有白名單欄位）
// ---------------------------------------------------------------------------
function stockBuildPayload_(parsed, subject, date, messageId) {
  var m = /LG(\d{2})(\d{2})(\d{2})/.exec(String(subject || ''));
  var reportDate = m ? '20' + m[1] + '-' + m[2] + '-' + m[3] : Utilities.formatDate(date, 'Asia/Taipei', 'yyyy-MM-dd');
  return {
    report_date: reportDate,
    message_id: String(messageId),
    received_at: date.toISOString(),
    week_dates: parsed.weekDates,
    items: parsed.items.map(function (it) {
      return { model: it.model, status: it.status, next_ship: it.nextShip, arrivals: it.arrivals };
    }),
  };
}

// ---------------------------------------------------------------------------
// Excel（.xlsx）解析：只讀第一個工作表
// ---------------------------------------------------------------------------
function stockParseXlsx_(blob) {
  var files = {};
  // .xlsx 其實是 zip 檔；Utilities.unzip 只接受標示為 application/zip 的檔案
  var zip = typeof blob.setContentType === 'function' ? blob.setContentType('application/zip') : blob;
  Utilities.unzip(zip).forEach(function (b) { files[b.getName()] = b; });
  // 有些系統產生的 Excel 標籤帶命名空間前綴（例如 <x:row>）：統一去掉前綴
  var text = function (name) { var b = files[name] || files['/' + name]; return b ? b.getDataAsString('UTF-8').replace(/<(\/?)[A-Za-z_][\w.-]*:/g, '<$1') : null; };

  var wb = text('xl/workbook.xml');
  if (!wb) throw new Error('不是有效的 Excel 檔');
  var date1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(wb);
  var first = /<sheet\b[^>]*?\b(?:r:)?id="([^"]+)"/.exec(wb);
  var firstName = (/<sheet\b[^>]*?\bname="([^"]*)"/.exec(wb) || [])[1] || '';
  if (!first) throw new Error('Excel 沒有工作表');
  var rels = text('xl/_rels/workbook.xml.rels') || '';
  var relRe = new RegExp('<Relationship\\b[^>]*?Id="' + first[1] + '"[^>]*?Target="([^"]+)"|<Relationship\\b[^>]*?Target="([^"]+)"[^>]*?Id="' + first[1] + '"');
  var rel = relRe.exec(rels);
  if (!rel) throw new Error('找不到第一個工作表');
  var target = (rel[1] || rel[2]).replace(/^\//, '');
  var sheetPath = target.indexOf('xl/') === 0 ? target : 'xl/' + target;
  var sheetXml = text(sheetPath);
  if (!sheetXml) throw new Error('讀不到第一個工作表');

  var shared = stockSharedStrings_(text('xl/sharedStrings.xml') || '');
  var grid = stockReadCells_(sheetXml, shared, 12); // 前 12 列（找標題用）
  var hr = -1, cols = {};
  for (var r = 0; r < grid.length && hr < 0; r++) {
    var row = grid[r] || [];
    for (var c = 0; c < row.length; c++) if (stockNorm_(row[c]) === '型號') { hr = r; cols.model = c; break; }
  }
  if (hr < 0) {
    // 只記在 Apps Script 的執行記錄（不會送出）：方便判斷格式差在哪裡
    var peek = grid.slice(0, 3).map(function (rw) { return (rw || []).slice(0, 8).map(function (v) { return String(v == null ? '' : v).slice(0, 12); }).join('|'); });
    throw new Error('第一個工作表（' + stockXmlText_(firstName) + '）找不到「型號」標題；工作表：' + (wb.match(/<sheet\b[^>]*?\bname="([^"]*)"/g) || []).map(function (x) { return stockXmlText_(/name="([^"]*)"/.exec(x)[1]); }).join('、') + '；前幾列：' + peek.join(' / '));
  }
  var head = grid[hr];
  for (var c2 = 0; c2 < head.length; c2++) {
    var h = stockNorm_(head[c2]);
    if (h === '狀態') cols.status = c2;
    if (h.indexOf('新下單預計可出貨日') >= 0) cols.next = c2;
  }
  // 預計到店日：標題列上一列的群組標題（含合併儲存格）含「到店」或「集雅社」，且標題是日期
  var group = (grid[hr - 1] || []).slice();
  stockMerges_(sheetXml).forEach(function (mg) {
    if (mg.r1 !== hr - 1) return;
    for (var k = mg.c1; k <= mg.c2; k++) group[k] = group[mg.c1];
  });
  var weekCols = [];
  for (var c3 = 0; c3 < head.length; c3++) {
    var g = String(group[c3] == null ? '' : group[c3]);
    if (!/到店|集雅社/.test(g)) continue;
    // 週別標題可能是日期、公式算出的文字（例如「12/26」，沒有年份）或年份打錯的日期（1/6 被存成今年）
    var md = stockWeekHeader_(head[c3], date1904);
    if (md) weekCols.push({ col: c3, md: md });
  }
  stockFixWeekYears_(weekCols);
  if (!weekCols.length) throw new Error('找不到「預計到店日（集雅社分配量）」欄位，庫存表格式可能已變更');

  var all = stockReadCells_(sheetXml, shared, 0);
  var items = [], seen = {};
  for (var r2 = hr + 1; r2 < all.length; r2++) {
    var rr = all[r2];
    if (!rr) continue;
    var model = String(rr[cols.model] == null ? '' : rr[cols.model]).trim();
    if (!model || !SS_MODEL_RE.test(model) || seen[model]) continue;
    seen[model] = true;
    var st = cols.status == null || rr[cols.status] == null ? null : String(rr[cols.status]).trim().slice(0, 10) || null;
    if (st && /\d/.test(st)) st = null;
    items.push({
      model: model,
      status: st,
      nextShip: cols.next == null ? null : stockToDate_(rr[cols.next], date1904),
      arrivals: weekCols.map(function (w) {
        var v = Number(rr[w.col]);
        return isFinite(v) && v > 0 ? Math.min(100000, Math.round(v)) : 0;
      }),
    });
  }
  if (!items.length) throw new Error('第一個工作表沒有型號資料');
  return { weekDates: weekCols.map(function (w) { return w.date; }), items: items };
}

/** 比對標題用：去掉所有空白（含全形空白、換行） */
function stockNorm_(v) { return String(v == null ? '' : v).replace(/[\s\u3000]/g, ''); }

function stockXmlText_(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); })
    .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); })
    .replace(/&amp;/g, '&');
}
function stockSharedStrings_(xml) {
  var out = [];
  var re = /<si\b[^>]*>([\s\S]*?)<\/si>/g, m;
  while ((m = re.exec(xml))) {
    var inner = m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
    var t = '', tr = /<t\b[^>]*>([\s\S]*?)<\/t>/g, x;
    while ((x = tr.exec(inner))) t += x[1];
    out.push(stockXmlText_(t));
  }
  return out;
}
function stockColIndex_(ref) {
  var letters = /^([A-Z]+)/.exec(ref)[1], n = 0;
  for (var i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return n - 1;
}
/** 讀取儲存格（公式取最後計算值）；maxRows > 0 時只讀前幾列 */
function stockReadCells_(xml, shared, maxRows) {
  var grid = [];
  var rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g, rm;
  while ((rm = rowRe.exec(xml))) {
    var rn = /\br="(\d+)"/.exec(rm[1]);
    var ri = rn ? Number(rn[1]) - 1 : grid.length;
    if (maxRows && ri >= maxRows) break;
    var cells = [];
    var cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, cm, next = 0;
    while ((cm = cellRe.exec(rm[2] || ''))) {
      var attrs = cm[1], inner = cm[2] || '';
      var ref = /\br="([A-Z]+)\d*"/.exec(attrs);
      var ci = ref ? stockColIndex_(ref[1]) : next; // 沒有座標的儲存格：依序排列
      next = ci + 1;
      var type = (/\bt="([^"]+)"/.exec(attrs) || [])[1] || 'n';
      var v = /<v>([\s\S]*?)<\/v>/.exec(inner);
      var val = null;
      if (type === 's') val = v ? shared[Number(v[1])] : null;
      else if (type === 'inlineStr') { var ts = '', tr2 = /<t\b[^>]*>([\s\S]*?)<\/t>/g, it; while ((it = tr2.exec(inner))) ts += it[1]; val = stockXmlText_(ts); }
      else if (type === 'str') val = v ? stockXmlText_(v[1]) : null;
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
function stockMerges_(xml) {
  var out = [], re = /<mergeCell\b[^>]*ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g, m;
  while ((m = re.exec(xml))) out.push({ c1: stockColIndex_(m[1]), r1: Number(m[2]) - 1, c2: stockColIndex_(m[3]), r2: Number(m[4]) - 1 });
  return out;
}
/** Excel 日期序號或文字日期 → yyyy-mm-dd；不是日期回傳 null */
/** 週別標題 → { y: 年份（文字沒寫年份時為 null）, m, d } */
function stockWeekHeader_(v, date1904) {
  var iso = stockToDate_(v, date1904);
  if (iso) return { y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)), d: Number(iso.slice(8, 10)) };
  var t = /^(\d{1,2})[/.-](\d{1,2})$/.exec(String(v == null ? '' : v).trim());
  if (!t) return null;
  var m = Number(t[1]), d = Number(t[2]);
  return m >= 1 && m <= 12 && d >= 1 && d <= 31 ? { y: null, m: m, d: d } : null;
}

/**
 * 週別日期依序排列：第一欄有年份就用它（沒有則用今年）；之後每欄取「不早於前一欄 7 天以上」的最近年份
 * 例：12/19（2026）→ 12/26 → 1/6（寫成 2026 的打錯年份）→ 依序判斷為 2027/1/6
 */
function stockFixWeekYears_(cols) {
  var prev = null;
  cols.forEach(function (c) {
    var y = c.md.y;
    if (prev === null) {
      if (y === null) y = new Date().getUTCFullYear();
    } else {
      y = prev.getUTCFullYear() - 1;
      while (Date.UTC(y, c.md.m - 1, c.md.d) < prev.getTime() - 7 * 86400000) y++;
    }
    var dt = new Date(Date.UTC(y, c.md.m - 1, c.md.d));
    c.date = dt.toISOString().slice(0, 10);
    prev = dt;
  });
}

function stockToDate_(v, date1904) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') {
    if (v < 30000 || v > 80000) return null;
    var base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    return new Date(base + Math.round(v) * 86400000).toISOString().slice(0, 10);
  }
  var m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(String(v).trim());
  if (!m) return null;
  return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
}
