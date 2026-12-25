// Web 侧平台实现：本期只提供能力探测与空实现，TankPage 暂不接入，
// 避免动现有存档/登录行为。等小游戏端闭环后再统一切换。
import type {
  AssetSource,
  Clock,
  RewardGate,
  RewardOutcome,
  RewardSlot,
  RpcAdapter,
  Session,
  SessionProvider,
  StorageAdapter,
} from '../types';

export class NotSupportedError extends Error {
  constructor(capability: string) {
    super(`当前平台不支持: ${capability}`);
    this.name = 'NotSupportedError';
  }
}

// Web 的存档仍走 IndexedDB（saveRepository），这里提供的是通用 key-value 视图，
// 供平台契约测试与后续统一接入使用；不替换现有 saveGame/loadGame。
export class WebStorageAdapter implements StorageAdapter {
  async read(key: string): Promise<string | null> {
    return localStorage.getItem(key);
  }

  async write(key: string, value: string): Promise<void> {
    localStorage.setItem(key, value);
  }

  async remove(key: string): Promise<void> {
    localStorage.removeItem(key);
  }
}

export class WebRpcAdapter implements RpcAdapter {
  async call<TReq, TRes>(_name: string, _req: TReq): Promise<TRes> {
    throw new NotSupportedError('RpcAdapter');
  }
}

export class WebAssetSource implements AssetSource {
  async resolve(relPath: string): Promise<string> {
    return relPath.startsWith('/') ? relPath : `/${relPath}`;
  }
}

export class WebClock implements Clock {
  now(): number {
    return Date.now();
  }
}

export class WebSessionProvider implements SessionProvider {
  private readonly session: Session = { userId: null, online: false };

  async init(): Promise<Session> {
    return this.session;
  }

  onChange(_cb: (s: Session) => void): () => void {
    return () => undefined; // Web 本期无登录态变化
  }
}

// Web 端不展示任何看广告入口：supported() 恒 false
export class WebRewardGate implements RewardGate {
  supported(): boolean {
    return false;
  }

  async play(_slot: RewardSlot): Promise<RewardOutcome> {
    return 'unavailable';
  }
}
