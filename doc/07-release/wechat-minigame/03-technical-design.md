# 微信小游戏端技术设计（实现级）

> 状态：草稿，**前提已变更** ｜ 日期：2026-11-30 ｜ 关联：[01-platform-research.md](01-platform-research.md) · [02-architecture-plan.md](02-architecture-plan.md) · [04-design-review.md](04-design-review.md) · [05-stack-decision.md](05-stack-decision.md)
>
> **2026-11-30 变更说明：** 用户决定小游戏端技术栈以小程序最佳匹配为准，不再强制复用 Web 渲染层。本文 §3（分层）、§5（渲染接入）、§7（canvas UI）、§11（构建管线）建立在「复用现有 `Renderer`」的前提上，**已作废**，由 [05-stack-decision.md](05-stack-decision.md) 取代，待技术栈确认后重写。§4（平台层接口）、§6.3（前后台切换）、§8（存档同步）、§9（云函数）、§10（广告）、§12-14（测试、可观测性、防作弊边界）与引擎无关，**仍然有效**。
>
> 本文定位：02 回答「做什么、为什么这样取舍」，本文回答「具体怎么实现」——模块边界、接口契约、启动时序、云函数签名、构建管线、测试策略。开发时以本文为准；与 02 冲突处以本文为准（差异已在 04 评审记录中列出）。

---

## 0. 目标与范围

**目标**

1. 在不复制引擎的前提下，新增一个可上传到微信的小游戏端。
2. Web 端行为不变：现有 124 个测试全过，页面表现与改造前一致。
3. 账号、云存档、签到、激励视频四项能力在小游戏端可用，且离线/弱网下不丢档。

**非目标（本期不做）**

- 内购、人民币计价商品。
- Web 端账号体系。
- 缸内模拟的服务端校验或服务端 tick。
- 排行榜、社交、好友缸。
- 小游戏端的录屏、落地页、视频素材。

---

## 1. 术语

| 术语 | 含义 |
|---|---|
| `engine` | `src/engine/`，纯 TS 模拟引擎，无平台依赖 |
| `render` | `src/render/`，three.js 渲染层 |
| `RenderHost` | 本文新增：渲染层访问平台能力的唯一出口 |
| `platform` | 本文新增：`src/platform/`，存储/请求/资源/时钟/登录/奖励的接口与实现 |
| 外壳 | 平台相关的启动与 UI 代码：Web 为 `src/app/`，小游戏为 `src/game/` |
| 上屏画布 | 小游戏里唯一显示到屏幕的 Canvas，由首次 `wx.createCanvas()` 返回 |
| `PersistedState` | 现有存档结构，`CURRENT_SAVE_VERSION = 10` |

---

## 2. 代码现状对设计的硬约束

以下事实来自本次对源码的逐行核对，是设计的前提而非推测。

### 2.1 引擎可以原样复用

- `src/engine` 15 个文件、26 条 import 全部为内部相对路径，不 import `three`、`react` 或任何浏览器 API。
- 支付已是注入式：`Engine.purchaseProduct(productId, gateway: PaymentGateway)`。
- 存档结构由引擎定义：`PersistedState` + `CURRENT_SAVE_VERSION`，迁移在 `src/persistence/migrate.ts`。

**但引擎缺一个入口：** 没有「外部发放金币」的方法。金币增加只发生在 `buyFish/buyPlant/buyEquipment`（扣减）、`updateProgression`（每日/月卡/成就奖励）和 `purchaseProduct`（走 gateway）。签到与广告奖励需要一个极小的加法：

```ts
// engine.ts 新增（加法，不改既有逻辑）
grantCoins(amount: number, reason: string): void;   // amount > 0，发事件 `${reason}：${amount} 金币`
```

### 2.2 渲染层与浏览器耦合的具体位置

对 `src/render` 做精确 grep，浏览器 API 共 21 处，归类如下：

| 类别 | 位置 | 用途 | 适配方式 |
|---|---|---|---|
| 容器尺寸 | `Renderer` 构造函数、`resize()`：`container.clientWidth/Height`、`appendChild(domElement)` | WebGL 上下文挂载与尺寸 | 改为 `RenderHost.size` + `host.canvas` |
| 像素比 | `Renderer.ts:156/1928/1949`：`window.devicePixelRatio` | 像素比上限 | `host.pixelRatio` |
| 离屏画布 | `Renderer.ts` 244/331/365/399/458/782：`document.createElement('canvas')` ×6 | 程序化纹理（气泡、光束、图标等） | `host.createCanvas()` |
| 图片加载 | `Renderer.ts:135` `new THREE.TextureLoader()`；`:1016` `new Image()` | 背景图、皮肤图 | `host.loadTexture(path)` |
| 模型加载 | `ModelLoader.ts`：`new GLTFLoader()`（内部走 FileLoader/XHR） | glb 加载 | `host.loadModel(path)`，见 §5.3 |
| 帧循环 | `Renderer.start()`：`performance.now()`、`requestAnimationFrame` | 主循环 | `host.now()`、`host.raf(cb)` |
| 指针输入 | `CameraController.ts`：`window.addEventListener('pointermove/pointerup')` ×4 | 视角拖拽 | `host.onPointer(cb)` |
| 录屏 | `CanvasRecorder.ts`：`MediaRecorder`、`URL.createObjectURL`、`document.createElement('a')` | 一键录屏 | 小游戏端不提供该能力，外壳层禁用入口 |

**结论：** `Renderer` 的改动面不是「换一个资源加载入口」，而是构造函数签名 + 上表 8 类共约 15 个调用点。全部是机械替换，但确实会改到 Web 端共享文件——回归面就是这 15 个点。

### 2.3 渲染管线的移动端风险点

