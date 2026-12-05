import { Window } from 'happy-dom';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import {
  DEFAULT_WINE_CONFIG,
  WINE_SETTINGS_STORAGE_KEY,
  WineBridgeClient,
  formatWineEventLine,
  formatWineStopReason,
  loadSavedWineBridgeSettings,
  saveWineBridgeSettings,
  type WineBgConfig,
} from '../src/wine/wineBridgeClient';
import { MAINTENANCE_DEFAULTS, maintenanceProblem, parseMaintenanceStatus } from '../src/wine/maintenanceSettings';
import { DEFAULT_GATHER_CONFIG, GatherLoopRunner, idleGatherState, stepGather, type GatherLoopConfig, type WorkObservation } from '../src/wine/gatherLoop';
import { sanitizeGatherConfig } from '../src/panels/WineGatherPanel';
import { WineTrainingPanel } from '../src/panels/WineTrainingPanel';
import { assert, done, suite } from './helpers';

import { WINE_QUICK_KEYS } from '../src/wine/quickKeys';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const win = new Window({ url: 'http://localhost:5173/family/' });
Object.assign(globalThis, {
  window: win, document: win.document, HTMLElement: win.HTMLElement,
  HTMLButtonElement: win.HTMLButtonElement, Node: win.Node, Event: win.Event, MouseEvent: win.MouseEvent,
});
class FakeSocket {
  readyState = 1;
  onopen = null;
  onmessage = null;
  onclose = null;
  onerror = null;
  send() {}
  close() { this.readyState = 3; }
}

const NEW_CONFIG: WineBgConfig = { ...DEFAULT_WINE_CONFIG, ...MAINTENANCE_DEFAULTS };
const OLD_CONFIG: WineBgConfig = { ...DEFAULT_WINE_CONFIG };

function statusOf(config: WineBgConfig, extra: Record<string, unknown> = {}) {
  return {
    ok: true, connected: true, running: false, phase: 'idle', scene: 'map', hpPct: 80, mpPct: 70,
    roundTrips: 0, encounters: 0, turns: 0, ticks: 0, actionsSent: 0, lastAction: null, stopReason: null,
    config, recentEvents: [], ...extra,
  };
}

async function connected(config: WineBgConfig, extra: Record<string, unknown> = {}) {
  const posts: Array<{ path: string; body: Record<string, unknown> }> = [];
  const client = new WineBridgeClient({
    webSocketCtor: FakeSocket as never,
    fetchFn: (async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') posts.push({ path: new URL(url).pathname, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify(statusOf(config, extra)), { headers: { 'content-type': 'application/json' } });
    }) as typeof fetch,
  });
  await client.connect();
  client.stopStatusPoll();
  return { client, posts };
}

const full: WineBgConfig = { ...NEW_CONFIG, encounterTrigger: 'summon_hotkey', summonKey: 'F9', maintGate: true, potionDryLimit: 2, turnPacingAt: 8 };

suite('F25 序列化與相容');
{
  const modern = await connected(NEW_CONFIG, { quickKeys: [...WINE_QUICK_KEYS] });
  await modern.client.updateConfig(full);
  await modern.client.start(full);
  assert(modern.posts.every(p => p.body.encounterTrigger === 'summon_hotkey' && p.body.summonKey === 'F9'
    && p.body.maintGate === true && p.body.potionDryLimit === 2 && p.body.turnPacingAt === 8), '新橋接收到全部欄位');

  const old = await connected(OLD_CONFIG);
  await old.client.start(full);
  assert(Object.keys(MAINTENANCE_DEFAULTS).every(k => !(k in old.posts[0].body)) && old.posts[0].body.hotkey === 'F7', '舊橋接不送新欄位');

  const pacingOnly = await connected({ ...OLD_CONFIG, turnPacingAt: 0 });
  await pacingOnly.client.updateConfig(full);
  assert(pacingOnly.posts[0].body.turnPacingAt === 8 && !('maintGate' in pacingOnly.posts[0].body), '回合節流與維護分開偵測');

  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
  const base = loadSavedWineBridgeSettings(storage).settings;
  saveWineBridgeSettings(storage, { ...base, config: full });
  const back = loadSavedWineBridgeSettings(storage).settings.config!;
  assert(back.summonKey === 'F9' && back.turnPacingAt === 8 && back.maintGate === true, '本機設定保留新欄位');
  saveWineBridgeSettings(storage, { ...base, config: DEFAULT_WINE_CONFIG });
  assert(!store.get(WINE_SETTINGS_STORAGE_KEY)!.includes('maintGate'), '沒設過的欄位不補預設，避免蓋掉橋接設定');
}

suite('F25 驗證與文字');
{
  assert(maintenanceProblem(NEW_CONFIG, NEW_CONFIG) === null, '預設值可套用');
  assert(maintenanceProblem({ ...NEW_CONFIG, encounterTrigger: 'summon_hotkey' }, NEW_CONFIG)!.includes('召怪熱鍵'), '召怪要有熱鍵');
  assert(maintenanceProblem({ ...NEW_CONFIG, foodIntervalMs: 60_000 }, NEW_CONFIG)!.includes('食物'), '食物間隔要有熱鍵');
  assert(maintenanceProblem({ ...NEW_CONFIG, summonCooldownMs: 10 }, NEW_CONFIG) !== null, '超出範圍');
  assert(maintenanceProblem({ ...NEW_CONFIG, summonCooldownMs: 10 }, OLD_CONFIG) === null, '舊橋接不檢查');
  assert(['potion_dry_hp', 'potion_dry_mp', 'maintenance_timeout'].every(r => /[一-龥]/.test(formatWineStopReason(r))), '停機原因有中文');
  assert(formatWineEventLine({ tsMs: 0, type: 'action', action: { kind: 'summon', hotkey: 'F9' } }).includes('召怪：熱鍵 F9'), '召怪事件');
  assert(formatWineEventLine({ tsMs: 0, type: 'potion_dry', stat: 'mp' }).includes('補魔藥耗盡'), '耗盡事件');
  const m = parseMaintenanceStatus({ gate: true, holding: true, step: 'mp', potionDry: { limit: 2, hpMisses: 0, mpMisses: 1, dry: null } });
  assert(m?.step === 'mp' && m.potionDry?.mpMisses === 1 && parseMaintenanceStatus(null) === null, '解析 maintenance');
}

