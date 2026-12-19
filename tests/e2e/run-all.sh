#!/usr/bin/env bash
# 依序執行全部端對端測試；開始前與結束後（不論成功或失敗）都清除測試帳號的資料，避免越積越多
# 用法：tests/e2e/run-all.sh <工作資料夾>（需要 HSP_ANON_KEY、HSP_TEST_A_PW、HSP_TEST_B_PW，並先啟動 localhost:4174）
set -u
WORK="${1:?請指定工作資料夾}"
cd "$(dirname "$0")/../.."
# 中文檔名（下載、選檔）需要 UTF-8 語系
export LANG="${LANG:-C.UTF-8}" LC_ALL="${LC_ALL:-C.UTF-8}"
SUITES="productimages promo sound stock risk field washer fridge overrides reportvariants images catalog products areas photos report sync offline backup upgrade"

node tests/e2e/cleanup.cjs || exit 1
trap 'node tests/e2e/cleanup.cjs' EXIT

fail=0
for t in $SUITES; do
  out=$(timeout 400 node "tests/e2e/$t.cjs" "$WORK" 2>&1); rc=$?
  echo "== $t rc=$rc $(echo "$out" | grep -E '結果' | tail -1)"
  if [ $rc -ne 0 ]; then fail=1; echo "$out" | grep -E "❌|✗|FAIL|Error" | head -8; fi
done
exit $fail