`Renderer` 构造函数里一次性建立了：`WebGLRenderer({antialias})` + `PCFSoftShadowMap` + `PMREMGenerator.fromScene(RoomEnvironment)` + `EffectComposer`（`HalfFloatType` 渲染目标、`samples: 4` MSAA）+ `UnrealBloomPass` + `OutputPass`。桌面端这是画质基线，在低端手机上这是首帧时间和帧率的主要来源。现有 `setQuality(tier)` 已支持关闭后期并降像素比，小游戏端默认档位策略见 §5.5。

### 2.4 现有经济逻辑的事实

- `DAILY_REWARD_COINS = 40`，按游戏日发放：`floor(gameTime / GAME_DAY)`，`GAME_DAY = 86400` 游戏秒，`TIME_SCALE = 60` → **每 24 分钟现实时间发 40 金币**。
- 签到必须按真实自然日，与 `gameTime` 无关，因此签到状态**不能**放进 `lastDailyRewardDay`，需要独立字段。

---

## 3. 分层与依赖规则

```
            ┌──────────────┐   ┌──────────────┐
   外壳     │  src/app/    │   │  src/game/   │      Web 外壳(React+DOM)  /  小游戏外壳(canvas UI)
            └──────┬───────┘   └──────┬───────┘
                   │      │            │
            ┌──────▼───────▼────────────▼───────┐
   共享     │  src/render/  (three)             │      通过 RenderHost 访问平台
            │  src/engine/  (纯 TS)             │      不访问任何平台
            │  src/persistence/migrate.ts       │      存档校验与迁移，纯 TS
            └──────────────┬────────────────────┘
                           │ 类型
            ┌──────────────▼────────────────────┐
   平台     │  src/platform/types.ts            │      接口：Storage / Http / AssetSource / Clock / Auth / RewardGate / RenderHost
            │  src/platform/web/                │      浏览器实现
            │  src/platform/minigame/           │      wx 实现
            └───────────────────────────────────┘
```

依赖方向只能向下。强制的边界规则：

| 规则 | 范围 | 强制方式 |
|---|---|---|
| R-A：禁止出现 `document`、`window`、`localStorage`、`indexedDB`、`navigator`、`fetch`、`requestAnimationFrame`、`performance`、`new Image` | `src/engine/**`、`src/platform/types.ts` | `tests/boundaries.test.ts` 扫描源码 |
| R-B：`src/render/**` 中上述标识符只允许出现在 `renderHost.ts`（类型文件）里 | `src/render/**` | 同上 |
| R-C：`src/platform/minigame/**` 之外不得出现 `wx.` | 全部 `src/` | 同上 |
| R-D：`src/game/**` 不得 import `src/app/**`，反之亦然 | 两侧外壳 | 同上 |

不引入 ESLint 作为新依赖；用 vitest 做一次源码文本扫描即可，零成本且随 `npm test` 跑。

> R-B 是在 RenderHost 改造**完成后**才成立的规则，改造期间作为红灯挂在测试里提醒。

---

## 4. 平台层 `src/platform/`

### 4.1 接口定义

```ts
// src/platform/types.ts

export interface StorageAdapter {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

// 小游戏：wx.cloud.callFunction；Web：预留，本期返回 NOT_SUPPORTED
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
  online: boolean;         // 当前是否能连上云端
}

export interface SessionProvider {
  init(): Promise<Session>;
  onChange(cb: (s: Session) => void): () => void;
}

// 奖励闸门：小游戏拉激励视频并等待 isEnded；Web 直接发放
export interface RewardGate {
  supported(): boolean;
  play(slot: RewardSlot): Promise<RewardOutcome>; // 'completed' | 'skipped' | 'unavailable'
}
export type RewardSlot = 'checkin-makeup' | 'coin-boost';
export type RewardOutcome = 'completed' | 'skipped' | 'unavailable';
```

`RenderHost` 单独放在 `src/render/renderHost.ts`（因为它的类型要引用 three 的 `Texture`/`Group`，不该让 `platform/types.ts` 依赖 three）：

```ts
// src/render/renderHost.ts
import type * as THREE from 'three';

export interface RenderHost {
  canvas: HTMLCanvasElement | object;        // WebGL 上下文挂载的画布
  readonly size: { width: number; height: number };
  readonly pixelRatio: number;
  createCanvas(): CanvasLike;                  // 离屏 2D 画布
  loadTexture(path: string): Promise<THREE.Texture>;
  loadModel(path: string): Promise<{ group: THREE.Group; animations: THREE.AnimationClip[] }>;
  now(): number;
  raf(cb: (nowMs: number) => void): () => void; // 返回取消函数
  onResize(cb: () => void): () => void;
  onPointer(cb: (e: PointerEvent) => void): () => void; // { type: 'down'|'move'|'up', x, y }
  onHide(cb: () => void): () => void;
  onShow(cb: () => void): () => void;
}
```

### 4.2 Web 实现（`src/platform/web/`）

| 接口 | 实现 | 说明 |
|---|---|---|
| `StorageAdapter` | 现有 `saveRepository.ts` 的 IndexedDB 逻辑搬入，保持 `zhiyu-db/saves/current` 与 `zhiyu-save-backup` 不变 | 存档位置不变，老用户无感 |
| `RpcAdapter` | `call()` 直接 reject `NOT_SUPPORTED` | 本期 Web 无云端 |
| `AssetSource` | `resolve(p) => '/' + p`（与 `vite base` 一致） | 与现状相同 |
| `SessionProvider` | `init()` → `{ userId: null, online: false }` | |
| `RewardGate` | `supported() => false`，`play()` → `'unavailable'` | Web 端不展示任何看广告入口 |
| `RenderHost` | 包装现有 `container: HTMLElement` | 见 §5.1 |

