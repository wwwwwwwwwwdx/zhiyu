'use strict';
// 玩家服务云函数（单函数多动作）：event.action ∈ ping | save | checkin | adGrant
// openid 取自云端可信上下文，不信任客户端传入。
const cloud = require('wx-server-sdk');
const handlers = require('./lib/handlers');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

exports.main = async (event) => {
  const db = cloud.database();
  const { OPENID } = cloud.getWXContext();
  const ctx = { db, cmd: db.command, openid: OPENID, now: new Date() };
  const e = event || {};
  try {
    switch (e.action) {
      case 'ping': return await handlers.ping(ctx);
      case 'save': return await handlers.save(ctx, e);
      case 'checkin': return await handlers.checkin(ctx);
      case 'adGrant': return await handlers.adGrant(ctx);
      default: return { ok: false, code: 'BAD_REQUEST' };
    }
  } catch (err) {
    console.error(`[player:${e.action}]`, err);
    return { ok: false, code: 'INTERNAL' };
  }
};