suite('F25 藥水耗盡自動補給（F17）');
{
  const cfg: GatherLoopConfig = {
    ...DEFAULT_GATHER_CONFIG, activity: 'hunt', onPotionDry: 'resupply', maxMinutes: null,
    home: { mapId: 'test-town', x: 3, y: 4 }, resupply: { potionItemId: 9001, potionMin: 0, potionTarget: 10, sellItemIds: [] },
  };
  const hunting = { ...idleGatherState(0), phase: 'hunting' as const, commandIssued: true, sawWorking: true };
  const obs: WorkObservation = {
    nowMs: 1000, connected: true, scene: 'map', nav: null, gather: null,
    supply: { running: false, state: 'idle', completedCount: 0, potionCount: null, gold: null, bagUsed: null, bagCap: null, stopReason: null },
    here: { mapId: 'test-field', x: 1, y: 2 }, trainingRunning: false, trainingStopReason: 'potion_dry_hp',
  };
  const go = stepGather(hunting, obs, cfg);
  assert(go.state.phase === 'to_home' && go.state.origin?.mapId === 'test-field', '耗盡後回村');
  assert(stepGather(hunting, obs, { ...cfg, onPotionDry: 'stop' }).state.stopReason === 'potion_dry_hp', '選停機就停');
  assert(stepGather(hunting, { ...obs, supply: null }, cfg).state.phase === 'stopped', '沒有補給能力就停');
  assert(stepGather(hunting, { ...obs, trainingStopReason: 'potion_dry_mp' }, cfg).state.phase === 'stopped', '補魔耗盡停機');
  assert(stepGather({ ...hunting, dryResupplied: true }, obs, cfg).state.stopReason === 'potion_dry_hp', '每次循環最多一次');
  assert(sanitizeGatherConfig({ onPotionDry: 'resupply' }).onPotionDry === 'resupply' && sanitizeGatherConfig({}).onPotionDry === 'stop', '設定保存');
}

suite('F25 面板');
async function render(config: WineBgConfig, extra: Record<string, unknown> = {}) {
  const { client } = await connected(config, extra);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  const runner = new GatherLoopRunner({} as never);
  await act(async () => { root.render(<WineTrainingPanel client={client} active={false} gatherRunner={runner} />); });
  const q = (id: string) => host.querySelector(`[data-testid="${id}"]`) as HTMLInputElement | null;
  const unmount = async () => { await act(async () => root.unmount()); host.remove(); };
  return { q, unmount };
}
{
  const old = await render(OLD_CONFIG);
  assert(!old.q('wine-encounter') && !old.q('wine-turn-pacing') && !!old.q('wine-maint-unsupported') && !!old.q('wine-pacing-unsupported'), '舊橋接顯示尚未支援');
  assert(!old.q('wine-patrol-ax')!.disabled && !old.q('wine-maint-status'), '舊橋接巡走照舊');
  await old.unmount();

  const summon = await render({ ...NEW_CONFIG, encounterTrigger: 'summon_hotkey', summonKey: 'F9' }, {
    quickKeys: [...WINE_QUICK_KEYS],
    maintenance: { gate: false, holding: false, step: null, heldMs: 0, encounterTrigger: 'summon_hotkey', summons: 4, summonCooldownLeftMs: 1500, hotkeyDelivery: 'hold_wm', potionDry: { limit: 0, hpMisses: 0, mpMisses: 0, dry: null } },
    stopReason: 'potion_dry_hp',
  });
  assert(!!summon.q('wine-summon-key') && summon.q('wine-patrol-ax')!.disabled && summon.q('wine-preset-micro')!.disabled, '召怪模式停用自走參數');
  assert(summon.q('wine-maint-status')!.textContent!.includes('召怪 4 次'), '顯示維護狀態');
  assert(summon.q('wine-stop-reason')!.textContent!.includes('補血藥用完'), '顯示停機原因');
  assert((summon.q('wine-potion-dry-action')!.querySelector('option[value="resupply"]') as HTMLOptionElement).disabled, '沒有補給能力時不能選自動補給');
  assert(!!summon.q('wine-pet-unsupported'), '帶寵標示尚未支援');
  await summon.unmount();

  const bad = await render({ ...NEW_CONFIG, encounterTrigger: 'summon_hotkey' }, { supply: { running: false, state: 'idle' } });
  assert(!!bad.q('wine-config-problem') && bad.q('wine-start-btn')!.disabled && bad.q('wine-apply-config')!.disabled, '設定不完整時不能套用或開始');
  assert(!(bad.q('wine-potion-dry-action')!.querySelector('option[value="resupply"]') as HTMLOptionElement).disabled, '有補給能力可選');
  await bad.unmount();
}
done();
process.exit(0);
