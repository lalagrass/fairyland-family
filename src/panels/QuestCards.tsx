import React, { useEffect, useRef, useState } from 'react';
import type { SnapshotRegionRef, StaticRegion } from '../protocol/index';
import * as Popover from '@radix-ui/react-popover';
import { questCardsLayout, type QuestCardLink, type QuestCardModel } from './questCardModel';
import {
  QUEST_FILTERS, defaultOpenGroups, defaultSelectedGroup, filterCards, groupCards, matchesFilter,
  type QuestFilter, type QuestGroup,
} from './questGroupModel';

/**
 * F9 任務卡片（fairyland-family#50）：目標、地點、進度、獎勵、誰在做。
 * F27 起是單欄精簡列表，按「詳情」展開；寬度量一次寫進 data-layout／data-columns，
 * 方便測試與除錯。卡片只顯示宿主快照的內容，按鈕交給既有的跨圖移動（NAV）與任務自動推進。
 */

export interface QuestCardsMember {
  characterId: string;
  name: string | null;
}

export interface QuestCardsProps {
  cards: readonly QuestCardModel[];
  members: readonly QuestCardsMember[];
  viewCharacterId: string | null;
  running: boolean;
  /** family 自動推進中的任務。 */
  activeQuestId: number | null;
  /** F32：宿主的區域清單（STATIC_DATA）與角色目前區域；組名只從這兩處讀。 */
  regions?: readonly StaticRegion[];
  currentRegion?: SnapshotRegionRef | null;
  /** 量不到容器寬度時（測試、伺服器端渲染）用這個寬度。 */
  initialWidth?: number;
  onGo: (card: QuestCardModel) => void;
  onAuto: (card: QuestCardModel) => void;
  onAutoStop: (card: QuestCardModel) => void;
  onAssign: (card: QuestCardModel, characterId: string) => void;
}

function useContainerWidth(initial: number): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setWidth(w);
    };
    measure();
    const ResizeObs = typeof window !== 'undefined' ? window.ResizeObserver : undefined;
    if (!ResizeObs) return;
    let observer: ResizeObserver;
    try {
      observer = new ResizeObs(measure);
      observer.observe(el);
    } catch {
      return;
    }
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

