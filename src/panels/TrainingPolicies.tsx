import type { SnapshotItem, StaticSkillSummary } from '../protocol';
import { isAllySkill, skillKey } from '../battler';
import { DEFAULT_BATTLE_POLICY, type BattlePolicy, type MonsterRule, type MonsterRuleAction } from '../automation/battlePolicy';
import { DEFAULT_INVENTORY_POLICY, DEFAULT_SKILL_POLICY, type InventoryPolicy, type SkillPolicy } from '../automation/strategyStore';

export const MONSTER_ACTION_LABELS: Record<MonsterRuleAction, string> = { DEFEND: '防禦', FLEE: '逃跑', STOP: '停機並通知' };

function Threshold({ testId, value, change }: { testId: string; value: number; change: (v: number) => void }) {
  return <input type="number" min={0} max={100} value={value} data-testid={testId}
    onChange={e => change(Math.max(0, Math.min(100, Math.round(Number(e.currentTarget.value) || 0))))} />;
}

export function InventoryRules({ items, policy = DEFAULT_INVENTORY_POLICY, save }: {
  items: SnapshotItem[]; policy?: InventoryPolicy; save: (v: InventoryPolicy) => void;
}) {
  const ids = [...new Set([...items.map(it => it.itemId), ...policy.keep, ...policy.deposit,
    ...[policy.hpItem, policy.staminaItem].filter((id): id is number => id != null)])];
  const name = (id: number) => items.find(it => it.itemId === id)?.name ?? `#${id}`;
  const toggle = (key: 'keep' | 'deposit', id: number, checked: boolean) => {
    const other = key === 'keep' ? 'deposit' : 'keep';
    save({ ...policy, [key]: checked ? [...policy[key], id] : policy[key].filter(x => x !== id),
      [other]: checked ? policy[other].filter(x => x !== id) : policy[other] });
  };
  return <section data-testid="f10-inventory-rules">
    <h2>背包補給與存倉</h2>
    <p className="muted">依角色設定。低於門檻時使用指定道具，0% 關閉。補給用道具保留在背包。</p>
    <div className="f10-controls">
      {(['hp', 'stamina'] as const).map(stat => {
        const label = stat === 'hp' ? '生命' : '體力（飽食度）';
        const item = stat === 'hp' ? 'hpItem' : 'staminaItem';
        const threshold = stat === 'hp' ? 'hpThreshold' : 'staminaThreshold';
        return <div className="f10-rule" key={stat}>
          <label>{label}恢復道具<select data-testid={`f10-${stat}-item`} value={policy[item] ?? ''}
            onChange={e => save({ ...policy, [item]: e.target.value === '' ? null : Number(e.target.value) })}>
            <option value="">未指定</option>{ids.map(id => <option key={id} value={id}>{name(id)}</option>)}
          </select></label>
          <label>{label}低於 (%)<Threshold testId={`f10-${stat}-threshold`} value={policy[threshold]}
            change={v => save({ ...policy, [threshold]: v })} /></label>
        </div>;
      })}
    </div>
    {ids.map(id => <div key={id} className="f10-policy-row">
      <span>{name(id)}</span>
      {(['keep', 'deposit'] as const).map(key => <label key={key}>
        <input type="checkbox" data-testid={`f10-${key}-${id}`} checked={policy[key].includes(id)}
          disabled={key === 'deposit' && (policy.hpItem === id || policy.staminaItem === id)}
          onChange={e => toggle(key, id, e.currentTarget.checked)} />{key === 'keep' ? '留在背包' : '自動存倉'}
      </label>)}
    </div>)}
  </section>;
}

export function SkillPriorities({ skills, policy = DEFAULT_SKILL_POLICY, save }: {
  skills: StaticSkillSummary[]; policy?: SkillPolicy; save: (v: SkillPolicy) => void;
}) {
  return <section data-testid="f10-skill-policy"><h2>自動戰鬥優先序</h2>
    <p className="muted">攻擊策略下，低血時優先使用指定的輔助技能，再用主攻技能。等級或 MP 不足時改用可用動作。</p>
    <div className="f10-controls">
      {(['attack', 'heal'] as const).map(role => <label key={role}>{role === 'attack' ? '主攻' : '低血量優先使用的輔助'}技能
        <select data-testid={`f10-${role}-skill`} value={policy[role] ?? ''}
          onChange={e => save({ ...policy, [role]: e.target.value || null })}>
          <option value="">{role === 'attack' ? '普通攻擊' : '關閉'}</option>
          {skills.filter(s => isAllySkill(s) === (role === 'heal')).map(s =>
            <option key={skillKey(s)} value={skillKey(s)}>{s.name} · MP {s.mpCost}</option>)}
        </select>
      </label>)}
      <label>輔助技能生命門檻 (%)<Threshold testId="f10-heal-threshold" value={policy.healThreshold}
        change={v => save({ ...policy, healThreshold: v })} /></label>
    </div>
  </section>;
}

function NumberField({ testId, value, change, max }: { testId: string; value: number; change: (v: number) => void; max: number }) {
  return <input type="number" min={0} max={max} value={value} data-testid={testId}
    onChange={e => change(Math.max(0, Math.min(max, Math.round(Number(e.currentTarget.value) || 0))))} />;
}