### 4.3 小游戏实现（`src/platform/minigame/`）

| 接口 | 实现 | 关键 wx API | 状态 |
|---|---|---|---|
| `StorageAdapter` | 同步 API 包 Promise；单 key ≤ 1M，总量 10M | `wx.setStorageSync` 等 | 已核实容量 |
| `RpcAdapter` | `wx.cloud.callFunction({ name, data })` | `wx.cloud.init({ env })` 在启动时调用一次 | 已核实云函数可注入 openid |
| `AssetSource` | 主包文件返回 `'/models/...'`；分包文件先 `wx.loadSubpackage({ name })` 再返回 | `wx.loadSubpackage` | 已核实 API 存在；分包内仅放资源是否被接受 **[未核实 U9]** |
| `SessionProvider` | 启动时调用一次 `ping` 云函数：成功 → `online: true, userId: <openid>`；失败 → 离线态 | — | |
| `RewardGate` | `wx.createRewardedVideoAd({ adUnitId })`，`onClose(res => res.isEnded)` | 同左 | 已核实：单例、每人每日有限次、需先判断是否拉取成功 |
| `RenderHost` | 见 §5.2 | | |

**不引入 `weapp-adapter`。** 原因：它启动时会自动调用一次 `wx.createCanvas()` 占走唯一的上屏画布，与我们自己管理画布的方案冲突；且其模拟不完整，出问题时多一层黑盒。

---

## 5. 渲染接入

### 5.1 `Renderer` 改造方式

构造函数由 `new Renderer(container: HTMLElement)` 改为 `new Renderer(host: RenderHost)`。Web 外壳传 `createWebRenderHost(container)`，行为与现在完全一致。

逐点替换规则（对应 §2.2 表）：

| 现有代码 | 改为 |
|---|---|
| `new THREE.WebGLRenderer({ antialias: true })` + `container.appendChild(domElement)` | `new THREE.WebGLRenderer({ canvas: host.canvas, antialias: true })` |
| `container.clientWidth / clientHeight` | `host.size.width / height` |
| `window.devicePixelRatio`（3 处） | `host.pixelRatio` |
| `document.createElement('canvas')`（6 处） | `host.createCanvas()` |
| `new THREE.TextureLoader().load(url)` | `host.loadTexture(url)` |
| `new Image()`（背景预加载） | `host.loadTexture(url)` |
| `loadModel(url)` 内部 `new GLTFLoader()` | `host.loadModel(url)` |
| `performance.now()` / `requestAnimationFrame` | `host.now()` / `host.raf()` |
| `CameraController` 的 `window.addEventListener('pointer*')` | `host.onPointer()` |
| `window.addEventListener('resize')` | `host.onResize()` |

`CanvasRecorder` 不改：它只被 `src/app/` 调用，小游戏外壳不 import 它。

### 5.2 小游戏 `RenderHost` 的关键实现

```ts
// src/platform/minigame/renderHost.ts（要点）
const canvas = wx.createCanvas();            // 必须是进程内第一次调用 → 上屏画布
// 任何其他模块在此之前调用 wx.createCanvas() 都会拿走上屏画布，因此 game/main.ts 第一行就创建它
```

| 能力 | 实现 | 备注 |
|---|---|---|
| `size` / `pixelRatio` | 启动时 `wx.getWindowInfo()` 取 `windowWidth/Height/pixelRatio`，`wx.onWindowResize` 更新 | 具体字段名以当前基础库文档为准 **[未核实 U10]** |
| `createCanvas()` | `wx.createCanvas()`（首次之后即离屏） | 已核实 |
| `now()` / `raf()` | `Date.now()` / 全局 `requestAnimationFrame` | 小游戏运行时提供全局 `requestAnimationFrame` **[未核实 U10]**；否则用 `wx.setPreferredFramesPerSecond` + canvas 帧回调替代 |
| `onHide/onShow` | `wx.onHide` / `wx.onShow` | 用于离线结算，见 §6.3 |
| `onPointer` | `wx.onTouchStart/Move/End`，`changedTouches[0]` 坐标归一到 CSS 像素 | |

### 5.3 模型与纹理加载：绕开 XHR

three 原生的 `GLTFLoader.load()` 与 `TextureLoader.load()` 底层依赖 `fetch`/`XMLHttpRequest`/`document.createElementNS('img')`，在小游戏里都没有原生对应物，靠适配层补齐最容易出问题。本设计不走这条路：

```ts
// 模型：读文件 → parse，完全不经过 FileLoader
const fs = wx.getFileSystemManager();
const buf = fs.readFileSync(path) as ArrayBuffer;        // 包内文件用绝对路径 '/models/fish/guppy.glb'
loader.parse(buf, '', (gltf) => resolve(toLoaded(gltf)), reject);

// 纹理：wx.createImage 替代 <img>
const img = wx.createImage();
img.onload = () => { const t = new THREE.Texture(img); t.needsUpdate = true; resolve(t); };
img.src = path;
```

前提：现有 glb 均为单文件、无外链纹理、未用 Draco/meshopt 压缩（已核实：程序化生成，单色材质，约 190KB/条）。因此 `parse` 路径足够，不依赖 `WXWebAssembly`。

### 5.4 three 版本策略

| 项 | 决定 |
|---|---|
| 源码 import | 两端统一 `import * as THREE from 'three'`，不在源码里区分平台 |
| 构建期解析 | Web：`three@0.169.0` 原包。小游戏：通过 vite `resolve.alias` 把 `three` 指向平台化构建（`three-platformize` 或等价方案） |
| 版本一致性 | **优先让小游戏端用与 Web 相同的 0.169.0**（`three-platformize` 文档声明支持自定义 three 版本 **[未核实 U11]**）。若 spike 证明不行，**不**为迁就小游戏而降级 Web 的 three，改为评估 `threejs-miniprogram` 的功能裁剪是否可接受，并把差异记录到 ADR |
| `examples/jsm` 引用 | `EffectComposer/UnrealBloomPass/OutputPass/RoomEnvironment/GLTFLoader` 均需在平台化构建中可用；spike 必须逐个验证 **[未核实 U12]** |

