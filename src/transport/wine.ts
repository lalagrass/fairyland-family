import { HEARTBEAT_TIMEOUT_MS, PROTOCOL_VERSION, isPluginMessage, type HostCapabilities, type CommandMessage } from '../protocol/index';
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
  now?: () => number;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (id: unknown) => void;
}

/** 檢查本機 loopback 並轉成 `/plugin` WebSocket URL；非本機一律回 null。 */
export function pluginWebSocketUrl(baseHttpUrl: string): string | null {
  const norm = normalizeLoopbackBridgeUrl(baseHttpUrl);
  if (!norm) return null;
  return norm.replace(/^http/, 'ws') + '/plugin';
}

const MAX_READ_BUFFER = 32;
const isRead = (m: CommandMessage) =>
  m.command.type === 'REQUEST_SNAPSHOT' || m.command.type === 'REQUEST_STATIC_DATA';

/** UA1（fairyland#319）：經由本機 loopback `WS /plugin` 接收標準協定訊息與下發指令。 */
export class WineTransport implements Transport {
  readonly name = '官方客戶端通道';
  readonly wsUrl: string;

  private ws: BridgeWebSocketLike | null = null;
  private onMessage: ((raw: unknown) => void) | null = null;
  private reconnectTimer: unknown = null;
  private stopped = true;
  private reads: CommandMessage[] = [];
  private onDisconnect?: () => void;
  private session: { id: string; characterId: string; lastBeat: number; caps?: HostCapabilities; snapshot?: boolean } | null = null;
  private readonly now: () => number;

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
    this.now = opts.now ?? Date.now;
    this.wsCtor = opts.webSocketCtor;
    this.reconnectMs = opts.reconnectMs ?? 1500;
    this.setTimer = opts.setTimeoutFn ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimer = opts.clearTimeoutFn ?? (id => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>));
  }

  start(onMessage: (raw: unknown) => void, onDisconnect?: () => void): void {
    if (!this.stopped) this.stop();
    this.onMessage = onMessage;
    this.onDisconnect = onDisconnect;
    this.stopped = false;
    this.connect();
  }

  private expired(): boolean {
    return !!this.session && this.now() - this.session.lastBeat > HEARTBEAT_TIMEOUT_MS;
  }

  expireIfStale(): void {
    if (this.ws && this.expired()) this.disconnect(this.ws);
  }

  ready(): boolean {
    return this.ws?.readyState === 1 && !!this.session?.caps && !!this.session.snapshot && !this.expired();
  }

  canSend(msg: CommandMessage): boolean {
    if (this.stopped || msg.v !== PROTOCOL_VERSION || this.expired()) return false;
    if (this.session && this.session.characterId !== msg.characterId) return false;
    return isRead(msg) || (this.ready() && !!this.session?.caps?.supportedCommands.includes(msg.command.type));
  }

  send(msg: CommandMessage): void {
    if (!this.canSend(msg)) return;
    if (this.ws?.readyState === 1) {
      this.ws.send?.(JSON.stringify(msg));
    } else if (isRead(msg)) {
      if (this.reads.length >= MAX_READ_BUFFER) this.reads.shift();
      this.reads.push(structuredClone(msg));
    }
  }

  private invalidate(): void {
    this.session = null;
    this.reads.length = 0;
    this.onDisconnect?.();
  }

  private disconnect(sock: BridgeWebSocketLike): void {
    if (this.ws !== sock) return;
    // Detach first. An error or timeout may be followed by another close event.
    this.ws = null;
    this.invalidate();
    if (sock.readyState < 2) sock.close();
    if (!this.stopped && this.reconnectMs > 0 && this.reconnectTimer === null) {
      this.reconnectTimer = this.setTimer(() => {
        this.reconnectTimer = null;
        this.connect();
      }, this.reconnectMs);
    }
  }

  private receive(raw: unknown): void {
    if (!isPluginMessage(raw) || raw.v !== PROTOCOL_VERSION) {
      if (raw && typeof raw === 'object' && 'v' in raw && raw.v !== PROTOCOL_VERSION) {
        if (this.session) this.invalidate();
        this.onMessage?.(raw); // controller reports version mismatch
      }
      return;
    }
    if (raw.kind === 'heartbeat') {
      if (this.session && (raw.sessionId !== this.session.id || raw.characterId !== this.session.characterId)) {
        this.invalidate();
      }
      if (raw.phase !== 'PLAYING' || raw.clockOnly) {
        if (this.session) this.invalidate();
        return;
      }
      const lastBeat = this.now();
      if (this.session) this.session.lastBeat = lastBeat;
      else this.session = { id: raw.sessionId, characterId: raw.characterId, lastBeat };
    } else {
      if (!this.session || raw.characterId !== this.session.characterId) return;
      if (raw.kind === 'static-data') {
        if (raw.staticData.capabilities.hostKind !== 'wine') {
          this.invalidate();
          return;
        }
        this.session.caps = raw.staticData.capabilities;
      } else if (raw.kind === 'snapshot') {
        if (raw.snapshot.family && raw.snapshot.family.activeCharacterId !== raw.characterId) {
          this.invalidate();
          return;
        }
        this.session.snapshot = true;
      } else if (raw.kind === 'event' && raw.event.type === 'GAME_STOPPED') {
        this.invalidate();
        return;
      } else if (!this.ready()) return;
    }
    this.onMessage?.(raw);
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer !== null) {
      this.clearTimer(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.invalidate();
    this.onDisconnect = undefined;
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
      for (const request of this.reads.splice(0)) this.send(request);
    };

    sock.onmessage = ev => {
      if (this.stopped || this.ws !== sock || sock.readyState !== 1) return;
      // A background tab can deliver a late heartbeat before the next tick.
      if (this.expired()) return this.disconnect(sock);
      let raw = ev.data;
      if (typeof raw === 'string') {
        try { raw = JSON.parse(raw); } catch { return; }
      }
      this.receive(raw);
    };

    sock.onerror = () => this.disconnect(sock);
    sock.onclose = () => this.disconnect(sock);
  }
}
