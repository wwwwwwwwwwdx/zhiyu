import type { PersistedState } from '../engine/core/types';

// 本地存档信封：包住 PersistedState，记录与云端的同步状态。两端共用，不依赖任何平台 API。
export interface LocalEnvelope {
  // 上次与云端达成一致的版本号；0 表示从未同步
  rev: number;
  // 本地有未推送的变更
  dirty: boolean;
  // null 表示尚未开局
  state: PersistedState | null;
  // 本地已入账的最近签到日（北京时间 YYYY-MM-DD），用于签到发放幂等
  lastCheckinDay: string | null;
}

// 云端 players 集合中的玩家文档（与 cloud/lib/handlers.js 的写入结构一致）
export interface CloudDoc {
  rev: number;
  // 只签到、从未上传过存档的玩家为 null
  state: PersistedState | null;
  checkin: { day: string | null; streak: number; coins: number };
  ad: { day: string | null; count: number };
}

export function freshEnvelope(): LocalEnvelope {
  return { rev: 0, dirty: false, state: null, lastCheckinDay: null };
}

// 写入新状态并标记为待推送
export function withState(env: LocalEnvelope, state: PersistedState | null): LocalEnvelope {
  return state === env.state ? env : { ...env, state, dirty: true };
}

// 推送成功后采纳服务端新 rev
export function afterPush(env: LocalEnvelope, newRev: number): LocalEnvelope {
  return { ...env, rev: newRev, dirty: false };
}

// 直接采纳云端存档（保留本地 lastCheckinDay，未入账的签到由 unbookedCheckin 补发）
export function fromCloud(doc: CloudDoc, env: LocalEnvelope): LocalEnvelope {
  return { rev: doc.rev, dirty: false, state: doc.state, lastCheckinDay: env.lastCheckinDay };
}

export function markCheckinBooked(env: LocalEnvelope, day: string): LocalEnvelope {
  return { ...env, lastCheckinDay: day };
}

export type Resolution =
  // 两边都没有存档：新开局
  | { kind: 'fresh' }
  // 云端没有可用存档：以本地为准，有变更就推送
  | { kind: 'keep-local'; envelope: LocalEnvelope }
  // 本地没有未推送变更：以云端为准
  | { kind: 'take-cloud'; doc: CloudDoc }
  // 本地有变更且基于云端当前 rev：直接推送，无需拉取
  | { kind: 'push-local'; envelope: LocalEnvelope }
  // 两边各有未同步的变更：交给调用方按 newer 决定，或弹窗让用户选
  | { kind: 'conflict'; local: LocalEnvelope; cloud: CloudDoc; newer: 'local' | 'cloud' };

// 启动时的本地/云端裁决。纯函数，不读不写任何存储。
export function resolveState(local: LocalEnvelope | null, cloud: CloudDoc | null): Resolution {
  if (!cloud?.state) return local?.state ? { kind: 'keep-local', envelope: local } : { kind: 'fresh' };
  if (!local?.state || !local.dirty) return { kind: 'take-cloud', doc: cloud };
  if (local.rev === cloud.rev) return { kind: 'push-local', envelope: local };
  const newer = local.state.savedAt >= cloud.state.savedAt ? 'local' : 'cloud';
  return { kind: 'conflict', local, cloud, newer };
}

// 云端记录今日已签到、但本地还没入账（上次请求响应丢失 / 换设备）时，应补发的金币数；否则 0。
// coinsOf(streak) 是签到表查表函数，由调用方传入以免这里复制数值表。
export function unbookedCheckin(
  env: LocalEnvelope, cloud: CloudDoc | null, today: string, coinsOf: (streak: number) => number,
): number {
  if (!cloud?.checkin || cloud.checkin.day !== today || env.lastCheckinDay === today) return 0;
  return coinsOf(cloud.checkin.streak);
}