这是整个项目**最大的单点技术风险**：如果平台化 three 不能跑现有后期管线，渲染层就要为小游戏写第二套降级实现，复用比例会从「大部分」跌到「仅引擎」。

### 5.5 画质档位默认值

小游戏端默认档位由首帧耗时与 `wx.getDeviceInfo().benchmarkLevel`（若可用）决定，首版简化为：

| 档位 | 触发 | 像素比上限 | 后期 |
|---|---|---|---|
| low | **默认**，首版所有设备都从 low 起步 | 1 | 关闭 Bloom，仍走 `OutputPass` 做色调映射 |
| medium | 自动升档：连续 10 秒 fps ≥ 50 且首帧 < 400ms（复用现有 `PerformanceMonitor` 的采样） | 1.5 | Bloom 开 |
| high | 仅用户在设置页手动选择 | 2 | Bloom 开 |

曾考虑用 `wx.getDeviceInfo().benchmarkLevel` 预设档位，但该字段的可用范围与分级含义**未经核实**，首版不依赖它，改用真实帧率驱动升档——这也是现有 `tierFromFps` 的逻辑，两端一致。

`PMREMGenerator` 环境贴图在 low 档改为低分辨率（`fromScene` 第二参数不变，但渲染目标尺寸减半），具体以 spike 的首帧数据为准。

---

## 6. 小游戏外壳 `src/game/`

### 6.1 模块

```
src/game/
├─ main.ts              入口：创建上屏画布 → 初始化 platform → 启动 App
├─ App.ts               生命周期、场景切换、主循环
├─ scenes/              TankScene / ShopScene / CollectionScene / SettingsScene / CheckinScene
├─ ui/                  canvas UI 框架（§7）
├─ state/               从 engine Snapshot 派生视图模型（纯函数，可测）
└─ sync/                存档同步状态机（§8.3）
```

### 6.2 启动时序

```
main()
 1. canvas = wx.createCanvas()                必须第一步，拿走上屏画布
 2. host = createMinigameRenderHost(canvas)
 3. wx.cloud.init({ env })                    同步且廉价，必须先于任何 callFunction；失败不阻塞
 4. session = await platform.session.init()   调 ping 云函数，超时 2s 视为离线
 5. localSave = storage.read('save')          同步 API，包 Promise
 6. if online: cloudSave = rpc('save', { action: 'pull' })   超时 3s 放弃，用本地
 7. envelope = resolveState(localEnvelope, cloudSave)         见 §8.3
 8. state = migrate(envelope.state)           复用 src/persistence/migrate.ts
 9. engine = createEngine(state)
10. offline = await engine.fastForwardAsync(min((now - state.savedAt) * TIME_SCALE, MAX_OFFLINE_GAME_SECONDS))
    ↑ 与 Web 的 TankPage 一致：用让出主线程的异步版，避免手机上长时间阻塞首帧
11. renderer = new Renderer(host); renderer.start(loop)
12. 进入 TankScene；签到弹层按 §9 规则决定是否出现
```

步骤 4、6 的网络等待都有超时，**启动不依赖网络**。首屏资源全部在主包内。

`MAX_OFFLINE_GAME_SECONDS`（8 游戏小时）目前是 `src/app/pages/TankPage.tsx:38` 的模块常量。两端必须用同一个值，因此把它上提到 `src/engine/balance/constants.ts`（它是规则，不是 UI），Web 改为 import。这是 T2 的一部分。

### 6.3 前后台切换

| 事件 | 处理 |
|---|---|
| `onHide` | 停 rAF；立即 `storage.write('save')`；若在线则 `rpc('save.push')`（不等待完成） |
| `onShow` | 恢复 rAF；`engine.fastForward(now - savedAt)`；若离线期间有未推送的本地改动，触发一次同步 |

小游戏切后台后 JS 会被挂起，不能依赖 rAF 继续推进，所以离线结算是必须的，不是可选优化。

---

## 7. canvas UI 框架

### 7.1 合成方案（受「只有一个上屏画布」约束）

| 方案 | 做法 | 评估 |
|---|---|---|
| A（首选） | 上屏画布取 2D 上下文；WebGL 渲染到一张离屏画布；每帧 `ctx.drawImage(glCanvas)` 后直接在同一个 2D 上下文画 UI | 最简单，UI 零额外开销。**依赖 `drawImage` 接受离屏 WebGL 画布，[未核实 U8]** |
| B（备选） | 上屏画布取 WebGL；UI 画到离屏 2D 画布，仅在其 dirty 时作为 `CanvasTexture` 上传到正交全屏 quad | 可行但每次 UI 变化上传一张全屏纹理，滚动时每帧上传；需要 UI 画布降采样到像素比 1 |

spike 先验证 A；A 不行走 B。两种方案对 `ui/` 层的接口完全一致（都是「往一个 2D 上下文画」），所以 UI 代码可以先写，不被 spike 阻塞。

### 7.2 最小组件模型

```ts
interface UiNode {
  layout(rect: Rect): void;            // 先布局
  draw(ctx: Ctx2D, dirty: Rect): void; // 再绘制
  hitTest(p: Point): UiNode | null;    // 命中检测，自顶向下
}
```

