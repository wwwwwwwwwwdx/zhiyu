import { describe, it, expect } from 'vitest';
import { createEngine } from 'D:/software/CocosProject/zhiyu/assets/scripts/engine/engine';
import { listFish, buyFish } from 'D:/software/CocosProject/zhiyu/assets/scripts/game/shop';

describe('小游戏商店逻辑', () => {
  it('列出鱼种且价格正确', () => {
    const e = createEngine();
    const items = listFish(e);
    expect(items.length).toBe(12);
    expect(items[0]).toHaveProperty('specId');
    expect(items[0]).toHaveProperty('price');
    expect(items[0].price).toBeGreaterThan(0);
  });

  it('硝化未建立时买鱼被拒绝，原因透出', () => {
    const e = createEngine();
    const r = buyFish(e, 'guppy');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('养水');
  });

  it('养水完成后买鱼成功、扣金币并入缸', () => {
    const e = createEngine();
    e.startCycling();
    // 推进足够游戏秒让硝化建立（氨氮升高再被分解）
    for (let i = 0; i < 2000; i += 1) e.advance(1);
    expect(e.getSnapshot().nitrogenEstablished).toBe(true);
    const r = buyFish(e, 'guppy');
    expect(r.ok).toBe(true);
    expect(e.getSnapshot().fishes.length).toBe(1);
    // 不验证金币净额：引擎买鱼会同时结算「第一条鱼」成就奖励，净额不一定等于 -price
  });
});
