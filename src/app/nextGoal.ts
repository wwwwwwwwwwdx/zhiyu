// 下一步目标：把引擎里已有的成就/图鉴进度转成一句「现在可以做什么」。
// 刻意做成温和的「可以试试」，不是任务清单；图鉴仍以自然发现记录为主。

import { GAME_DAY } from '../engine/balance/constants';
import { FISH_CATALOG, PLANT_CATALOG } from '../engine/balance/catalog';
import { ACHIEVEMENT_CATALOG } from '../engine/progression/achievements';
import { RARE_VARIANT_CATALOG } from '../engine/biology/variants';
import type { Snapshot } from '../engine/core/types';

export type GoalAction =
  | { kind: 'startCycling'; label: string }
  | { kind: 'openPanel'; panel: 'shop' | 'collection'; tab?: 'fish' | 'plant' | 'equipment' | 'gift'; label: string }
  | { kind: 'none'; label: string };

export interface NextGoal {
  id: string;
  title: string;
  description: string;
  rewardCoins: number;
  progress?: { current: number; total: number; suffix?: string };
  action: GoalAction;
}

export interface ProgressSummary {
  fish: [number, number];
  plants: [number, number];
  variants: [number, number];
  achievements: [number, number];
}

export function progressSummary(snapshot: Snapshot): ProgressSummary {
  return {
    fish: [snapshot.collection.fish.length, FISH_CATALOG.length],
    plants: [snapshot.collection.plants.length, PLANT_CATALOG.length],
    variants: [snapshot.collection.variants.length, RARE_VARIANT_CATALOG.length],
    achievements: [snapshot.achievement.unlocked.length, ACHIEVEMENT_CATALOG.length],
  };
}

// 硝化进度：引擎判定条件是 b1>5 && b2>5 && nh3<0.2 && no2<0.2，
// 这里用两种细菌的最小值映射成 0~1 的直观进度，不改动引擎判定。
export function cyclingProgress(snapshot: Snapshot): number {
  const bacteria = Math.min(snapshot.water.b1, snapshot.water.b2);
  return Math.max(0, Math.min(1, bacteria / 5));
}

function achievementGoal(id: string, snapshot: Snapshot): NextGoal | null {
  const def = ACHIEVEMENT_CATALOG.find((a) => a.id === id);
  if (!def || snapshot.achievement.unlocked.includes(id)) return null;
  const shopFish: GoalAction = { kind: 'openPanel', panel: 'shop', tab: 'fish', label: '去挑鱼' };
  const shopPlant: GoalAction = { kind: 'openPanel', panel: 'shop', tab: 'plant', label: '去种草' };
  const collection: GoalAction = { kind: 'openPanel', panel: 'collection', label: '看图鉴' };

  switch (id) {
    case 'first-fish':
      return {
        id, title: '带第一条鱼回家', description: def.description,
        rewardCoins: def.rewardCoins, action: shopFish,
      };
    case 'water-ready':
      return {
        id, title: '把水养好', description: def.description,
        rewardCoins: def.rewardCoins, action: { kind: 'startCycling', label: '开始养水' },
      };
    case 'first-plant':
      return {
        id, title: '种下第一株水草', description: '在水里添一抹绿',
        rewardCoins: def.rewardCoins, action: shopPlant,
      };
    case 'school':
      return {
        id, title: '再邀几位伙伴', description: def.description,
        rewardCoins: def.rewardCoins,
        progress: { current: Math.min(snapshot.fishes.length, 6), total: 6, suffix: ' 条' },
        action: shopFish,
      };
    case 'rare-fish':
      return {
        id, title: '等待一份惊喜', description: '养鱼时或许会遇见稀有品系',
        rewardCoins: def.rewardCoins,
        progress: { current: snapshot.collection.variants.length, total: 1, suffix: ' 种' },
        action: collection,
      };
    case 'long-companion':
      return {
        id, title: '陪它们过些日子', description: def.description,
        rewardCoins: def.rewardCoins,
        progress: {
          current: Math.min(Math.floor(snapshot.gameTime / GAME_DAY), 30),
          total: 30, suffix: ' 日',
        },
        action: { kind: 'none', label: '常回来看看' },
      };
    case 'collector':
      return {
        id, title: '继续认识新伙伴', description: def.description,
        rewardCoins: def.rewardCoins,
        progress: { current: snapshot.collection.fish.length, total: FISH_CATALOG.length, suffix: ' 种' },
        action: shopFish,
      };
    case 'wealthy':
      return {
        id, title: '攒一笔小积蓄', description: def.description,
        rewardCoins: def.rewardCoins,
        progress: { current: Math.min(snapshot.coins, 1000), total: 1000, suffix: ' 金' },
        action: shopFish,
      };
    default:
      return null;
  }
}

// 跳过引导可能落在「既没养水、也没鱼」的状态：先给养水这一步，
// 否则用户会卡在买鱼被拒且找不到入口。
export function nextGoal(snapshot: Snapshot): NextGoal | null {
  if (!snapshot.nitrogenEstablished) {
    if (!snapshot.cycling) {
      return {
        id: 'cycling-start',
        title: '先让水养好',
        description: '新缸培养硝化细菌后，才能接鱼回家',
        rewardCoins: 0,
        action: { kind: 'startCycling', label: '开始养水' },
      };
    }
    return {
      id: 'cycling-wait',
      title: '硝化系统建立中',
      description: '细菌正在安家，进度走满就能放鱼',
      rewardCoins: 0,
      progress: { current: Math.round(cyclingProgress(snapshot) * 100), total: 100, suffix: '%' },
      action: { kind: 'none', label: '养水中' },
    };
  }

  // 引导自然完成时 first-fish / water-ready 已经解锁；
  // 若用户跳过引导从这一步继续，仍按目录顺序给最靠近的目标。
  const order = [
    'water-ready', 'first-fish', 'first-plant', 'school',
    'rare-fish', 'long-companion', 'collector', 'wealthy',
  ];
  for (const id of order) {
    const goal = achievementGoal(id, snapshot);
    if (goal) return goal;
  }
  return null;
}