| 组件 | 职责 | 备注 |
|---|---|---|
| `Stack` / `Row` / `Column` | 线性布局，支持 gap、padding、align | 不做 flex 完整实现 |
| `Panel` | 圆角矩形 + 半透明底 + 标题 | 对应 Web `.panel` |
| `Button` | 文本/图标按钮，按下态 | 最小点击区 88×88 逻辑像素 |
| `Label` | 单行/多行文本 | 字号 ≥ 24 逻辑像素 |
| `List` | 纵向滚动，惯性，`onReachEnd` | 图鉴/商店用 |
| `Modal` | 遮罩 + 居中内容，点遮罩关闭 | 签到、事件提示 |
| `Toast` | 底部短暂提示，复用 engine 的 `drainEvents()` 文案 | |

重绘策略：维护 `dirty` 标志，只有状态变化或触摸时重绘 UI 层；3D 层每帧渲染。方案 A 下这意味着每帧 `drawImage(gl)` 一次 + 仅在 dirty 时重画 UI 到自身缓存画布再 `drawImage`。首版可以每帧全画 UI，测出瓶颈再优化。

### 7.3 坐标与输入

- 逻辑坐标系 = CSS 像素（`windowWidth × windowHeight`），`ctx.scale(pixelRatio)` 一次性处理物理像素。
- `wx.onTouch*` 的 `clientX/clientY` 已是逻辑像素，直接用于 `hitTest`。
- 手势：单指拖动（视角/滚动由命中目标决定，拖动超过 8px 判定为滚动手势）、单击、长按（鱼，弹出信息）。

### 7.4 与 Web 端的信息一致性

页面结构与 Web 端一一对应，避免两端认知割裂：缸（主场景）、底部栏（商店 / 图鉴 / 装备 / 设置）、水质面板（右侧可折叠）、签到弹层。Web 端 `TankPage.tsx` 的「Snapshot → 视图模型」逻辑可作为参考，但 React 组件本身不可复用；UI 为全新代码，预估 1200-1800 行。

---

## 8. 存档与同步

### 8.1 原则

1. `PersistedState` 结构不变、`CURRENT_SAVE_VERSION` 迁移链不变，两端存档可互通。
2. 本地永远有一份完整存档，离线可玩。
3. 云端是**多设备合并的仲裁者**，不是每秒同步的目标。
4. 签到与广告发放在云端计数，防止跨设备重复领取与改时间。

### 8.2 云数据库 `saves`

文档 `_id = openid`，权限规则：`read: doc._openid == auth.openid`，`write: false`（所有写入走云函数，客户端不能绕过版本检查）。

| 字段 | 类型 | 说明 |
|---|---|---|
| `rev` | number | 每次云函数写入 +1，乐观并发版本号 |
| `state` | object | `PersistedState` 原样（非字符串，便于日后按字段查询） |
| `clientSavedAt` | number | 客户端写入 `state.savedAt` |
| `serverSavedAt` | number | 云函数 `Date.now()` |
| `checkin` | `{ day: string, streak: number }` | `day` 为 `YYYY-MM-DD`（UTC+8） |
| `ad` | `{ day: string, count: number }` | 当日已发放的广告奖励次数 |
| `history` | array | 最近 3 个版本的 `state` 摘要（仅 `savedAt/rev/gameTime/coins`），用于冲突时让用户选择 |

单文档体积：当前存档约 2-8KB，远低于单次出包 16M 限制。

### 8.3 同步状态机

```
            ┌─────────┐  启动   ┌──────────┐
   本地无档 ─►│ Loading ├────────►│  Local   │◄──── 离线可玩
            └─────────┘          └────┬─────┘
                                      │ 在线且触发点到达
                                      ▼
                                 ┌──────────┐  push 成功  ┌──────────┐
                                 │ Syncing  ├────────────►│  Synced  │
                                 └────┬─────┘              └────┬─────┘
                                      │ REV_CONFLICT            │ 本地改动
                                      ▼                         │
                                 ┌──────────┐                    │
                                 │ Conflict │────────────────────┘
                                 └──────────┘   用户选择后回到 Local
```

**启动时的 `resolveState(local, cloud)`：**

| 情况 | 取值 |
|---|---|
| 只有本地 | 本地 |
| 只有云端 | 云端 |
| 都有，`cloud.rev === local.rev`（本地未改动） | 云端 |
| 都有，本地 `rev` 落后且 `cloud.clientSavedAt > local.savedAt` | 云端（另一设备更新过） |
| 都有，本地有未推送改动（`local.dirty && local.rev < cloud.rev`） | 冲突 → 弹层让用户选「保留本机 / 使用云端」，默认高亮较新者 |

因此本地存档额外存两个元字段（不进 `PersistedState`，放在外层信封）：`{ rev, dirty, state }`。`rev = 0` 表示从未与云端同步过。

**服务端单方面变更后的 rev 采纳（关键）：** `checkin` 与 `adGrant` 会在服务端 `rev + 1` 并返回新 `rev`。客户端收到后**必须**把信封的 `rev` 更新为返回值、`dirty = true`，本地状态已经通过 `engine.grantCoins` 包含了这笔奖励。这样下一次 `push` 用新 `rev` 作 `baseRev`，会正常成功，而不是被当成冲突。若漏掉这一步，每次签到都会触发一次 REV_CONFLICT 弹层——这是自评时发现并修正的设计错误（见 04 评审 F-06）。

**触发点（非定时）：** 购买/安装/喂食/换水/签到/广告奖励后 3 秒去抖；`onHide`；每 60 秒若有改动。按 100 日活、每人每天 200 次写入估算，2 万次/日，低于云开发写配额 3 万/日。

**写配额提醒：** 若日活超过约 150，需要把节流间隔拉长或改为「仅关键事件推送」。

### 8.4 离线结算

