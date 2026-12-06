import React, { useEffect, useRef, useState } from 'react';
import { frameErrorHint, type WineBridgeClient, type WineBridgeSnapshot } from '../wine/wineBridgeClient';
import { MARK_LABELS, describeTextStatus, dragToStageRect, type Point, type StageRect } from '../wine/questRecord';

/** 預覽圖寬度：用遊戲邏輯寬度，框選比較準。 */
const PICK_FRAME_WIDTH = 800;

/** 官方任務錄製（fairyland#305）：只觀察，開始／停止、記一筆、框一次對話框範圍。 */
export function WineQuestRecorder({ client, snap, connected }: {
  client: WineBridgeClient;
  snap: WineBridgeSnapshot;
  connected: boolean;
}) {
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [kind, setKind] = useState('dialog');
  const [picture, setPicture] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ a: Point; b: Point; active: boolean } | null>(null);
  const [picked, setPicked] = useState<StageRect | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const qr = connected ? snap.status?.questRecord ?? null : null;

  useEffect(() => () => { if (picture) URL.revokeObjectURL(picture); }, [picture]);

  const run = async (fn: () => Promise<unknown>, fail: string) => {
    setMsg(null);
    setPending(true);
    try {
      await fn();
    } catch (err) {
      setMsg(`${fail}：${frameErrorHint(err) ?? (err instanceof Error ? err.message : String(err))}`);
    } finally {
      setPending(false);
    }
  };
  const closePicker = () => { setPicture(null); setDrag(null); setPicked(null); };
  const openPicker = () => run(async () => {
    const { image } = await client.fetchFrame(false, AbortSignal.timeout(10_000), PICK_FRAME_WIDTH);
    setDrag(null);
    setPicked(null);
    setPicture(URL.createObjectURL(image));
  }, '抓不到遊戲畫面');

  const pointOf = (e: React.PointerEvent): Point => {
    const box = imgRef.current!.getBoundingClientRect();
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };
  const finishDrag = (e: React.PointerEvent) => {
    const img = imgRef.current;
    if (!img || !drag?.active) return;
    const b = pointOf(e);
    const box = img.getBoundingClientRect();
    const result = dragToStageRect(drag.a, b, box, { width: img.naturalWidth, height: img.naturalHeight });
    setDrag({ a: drag.a, b, active: false });
    setPicked('rect' in result ? result.rect : null);
    setMsg('problem' in result ? result.problem : null);
  };

  let body: React.ReactNode;
  if (!connected) {
    body = <div className="muted" data-testid="quest-rec-offline">尚未連上本機橋接。</div>;
  } else if (!qr) {
    body = <div className="muted" data-testid="quest-rec-unsupported">任務錄製：橋接尚未支援（請更新 fairyland）。</div>;
  } else {
    const running = qr.running === true;
    const rect = qr.dialogRect ?? null;
    const box = imgRef.current?.getBoundingClientRect();
    const pct = (v: number, total: number) => `${Math.max(0, Math.min(100, (v / total) * 100))}%`;
    body = (
      <>
        <div data-testid="quest-rec-rect">
          {rect ? `對話框範圍：已設定（x ${rect[0]}、y ${rect[1]}、寬 ${rect[2]}、高 ${rect[3]}）` : '對話框範圍：尚未設定（錄製時完全不截圖，只記座標與數值差）'}
        </div>
        <div className="quest-rec-actions">
          <button type="button" className="item" data-testid="quest-rec-pick" disabled={pending} onClick={() => void openPicker()}>
            {picture ? '重抓畫面' : rect ? '重新框選' : '框選對話框範圍'}
          </button>
          {rect ? (
            <button type="button" className="item" data-testid="quest-rec-clear" disabled={pending}
              onClick={() => void run(() => client.questRecordRect(null), '清除失敗')}>清除範圍</button>
          ) : null}
          {picture ? <button type="button" className="item" data-testid="quest-rec-cancel" onClick={() => { closePicker(); setMsg(null); }}>取消框選</button> : null}
        </div>
        {picture ? (
          <div data-testid="quest-rec-picker">
            <div className="muted">請先讓遊戲裡的對話框開著，再抓畫面；在圖上按住拖出只包住對話框的矩形（不要框到聊天視窗）。這張預覽只顯示在本頁，不會儲存。</div>
            <div className="quest-rec-stage"
              onPointerDown={e => {
                if (!imgRef.current) return;
                e.preventDefault();
                e.currentTarget.setPointerCapture?.(e.pointerId);
                const p = pointOf(e);
                setPicked(null);
                setMsg(null);
                setDrag({ a: p, b: p, active: true });
              }}
              onPointerMove={e => { if (drag?.active) setDrag({ ...drag, b: pointOf(e) }); }}
              onPointerUp={finishDrag}
              onPointerCancel={() => setDrag(null)}
            >
              <img ref={imgRef} data-testid="quest-rec-image" src={picture} alt="目前遊戲畫面" draggable={false} />
              {drag && box ? (
                <div className="quest-rec-box" data-testid="quest-rec-box" style={{
                  left: pct(Math.min(drag.a.x, drag.b.x), box.width), top: pct(Math.min(drag.a.y, drag.b.y), box.height),
                  width: pct(Math.abs(drag.b.x - drag.a.x), box.width), height: pct(Math.abs(drag.b.y - drag.a.y), box.height),
                }} />
              ) : null}
            </div>
            {picked ? (
              <div className="quest-rec-actions">
                <span data-testid="quest-rec-picked">{`選到：x ${picked[0]}、y ${picked[1]}、寬 ${picked[2]}、高 ${picked[3]}`}</span>
                <button type="button" className="item" data-testid="quest-rec-save" disabled={pending}
                  onClick={() => void run(async () => { await client.questRecordRect(picked); closePicker(); }, '儲存失敗')}>儲存這個範圍</button>
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="quest-rec-actions">
          <button type="button" className="item" data-testid="quest-rec-start" disabled={pending || running}
            onClick={() => void run(() => client.questRecordStart(), '開始失敗')}>開始錄製</button>
          <button type="button" className="item" data-testid="quest-rec-stop" disabled={pending || !running}
            onClick={() => void run(() => client.questRecordStop(), '停止失敗')}>停止錄製</button>
          <select aria-label="記錄種類" data-testid="quest-rec-kind" value={kind} onChange={e => setKind(e.currentTarget.value)}>
            {(qr.markKinds ?? Object.keys(MARK_LABELS)).map(k => <option key={k} value={k}>{MARK_LABELS[k] ?? k}</option>)}
          </select>
          <button type="button" className="item" data-testid="quest-rec-mark" disabled={pending || !running}
            onClick={() => void run(() => client.questRecordMark(kind), '記錄失敗')}>記一筆</button>
        </div>
        <div data-testid="quest-rec-status">
          <div>{`狀態：${running ? '錄製中' : '未錄製'}`}
            {running ? `／${qr.trigger === 'dialogField' ? '自動偵測對話' : '只靠「記一筆」按鈕'}` : ''}</div>
          <div>{`第 ${qr.quest ?? 0} 件　對話 ${qr.dialogs ?? 0}　按鈕 ${qr.marks ?? 0}　步驟 ${qr.steps ?? 0}　紀錄 ${qr.records ?? 0}`}</div>
          <div className="muted">{`最近一次文字：${describeTextStatus(qr.lastTextStatus)}`}</div>
          {qr.captureDir ? <div className="muted">{`存放位置：${qr.captureDir}`}</div> : null}
          {qr.stopReason ? <div className="muted">{`停止原因：${qr.stopReason}`}</div> : null}
          {qr.error ? <div className="err">{`錯誤：${qr.error}`}</div> : null}
        </div>
      </>
    );
  }

  return (
    <div className="quest-rec" data-testid="quest-rec">
      <strong>官方任務錄製</strong>
      <div className="muted" data-testid="quest-rec-note">
        只觀察：不送任何按鍵或點擊。畫面只截取、儲存、辨識你框的對話框範圍，範圍外不會記錄；另記角色座標與經驗、金錢、等級差。上方練功的「停止」不會停掉錄製。
      </div>
      {body}
      {msg ? <div className="muted" data-testid="quest-rec-msg">{msg}</div> : null}
    </div>
  );
}
