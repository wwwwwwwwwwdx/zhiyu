// handlers.js 的类型声明，供单元测试引用；运行时在云函数（Node）中不经过 tsc
export interface PlayerDoc {
  rev: number;
  state: unknown | null;
  checkin: { day: string | null; streak: number; coins: number } | null;
  ad: { day: string | null; count: number } | null;
  serverSavedAt: number | null;
}
export interface Ctx { db: any; cmd: any; openid: string; now: Date }
export interface SaveResult {
  ok: boolean; code?: string; rev?: number; doc?: PlayerDoc | null; current?: PlayerDoc | null;
}
export interface CheckinResult { ok: boolean; code?: string; day: string; coins: number; streak: number }
export interface AdGrantResult { ok: boolean; code?: string; day?: string; coins?: number; remaining?: number; limit?: number }
export interface PingResult { ok: true; serverTime: number; day: string; player: PlayerDoc | null }
export declare const PLAYERS: 'players';
export declare function ping(ctx: Ctx): Promise<PingResult>;
export declare function save(ctx: Ctx, event: Record<string, unknown>): Promise<SaveResult>;
export declare function checkin(ctx: Ctx): Promise<CheckinResult>;
export declare function adGrant(ctx: Ctx): Promise<AdGrantResult>;
