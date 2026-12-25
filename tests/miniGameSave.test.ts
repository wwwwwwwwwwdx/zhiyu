import { describe, it, expect } from 'vitest';
import { resolveSave, parseEnvelope, adoptServerRev } from 'D:/software/CocosProject/zhiyu/assets/scripts/game/saveAdapter';

const state = (coins: number) => ({
  version: 10, fishes: [], plants: [], coins, gameTime: 0,
} as any);

describe('小游戏存档逻辑', () => {
  it('空存档解析', () => {
    expect(parseEnvelope(null)).toBeNull();
    expect(parseEnvelope('not json')).toBeNull();
    expect(parseEnvelope('{"rev":1}')).toBeNull(); // 缺 savedAt
  });

  it('存档往返', () => {
    const env = { rev: 2, dirty: false, state: state(500), savedAt: 123 };
    expect(parseEnvelope(JSON.stringify(env))).toEqual(env);
  });

  it('采纳服务端 rev 后置 dirty', () => {
    const env = { rev: 2, dirty: false, state: state(500), savedAt: 123 };
    const next = adoptServerRev(env, 3);
    expect(next.rev).toBe(3);
    expect(next.dirty).toBe(true);
  });

  it('只有本地 → 用本地', () => {
    const local = { rev: 0, dirty: true, state: state(500), savedAt: 100 };
    expect(resolveSave(local, null)).toEqual({ env: local, conflict: false });
  });

  it('只有云端 → 用云端', () => {
    const cloud = { rev: 3, state: state(300), clientSavedAt: 200 };
    const r = resolveSave(null, cloud);
    expect(r.conflict).toBe(false);
    expect(r.env.state).toEqual(state(300));
  });

  it('本地有未推送改动且落后 → 冲突', () => {
    const local = { rev: 2, dirty: true, state: state(600), savedAt: 150 };
    const cloud = { rev: 3, state: state(300), clientSavedAt: 200 };
    expect(resolveSave(local, cloud).conflict).toBe(true);
  });

  it('本地干净且云端更新 → 云端为准，不弹冲突', () => {
    const local = { rev: 2, dirty: false, state: state(500), savedAt: 150 };
    const cloud = { rev: 3, state: state(300), clientSavedAt: 200 };
    const r = resolveSave(local, cloud);
    expect(r.conflict).toBe(false);
    expect(r.env.rev).toBe(3);
  });
});
