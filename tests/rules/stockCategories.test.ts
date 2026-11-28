import { describe, expect, it } from 'vitest'
import { CATEGORY_LABEL, stockCategory } from '../../src/stock/categories'

const cases: [string, string][] = [
  ['OLED65C6PTA', '電視'], ['55QNED86BTA', '電視'], ['65MRGB86BTA', '電視'], ['27LX6TDGA', '電視'], ['100QNED86BT', '電視'],
  ['LSU22DHST', '冷氣'], ['LSN22DDHST', '冷氣'], ['LDN72T', '冷氣'], ['LM2U50T', '冷氣'], ['LMN36ART', '冷氣'],
  ['WD-S2220B', '洗衣機'], ['WT-SD250HB', '洗衣機'], ['LWP-25N24', '洗衣機'],
  ['WR-20DW', '乾衣機'], ['R723MB', '電子衣櫥'], ['E523MR', '電子衣櫥'], ['B723MR', '電子衣櫥'],
  ['GR-AQC82BS', '冰箱'], ['GN-HL567SVN', '冰箱'], ['GL-S78MBSB', '冰箱'], ['GV-NB61BG', '冰箱'],
  ['DFB533FW', '洗碗機'], ['DD181MWE0', '除濕機'], ['DE221MWE0', '除濕機'], ['MD181QWE0', '除濕機'], ['WD261VKF0', '除濕機'],
  ['AS551GWX0', '清淨機'], ['FS151PCJ0', '清淨機'], ['A9X-STEAM', '吸塵器'], ['A7-LITE', '吸塵器'], ['R5-PROPLUS1', '吸塵器'],
  ['MS2535GIS', '微波爐'], ['MJ3965BCP', '微波爐'],
  ['LSW440B', '電視周邊與音響'], ['SA-G5SN55', '電視周邊與音響'], ['S95TR', '電視周邊與音響'], ['XT7S', '電視周邊與音響'],
  ['32U889SA-W', '螢幕與投影機'], ['PU615U', '螢幕與投影機'],
]

describe('到貨分類（型號規則）', () => {
  it.each(cases)('%s → %s', (m, label) => expect(CATEGORY_LABEL[stockCategory(m)]).toBe(label))
  it('洗衣機（WD-）與除濕機（WD 加數字）不混淆', () => {
    expect(stockCategory('WD-S13VDW')).toBe('washer')
    expect(stockCategory('WD261VKF0')).toBe('dehumidifier')
  })
  it('規則判斷不出來 → 用產品知識庫分類，再不行歸「其他」', () => {
    expect(stockCategory('ZZ-NEW1', '洗衣機')).toBe('washer')
    expect(stockCategory('ZZ-NEW1', '冷氣/空調')).toBe('ac')
    expect(stockCategory('ZZ-NEW1')).toBe('other')
  })
})