沿用 `engine.fastForward(seconds)`，上限与 Web 一致。小游戏切后台再回来时 `now - savedAt` 可能很大，按上限截断；若设备时间倒退导致差值为负，按 0 处理（现有 `offlineAsync` 测试已覆盖该逻辑，小游戏端复用）。

---

## 9. 云函数

三个云函数，均使用 `wx-server-sdk`，`cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })`。身份一律取 `cloud.getWXContext().OPENID`，客户端不传、不可信。

### 9.1 `ping`

```
入参：无
出参：{ ok: true, serverTime: number, day: string }
用途：启动探活；serverTime 用于校正客户端时钟偏差（仅用于展示，不用于签到判定）
```

### 9.2 `save`

```
入参：{ action: 'pull' }
出参：{ ok: true, doc: SaveDoc | null }

入参：{ action: 'push', baseRev: number, state: PersistedState }
处理：
  1. doc = db.saves.doc(openid).get()
  2. 不存在 → 以 rev = 1 创建
  3. 存在且 doc.rev !== baseRev → 出参 { ok: false, code: 'REV_CONFLICT', cloud: doc }
  4. 存在且 doc.rev === baseRev → 原子更新：
       where({ _id: openid, rev: baseRev }).update({ state, clientSavedAt, serverSavedAt, rev: baseRev + 1, history: push(...) })
     检查 stats.updated === 1，否则按 REV_CONFLICT 返回
  5. 出参 { ok: true, rev: baseRev + 1 }
```

步骤 4 的条件更新是为了两个设备同时推送时只有一个成功，另一个拿到冲突。

### 9.3 `checkin`

```
入参：无
处理：
  0. today = 北京时间日期。云函数默认 UTC，必须显式 +8h：
       new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10)
  1. doc = db.saves.doc(openid).get()
  2. doc 存在且 doc.checkin.day === today → { ok: false, code: 'ALREADY', rev: doc.rev }
  3. streak = (doc?.checkin.day === yesterday) ? doc.checkin.streak + 1 : 1
     coins = CHECKIN_TABLE[min(streak, 7) - 1]
  4a. doc 不存在（新用户首次签到，尚未 push 过存档）：
        尝试 db.saves.add({ _id: openid, rev: 1, state: null, checkin: { day: today, streak }, ad: { day: today, count: 0 }, ... })
        _id 冲突（另一设备刚建）→ 回到步骤 1 重试一次
        成功 → 跳到 6，rev = 1
  4b. doc 存在：原子条件更新
        where({ _id: openid, 'checkin.day': _.neq(today) })
          .update({ checkin: { day: today, streak }, 'state.coins': _.inc(coins),
                   rev: _.inc(1), serverSavedAt: Date.now() })
        stats.updated === 1 才算发放；否则返回 ALREADY（另一设备抢先）
     注：'state.coins' 的 _.inc 在字段缺失时按「置为该值」处理（Mongo 语义），实现时在本地调试确认一次
  5. 重读 doc 取最新 rev
  6. 出参 { ok: true, day, streak, coins, rev }
```

**注意：** 服务端同时把 `coins` 加进云端 `state.coins`，客户端收到后调用 `engine.grantCoins(coins, '签到奖励')` 并按 §8.3 采纳新 `rev`。这样即使客户端没拿到响应，云端也已记账，不会重复发放。

**离线时：** 签到按钮置灰并显示「需要联网签到」。客户端缓存的 `streak` 只用于展示「明天是第 N 天」，不用于判定。

### 9.4 `adGrant`

```
入参：{ slot: RewardSlot }
处理：
  1. 校验 slot 合法
  2. 读 doc.ad；若 ad.day !== today → 先条件重置：
       where({ _id: openid, 'ad.day': _.neq(today) }).update({ ad: { day: today, count: 0 } })
     再重读
  3. 若 count >= AD_DAILY_LIMIT (3) → { ok: false, code: 'LIMIT', remaining: 0 }
  4. coins = AD_REWARD_COINS
  5. 条件更新：
       where({ _id: openid, 'ad.day': today, 'ad.count': _.lt(AD_DAILY_LIMIT) })
         .update({ 'ad.count': _.inc(1), 'state.coins': _.inc(coins), rev: _.inc(1) })
     stats.updated !== 1 → 返回 LIMIT
  6. 出参 { ok: true, coins, remaining: AD_DAILY_LIMIT - count - 1, rev }
```

**为什么要拆成重置与自增两步：** 「跨天重置」和「当日上限内自增」是两个不同的条件，合成一个 `where` 会让 `_.inc` 在重置那天从昨天的计数往上加。两步都是条件更新，并发下只有一个成功。

**奖励发放顺序：** 客户端先 `RewardGate.play()` 拿到 `isEnded === true`，再调 `adGrant`。这意味着客户端可以不看完直接调 `adGrant` 骗取每日 3 次奖励。这是**已知且接受**的风险：金额小（每日上限 3 次），且微信官方文档注明每个用户每天可观看的激励视频次数本身有限。若要堵住，需要接入官方「激励广告反作弊」的服务端校验，要求云函数可被广告服务端回调 **[未核实 U13]**，列为上线后迭代项。

### 9.5 数值常量（集中在云函数 `constants.js`，与客户端 `balance/` 分离）

| 常量 | 值 | 说明 |
|---|---|---|
| `CHECKIN_TABLE` | `[30, 40, 50, 60, 70, 80, 150]` | 第 1-7 天，第 7 天后按 150 封顶直到断签 |
| `AD_DAILY_LIMIT` | `3` | 每人每日广告奖励次数 |
| `AD_REWARD_COINS` | `40` | 每次 |

这些值在客户端也需要一份用于展示（「今日剩余 2 次」），客户端那份只用于显示，不用于判定。

---

## 10. 广告封装 `RewardGate`（小游戏）

