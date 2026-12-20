/**
 * F40 (#147)：頁面生命週期。離開頁面（pagehide）時停掉計時器、關掉所有連線；從瀏覽器上一頁的往返快取回來
 * （pageshow.persisted）時各重開一次。重複觸發（反覆往返、沒有先 pagehide 的 pageshow）都不會多出計時器或訂閱。
 * 恢復只重連與重新核對，不重送任何指令、不恢復已停的工作。
 */

export interface PageEventLike { persisted?: boolean }

export interface LifecycleTarget {
  addEventListener(type: 'pagehide' | 'pageshow', fn: (ev: PageEventLike) => void): void;
  removeEventListener(type: 'pagehide' | 'pageshow', fn: (ev: PageEventLike) => void): void;
}

/** 一個需要在離開時關閉、回來時重開的資源。兩個方法都必須可重複呼叫。 */
export interface LifecycleResource {
  suspend(): void;
  resume(): void;
}

export interface TickScheduler {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

const realScheduler: TickScheduler = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: h => clearInterval(h as ReturnType<typeof setInterval>),
};

export interface PageLifecycleOptions {
  target: LifecycleTarget;
  /** 控制器：`tick` 由這裡的計時器驅動。 */
  controller: LifecycleResource & { tick(): void };
  /** 其他連線（例如橋接面板的 WebSocket）。依序 suspend、依反序 resume。 */
  resources?: LifecycleResource[];
  tickMs?: number;
  scheduler?: TickScheduler;
}

export interface PageLifecycle {
  /** 目前是否有計時器在跑（測試與診斷用）。 */
  tickRunning(): boolean;
  dispose(): void;
}

export function installPageLifecycle(opts: PageLifecycleOptions): PageLifecycle {
  const sch = opts.scheduler ?? realScheduler;
  const tickMs = opts.tickMs ?? 500;
  const resources = opts.resources ?? [];
  let timer: unknown = null;
  let running = false;

  const startTick = () => {
    if (timer !== null) return;
    timer = sch.setInterval(() => opts.controller.tick(), tickMs);
  };
  const stopTick = () => {
    if (timer === null) return;
    sch.clearInterval(timer);
    timer = null;
  };

  const onHide = () => {
    stopTick();
    opts.controller.suspend();
    for (const r of resources) r.suspend();
    running = false;
  };
  const onShow = (ev: PageEventLike) => {
    // 一般載入的 pageshow（persisted=false）不處理；只有從往返快取回來才重開。
    if (!ev.persisted || running) return;
    running = true;
    for (const r of [...resources].reverse()) r.resume();
    opts.controller.resume();
    startTick();
  };

  running = true;
  startTick();
  opts.target.addEventListener('pagehide', onHide);
  opts.target.addEventListener('pageshow', onShow);
  return {
    tickRunning: () => timer !== null,
    dispose() {
      opts.target.removeEventListener('pagehide', onHide);
      opts.target.removeEventListener('pageshow', onShow);
      stopTick();
    },
  };
}

/** 橋接面板的 HTTP／WebSocket 客戶端：離開時中斷；回來時只有「離開前是連著的」才重連（只讀 `/status`，不送變更操作）。 */
export function bridgeClientResource(client: {
  getSnapshot(): { connState: string };
  disconnect(reason?: string): void;
  connect(): Promise<boolean>;
}): LifecycleResource {
  let wasConnected = false;
  return {
    suspend() {
      const st = client.getSnapshot().connState;
      if (st === 'CONNECTED' || st === 'CONNECTING') wasConnected = true;
      client.disconnect();
    },
    resume() {
      if (!wasConnected) return;
      wasConnected = false;
      void client.connect().catch(() => undefined);
    },
  };
}
