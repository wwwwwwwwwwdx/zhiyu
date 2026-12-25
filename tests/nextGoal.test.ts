import { describe, it, expect } from 'vitest';
import { createEngine } from '../src/engine/engine';
import { ACHIEVEMENT_CATALOG } from '../src/engine/progression/achievements';
import { FISH_CATALOG, PLANT_CATALOG } from '../src/engine/balance/catalog';
import { RARE_VARIANT_CATALOG } from '../src/engine/biology/variants';
import { cyclingProgress, nextGoal, progressSummary } from '../src/app/nextGoal';
import type { Snapshot } from '../src/engine/core/types';

function base(): Snapshot {
  return createEngine().getSnapshot();
}

// 用真实引擎走一遍养水与购买，避免手捏不完整的 FishState
function progressed(fishCount = 0, withPlant = false): Snapshot {
  const e = createEngine();
  e.startCycling();
  for (let i = 0; i < 600 && !e.getSnapshot().nitrogenEstablished; i += 1) e.advance(1);
  expect(e.getSnapshot().nitrogenEstablished).toBe(true);
  for (let i = 0; i < fishCount; i += 1) expect(e.buyFish('guppy').ok).toBe(true);
  if (withPlant) expect(e.buyPlant('plant-anubias').ok).toBe(true);
  return e.getSnapshot();
}

describe('下一步目标入口', () => {
  it('跳过引导且未养水时，给出开始养水动作（补上跳过引导的死路）', () => {
    const goal = nextGoal(base());
    expect(goal?.id).toBe('cycling-start');
    expect(goal?.action).toEqual({ kind: 'startCycling', label: '开始养水' });
  });

  it('养水中给出有界进度，且无操作按钮', () => {
    const snap = base();
    snap.cycling = true;
    snap.water.b1 = 2.5;
    snap.water.b2 = 1.25;
    const goal = nextGoal(snap);
    expect(goal?.id).toBe('cycling-wait');
    expect(goal?.action.kind).toBe('none');
    expect(goal?.progress?.current).toBe(25);
    expect(cyclingProgress(snap)).toBe(0.25);

    snap.water.b1 = 99;
    snap.water.b2 = 99;
    expect(cyclingProgress(snap)).toBe(1);
  });

  it('养水完成但无鱼时，指向商店小鱼页', () => {
    const goal = nextGoal(progressed());
    expect(goal?.id).toBe('first-fish');
    expect(goal?.action).toEqual({ kind: 'openPanel', panel: 'shop', tab: 'fish', label: '去挑鱼' });
  });

  it('已有鱼但无水草时，指向水草页并带奖励金币', () => {
    const goal = nextGoal(progressed(1));
    expect(goal?.id).toBe('first-plant');
    expect(goal?.action).toEqual({ kind: 'openPanel', panel: 'shop', tab: 'plant', label: '去种草' });
    expect(goal?.rewardCoins).toBeGreaterThan(0);
  });

  it('群游成就进度随鱼数变化且不超限', () => {
    const snap = progressed(9, true);
    // 买鱼过程中可能随机刷出稀有品系并解锁后续成就，这里固定基线只测群游进度
    snap.achievement.unlocked = ['water-ready', 'first-fish', 'first-plant'];
    const goal = nextGoal(snap);
    expect(goal?.id).toBe('school');
    expect(goal?.progress).toEqual({ current: 6, total: 6, suffix: ' 条' });
  });

  it('全部成就已解锁时不再给目标', () => {
    const snap = progressed(1, true);
    snap.achievement.unlocked = ACHIEVEMENT_CATALOG.map((a) => a.id);
    expect(nextGoal(snap)).toBeNull();
  });

  it('进度汇总与目录长度一致', () => {
    const snap = progressed(1, true);
    const p = progressSummary(snap);
    expect(p.fish).toEqual([1, FISH_CATALOG.length]);
    expect(p.plants).toEqual([1, PLANT_CATALOG.length]);
    expect(p.variants).toEqual([snap.collection.variants.length, RARE_VARIANT_CATALOG.length]);
    expect(p.achievements).toEqual([snap.achievement.unlocked.length, ACHIEVEMENT_CATALOG.length]);
  });
});
