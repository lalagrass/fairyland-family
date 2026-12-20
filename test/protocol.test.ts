import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PROTOCOL_VERSION, isCommandMessage, isEventMessage, isHeartbeatMessage, isCommandResultMessage, isHostCapabilities, isSnapshotMessage, isStaticDataMessage, isPluginMessage } from '../src/protocol/index';
import ex from '../fixtures/protocol_examples.json';
import { assert, done, suite } from './helpers';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

suite('public synthetic examples pass the vendored guards');
assert(PROTOCOL_VERSION === 11, 'protocol version 11');
assert(isHostCapabilities(ex.staticData.staticData.capabilities), 'capabilities');
assert(isHeartbeatMessage(ex.heartbeat), 'heartbeat');
assert(isSnapshotMessage(ex.snapshot), 'snapshot');
assert(isStaticDataMessage(ex.staticData), 'staticData');
assert(ex.events.every(isEventMessage), 'events');
assert(ex.commands.every(isCommandMessage), 'commands');
assert(ex.commandResults.every(isCommandResultMessage), 'command results');
assert(!isPluginMessage({ kind: 'event', v: PROTOCOL_VERSION }), 'garbage rejected');

suite('replay fixture only contains valid messages');
const fx = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/replay_village.json'), 'utf8'));
assert(fx.format === 'fairyland-replay/1' && fx.protocolVersion === PROTOCOL_VERSION && fx.steps.length > 5, 'fixture shape');
assert(fx.steps.every((s: any) => isPluginMessage(s.message)), 'every replay step passes the guards');
assert(fx.steps.every((s: any, i: number, a: any[]) => i === 0 || a[i - 1].at <= s.at), 'steps are time ordered');
assert(fx.steps.every((s: any) => s.message.characterId === fx.characterId), 'single characterId');

suite('public fixtures stay local even when the host contains examples');
{
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'family-example-'));
  try {
    const src = path.join(dir, 'host/packages/shared/src/protocol');
    const dest = path.join(dir, 'src/protocol');
    const env = { ...process.env, FL_FAIRYLAND_DIR: path.join(dir, 'host') };
    for (const folder of [src, dest, path.join(dir, 'fixtures'), path.join(dir, 'scripts')]) fs.mkdirSync(folder, { recursive: true });
    for (const file of ['sync-protocol.mjs', 'make-replay-fixture.ts']) {
      fs.copyFileSync(path.join(root, 'scripts', file), path.join(dir, 'scripts', file));
    }
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
    fs.cpSync(path.join(root, 'src/protocol'), src, { recursive: true });
    for (const folder of [src, dest]) fs.writeFileSync(path.join(folder, 'examples.json'), '{"foreign":true}');
    const sync = spawnSync(process.execPath, [path.join(dir, 'scripts/sync-protocol.mjs')], { env });
    assert(sync.status === 0 && !fs.existsSync(path.join(dest, 'examples.json')), 'sync drops legacy samples and does not copy host JSON');
    const generate = (...args: string[]) => spawnSync(process.execPath,
      ['--import', 'tsx', path.join(dir, 'scripts/make-replay-fixture.ts'), ...args], { cwd: root, env });
    assert(generate().status === 0 && generate('--check').status === 0, 'regenerates offline from TypeScript only');
    for (const file of ['protocol_examples.json', 'replay_village.json']) {
      const target = path.join(dir, 'fixtures', file);
      const clean = fs.readFileSync(target, 'utf8');
      fs.writeFileSync(target, JSON.stringify({ ...JSON.parse(clean), foreign: true }));
      assert(generate('--check').status === 1, file + ' rejects unexpected structured data');
      fs.writeFileSync(target, clean);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

suite('protocol copy headers');
for (const f of ['types.ts', 'guards.ts', 'terrain.ts', 'idempotency.ts', 'index.ts']) {
  const head = fs.readFileSync(path.join(root, 'src/protocol', f), 'utf8').split('\n').slice(0, 2);
  assert(head.every(l => l.startsWith('// [sync-protocol]')) && /@ [0-9a-f]{7,}/.test(head[1]), `${f} records source path and commit`);
}

suite('check-protocol (skips without sibling fairyland, fails when out of sync)');
const run = (env: Record<string, string>) => spawnSync('node', ['scripts/sync-protocol.mjs', '--check'], { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' });
assert(run({ FL_FAIRYLAND_DIR: '/nonexistent-fairyland' }).status === 0, 'no sibling repo -> skipped, exit 0');
const sib = path.resolve(root, '..', 'fairyland');
if (fs.existsSync(path.join(sib, 'packages/shared/src/protocol'))) {
  assert(run({}).status === 0, 'in sync with the sibling fairyland');
  const tmp = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'fl-proto-'));
  fs.mkdirSync(path.join(tmp, 'packages/shared/src'), { recursive: true });
  fs.cpSync(path.join(sib, 'packages/shared/src/protocol'), path.join(tmp, 'packages/shared/src/protocol'), { recursive: true });
  fs.appendFileSync(path.join(tmp, 'packages/shared/src/protocol/types.ts'), '\nexport const DRIFT = 1;\n');
  const r = run({ FL_FAIRYLAND_DIR: tmp });
  assert(r.status === 1 && /types\.ts/.test(r.stderr), 'a drifted source makes check-protocol fail');
  fs.rmSync(tmp, { recursive: true, force: true });
} else {
  console.log('  (沒有並排的 fairyland，略過同步檢查的正向案例)');
}
done();
