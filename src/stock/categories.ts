/**
 * 到貨分類：依 LG 型號命名規則判斷（固定規則，不讀庫存表的其他工作表）
 * 順序即畫面上的分類順序；都不符合時用產品知識庫的分類，再不行歸「其他」
 */
export const STOCK_CATEGORIES = [
  { key: 'tv', label: '電視', re: /^(OLED|\d{2,3}(QNED|MRGB|NANO|UQ|UR|UT|ART|LX))/ },
  { key: 'ac', label: '冷氣', re: /^(LSU|LSN|LDN|LMN|LMU|LRN|LRU|LM\d|ARUN|ARNU|LS\d)/ },
  { key: 'washer', label: '洗衣機', re: /^(WD-|WT-|WF-|LWP-)/ },
  { key: 'dryer', label: '乾衣機', re: /^WR-/ },
  { key: 'styler', label: '電子衣櫥', re: /^(R7\d\d|B7\d\d|E5\d\d|S[35]\d{2}[A-Z])/ },
  { key: 'fridge', label: '冰箱', re: /^(GR-|GN-|GL-|GV-|GC-)/ },
  { key: 'dishwasher', label: '洗碗機', re: /^DFB/ },
  { key: 'dehumidifier', label: '除濕機', re: /^(DD\d|DE\d|MD\d|WD\d)/ },
  { key: 'purifier', label: '清淨機', re: /^(AS\d|FS\d|AP\d)/ },
  { key: 'vacuum', label: '吸塵器', re: /^(A9|A7|R5|VR\d)/ },
  { key: 'microwave', label: '微波爐', re: /^(MS\d|MJ\d|MH\d)/ },
  { key: 'av', label: '電視周邊與音響', re: /^(SA-|ST-|SQ-|LSW|OLW|S\d{2}[A-Z]{2}|XT\d|SP\d|SC\d|SN\d)/ },
  { key: 'monitor', label: '螢幕與投影機', re: /^(\d{2}U\d|\d{2}G[RSX]|PU\d|HU\d|PF\d)/ },
] as const

export type StockCategory = (typeof STOCK_CATEGORIES)[number]['key'] | 'other'
export const CATEGORY_LABEL: Record<StockCategory, string> = Object.fromEntries([...STOCK_CATEGORIES.map((c) => [c.key, c.label]), ['other', '其他']]) as Record<StockCategory, string>
export const CATEGORY_ORDER: StockCategory[] = [...STOCK_CATEGORIES.map((c) => c.key), 'other']

/** 產品知識庫的分類文字 → 到貨分類（型號規則判斷不出來時才用） */
const FROM_CATALOG: [RegExp, StockCategory][] = [
  [/電視/, 'tv'], [/冷氣|空調/, 'ac'], [/乾衣/, 'dryer'], [/洗衣/, 'washer'], [/冰箱/, 'fridge'], [/洗碗/, 'dishwasher'],
  [/除濕/, 'dehumidifier'], [/清淨/, 'purifier'], [/吸塵/, 'vacuum'], [/微波/, 'microwave'], [/衣櫥|styler/i, 'styler'],
]

export function stockCategory(model: string, catalogCategory?: string | null): StockCategory {
  const m = model.trim().toUpperCase()
  for (const c of STOCK_CATEGORIES) if (c.re.test(m)) return c.key
  if (catalogCategory) for (const [re, k] of FROM_CATALOG) if (re.test(catalogCategory)) return k
  return 'other'
}
