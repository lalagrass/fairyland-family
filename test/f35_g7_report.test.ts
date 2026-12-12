import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { buildReportBody, sendG7Report, MAX_BODY_BYTES } from '../scripts/g7_report_client.mjs';
import { assert, done, suite } from './helpers';

// #374：g7 回報用戶端對假橋接（本機 http 伺服器，全是假資料）。

const RUN = '0123456789abcdef';
const report = (over: Record<string, unknown> = {}) => ({
  schema: 'family-g7-walk', version: 1, overall: 'partial',
  steps: [
    { id: 'connect', state: 'passed', code: 'ok' },
    { id: 'gather', state: 'passed', code: 'ok' },
    { id: 'resupply', state: 'skipped', code: 'tool_already_held' },
    { id: 'stop', state: 'passed', code: 'ok' },
  ],
  ...over,
});

interface Fake { url: URL; posts: { body: string; type: string | undefined }[]; gets: number; close(): Promise<void> }
async function fakeBridge(opts: { runId?: string | null; postStatus?: number; postError?: string; autopilotStatus?: number }): Promise<Fake> {
  const posts: Fake['posts'] = [];
  const f = { posts, gets: 0 } as Fake;
  const server = http.createServer((req, res) => {
    const send = (code: number, obj: unknown) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.method === 'GET' && req.url === '/autopilot') {
      f.gets++;
      return send(opts.autopilotStatus ?? 200, { mode: 'on', runId: opts.runId === undefined ? RUN : opts.runId });
    }
    if (req.method === 'POST' && req.url === '/g7/report') {
      let b = '';
      req.on('data', c => { b += c; });
      req.on('end', () => {
        posts.push({ body: b, type: req.headers['content-type'] });
        if ((opts.postStatus ?? 200) === 200) return send(200, { ok: true });
        send(opts.postStatus!, { ok: false, error: opts.postError ?? 'bad_shape' });
      });
      return;
    }
    send(404, {});
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  f.url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  f.close = () => new Promise(r => server.close(() => r()));
  return f;
}

suite('buildReportBody：本文形狀與大小');
{
  const body = buildReportBody(report(), RUN)!;
  const o = JSON.parse(body);
  assert(Object.keys(o).sort().join() === 'overall,runId,schema,steps,version', '只有五個欄位');
  assert(o.runId === RUN && o.overall === 'partial', 'runId 與 overall');
  assert(o.steps.length === 4 && o.steps.every((s: object) => Object.keys(s).sort().join() === 'code,id,state'), '四步、每步只有 id/state/code');
  assert(Buffer.byteLength(body) <= MAX_BODY_BYTES, '不超過 2048 位元組');
  assert(buildReportBody(report({ overall: 'passed' }), RUN) !== null && JSON.parse(buildReportBody(report({ overall: 'passed' }), RUN)!).overall === 'partial', 'overall 依步驟重算，不信任傳入值');
  assert(buildReportBody(report(), 'BAD') === null && buildReportBody(report(), 'ABCDEF0123456789') === null, 'runId 格式錯不送');
  const bad = report(); (bad.steps as { code: string }[])[1].code = '座標 12,34';
  assert(buildReportBody(bad, RUN) === null, '固定清單外的代碼不送');
  const short = report({ steps: report().steps.slice(0, 3) });
  assert(buildReportBody(short, RUN) === null, '步驟不是四筆不送');
  const swapped = report({ steps: [...report().steps].reverse() });
  assert(buildReportBody(swapped, RUN) === null, '步驟順序錯不送');
  const q = report(); (q.steps as { state: string; code: string }[])[1] = { id: 'gather', state: 'failed', code: 'queue_stopped_no tool/x' } as never;
  const qb = JSON.parse(buildReportBody(q, RUN)!);
  assert(qb.steps[1].code === 'queue_stopped_NO_TOOL_X' && qb.overall === 'failed', '宿主停止原因清成大寫底線');
  const long = report(); (long.steps as { state: string; code: string }[])[2] = { id: 'resupply', state: 'failed', code: `no_buy_sent_${'a'.repeat(80)}` } as never;
  assert(JSON.parse(buildReportBody(long, RUN)!).steps[2].code.length === 'no_buy_sent_'.length + 32, '停止原因最多 32 字');
  const err = report({ steps: [{ id: 'connect', state: 'failed', code: 'script_error' }] });
  assert(buildReportBody(err, RUN) === null, 'script_error 這種不在清單的結果不送');
}

async function main() {
  suite('sendG7Report：假橋接');
  {
    const b = await fakeBridge({});
    const r = await sendG7Report(b.url, report());
    assert(r.sent && b.gets === 1 && b.posts.length === 1, '先 GET /autopilot 再 POST 一次');
    assert(b.posts[0].type === 'application/json' && JSON.parse(b.posts[0].body).runId === RUN, 'JSON 本文帶 runId');
    assert(Buffer.byteLength(b.posts[0].body) <= MAX_BODY_BYTES, '實際送出的本文在大小上限內');
    await b.close();
  }
  for (const err of ['stale_run', 'no_autopilot']) {
    const b = await fakeBridge({ postStatus: 409, postError: err });
    const r = await sendG7Report(b.url, report());
    assert(!r.sent && r.line.includes('409') && r.line.includes(err) && b.posts.length === 1, `409 ${err}：印一行、不重試`);
    await b.close();
  }
  {
    const b = await fakeBridge({ postStatus: 400, postError: 'bad_code' });
    const r = await sendG7Report(b.url, report());
    assert(!r.sent && r.line.includes('400') && b.posts.length === 1, '400：不重試');
    await b.close();
  }
  {
    const b = await fakeBridge({ runId: null });
    const r = await sendG7Report(b.url, report());
    assert(!r.sent && b.posts.length === 0, 'runId 是 null：不 POST');
    await b.close();
  }
  {
    const b = await fakeBridge({ autopilotStatus: 500 });
    const r = await sendG7Report(b.url, report());
    assert(!r.sent && b.posts.length === 0, '/autopilot 錯誤：不 POST');
    await b.close();
  }
  {
    const b = await fakeBridge({});
    const bad = report(); (bad.steps as { code: string }[])[0].code = 'zzz';
    const r = await sendG7Report(b.url, bad);
    assert(!r.sent && b.posts.length === 0, '本文不合格式：不 POST');
    await b.close();
  }
  {
    const b = await fakeBridge({});
    await b.close();
    const r = await sendG7Report(b.url, report());
    assert(!r.sent, '橋接已關：不丟例外');
  }
  {
    let called = 0;
    const r = await sendG7Report(new URL('http://example.com:4391'), report(), (async () => { called++; return new Response('{}'); }) as typeof fetch);
    assert(!r.sent && called === 0, '非 loopback：完全不發請求');
  }
  done();
}
void main();
