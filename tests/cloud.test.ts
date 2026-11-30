import { describe, it, expect } from 'vitest';
import type { PersistedState } from '../src/engine/core/types';
import handlers from '../cloud/functions/player/lib/handlers.js';
import rules from '../cloud/functions/player/lib/rules.js';
import { CURRENT_SAVE_VERSION } from '../src/engine/core/types';

// 内存假数据库：只实现云函数用到的子集（doc.get / where.get / where.update / add）。
// 指令对象形如 { $inc: n }，与真实 wx-server-sdk 的 db.command 语义一致。
type Cond = Record<string, unknown>;
type Doc = Record<string, unknown>;

function getPath(doc: Doc, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => (acc as Doc | undefined)?.[key], doc);
}
function setPath(doc: Doc, path: string, value: unknown): void {
  const keys = path.split('.');
  let cur: Doc = doc;
  for (let i = 0; i < keys.length - 1; i += 1) {
    if (typeof cur[keys[i]] !== 'object' || cur[keys[i]] === null) cur[keys[i]] = {};
    cur = cur[keys[i]] as Doc;
  }
  cur[keys[keys.length - 1]] = value;
}
// 条件值若是指令则按指令比较，否则按相等
function matches(doc: Doc, cond: Cond): boolean {
  return Object.entries(cond).every(([key, want]) => {
    const actual = getPath(doc, key);
    if (want && typeof want === 'object' && !Array.isArray(want)) {
      const op = want as Record<string, unknown>;
      if ('$ne' in op) return actual !== op.$ne;
      if ('$lt' in op) return typeof actual === 'number' && actual < (op.$lt as number);
      if ('$gt' in op) return typeof actual === 'number' && actual > (op.$gt as number);
    }
    return actual === want;
  });
}

class FakeDb {
  cols = new Map<string, Map<string, Doc>>();
  command = {
    inc: (n: number) => ({ $inc: n }),
    set: (v: unknown) => ({ $set: v }),
    neq: (v: unknown) => ({ $ne: v }),
    lt: (v: number) => ({ $lt: v }),
    gt: (v: number) => ({ $gt: v }),
  };
  serverDate() { return { $serverDate: true }; }
  private col(name: string): Map<string, Doc> {
    if (!this.cols.has(name)) this.cols.set(name, new Map());
    return this.cols.get(name)!;
  }
  collection(name: string) {
    const docs = () => this.col(name);
    const apply = (doc: Doc, data: Cond, now: number) => {
      for (const [key, val] of Object.entries(data)) {
        if (val && typeof val === 'object' && !Array.isArray(val)) {
          const op = val as Record<string, unknown>;
          if ('$inc' in op) { setPath(doc, key, (Number(getPath(doc, key)) || 0) + (op.$inc as number)); continue; }
          if ('$serverDate' in op) { setPath(doc, key, now); continue; }
          if ('$set' in op) { setPath(doc, key, op.$set); continue; }
        }
        setPath(doc, key, val);
      }
    };
    return {
      doc: (id: string) => ({
        get: async () => ({ data: docs().get(id) ?? null }),
        set: async ({ data }: { data: Cond }) => { docs().set(id, { ...data, _id: id } as Doc); return {}; },
      }),
      where: (cond: Cond) => ({
        get: async () => ({ data: [...docs().values()].filter((d) => matches(d, cond)) }),
        update: async ({ data }: { data: Cond }) => {
          const now = Date.now();
          let updated = 0;
          for (const [id, d] of docs()) if (matches(d, cond)) { apply(d, data, now); docs().set(id, d); updated += 1; }
          return { stats: { updated } };
        },
      }),
      add: async ({ data }: { data: Cond }) => {
        const id = (data._id as string) ?? `auto_${docs().size + 1}`;
        if (docs().has(id)) throw Object.assign(new Error('duplicate key'), { errCode: -502001 });
        docs().set(id, { ...data, _id: id } as Doc);
        return { _id: id };
      },
    };
  }
}

