import type { CommandMessage } from '../protocol/index';
import type { Transport } from './types';
import {
  DEFAULT_BRIDGE_URL,
  normalizeLoopbackBridgeUrl,
  type BridgeWebSocketLike,
} from '../wine/wineBridgeClient';

export interface WineTransportOptions {
  /** 本機橋接基底 URL，預設 `http://127.0.0.1:4182`；只接受 loopback。 */
  baseUrl?: string;
  /** 可注入 WebSocket 建構函式（單元測試用）。 */
  webSocketCtor?: new (url: string) => BridgeWebSocketLike;
  /** 斷線重連延遲（ms，預設 1500，0＝不重連）。 */
  reconnectMs?: number;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (id: unknown) => void;
}

/** 檢查本機 loopback 並轉成 `/plugin` WebSocket URL；非本機一律回 null。 */
export function pluginWebSocketUrl(baseHttpUrl: string): string | null {
  const norm = normalizeLoopbackBridgeUrl(baseHttpUrl);
  if (!norm) return null;
  return norm.replace(/^http/, 'ws') + '/plugin';
}

const MAX_SEND_BUFFER = 32;

/** UA1（fairyland#319）：經由本機 loopback `WS /plugin` 接收標準 v11 協定訊息與下發指令。 */
export class WineTransport implements Transport {
  readonly name = '官方客戶端通道';
  readonly wsUrl: string;

  private ws: BridgeWebSocketLike | null = null;
  private onMessage: ((raw: unknown) => void) | null = null;
  private reconnectTimer: unknown = null;
  private stopped = true;
  private buffer: string[] = [];

  private readonly wsCtor?: new (url: string) => BridgeWebSocketLike;
  private readonly reconnectMs: number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (id: unknown) => void;

  constructor(opts: WineTransportOptions = {}) {
    const raw = opts.baseUrl ?? DEFAULT_BRIDGE_URL;
    const url = pluginWebSocketUrl(raw);
    if (!url) {
      throw new Error(`非本機 loopback 位址已拒絕：${raw}`);
    }
    this.wsUrl = url;
    this.wsCtor = opts.webSocketCtor;
    this.reconnectMs = opts.reconnectMs ?? 1500;
    this.setTimer = opts.setTimeoutFn ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimer = opts.clearTimeoutFn ?? (id => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>));
  }

  start(onMessage: (raw: unknown) => void): void {
    this.onMessage = onMessage;
    this.stopped = false;
    this.connect();
  }

  send(msg: CommandMessage): void {
    const encoded = JSON.stringify(msg);
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send?.(encoded);
      return;
    }
    if (this.stopped) return;
    if (this.buffer.length >= MAX_SEND_BUFFER) this.buffer.shift();
    this.buffer.push(encoded);
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer !== null) {
      this.clearTimer(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.buffer.length = 0;
    this.onMessage = null;
    const cur = this.ws;
    this.ws = null;
    cur?.close();
  }

  private connect(): void {
    if (this.stopped) return;
    const Ctor = this.wsCtor ?? (globalThis.WebSocket as unknown as (new (url: string) => BridgeWebSocketLike) | undefined);
    if (!Ctor) return;
    const sock = new Ctor(this.wsUrl);
    this.ws = sock;

    sock.onopen = () => {
      if (this.stopped || this.ws !== sock) return;
      while (this.buffer.length > 0 && sock.readyState === 1) {
        const next = this.buffer.shift()!;
        sock.send?.(next);
      }
    };

    sock.onmessage = ev => {
      if (this.stopped || !this.onMessage) return;
      if (typeof ev.data !== 'string') {
        this.onMessage(ev.data);
        return;
      }
      try {
        this.onMessage(JSON.parse(ev.data));
      } catch {
        // 忽略無法解析的訊息，避免中斷連線
      }
    };

    sock.onerror = () => {
      // 交給 onclose 決定是否重連
    };

    sock.onclose = () => {
      if (this.ws === sock) this.ws = null;
      if (!this.stopped && this.reconnectMs > 0 && this.reconnectTimer === null) {
        this.reconnectTimer = this.setTimer(() => {
          this.reconnectTimer = null;
          this.connect();
        }, this.reconnectMs);
      }
    };
  }
}