/** F24：各戰鬥策略模式的設定與特殊怪例外。名稱與編號都由使用者輸入或取自宿主資料。 */
export function BattleModeSettings({ part, skills, items, policy = DEFAULT_BATTLE_POLICY, save }: {
  /** F27：battle＝強化循環、練技、例外；capture＝目標抓寵（放在「抓寵目標」步驟）。 */
  part: 'battle' | 'capture';
  skills: StaticSkillSummary[]; items: SnapshotItem[]; policy?: BattlePolicy; save: (v: BattlePolicy) => void;
}) {
  const { rotation, grind, capture, rules } = policy;
  const skillOptions = (list: StaticSkillSummary[]) => list.map(s =>
    <option key={skillKey(s)} value={skillKey(s)}>{s.name} · MP {s.mpCost}</option>);
  const sealIds = [...new Set([...items.map(it => it.itemId), ...(capture.sealItemId == null ? [] : [capture.sealItemId])])];
  const setRule = (index: number, patch: Partial<MonsterRule>) =>
    save({ ...policy, rules: rules.map((r, i) => i === index ? { ...r, ...patch } : r) });
  if (part === 'capture') return <section data-testid="f24-capture"><h2>抓寵目標</h2>
    <p className="muted">目標抓寵：沒有目標怪就逃跑；先清其他敵人；只剩目標怪時普攻壓血，到門檻丟封印石，沒有封印石就停機。名單空白時不出手。</p>
    <div className="f10-controls">
      <label>目標怪名稱（逗號分隔）<input data-testid="f24-targets" key={capture.targets.join()} defaultValue={capture.targets.join('、')}
        onBlur={e => save({ ...policy, capture: { ...capture, targets: e.currentTarget.value.split(/[,，、]/) } })} /></label>
      <label>封印石<select data-testid="f24-seal" value={capture.sealItemId ?? ''}
        onChange={e => save({ ...policy, capture: { ...capture, sealItemId: e.target.value === '' ? null : Number(e.target.value) } })}>
        <option value="">未指定</option>
        {sealIds.map(id => <option key={id} value={id}>{items.find(it => it.itemId === id)?.name ?? `#${id}`}</option>)}
      </select></label>
      <label>目標生命低於 (%)<NumberField testId="f24-capture-hp" max={100} value={capture.hpPct}
        change={v => save({ ...policy, capture: { ...capture, hpPct: v } })} /></label>
    </div>
  </section>;
  return <section data-testid="f24-battle-modes"><h2>戰鬥模式設定</h2>
    <p className="muted">強化循環：首回合與每 N 回合對自己施放強化技（0＝只在首回合），其餘主攻。</p>
    <div className="f10-controls">
      <label>強化技<select data-testid="f24-buff" value={rotation.buff ?? ''}
        onChange={e => save({ ...policy, rotation: { ...rotation, buff: e.target.value || null } })}>
        <option value="">未指定</option>{skillOptions(skills.filter(isAllySkill))}
      </select></label>
      <label>每幾回合<NumberField testId="f24-every" max={99} value={rotation.everyRounds}
        change={v => save({ ...policy, rotation: { ...rotation, everyRounds: v } })} /></label>
      <label><input type="checkbox" data-testid="f24-open-defend" checked={rotation.openWithDefend}
        onChange={e => save({ ...policy, rotation: { ...rotation, openWithDefend: e.currentTarget.checked } })} />首回合防禦</label>
    </div>
    <p className="muted">練技：剩 1 隻敵人時反覆使用練技技能，MP 小於等於底限就攻擊收尾。不耗 MP 的技能不會自動收尾；請選不會打死敵人的技能。</p>
    <div className="f10-controls">
      <label>練技技能<select data-testid="f24-grind" value={grind.skill ?? ''}
        onChange={e => save({ ...policy, grind: { ...grind, skill: e.target.value || null } })}>
        <option value="">未指定</option>{skillOptions(skills)}
      </select></label>
      <label>攻擊魔力底限<NumberField testId="f24-mp-floor" max={1000000} value={grind.mpFloor}
        change={v => save({ ...policy, grind: { ...grind, mpFloor: v } })} /></label>
    </div>
    <p className="muted">特殊怪例外：手動以外的任何策略都先檢查，由上到下第一條符合的生效。名稱為部分比對；名稱與敵數至少填一項。停機通知只在分頁於背景且已允許通知時送出。</p>
    {rules.map((r, i) => <div className="f10-controls" key={i}>
      <label>怪物名稱<input data-testid={`f24-rule-name-${i}`} key={r.name} defaultValue={r.name} onBlur={e => setRule(i, { name: e.currentTarget.value })} /></label>
      <label>敵人至少<NumberField testId={`f24-rule-min-${i}`} max={99} value={r.minEnemies} change={v => setRule(i, { minEnemies: v })} /></label>
      <label>動作<select data-testid={`f24-rule-action-${i}`} value={r.action}
        onChange={e => setRule(i, { action: e.target.value as MonsterRuleAction })}>
        {Object.entries(MONSTER_ACTION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <button type="button" data-testid={`f24-rule-remove-${i}`} onClick={() => save({ ...policy, rules: rules.filter((_, x) => x !== i) })}>移除</button>
    </div>)}
    <button type="button" data-testid="f24-rule-add"
      onClick={() => save({ ...policy, rules: [...rules, { name: '', minEnemies: 0, action: 'DEFEND' }] })}>新增例外</button>
  </section>;
}