```ts
class MinigameRewardGate implements RewardGate {
  private ad: RewardedVideoAd | null = null;
  private ready = false;

  init(adUnitId: string) {
    this.ad = wx.createRewardedVideoAd({ adUnitId });   // 全局单例，提前创建以便预加载
    this.ad.onLoad(() => (this.ready = true));
    this.ad.onError(() => (this.ready = false));
  }

  supported() { return this.ready; }                     // 未拉取成功时不展示按钮

  async play(): Promise<RewardOutcome> {
    if (!this.ad) return 'unavailable';
    try { await this.ad.show(); }
    catch { try { await this.ad.load(); await this.ad.show(); } catch { return 'unavailable'; } }
    return new Promise((resolve) => {
      this.ad!.onClose((res) => resolve(res && res.isEnded === false ? 'skipped' : 'completed'));
    });
  }
}
```

合规约束（对应 01 文档 §3.4）：按钮必须由用户点击触发；`supported() === false` 时按钮置灰并显示「暂无广告」，不弹窗、不重试风暴；基础功能（喂食、换水、看缸）任何时候不依赖广告。

---

## 11. 构建管线

### 11.1 产物结构

```
game/                          ← 微信开发者工具导入此目录
├─ project.config.json         appid、cloudfunctionRoot: "./cloudfunctions/"
├─ game.json                   { deviceOrientation: 'portrait', showStatusBar: false, subpackages: [...] }
├─ game.js                     vite 产出的单文件 IIFE
├─ js/                         （无，全部内联进 game.js）
├─ models/…                    首屏必需资源进主包
├─ pkg-fish/…                  分包：其余鱼、水草、装备、布景
├─ pkg-bg-cyber/…  pkg-bg-ink/…   分包：背景图，按皮肤拆
└─ cloudfunctions/
   ├─ ping/  save/  checkin/  adGrant/
```

### 11.2 构建脚本 `tools/build-game.mjs`

| 步骤 | 内容 |
|---|---|
| 1 | 调用 vite `build`，config 指向 `vite.config.game.ts`：`build.lib` 入口 `src/game/main.ts`，`formats: ['iife']`，`inlineDynamicImports: true`，`alias.three → 平台化构建`，`minify: 'esbuild'`，`target: 'es2018'` |
| 2 | 把 `dist-game/game.js` 复制为 `game/game.js` |
| 3 | 按清单复制资源到主包/分包目录（清单写在脚本里，避免手工拖拽） |
| 4 | 复制 `game.json`、`project.config.json` 模板。模板源文件放在 `tools/game-template/`；`project.config.json` 的 `appid` 从 `.env.local` 读取，不入库 |
| 5 | **体积校验**：主包目录 > 4M 或总包 > 30M 直接失败并打印各目录体积 |
| 6 | 输出体积报表 |

在 `package.json` 加 `"build:game": "node tools/build-game.mjs"`。不新增 npm 依赖（vite 已有）。

`game/` 目录整体是构建产物，加入 `.gitignore`；仓库里只保留 `tools/game-template/` 与 `tools/game-assets.json`。`game/iife` 单文件产出的可行性（Vite 5 lib 模式 + `inlineDynamicImports`）在 T3 验证。

### 11.3 体积预算

| 包 | 内容 | 预算 | 现有数据 |
|---|---|---|---|
| 主包 | `game.js`（three + engine + platform + UI）+ 首屏资源 | ≤ 3.5M（留 0.5M 余量） | three 511K + index 179K + engine 约 40K；首屏 1 条鱼 190K、1 张背景约 214K（6.85M/32） |
| `pkg-fish` | 其余模型 | 约 2.6M | models 3.11M − 首屏 0.19M |
| `pkg-bg-*` | 背景图 | 各约 3.4M | backgrounds 6.85M 按皮肤对半 |
| 不打包 | `videos/`（仅落地页用）、`icons/` 中 Web 专用图标 | — | 2.79M / 0.43M |
| 合计 | | 约 13M，上限 30M | |

小游戏端没有落地页，视频资源整体不进包。

### 11.4 分包加载时机

| 分包 | 加载时机 |
|---|---|
| `pkg-fish` | 进入缸场景后 `wx.preDownloadSubpackage`；打开商店前必须 `wx.loadSubpackage` 完成 |
| `pkg-bg-<当前皮肤>` | 启动时预下载；切换皮肤时按需加载对应分包 |

`game.json` 的 `subpackages` 配置与资源复制清单共用同一份 JSON（`tools/game-assets.json`），避免两处漂移。

---

## 12. 测试策略

| 层 | 方式 | 覆盖内容 |
|---|---|---|
| `engine` | 现有 vitest，不动 | 124 个用例；新增 `grantCoins` 用例 |
| `persistence/migrate` | 现有 vitest | 迁移链；新增「小游戏存档 → Web 可读」用例（同一 `PersistedState`） |
| `platform` 契约测试 | vitest，用内存版 mock 实现 `StorageAdapter/RpcAdapter` 跑同步状态机全部分支 | `resolveState` 的 5 种情况、REV_CONFLICT、离线重连、去抖 |
| `sync/` | 纯函数化，vitest | 状态机转移表 |
| `ui/state` | 纯函数，vitest | Snapshot → 视图模型 |
| 边界规则 | `tests/boundaries.test.ts` 源码扫描 | §3 的 R-A ~ R-D |
| Web 回归 | `npm test` + `npm run build` + 浏览器实测 Renderer 改造前后的截图对比 | 15 个改造点 |
| 云函数 | 本地用 `wx-server-sdk` 的 mock 或在开发者工具云函数本地调试 | 条件更新的并发分支用两次并发调用验证 |
| 真机 | 开发者工具 + iOS/Android 各一台 | 首帧、帧率、内存（30 分钟）、分包加载、广告、前后台切换 |

