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
  assert(/data-testid="leveling-rescues">無法取得/.test(out), '宿主沒回救援累計（舊橋接）就顯示無法取得');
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

const rescues = (over: Record<string, unknown> = {}) => ({ state: 'ok', trips: 5, ok: 3, failed: 2, lastStopReason: 'hospital_heal_timeout', stopReasons: { hospital_heal_timeout: 2 }, ...over });
const table = (over: Record<string, unknown> = {}) => ({
  state: 'ok', source: 'fake.json', seed: 1, rule: '虛構規則', levelRange: [1, 4],
  bands: [{ minLevel: 1, maxLevel: 2, mapId: 'm-a', areaIndex: 1, fallback: false }, { minLevel: 3, maxLevel: 4, mapId: 'm-b', areaIndex: 2, fallback: true }],
  zones: [{ mapId: 'm-a', areaIndex: 1, minMobLevel: 1, maxMobLevel: 2 }, { mapId: 'm-b', areaIndex: 2, minMobLevel: 3, maxMobLevel: 5 }], ...over,
});

suite('F37: 救援累計讀宿主 rescues');
{
  const out = html({ ...base, leveling: leveling({ rescues: rescues() }) });
  assert(/data-testid="leveling-rescues">5 趟（成功 3、失敗 2），最近一次失敗：回診治療逾時（hospital_heal_timeout）</.test(out), '救援累計照宿主的 trips／ok／failed／lastStopReason');
  const none = html({ ...base, leveling: leveling({ rescues: rescues({ trips: 0, ok: 0, failed: 0, lastStopReason: null, stopReasons: {} }) }) });
  assert(/data-testid="leveling-rescues">0 趟（成功 0、失敗 0）</.test(none), '0 趟照實顯示，不當作無法取得');
  const bad = html({ ...base, leveling: leveling({ rescues: { state: 'ok', trips: 'x' } }) });
  assert(/data-testid="leveling-rescues">無法取得/.test(bad), '形狀不對當作無法取得');
}

suite('F37: 等級帶練功區表讀宿主 zoneTable');
{
  const out = html({ ...base, leveling: leveling({ zoneTable: table() }) });
  assert(/data-testid="leveling-zones-table"/.test(out), 'state ok 畫出等級帶表');
  assert(out.includes('<td>1–2</td><td>m-a 區 1</td><td>1–2</td>'), '等級帶、區、怪物等級範圍照宿主');
  assert(out.includes('<td>3–4</td><td>m-b 區 2（宿主標為退路）</td><td>3–5</td>'), 'fallback 照宿主標示');
  assert(out.includes('虛構規則') && !out.includes('不自己補數值'), '附宿主的規則說明');
  const miss = html({ ...base, leveling: leveling({ zoneTable: { state: 'unavailable', reason: 'missing' } }) });
  assert(miss.includes('無法取得：宿主端沒有練功區表檔案（missing）') && !/<table/.test(miss), 'unavailable 顯示宿主的原因，不畫表');
  const odd = html({ ...base, leveling: leveling({ zoneTable: { state: 'unavailable', reason: 'new_code' } }) });
  assert(odd.includes('無法取得：new_code'), '不認得的原因原樣顯示');
  const old = html({ ...base, leveling: leveling() });
  assert(old.includes('無法取得：宿主沒有回報練功區表') && !/<table/.test(old), '舊橋接沒有 zoneTable 欄位');
  const noZone = html({ ...base, leveling: leveling({ zoneTable: table({ zones: [] }) }) });
  assert(noZone.includes('<td>1–2</td><td>m-a 區 1</td><td>無法取得</td>'), '對不到區就無法取得，不自算');
}

done();
