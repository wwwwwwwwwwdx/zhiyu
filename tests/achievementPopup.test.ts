import { describe, it, expect } from 'vitest';
import { newlyUnlocked, isAchievementEvent } from '../src/app/achievementPopup';

describe('成就弹窗逻辑', () => {
  it('找出新解锁的成就并带上结构化数据', () => {
    const got = newlyUnlocked(['first-fish'], ['first-fish', 'water-ready'], true);
    expect(got.length).toBe(1);
    expect(got[0].id).toBe('water-ready');
    expect(got[0].name).toBeTruthy();
    expect(got[0].rewardCoins).toBeGreaterThan(0);
  });

  it('无新增时返回空', () => {
    expect(newlyUnlocked(['a'], ['a'], true)).toEqual([]);
  });

  it('引导期不弹成就', () => {
    expect(newlyUnlocked([], ['first-fish'], false)).toEqual([]);
  });

  it('未知成就 id 被忽略', () => {
    expect(newlyUnlocked([], ['not-exist'], true)).toEqual([]);
  });

  it('识别成就事件文案', () => {
    expect(isAchievementEvent('成就纪念：初次相遇——拥有第一条鱼（奖励 20 金币）')).toBe(true);
    expect(isAchievementEvent('喂食 1 份')).toBe(false);
  });
});