---

## 13. 可观测性与调试

| 项 | 做法 |
|---|---|
| 实时日志 | `wx.getRealtimeLogManager()` 包一层 `logger`，`info/warn/error` 分级；Web 实现为 `console` |
| 关键事件 | 启动耗时、首帧耗时、分包加载耗时、云函数耗时与错误码、同步冲突次数 |
| 性能探针 | 复用 `src/render/PerformanceMonitor`，小游戏端在设置页提供「性能面板」入口（仅开发版显示） |
| 存档兜底 | `storage.read('save')` 解析失败时不覆盖，写入 `save-corrupted-<ts>` 备份后再用空档启动（对齐现有 `backupCorruptedSave` 的行为） |

---

## 14. 安全与防作弊边界（明确声明能做到什么、做不到什么）

| 威胁 | 是否防护 | 说明 |
|---|---|---|
| 改系统时间刷签到 | 防护 | 签到日由云函数按服务器时间判定 |
| 跨设备重复签到/重复领广告奖励 | 防护 | 条件更新保证每日只发一次 |
| 两台设备同时玩导致进度互相覆盖 | 防护 | `rev` 乐观并发，冲突时让用户选 |
| 不看完广告直接调 `adGrant` | **不防护** | 每日上限 3 次，损失有界；接入服务端校验列为后续迭代 |
| 修改本地 `wx storage` 刷金币 | **不防护** | 本地模拟被信任。金币无人民币价值、无排行榜、无交易，刷金币只影响自己 |
| 篡改存档把 `fishes` 改成 1000 条 | **不防护** | 同上；若未来有排行榜需重新评估 |

这是有意的取舍：本期威胁模型是「误操作与多设备」，不是「对抗性玩家」。

---

## 15. 实施顺序

| 序 | 任务 | 产出 | 验收 | 依赖 |
|---|---|---|---|---|
| T1 | `RenderHost` 抽象：`renderHost.ts` + Web 实现 + `Renderer/CameraController/ModelLoader` 改造 | Web 端走新接口 | 124 测试全过；构建通过；浏览器截图与改造前一致 | 无 |
| T2 | `platform/types.ts` + Web 实现（把 `saveRepository` 迁入）+ `tests/boundaries.test.ts` | 平台层骨架 | 同上；Web 行为不变 | 无 |
| T3 | 小游戏骨架：`src/game/main.ts` 空场景 + `vite.config.game.ts` + `tools/build-game.mjs` + 体积校验 | 能导入开发者工具并跑出空画布 | 主包体积报表产出 | 开发者工具、AppID |
| T4 | **spike：three 平台化**。用平台化 three 跑现有 `Renderer`：1 条鱼 glb、1 张背景、Bloom 开/关 | 决策记录 | 真机 ≥ 30fps；`EffectComposer` 五个模块可用；确定 three 版本策略 | T1、T3 |
| T5 | **spike：UI 合成**。验证 `drawImage(离屏 WebGL 画布)` | 决策 A/B | 真机上 3D 与 2D 叠加正确 | T3 |
| T6 | canvas UI 框架 + TankScene + 商店/图鉴/设置 | 可玩的最小闭环 | 能喂食、换水、买鱼；`onHide/onShow` 离线结算正确 | T4、T5 |
| T7 | 云开发环境 + 4 个云函数 + `sync/` 状态机 + 本地信封 | 云存档 | 换设备存档一致；两设备冲突弹层；断网可玩 | T6 |
| T8 | `engine.grantCoins` + 签到 UI + 云函数接线 | 签到 | 跨日、断签、重复点击、离线时按钮置灰 | T7 |
| T9 | `RewardGate` 小游戏实现 + 两个广告位入口 | 广告奖励 | 未看完不发；每日上限由云端判定；无广告时按钮置灰 | T8、流量主开通 |
| T10 | 提审材料与配置：类目、自审报告、软著（视 U2）、`game.json` | 上线 | 审核通过 | U2 |

T1 与 T2 可并行；T3 可与 T1/T2 并行；T4/T5 是两个独立的 spike，决定 T6 的实现细节。

---

## 16. 开放问题

| 编号 | 问题 | 影响 | 何时能回答 |
|---|---|---|---|
| U8 | `ctx2d.drawImage(离屏 WebGL 画布)` 在小游戏里是否可用 | UI 合成走方案 A 还是 B | T5 spike |
| U9 | 分包目录内只放资源、不放 JS 是否被接受 | 资源分包是否可行 | T3 |
| U10 | `wx.getWindowInfo` 字段名；小游戏是否有全局 `requestAnimationFrame` | RenderHost 实现 | T3，查文档即可 |
| U11 | `three-platformize` 是否支持 three 0.169.0 | 是否需要降级或换方案 | T4 |
| U12 | `EffectComposer/UnrealBloomPass/OutputPass/RoomEnvironment` 在平台化 three 中是否可用 | 渲染层复用比例 | T4 |
| U13 | 云函数能否接收激励广告服务端回调 | 广告奖励能否做服务端校验 | 上线后 |
| U2 | 提审是否强制软著 | 上线时间 | 注册账号后在后台查看 |

---

## 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-30 | 初稿：实现级技术设计 |
| 2026-11-30 | 自评修正（见 04）：签到/广告后采纳服务端 rev（F-06）；新用户首次签到 add 分支（F-07）；广告跨天重置两步条件更新（F-08）；云函数显式 UTC+8（F-09）；`wx.cloud.init` 先于 ping（F-10）；离线结算改用 `fastForwardAsync` 并上提封顶常量（F-05）；`game/` 产物 gitignore（F-12）；画质升档改按真实帧率（F-13） |
