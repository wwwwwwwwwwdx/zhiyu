'use strict';
// 云函数共用的纯规则。无副作用、不依赖 wx-server-sdk，可直接被单元测试引用。
// 注意：SAVE_VERSION 必须与 src/engine/core/types.ts 的 CURRENT_SAVE_VERSION 一致（tests/cloud.test.ts 有断言）。

const SAVE_VERSION = 10;
// 签到 7 天一轮：第 7 天大奖；中断后从第 1 天重新开始
const CHECKIN_TABLE = [30, 40, 50, 60, 70, 80, 150];
const AD_DAILY_LIMIT = 3;
const AD_REWARD_COINS = 40;
// 云数据库单文档上限 1MB，留出余量
const SAVE_MAX_BYTES = 800 * 1024;

// 北京时间（UTC+8）自然日，格式 YYYY-MM-DD。云函数默认 UTC，必须显式换算。
function beijingDay(date) {
  return new Date(date.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function isConsecutive(prevDay, today) {
  if (!prevDay) return false;
  const p = Date.parse(prevDay + 'T00:00:00Z');
  const t = Date.parse(today + 'T00:00:00Z');
  return t - p === 86400000;
}

// 根据上次签到记录计算本次签到结果。checkin 为 null 表示从未签到。
function nextCheckin(prev, today) {
  const streak = prev && isConsecutive(prev.day, today) ? (prev.streak % CHECKIN_TABLE.length) + 1 : 1;
  return { day: today, streak, coins: CHECKIN_TABLE[streak - 1] };
}

// 客户端上传的存档必须是当前版本、结构基本完整、体积可控
function validateState(state) {
  if (!state || typeof state !== 'object') return 'SAVE_INVALID';
  if (state.version !== SAVE_VERSION) return 'SAVE_INVALID';
  if (typeof state.savedAt !== 'number' || !Number.isFinite(state.savedAt)) return 'SAVE_INVALID';
  if (typeof state.coins !== 'number' || !Number.isFinite(state.coins) || state.coins < 0) return 'SAVE_INVALID';
  if (!Array.isArray(state.fishes)) return 'SAVE_INVALID';
  if (Buffer.byteLength(JSON.stringify(state), 'utf8') > SAVE_MAX_BYTES) return 'SAVE_TOO_LARGE';
  return null;
}

module.exports = {
  SAVE_VERSION, CHECKIN_TABLE, AD_DAILY_LIMIT, AD_REWARD_COINS, SAVE_MAX_BYTES,
  beijingDay, isConsecutive, nextCheckin, validateState,
};
