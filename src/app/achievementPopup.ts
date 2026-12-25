// 成就弹窗的数据来源：对比前后快照的已解锁成就差集，
// 从目录拿结构化数据（名字/描述/奖励），不依赖事件文案的字符串解析。
import { ACHIEVEMENT_CATALOG, type AchievementDef } from '../engine/progression/achievements';

const byId = new Map<string, AchievementDef>(ACHIEVEMENT_CATALOG.map((a) => [a.id, a]));

// 找出新解锁的成就；只在引导完成后才返回（引导期不打扰）
export function newlyUnlocked(
  before: string[],
  after: string[],
  guideDone: boolean,
): AchievementDef[] {
  if (!guideDone) return [];
  const old = new Set(before);
  return after
    .filter((id) => !old.has(id))
    .map((id) => byId.get(id))
    .filter((a): a is AchievementDef => !!a);
}

// 解析引擎事件里的成就提示，用于过滤掉事件日志中的重复文案（弹窗已展示）
export function isAchievementEvent(msg: string): boolean {
  return msg.startsWith('成就纪念：');
}
