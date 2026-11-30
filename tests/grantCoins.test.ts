import { describe, it, expect } from 'vitest';
import { createEngine } from '../src/engine/engine';
import { DAILY_REWARD_COINS, GAME_DAY, MAX_OFFLINE_GAME_SECONDS } from '../src/engine/balance/constants';

describe('外部发放金币', () => {
  it('签到/广告奖励按给定金额入账并产生事件', () => {
    const engine = createEngine();
    const before = engine.getSnapshot().coins;
    const r = engine.grantCoins(50, '签到奖励');
    expect(r.ok).toBe(true);
    expect(engine.getSnapshot().coins).toBe(before + 50);
    expect(engine.drainEvents()).toContain('签到奖励：50 金币');
  });

  it('非法金额被拒绝且不改变余额', () => {
    const engine = createEngine();
    const before = engine.getSnapshot().coins;
    expect(engine.grantCoins(0, 'x').ok).toBe(false);
    expect(engine.grantCoins(-5, 'x').ok).toBe(false);
    expect(engine.grantCoins(Number.NaN, 'x').ok).toBe(false);
    expect(engine.getSnapshot().coins).toBe(before);
  });

  it('发放的金币会随存档持久化', () => {
    const engine = createEngine();
    const before = engine.getSnapshot().coins;
    engine.grantCoins(40, '激励视频');
    expect(engine.getPersistedState(0).coins).toBe(before + 40);
  });

  it('离线封顶常量为 8 游戏小时，且封顶内的离线仍按游戏日发陪伴奖励', () => {
    expect(MAX_OFFLINE_GAME_SECONDS).toBe(8 * 60 * 60);
    const engine = createEngine();
    const before = engine.getSnapshot().coins;
    engine.fastForward(GAME_DAY * 3);
    expect(engine.getSnapshot().coins).toBe(before + 3 * DAILY_REWARD_COINS);
  });
});