const state = () => ({ version: CURRENT_SAVE_VERSION, savedAt: 1, coins: 0, fishes: [] });
const T0 = new Date('2026-11-30T02:00:00Z'); // 北京时间 10:00

function setup(now = T0) {
  const db = new FakeDb();
  return { db, ctx: { db, cmd: db.command, openid: 'o1', now } };
}

describe('规则', () => {
  it('SAVE_VERSION 与引擎当前存档版本一致', () => {
    expect(rules.SAVE_VERSION).toBe(CURRENT_SAVE_VERSION);
  });

  it('北京时间自然日：UTC 16:00 之后算次日', () => {
    expect(rules.beijingDay(new Date('2026-11-30T15:59:59Z'))).toBe('2026-11-30');
    expect(rules.beijingDay(new Date('2026-11-30T16:00:00Z'))).toBe('2026-12-01');
  });

  it('签到按 7 天表递增，第 7 天 150，中断后回到第 1 天', () => {
    expect(rules.nextCheckin(null, '2026-11-30')).toMatchObject({ streak: 1, coins: 30 });
    expect(rules.nextCheckin({ day: '2026-11-30', streak: 6, coins: 80 }, '2026-12-01')).toMatchObject({ streak: 7, coins: 150 });
    expect(rules.nextCheckin({ day: '2026-11-30', streak: 7, coins: 150 }, '2026-12-01')).toMatchObject({ streak: 1, coins: 30 });
    expect(rules.nextCheckin({ day: '2026-11-28', streak: 3, coins: 50 }, '2026-11-30')).toMatchObject({ streak: 1, coins: 30 });
  });

  it('存档校验拒绝版本不符、结构缺失与负金币', () => {
    expect(rules.validateState(state())).toBeNull();
    expect(rules.validateState({ ...state(), version: 9 })).toBe('SAVE_INVALID');
    expect(rules.validateState({ ...state(), fishes: undefined })).toBe('SAVE_INVALID');
    expect(rules.validateState({ ...state(), coins: -1 })).toBe('SAVE_INVALID');
    expect(rules.validateState(null)).toBe('SAVE_INVALID');
  });
});

describe('save：乐观锁', () => {
  it('首次推送创建文档 rev=1，拉取返回同一份', async () => {
    const { ctx } = setup();
    const r = await handlers.save(ctx, { action: 'push', baseRev: 0, state: state(), clientSavedAt: 1 });
    expect(r).toEqual({ ok: true, rev: 1 });
    const pull = await handlers.save(ctx, { action: 'pull' });
    expect(pull.ok).toBe(true);
    expect(pull.doc?.rev).toBe(1);
    expect((pull.doc?.state as PersistedState).version).toBe(CURRENT_SAVE_VERSION);
  });

  it('baseRev 匹配时推进 rev，不匹配返回 REV_CONFLICT 并附当前文档', async () => {
    const { ctx } = setup();
    await handlers.save(ctx, { action: 'push', baseRev: 0, state: state(), clientSavedAt: 1 });
    const r = await handlers.save(ctx, { action: 'push', baseRev: 1, state: state(), clientSavedAt: 2 });
    expect(r).toEqual({ ok: true, rev: 2 });
    const stale = await handlers.save(ctx, { action: 'push', baseRev: 1, state: state(), clientSavedAt: 3 });
    expect(stale).toMatchObject({ ok: false, code: 'REV_CONFLICT', current: { rev: 2 } });
  });

  it('baseRev=0 但文档已存在 → REV_CONFLICT，不覆盖', async () => {
    const { ctx } = setup();
    await handlers.save(ctx, { action: 'push', baseRev: 0, state: { ...state(), coins: 5 }, clientSavedAt: 1 });
    const r = await handlers.save(ctx, { action: 'push', baseRev: 0, state: state(), clientSavedAt: 2 });
    expect(r).toMatchObject({ ok: false, code: 'REV_CONFLICT', current: { rev: 1, state: { coins: 5 } } });
  });

  it('非法 action / 存档被拒绝且不写库', async () => {
    const { ctx, db } = setup();
    expect(await handlers.save(ctx, { action: 'wipe' })).toMatchObject({ ok: false, code: 'BAD_REQUEST' });
    expect(await handlers.save(ctx, { action: 'push', baseRev: 0, state: { version: 1 }, clientSavedAt: 1 }))
      .toMatchObject({ ok: false, code: 'SAVE_INVALID' });
    expect(db.cols.size).toBe(0);
  });
});

