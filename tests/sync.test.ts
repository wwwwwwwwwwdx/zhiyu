import { describe, it, expect } from 'vitest';
import {
  freshEnvelope, withState, afterPush, fromCloud, markCheckinBooked, resolveState, unbookedCheckin,
  type CloudDoc, type LocalEnvelope,
} from '../src/sync/envelope';
import type { PersistedState } from '../src/engine/core/types';

const state = (savedAt: number, coins = 0): PersistedState => ({ savedAt, coins } as PersistedState);
const cloud = (rev: number, st: PersistedState | null): CloudDoc => ({
  rev, state: st, checkin: { day: null, streak: 0, coins: 0 }, ad: { day: null, count: 0 },
});

describe('存档信封', () => {
  it('写入同一引用不标脏，写入新状态才标脏', () => {
    const s = state(1);
    const env = withState({ ...freshEnvelope(), state: s }, s);
    expect(env.dirty).toBe(false);
    expect(withState(env, state(2)).dirty).toBe(true);
  });

  it('推送成功后采纳新 rev 并清除脏标记', () => {
    const env = afterPush({ ...freshEnvelope(), dirty: true }, 7);
    expect(env).toMatchObject({ rev: 7, dirty: false });
  });

  it('采纳云端存档时保留本地 lastCheckinDay', () => {
    const env = fromCloud(cloud(3, state(9)), { ...freshEnvelope(), lastCheckinDay: '2026-11-29' });
    expect(env).toMatchObject({ rev: 3, dirty: false, lastCheckinDay: '2026-11-29' });
    expect(env.state?.savedAt).toBe(9);
  });
});

describe('启动时本地/云端裁决', () => {
  const local = (rev: number, dirty: boolean, savedAt: number): LocalEnvelope => ({
    ...freshEnvelope(), rev, dirty, state: state(savedAt),
  });

  it('两边都没有存档 → fresh', () => {
    expect(resolveState(null, null).kind).toBe('fresh');
    expect(resolveState(freshEnvelope(), cloud(0, null)).kind).toBe('fresh');
  });

  it('云端只有签到记录没有存档 → keep-local', () => {
    expect(resolveState(local(0, true, 1), cloud(0, null)).kind).toBe('keep-local');
  });

  it('本地为空 → take-cloud', () => {
    expect(resolveState(null, cloud(2, state(5))).kind).toBe('take-cloud');
  });

  it('本地无未推送变更 → take-cloud', () => {
    expect(resolveState(local(1, false, 1), cloud(2, state(5))).kind).toBe('take-cloud');
  });

  it('本地有变更且 rev 与云端一致 → push-local', () => {
    expect(resolveState(local(2, true, 9), cloud(2, state(5))).kind).toBe('push-local');
  });

  it('两边都有未同步变更 → conflict，并按 savedAt 判断更新的那边', () => {
    const r = resolveState(local(1, true, 9), cloud(2, state(5)));
    expect(r).toMatchObject({ kind: 'conflict', newer: 'local' });
    expect(resolveState(local(1, true, 3), cloud(2, state(5)))).toMatchObject({ kind: 'conflict', newer: 'cloud' });
  });
});

describe('签到补发', () => {
  const coinsOf = (streak: number) => [30, 40, 50, 60, 70, 80, 150][streak - 1] ?? 0;
  const doc: CloudDoc = { ...cloud(0, null), checkin: { day: '2026-11-30', streak: 3, coins: 50 } };

  it('云端今日已签、本地未入账 → 按云端连签天数补发', () => {
    expect(unbookedCheckin(freshEnvelope(), doc, '2026-11-30', coinsOf)).toBe(50);
  });

  it('本地已入账、云端不是今日或没有记录 → 不补发', () => {
    expect(unbookedCheckin(markCheckinBooked(freshEnvelope(), '2026-11-30'), doc, '2026-11-30', coinsOf)).toBe(0);
    expect(unbookedCheckin(freshEnvelope(), doc, '2026-12-01', coinsOf)).toBe(0);
    expect(unbookedCheckin(freshEnvelope(), null, '2026-11-30', coinsOf)).toBe(0);
  });
});
