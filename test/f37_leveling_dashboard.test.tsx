import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { WineLevelingDashboard } from '../src/panels/WineLevelingDashboard';
import { LEVELING_STOP_LABELS, describeLevelingField, describeLevelingStop, levelingDashboardModel, parseLevelingField } from '../src/wine/levelingDashboard';
import type { WineBridgeSnapshot } from '../src/wine/wineBridgeClient';
import { assert, done, suite } from './helpers';

// 全是虛構數字，只驗證形狀與文字；不是遊戲資料。
const field = (over: Record<string, unknown> = {}) => ({
  state: 'ok', reason: null, sum: 120, knownBattles: 4, unknownBattles: 0, perHour: 600, perHourAtLeast: null, ...over,
});
const leveling = (over: Record<string, unknown> = {}) => ({
  id: 'abcdef0123456789', active: true, activeSeconds: 754, battles: 4, battlesPerHour: 19.1,
  exp: field(), gold: field({ state: 'unavailable', reason: 'field_unverified', sum: null, knownBattles: 0, perHour: null }),
  stopReasons: { defeated: 2, patrol_drifted: 1, brand_new_code: 3 }, ...over,
});
const snapOf = (status: Record<string, unknown> | null): WineBridgeSnapshot => ({
  connState: 'CONNECTED', baseUrl: 'http://127.0.0.1:1', status: status as never, windows: [], events: [], error: null, lastUpdatedAt: 0,
} as unknown as WineBridgeSnapshot);
const html = (status: Record<string, unknown> | null, connected = true) =>
  renderToStaticMarkup(<WineLevelingDashboard snap={snapOf(status)} connected={connected} />);
const base = { nav: { mapId: 'm-fake', mapName: '虛構練功原' }, patrolAnchor: { coord: [3, 4] } };

suite('F37: 儀表板只顯示宿主回報的值');
{
  const out = html({ ...base, leveling: leveling(), hospitalTrip: { running: false, ok: false, stopReason: 'hospital_heal_timeout' } });
  assert(out.includes('虛構練功原（m-fake），巡邏錨點 (3, 4)'), '目前練功區取自宿主的地圖與錨點');
  assert(out.includes('120，每小時 600'), '經驗直接顯示宿主的總數與每小時');
  assert(out.includes('19.1'), '場數／小時是宿主給的數字');
  assert(out.includes('12 分 34 秒'), '練級時間照宿主秒數格式化');
  assert(/data-testid="leveling-gold">無法取得（宿主尚未驗證這個欄位）/.test(out), '宿主回 unavailable 顯示「無法取得」，不自算');
  assert(/data-testid="leveling-deaths">2</.test(out), '倒下次數＝宿主停手次數裡的倒下代碼加總');
  assert(out.includes('回診治療逾時（hospital_heal_timeout）'), '回診失敗原因附中文');
  assert(/data-testid="leveling-rescues">無法取得/.test(out), '宿主沒回救援累計就顯示無法取得');
  assert(!/<button|<input|<select/.test(out), '沒有任何控制元件');
}

suite('F37: 停手原因對照中文');
{
  const out = html({ ...base, leveling: leveling() });
  assert(out.includes('角色倒地（defeated） ×2') && out.includes('巡走偏離練功區（patrol_drifted） ×1'), '已知代碼有中文');
  assert(out.includes('其他停手原因（brand_new_code） ×3'), '未知代碼原樣附上，不亂猜');
  assert(describeLevelingStop(null) === '未知', '沒有代碼顯示未知');
  assert(Object.values(LEVELING_STOP_LABELS).every(t => t.length > 0), '對照表沒有空字串');
}

suite('F37: 欄位狀態');
{
  const partial = describeLevelingField(parseLevelingField(field({ state: 'partial', unknownBattles: 2, perHour: null, perHourAtLeast: 300 })));
  assert(partial === '至少已核對 4 場共 120，2 場沒有可信差值，每小時至少 300', 'partial 顯示下限，不推算');
  assert(describeLevelingField(parseLevelingField(field({ perHour: null }))).includes('時間太短'), '宿主沒給每小時就說時間太短');
  assert(describeLevelingField(parseLevelingField(undefined)) === '無法取得', '欄位缺少當作無法取得');
  assert(describeLevelingField(parseLevelingField({ state: 'bogus', sum: 5 })) === '無法取得', '不認得的狀態當作無法取得');
}

suite('F37: 沒有資料的情形');
{
  assert(html(null).includes('尚未連上'), '未連線');
  assert(html({ ...base }).includes('橋接尚未提供練級統計'), '舊橋接沒有 leveling 欄位');
  const idle = html({ ...base, leveling: null, hospitalTrip: { running: false, ok: null, stopReason: null } });
  assert(idle.includes('還沒有開始練級統計') && idle.includes('尚未回診'), '宿主 leveling 是 null：尚未開始');
  assert(html({ leveling: null }).includes('目前練功區') && html({ leveling: null }).includes('無法取得'), '讀不到地圖顯示無法取得');
  assert(!levelingDashboardModel({ leveling: null }).started, 'model.started=false');
}

suite('F37: 等級帶練功區表不自補數值');
{
  const out = html({ ...base, leveling: leveling() });
  assert(/data-testid="leveling-zones"/.test(out) && out.includes('不自己補數值') && !/<table|<tr/.test(out), '宿主沒提供就只說明，不畫數字表');
}

done();
