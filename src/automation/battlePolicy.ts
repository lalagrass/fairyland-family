/**
 * F24：戰鬥策略模式的使用者設定。怪物名稱、技能與道具編號都由使用者在執行期從宿主快照挑選或輸入，
 * 本 repo 不帶任何原版內容。
 */
export type MonsterRuleAction = 'DEFEND' | 'FLEE' | 'STOP';

/** 特殊怪例外：名稱（包含比對）與存活敵數條件都成立時覆寫動作；至少要有一個條件。 */
export interface MonsterRule {
  name: string;
  /** 場上存活敵人至少幾隻；0＝不限。 */
  minEnemies: number;
  action: MonsterRuleAction;
}

export interface BattlePolicy {
  rotation: {
    /** 對己強化技（`SKILL:n`／`SPELL:n`）。 */
    buff: string | null;
    /** 每 N 回合施放一次；0＝只在首回合。 */
    everyRounds: number;
    /** 首回合改為防禦。 */
    openWithDefend: boolean;
  };
  grind: {
    /** 只剩 1 隻敵人時反覆使用的技能（對己輔助或對敵非致命技，由使用者判斷）。 */
    skill: string | null;
    /** MP 小於等於這個值就改回攻擊收尾。 */
    mpFloor: number;
  };
  capture: {
    /** 目標怪白名單（完整名稱）。 */
    targets: string[];
    sealItemId: number | null;
    /** 目標怪血量百分比小於等於此值才丟封印石。 */
    hpPct: number;
  };
  rules: MonsterRule[];
}

export const DEFAULT_BATTLE_POLICY: BattlePolicy = {
  rotation: { buff: null, everyRounds: 0, openWithDefend: false },
  grind: { skill: null, mpFloor: 0 },
  capture: { targets: [], sealItemId: null, hpPct: 50 },
  rules: [],
};

const int = (v: unknown, max: number, fallback = 0) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : fallback;
const skill = (v: unknown) => typeof v === 'string' && /^(SKILL|SPELL):\d+$/.test(v) ? v : null;

/** 讀存檔或套用修改時整理欄位；缺漏與壞值回預設。 */
export function battlePolicy(raw: unknown): BattlePolicy {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<BattlePolicy>;
  const seal = r.capture?.sealItemId;
  const targets: unknown = r.capture?.targets;
  const rules: unknown = r.rules;
  return {
    rotation: {
      buff: skill(r.rotation?.buff),
      everyRounds: int(r.rotation?.everyRounds, 99),
      openWithDefend: r.rotation?.openWithDefend === true,
    },
    grind: { skill: skill(r.grind?.skill), mpFloor: int(r.grind?.mpFloor, 1_000_000) },
    capture: {
      targets: Array.isArray(targets)
        ? [...new Set(targets.filter((t): t is string => typeof t === 'string').map(t => t.trim()).filter(Boolean))] : [],
      sealItemId: typeof seal === 'number' && Number.isSafeInteger(seal) && seal >= 0 ? seal : null,
      hpPct: int(r.capture?.hpPct, 100, DEFAULT_BATTLE_POLICY.capture.hpPct),
    },
    rules: Array.isArray(rules)
      ? (rules as Array<Partial<MonsterRule> | null>).flatMap(x => x && (x.action === 'DEFEND' || x.action === 'FLEE' || x.action === 'STOP')
        ? [{ name: typeof x.name === 'string' ? x.name.trim() : '', minEnemies: int(x.minEnemies, 99), action: x.action }] : [])
      : [],
  };
}

export function matchRule(rules: readonly MonsterRule[], livingNames: readonly string[]): MonsterRule | undefined {
  return rules.find(r => (r.name !== '' || r.minEnemies > 0)
    && livingNames.length >= r.minEnemies
    && (r.name === '' || livingNames.some(n => n.includes(r.name))));
}
