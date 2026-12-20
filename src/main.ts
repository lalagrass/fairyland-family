import '@radix-ui/themes/styles.css';
import './style.css';
import { FamilyController } from './controller';
import { BroadcastTransport } from './transport/broadcast';
import { WineTransport } from './transport/wine';
import type { Transport } from './transport/types';
import { DEFAULT_BRIDGE_URL, WineBridgeClient } from './wine/wineBridgeClient';
import { bridgeClientResource, installPageLifecycle } from './lifecycle';
import { mountUi } from './ui';
import type { ReplayFixture } from './transport/replay';

async function createTransport(): Promise<{ transport: Transport; mode: string }> {
  const q = new URLSearchParams(location.search);
  if (q.get('replay') === '1') {
    // 假 fairyland：不需要遊戲分頁，按錄好的事件序列重播（?speed=2 加速、?loop=1 循環）。
    const [{ ReplayTransport }, fixture] = await Promise.all([
      import('./transport/replay'),
      import('../fixtures/replay_village.json'),
    ]);
    const speed = Number(q.get('speed') || '1');
    return { transport: new ReplayTransport(fixture.default as unknown as ReplayFixture, { speed, loop: q.get('loop') === '1' }), mode: `回放模式 ×${speed}` };
  }
  if (q.get('host') === 'wine' || q.get('transport') === 'wine') {
    const baseUrl = q.get('bridge') || DEFAULT_BRIDGE_URL;
    return { transport: new WineTransport({ baseUrl }), mode: '連線官方客戶端' };
  }
  return { transport: new BroadcastTransport(), mode: '連線 fairyland 分頁' };
}

const { transport, mode } = await createTransport();
const root = document.getElementById('app')!;
const wineClient = new WineBridgeClient();
const storage = (() => { try { return window.localStorage; } catch { return null; } })();
const ui = mountUi(root, mode, action => controller.perform(action), text => controller.parseAndSend(text));
const controller = new FamilyController(transport, {
  storage,
  onChange: s => ui.render(s, controller.status(), {
    nav: controller.navStatus(),
    strategy: controller.strategy(),
    known: controller.directory.knownElsewhere(s.location?.mapId ?? null),
    queue: controller.queueStatus(),
    queues: controller.queueStatuses(),
    activeQuestId: controller.activeQuest(),
    pendingQuestAssign: controller.pendingQuestAssign(),
    pendingQuestAssigns: controller.pendingQuestAssigns(),
    questProblems: controller.questProblems(),
    chain: controller.chainStatus(),
    charStrategies: controller.charStrategies(),
    appearances: controller.charAppearances(),
    viewModes: controller.charViewModes(),
    welcomeRecap: controller.welcomeRecap(),
    coordinatorMode: controller.coordinatorMode(),
    dispatches: controller.dispatches(),
    dispatchRecaps: controller.dispatchRecaps(),
    lanes: controller.laneSummaries(),
    modules: controller.automation.list().map(m => ({ id: m.id, label: m.label })),
    characterStates: controller.characterStates(),
    setMultiViewWatch: (charIds, focusId) => controller.setMultiViewWatch(charIds, focusId),
    wineClient,
  }),
});
controller.start();
// F40：離開頁面停計時器與連線；從往返快取回來只重連、重新核對，不重送操作（見 lifecycle.ts）。
installPageLifecycle({ target: window, controller, resources: [bridgeClientResource(wineClient)] });
(window as unknown as { __family: unknown }).__family = { controller };