describe('checkin：每日一次、幂等', () => {
  it('首次签到创建文档并返回第 1 天奖励；同日再签返回 ALREADY 带当日结果', async () => {
    const { ctx } = setup();
    expect(await handlers.checkin(ctx)).toEqual({ ok: true, day: '2026-11-30', streak: 1, coins: 30 });
    const again = await handlers.checkin(ctx);
    expect(again).toMatchObject({ ok: false, code: 'ALREADY', day: '2026-11-30', coins: 30, streak: 1 });
  });

  it('次日签到连签 +1，且不改动已上传的存档与 rev', async () => {
    const { ctx } = setup();
    await handlers.save(ctx, { action: 'push', baseRev: 0, state: { ...state(), coins: 7 }, clientSavedAt: 1 });
    await handlers.checkin(ctx);
    const next = await handlers.checkin({ ...ctx, now: new Date('2026-12-01T02:00:00Z') });
    expect(next).toMatchObject({ ok: true, streak: 2, coins: 40 });
    const pull = await handlers.save(ctx, { action: 'pull' });
    expect(pull.doc).toMatchObject({ rev: 1, state: { coins: 7 } });
  });

  it('已有存档的玩家首次签到不会丢文档', async () => {
    const { ctx } = setup();
    await handlers.save(ctx, { action: 'push', baseRev: 0, state: state(), clientSavedAt: 1 });
    expect((await handlers.checkin(ctx)).ok).toBe(true);
    const pull = await handlers.save(ctx, { action: 'pull' });
    expect(pull.doc?.checkin).toMatchObject({ day: '2026-11-30', streak: 1 });
  });
});

describe('adGrant：每日 3 次、跨天重置', () => {
  it('同一天第 4 次返回 LIMIT；次日重新可用', async () => {
    const { ctx } = setup();
    for (let i = 0; i < 3; i += 1) {
      expect(await handlers.adGrant(ctx)).toMatchObject({ ok: true, coins: rules.AD_REWARD_COINS, remaining: 2 - i });
    }
    expect(await handlers.adGrant(ctx)).toMatchObject({ ok: false, code: 'LIMIT' });
    expect(await handlers.adGrant({ ...ctx, now: new Date('2026-12-01T02:00:00Z') })).toMatchObject({ ok: true, remaining: 2 });
  });

  it('跨天重置不会清掉签到与存档', async () => {
    const { ctx } = setup();
    await handlers.checkin(ctx);
    await handlers.adGrant(ctx);
    await handlers.adGrant({ ...ctx, now: new Date('2026-12-01T02:00:00Z') });
    const pull = await handlers.save(ctx, { action: 'pull' });
    expect(pull.doc?.checkin).toMatchObject({ day: '2026-11-30', streak: 1 });
    expect(pull.doc?.ad).toEqual({ day: '2026-12-01', count: 1 });
  });
});

describe('ping', () => {
  it('返回服务器时间、北京日与玩家文档；未注册返回 null', async () => {
    const { ctx } = setup();
    const r = await handlers.ping(ctx);
    expect(r).toMatchObject({ ok: true, serverTime: T0.getTime(), day: '2026-11-30', player: null });
  });
});