function AssignMenu({ card, members, viewCharacterId, running, onAssign }: {
  card: QuestCardModel;
  members: readonly QuestCardsMember[];
  viewCharacterId: string | null;
  running: boolean;
  onAssign: (card: QuestCardModel, characterId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="item"
          data-testid="quest-card-assign-btn"
          data-quest-id={String(card.questId)}
          disabled={!running || members.length === 0}
        >
          派給角色
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="quest-card-assign-menu" data-testid="quest-card-assign-menu" sideOffset={6} align="start">
          <div className="muted">派給其他角色會在背景派工通道執行，不切換視角。</div>
          {members.map(m => (
            <button
              key={m.characterId}
              type="button"
              className="item"
              data-testid="quest-card-assign-member"
              data-character-id={m.characterId}
              onClick={() => {
                setOpen(false);
                onAssign(card, m.characterId);
              }}
            >
              {`${m.name ?? m.characterId}${m.characterId === viewCharacterId ? '（視角中）' : ''}`}
            </button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function ChainLinks({ links, onJump }: { links: readonly QuestCardLink[]; onJump: (questId: number) => void }) {
  if (links.length === 0) return <span className="muted">無</span>;
  return (
    <span className="quest-card-chain">
      {links.map(link => (
        <button
          key={link.questId}
          type="button"
          className="item"
          data-testid="quest-chain-link"
          data-quest-id={String(link.questId)}
          disabled={!link.known}
          onClick={() => onJump(link.questId)}
        >
          {`${link.done ? '✓ ' : ''}${link.title}`}
        </button>
      ))}
    </span>
  );
}

export function QuestCards(props: QuestCardsProps) {
  const [ref, width] = useContainerWidth(props.initialWidth ?? 0);
  const layout = questCardsLayout(width);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(() => new Set());
  const toggle = (id: number) => setExpanded(prev => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const [filter, setFilter] = useState<QuestFilter>('ALL');
  const [openOverride, setOpenOverride] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [picked, setPicked] = useState<string | null>(null);
  const [jump, setJump] = useState<number | null>(null);
  const [jumpSeq, setJumpSeq] = useState(0);

  const currentRegionId = props.currentRegion?.regionId ?? null;
  const groups = groupCards(filterCards(props.cards, filter), props.regions, props.currentRegion);
  const defaults = defaultOpenGroups(groups, currentRegionId);
  const isOpen = (g: QuestGroup) => openOverride.get(g.key) ?? defaults.has(g.key);
  const selected = groups.find(g => g.key === picked)?.key ?? defaultSelectedGroup(groups, currentRegionId);
  // 只有一組而且宿主沒標區域時不放組頭，就是原本的清單。
  const flat = groups.length === 1 && groups[0].regionId === null;
  const dropdown = layout.narrow && groups.length > 1;

  const jumpTo = (questId: number) => {
    const target = props.cards.find(c => c.questId === questId);
    if (!target) return;
    const nextFilter = matchesFilter(target, filter) ? filter : 'ALL';
    const group = groupCards(filterCards(props.cards, nextFilter), props.regions, props.currentRegion)
      .find(g => g.cards.some(c => c.questId === questId));
    if (!group) return;
    setFilter(nextFilter);
    setOpenOverride(prev => new Map(prev).set(group.key, true));
    setPicked(group.key);
    setExpanded(prev => new Set(prev).add(questId));
    setJump(questId);
    setJumpSeq(n => n + 1);
  };
  useEffect(() => {
    if (jump === null) return;
    const el = ref.current?.querySelector<HTMLElement>(`[data-testid="quest-entry"][data-quest-id="${jump}"]`);
    el?.scrollIntoView?.({ block: 'nearest' });
    el?.focus?.({ preventScroll: true });
  }, [jumpSeq]);

  const renderCard = (card: QuestCardModel) => {
    const isAutoRunning = props.activeQuestId === card.questId || card.owner.mode === 'AUTO' || card.owner.mode === 'PENDING';
    const actionable = card.status !== 'COMPLETED';
    const open = expanded.has(card.questId);
    return (
      <li
              key={card.questId}
              className={`quest-card quest-item status-${card.status.toLowerCase()}${card.locked ? ' is-locked' : ''}${jump === card.questId ? ' is-jumped' : ''}`}
              tabIndex={-1}
              data-locked={card.locked ? '1' : '0'}
              data-testid="quest-entry"
              data-quest-id={String(card.questId)}
              data-quest-status={card.status}
              data-owner-mode={card.owner.mode}
              data-has-unknown={card.hasUnknown ? '1' : '0'}
            >
              <div className="quest-card-head">
                <span className={card.statusCls}>{card.statusText}</span>
                <b className="quest-card-title" data-testid="quest-card-title">{card.title}</b>
                <span className="muted">{card.progress}</span>
                {card.owner.mode !== 'NONE' && <span className="muted">{card.owner.text}</span>}
                <button type="button" className="item quest-card-more" data-testid="quest-card-more" aria-expanded={open}
                  onClick={() => toggle(card.questId)}>
                  {open ? '收起' : '詳情'}
                </button>
              </div>
              {card.note && <div className="quest-card-note muted" data-testid="quest-card-note">{card.note}</div>}
              <div className="quest-card-detail" data-testid="quest-card-detail" hidden={!open}>
                <dl className="quest-card-fields">
                  <dt>目標</dt>
                  <dd data-testid="quest-card-goal">{card.goal}</dd>
                  <dt>地點</dt>
                  <dd data-testid="quest-card-location">{card.location}</dd>
                  <dt>進度</dt>
                  <dd data-testid="quest-card-progress">
                    <span>{card.progress}</span>
                    {card.objectives.length > 0 && (
                      <ul className="quest-card-objectives">
                        {card.objectives.map((o, i) => (
                          <li key={i} className={o.met ? 'met' : ''}>{`${o.met ? '✓' : '…'} ${o.text}（${o.progress}）`}</li>
                        ))}
                      </ul>
                    )}
                  </dd>
                  <dt>獎勵</dt>
                  <dd data-testid="quest-card-reward">{`${card.rewardExp}／${card.rewardCoins}`}</dd>
                  <dt>門檻</dt>
                  <dd data-testid="quest-card-threshold">
                    {`等級 ${card.minLevel}${card.reputation ? `／名聲 ${card.reputation}` : ''}`}
                  </dd>
                  <dt>前一件</dt>
                  <dd data-testid="quest-card-prev"><ChainLinks links={card.prev} onJump={jumpTo} /></dd>
                  <dt>下一件</dt>
                  <dd data-testid="quest-card-next"><ChainLinks links={card.next} onJump={jumpTo} /></dd>
                  <dt>誰在做</dt>
                  <dd data-testid="quest-card-owner">{card.owner.text}</dd>
                </dl>
                <div className="quest-card-foot muted">{`委託人 ${card.giver}｜需求 ${card.minLevel}`}</div>
              </div>
              {actionable && (
                <div className="quest-card-actions">
                  <button
                    type="button"
                    className="item"
                    data-testid="quest-nav-btn"
                    data-quest-id={String(card.questId)}
                    disabled={!props.running || !card.go}
                    title={card.go ? undefined : '宿主沒有提供可前往的地點'}
                    onClick={() => props.onGo(card)}
                  >
                    {card.go ? `前往 ${card.go.name}` : '前往（地點未知）'}
                  </button>
                  <button
                    type="button"
                    className="item"
                    data-testid="quest-auto-btn"
                    data-quest-id={String(card.questId)}
                    disabled={!props.running}
                    onClick={() => props.onAuto(card)}
                  >
                    {card.status === 'READY' ? '自動回報' : card.status === 'AVAILABLE' ? '自動接取' : '自動推進'}
                  </button>
                  <AssignMenu
                    card={card}
                    members={props.members}
                    viewCharacterId={props.viewCharacterId}
                    running={props.running}
                    onAssign={props.onAssign}
                  />
                  {isAutoRunning && (
                    <button
                      type="button"
                      className="item"
                      data-testid="quest-auto-stop-btn"
                      data-quest-id={String(card.questId)}
                      disabled={!props.running}
                      onClick={() => props.onAutoStop(card)}
                    >
                      停止自動
                    </button>
                  )}
                </div>
              )}
            </li>
    );
  };

  const cardList = (cards: readonly QuestCardModel[]) => <ul className="quest-card-grid">{cards.map(renderCard)}</ul>;
  const groupSummary = (g: QuestGroup) => `${g.name}（${g.cards.length} 件${g.activeCount ? `，進行中 ${g.activeCount}` : ''}）`;

  return (
    <div
      ref={ref}
      className={`quest-cards ${layout.narrow ? 'is-narrow' : 'is-wide'}`}
      data-testid="quest-cards"
      data-layout={layout.narrow ? 'narrow' : 'wide'}
      data-columns={String(layout.columns)}
    >
      <div className="quest-filters" role="group" aria-label="任務篩選">
        {QUEST_FILTERS.map(f => (
          <button
            key={f.id}
            type="button"
            className={`item ${filter === f.id ? 'tab-active' : ''}`}
            data-testid={`quest-filter-${f.id.toLowerCase()}`}
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
          >
            {f.label}<small>{filterCards(props.cards, f.id).length}</small>
          </button>
        ))}
      </div>
      {groups.length === 0 ? (
        <div className="muted" data-testid="quest-filter-empty">沒有符合的任務</div>
      ) : flat ? (
        cardList(groups[0].cards)
      ) : dropdown ? (
        <>
          <select
            className="quest-group-select"
            data-testid="quest-group-select"
            aria-label="任務區域"
            value={selected ?? ''}
            onChange={e => setPicked(e.target.value)}
          >
            {groups.map(g => <option key={g.key} value={g.key}>{groupSummary(g)}</option>)}
          </select>
          {cardList(groups.find(g => g.key === selected)?.cards ?? [])}
        </>
      ) : (
        groups.map(g => (
          <div key={g.key} className="quest-group" data-testid="quest-group">
            <button
              type="button"
              className="item quest-group-head"
              data-testid="quest-group-toggle"
              aria-expanded={isOpen(g)}
              onClick={() => setOpenOverride(prev => new Map(prev).set(g.key, !isOpen(g)))}
            >
              {`${isOpen(g) ? '▾' : '▸'} ${groupSummary(g)}`}
            </button>
            {isOpen(g) && cardList(g.cards)}
          </div>
        ))
      )}
    </div>
  );
}
