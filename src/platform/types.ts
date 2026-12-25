// 平台抽象层：引擎与外壳之间的窄接口，隔离 Web / 微信小游戏的环境差异。
// 对应 03-technical-design.md §4.1；这里只放类型，不引入任何平台实现，
// 保证 R-A（禁止浏览器 API）可被 tests/boundaries.test.ts 静态扫描通过。

export interface StorageAdapter {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

// 小游戏走 wx.cloud.callFunction；Web 本期无云端，实现返回 NOT_SUPPORTED
export interface RpcAdapter {
  call<TReq, TRes>(name: string, req: TReq): Promise<TRes>;
}

// 返回可用于渲染的本地路径：Web 为 URL；小游戏为包内绝对路径或已下载文件的本地路径
export interface AssetSource {
  resolve(relPath: string): Promise<string>;
}

export interface Clock {
  now(): number; // 毫秒时间戳
}

// 登录态：小游戏为 openid（由云函数注入，客户端不自持 code）；Web 为 null
export interface Session {
  userId: string | null;
  online: boolean;
}

export interface SessionProvider {
  init(): Promise<Session>;
  onChange(cb: (s: Session) => void): () => void;
}

export type RewardSlot = 'checkin-makeup' | 'coin-boost';
export type RewardOutcome = 'completed' | 'skipped' | 'unavailable';

// 奖励闸门：小游戏拉激励视频并等待 isEnded；Web 直接发放
export interface RewardGate {
  supported(): boolean;
  play(slot: RewardSlot): Promise<RewardOutcome>;
}
