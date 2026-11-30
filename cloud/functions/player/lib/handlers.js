'use strict';
// 云函数业务逻辑。只通过 ctx 访问数据库与时间，便于用内存假库做单元测试：
//   ctx = { db, cmd, openid, now }
// 其中 db.collection(name) 支持 doc(id).get/set、where(cond).get/update、add({ data })；
// cmd 为数据库指令（inc/set/neq/lt），serverDate 在 db 上。
// 所有写操作都是条件更新：以实际更新条数判定成功，避免读-改-写竞态导致重复发奖或覆盖新存档。
// 金币余额只存在于客户端存档；服务端只裁定「今天是否允许发」，并记录发过几次。

const rules = require('./rules');

const PLAYERS = 'players';

const ok = (extra) => Object.assign({ ok: true }, extra);
const fail = (code, extra) => Object.assign({ ok: false, code }, extra);

async function getDoc(db, openid) {
  const res = await db.collection(PLAYERS).doc(openid).get();
  return res.data || null;
}

function publicDoc(doc) {
  if (!doc) return null;
  return {
    rev: doc.rev || 0,
    state: doc.state || null,
    checkin: doc.checkin || null,
    ad: doc.ad || null,
    serverSavedAt: doc.serverSavedAt || null,
  };
}

// 创建玩家文档；已存在（并发首调）时返回 false，由调用方按更新路径重试
async function tryCreate(db, openid, data) {
  try {
    await db.collection(PLAYERS).add({ data: Object.assign({ _id: openid }, data) });
    return true;
  } catch (e) {
    if (/duplicate|-502001|E11000/i.test(String(e && (e.errCode || e.message)))) return false;
    throw e;
  }
}

async function ping(ctx) {
  const doc = await getDoc(ctx.db, ctx.openid);
  return ok({ serverTime: ctx.now.getTime(), day: rules.beijingDay(ctx.now), player: publicDoc(doc) });
}

// event.action: 'pull' | 'push'
async function save(ctx, event) {
  const col = ctx.db.collection(PLAYERS);
  const action = event && event.action;
  if (action === 'pull') {
    const doc = await getDoc(ctx.db, ctx.openid);
    return ok({ doc: publicDoc(doc) });
  }
  if (action !== 'push') return fail('BAD_REQUEST');
  const baseRev = event.baseRev;
  const state = event.state;
  const clientSavedAt = event.clientSavedAt;
  if (!Number.isInteger(baseRev) || baseRev < 0) return fail('BAD_REQUEST');
  const invalid = rules.validateState(state);
  if (invalid) return fail(invalid);

  if (baseRev === 0) {
    const payload = { rev: 1, state, clientSavedAt, serverSavedAt: ctx.db.serverDate() };
    const created = await tryCreate(ctx.db, ctx.openid, payload);
    if (created) return ok({ rev: 1 });
    const current = await getDoc(ctx.db, ctx.openid);
    return fail('REV_CONFLICT', { current: publicDoc(current) });
  }

  const res = await col.where({ _id: ctx.openid, rev: baseRev }).update({
    data: { rev: ctx.cmd.inc(1), state, clientSavedAt, serverSavedAt: ctx.db.serverDate() },
  });
  if (res.stats && res.stats.updated === 1) return ok({ rev: baseRev + 1 });
  const current = await getDoc(ctx.db, ctx.openid);
  return fail('REV_CONFLICT', { current: publicDoc(current) });
}

// 签到。重复调用返回 ALREADY 并附带当日结果，客户端据此幂等补入账（见 src/sync/envelope.ts unbookedCheckin）
async function checkin(ctx) {
  const today = rules.beijingDay(ctx.now);
  const col = ctx.db.collection(PLAYERS);
  let doc = await getDoc(ctx.db, ctx.openid);
  if (doc && doc.checkin && doc.checkin.day === today) {
    return fail('ALREADY', { day: today, coins: doc.checkin.coins, streak: doc.checkin.streak });
  }
  const result = rules.nextCheckin(doc && doc.checkin, today);
  if (!doc) {
    const created = await tryCreate(ctx.db, ctx.openid, { rev: 0, state: null, checkin: result, ad: { day: null, count: 0 } });
    if (created) return ok(result);
    doc = await getDoc(ctx.db, ctx.openid);
    if (doc && doc.checkin && doc.checkin.day === today) {
      return fail('ALREADY', { day: today, coins: doc.checkin.coins, streak: doc.checkin.streak });
    }
  }
  const res = await col.where({ _id: ctx.openid, 'checkin.day': ctx.cmd.neq(today) }).update({
    data: { checkin: ctx.cmd.set(result) },
  });
  if (res.stats && res.stats.updated === 1) return ok(result);
  // 并发下被另一次调用抢先：按已签到处理
  doc = await getDoc(ctx.db, ctx.openid);
  if (doc && doc.checkin && doc.checkin.day === today) {
    return fail('ALREADY', { day: today, coins: doc.checkin.coins, streak: doc.checkin.streak });
  }
  return fail('RETRY');
}

// 激励视频奖励。两步：跨天先重置计数，再条件自增；以自增成功与否判定是否发放
async function adGrant(ctx) {
  const today = rules.beijingDay(ctx.now);
  const col = ctx.db.collection(PLAYERS);
  let doc = await getDoc(ctx.db, ctx.openid);
  if (!doc) {
    const created = await tryCreate(ctx.db, ctx.openid, { rev: 0, state: null, checkin: null, ad: { day: today, count: 0 } });
    if (!created) doc = await getDoc(ctx.db, ctx.openid);
  }
  if (doc && (!doc.ad || doc.ad.day !== today)) {
    const reset = await col.where({ _id: ctx.openid, 'ad.day': ctx.cmd.neq(today) }).update({
      data: { ad: ctx.cmd.set({ day: today, count: 0 }) },
    });
    if (!(reset.stats && reset.stats.updated === 1)) return fail('RETRY');
    doc = Object.assign({}, doc, { ad: { day: today, count: 0 } });
  }
  const used = doc && doc.ad ? doc.ad.count : 0;
  if (used >= rules.AD_DAILY_LIMIT) {
    return fail('LIMIT', { day: today, limit: rules.AD_DAILY_LIMIT });
  }
  const res = await col.where({ _id: ctx.openid, 'ad.day': today, 'ad.count': ctx.cmd.lt(rules.AD_DAILY_LIMIT) }).update({
    data: { 'ad.count': ctx.cmd.inc(1) },
  });
  if (res.stats && res.stats.updated === 1) {
    return ok({ day: today, coins: rules.AD_REWARD_COINS, remaining: rules.AD_DAILY_LIMIT - used - 1 });
  }
  return fail('LIMIT', { day: today, limit: rules.AD_DAILY_LIMIT });
}

module.exports = { PLAYERS, ping, save, checkin, adGrant };
