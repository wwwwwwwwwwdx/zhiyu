# 微信小游戏端技术设计（实现级）

> 状态：草稿，**已按选 A（Cocos Creator 3.8 LTS）重写渲染/UI/构建章节** ｜ 日期：2026-11-30 ｜ 关联：[01-platform-research.md](01-platform-research.md) · [02-architecture-plan.md](02-architecture-plan.md) · [04-design-review.md](04-design-review.md) · [05-stack-decision.md](05-stack-decision.md)
>
> **2026-11-30 变更说明：** 用户已确认小游戏端选 A = Cocos Creator 3.8 LTS（见 [05-stack-decision.md](05-stack-decision.md)）。本文已按选 A 重写 §1、§2、§3、§4、§5、§6、§7、§11、§12、§15、§16：渲染与 UI 由 Cocos 承接，`src/render` 不进小游戏包、Web 端零改动。§8、§9、§10、§13、§14 以及与引擎无关的 §4 接口、§6.3 保持原样。未核实的点按 05 §6 的 U 编号标注。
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
| `engine` | `src/engine/`，纯 TS 模拟引擎，无平台依赖；小游戏端通过 workspace 或构建期同步接入 Cocos 工程 **[未核实 U14]** |
| `render` | `src/render/`，three.js 渲染层，**仅 Web 端使用，不进小游戏包** |
| `platform` | `src/platform/`，存储/请求/资源/时钟/登录/奖励的接口与实现 |
| 外壳 | 平台相关的启动与 UI 代码：Web 为 `src/app/`，小游戏为 Cocos 工程 `assets/` |
| 上屏画布 | 小游戏里唯一显示到屏幕的 Canvas，**由 Cocos 引擎创建与管理**，业务代码不直接调用 `wx.createCanvas()` |
| Cocos 场景 / 组件脚本 | 小游戏端的场景（`.scene`）与挂在节点上的 TS 组件脚本（`assets/scripts/`），承载渲染与 UI 逻辑 |
| Asset Bundle | Cocos 的资源分包单位；勾选「小游戏分包」后由构建发布自动生成 `game.json` 的 `subpackages`（见 05 §3） |
| 构建发布 | Cocos Creator 的构建流程，产出小游戏目录 `game/`；命令行可集成性 **[未核实 U17]** |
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

### 2.2 渲染层的归属：`src/render` 整体不进小游戏包

选 A 后**不复用现有 `Renderer`**：小游戏端的 3D 与 UI 全部在 Cocos 内重建。原先「复用 Renderer 要替换 8 类、约 15 个浏览器 API 调用点」的论证不再适用——那些调用点全部留在 Web 端，Web 渲染层**零改动**；Cocos 引擎自身消化了无 DOM 的小游戏环境，我们不再写 `RenderHost`，也不引入 `three-platformize`。

| 原耦合类别 | 选 A 后的归属 |
|---|---|
| 容器尺寸 / 像素比 | 由 Cocos 引擎与 `view` 相关设置管理（见 §5.4） |
| 离屏画布（程序化纹理） | 按 Cocos 方式在组件脚本 / Effect 中重做，不搬 `document.createElement('canvas')` |
| 图片与模型加载 | 由 Cocos 资源系统与编辑器导入 glb 承接（见 §5.2，U15） |
| 帧循环 / 指针输入 | Cocos 引擎主循环与 UI 事件（见 §7） |
| 录屏 | 小游戏端不提供该能力，入口禁用 |

**结论：** `src/render` 不进小游戏包；不存在对 Web 共享渲染文件的改造，因此没有 Web 渲染回归面。

### 2.3 Cocos 方案下的移动端渲染风险点

引擎品牌不决定帧率，渲染路径决定。以下四条在选 A 后**同样要执行**（见 05 §4 的移动优先原则）：

| 风险点 | 做法 |
|---|---|
| 无桌面后期管线 | 不把 `EffectComposer` / `UnrealBloomPass` / `PMREM` 搬到小游戏；Cocos 后处理（含 Bloom）的移动端可用性 **[未核实 U16]** |
| 像素比上限 | 限制在 1–1.5，不跟随设备像素比无上限放大 |
| 透明层叠 | 控制半透明层数与重叠面积，避免过绘制 |
| 鱼群合批 | 用 Cocos 的合批 / 实例化能力渲染鱼群，避免每条鱼一个 draw call |

### 2.4 现有经济逻辑的事实

- `DAILY_REWARD_COINS = 40`，按游戏日发放：`floor(gameTime / GAME_DAY)`，`GAME_DAY = 86400` 游戏秒，`TIME_SCALE = 60` → **每 24 分钟现实时间发 40 金币**。
- 签到必须按真实自然日，与 `gameTime` 无关，因此签到状态**不能**放进 `lastDailyRewardDay`，需要独立字段。

---

## 3. 分层与依赖规则

```
            ┌──────────────┐   ┌──────────────────────────┐
   外壳     │  src/app/    │   │  Cocos 工程 assets/      │   Web 外壳(React+DOM) / 小游戏外壳(Cocos 场景+组件脚本)
            └──────┬───────┘   └────────────┬─────────────┘
                   │                        │
            ┌──────▼───────▼────────────────▼───────┐
   共享     │  src/engine/  (纯 TS)                 │   不访问任何平台，两端复用
            │  src/persistence/migrate.ts           │   存档校验与迁移，纯 TS
            └──────────────┬────────────────────────┘
                           │ 类型 / import（workspace 或构建期同步，U14）
            ┌──────────────▼────────────────────────┐
   平台     │  src/platform/types.ts                │   Storage / Rpc / AssetSource / Clock / Session / SessionProvider / RewardGate
            │  src/platform/web/                    │   浏览器实现
            │  src/platform/minigame/               │   wx 实现
            └───────────────────────────────────────┘
```

Web 侧另有 `src/render/`（three.js），**只被 `src/app/` 引用，不进小游戏包**；小游戏侧的渲染与 UI 在 Cocos 工程 `assets/` 内实现，不经过 `src/render/`。

依赖方向只能向下。强制的边界规则：

| 规则 | 范围 | 强制方式 |
|---|---|---|
| R-A：禁止出现 `document`、`window`、`localStorage`、`indexedDB`、`navigator`、`fetch`、`requestAnimationFrame`、`performance`、`new Image` | `src/engine/**`、`src/platform/types.ts` | `tests/boundaries.test.ts` 扫描源码 |
| R-B：Cocos 工程通过 npm workspace 或构建期同步引用 `src/engine`，**禁止复制引擎源码副本** | Cocos 工程 `assets/scripts/` 与 `src/engine/` | 目录约定 + 代码评审；`tests/boundaries.test.ts` 扫描是否出现引擎副本 **[未核实 U14]** |
| R-C：`src/platform/minigame/**` 之外不得出现 `wx.` | 全部 `src/` | 同上 |
| R-D：Cocos 工程 `assets/scripts/**` 不得 import `src/app/**`，反之亦然 | 两侧外壳 | 同上 |

不引入 ESLint 作为新依赖；用 vitest 做一次源码文本扫描即可，零成本且随 `npm test` 跑。

> R-B 的可行性——`src/engine` 能否作为 workspace 包被 Cocos 脚本直接 `import`，还是必须同步拷贝到 `assets/scripts/engine/`——待建工程时 spike 验证（U14，见 05 §6）。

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

### 4.2 Web 实现（`src/platform/web/`）

| 接口 | 实现 | 说明 |
|---|---|---|
| `StorageAdapter` | 现有 `saveRepository.ts` 的 IndexedDB 逻辑搬入，保持 `zhiyu-db/saves/current` 与 `zhiyu-save-backup` 不变 | 存档位置不变，老用户无感 |
| `RpcAdapter` | `call()` 直接 reject `NOT_SUPPORTED` | 本期 Web 无云端 |
| `AssetSource` | `resolve(p) => '/' + p`（与 `vite base` 一致） | 与现状相同 |
| `SessionProvider` | `init()` → `{ userId: null, online: false }` | |
| `RewardGate` | `supported() => false`，`play()` → `'unavailable'` | Web 端不展示任何看广告入口 |

### 4.3 小游戏实现（`src/platform/minigame/`）

| 接口 | 实现 | 关键 wx API | 状态 |
|---|---|---|---|
| `StorageAdapter` | 同步 API 包 Promise；单 key ≤ 1M，总量 10M | `wx.setStorageSync` 等 | 已核实容量 |
| `RpcAdapter` | `wx.cloud.callFunction({ name, data })` | `wx.cloud.init({ env })` 在启动时调用一次 | 已核实云函数可注入 openid |
| `AssetSource` | 主包文件返回 `'/models/...'`；分包文件先 `wx.loadSubpackage({ name })` 再返回 | `wx.loadSubpackage` | 已核实 API 存在；分包内仅放资源是否被接受 **[未核实，见 05 §3 移交的开放问题]** |
| `SessionProvider` | 启动时调用一次 `ping` 云函数：成功 → `online: true, userId: <openid>`；失败 → 离线态 | — | |
| `RewardGate` | `wx.createRewardedVideoAd({ adUnitId })`，`onClose(res => res.isEnded)` | 同左 | 已核实：单例、每人每日有限次、需先判断是否拉取成功 |

**不引入 `weapp-adapter`。** 原因：它启动时会自动调用一次 `wx.createCanvas()` 占走唯一的上屏画布，与我们自己管理画布的方案冲突；且其模拟不完整，出问题时多一层黑盒。

---

## 5. 渲染接入（Cocos Creator 3.8 LTS）

### 5.1 场景与组件脚本重建

3D 场景与小游戏 UI 全部在 Cocos 内重建：现有 `src/render` 的鱼模型、水草、水体、背景按 Cocos 的节点 / 组件脚本方式重做。视觉特效用 Cocos 的 Effect / Tween / 动画系统重写，**不是搬运** three 的 `ShaderMaterial`、`EffectComposer` 或现成 GLSL（见 05 §4 的前提：动效与视觉用 Cocos 的方式重做）。

`src/render` **不进小游戏包**，Web 端渲染层**零改动**：小游戏端不 import `src/render/**`，Web 端也不因小游戏需求改任何渲染文件。渲染相关的共享部分只剩 §3 的 `src/engine`（纯 TS）。

### 5.2 模型与资源导入

| 项 | 做法 |
|---|---|
| 模型来源 | Blender → glb，用 Cocos Creator 编辑器导入到 `assets/`，由组件脚本加载资源 |
| 导入完整性 | 材质、顶点色、动画是否完整保留 **[未核实 U15]**，建工程时用一个现有鱼 glb 验证 |
| 资源分包 | 首屏必需资源进主包；其余鱼、水草、装备、背景放 Asset Bundle，勾选「小游戏分包」后由构建发布生成 `game.json` 的 `subpackages`（见 §11.4） |
| 纹理 | 随 glb 导入或在编辑器内配置；不复用 `src/render` 的程序化离屏画布纹理 |

### 5.3 移动优先渲染原则

Cocos 自带的合批、资源释放工具是现成的，但**帧率取决于渲染路径，不取决于引擎品牌**。以下为小游戏端默认约束（见 05 §4）：

| 约束 | 做法 |
|---|---|
| 无桌面后期管线 | 不搬 `EffectComposer` / `UnrealBloomPass` / `PMREM`；Cocos 后处理（含 Bloom）的移动端可用性 **[未核实 U16]** |
| 像素比上限 | 控制在 1–1.5 |
| 透明层叠 | 控制半透明层数与重叠面积；玻璃、水体等效果优先用少层实现 |
| 鱼群合批 | 用 Cocos 的合批 / 实例化能力，避免每条鱼一次 draw call |

### 5.4 画质档位默认值

小游戏端默认档位由首帧耗时与真实帧率决定（不依赖未经核实的设备分级字段），首版简化为：

| 档位 | 触发 | 像素比上限 | 后期 |
|---|---|---|---|
| low | **默认**，首版所有设备都从 low 起步 | 1 | 关闭后期；Cocos 后处理开关可用性 **[未核实 U16]** |
| medium | 自动升档：连续 10 秒 fps ≥ 50 且首帧 < 400ms | 1.5 | 若 U16 验证可用，开 Bloom |
| high | 仅用户在设置页手动选择 | 1.5 | 同上 |

像素比上限通过 Cocos `view` 相关设置控制，帧率用 `game.setFrameRate`（具体 API 细节 **[未核实 U16]**）。升档采样在 Cocos 主循环里实现，判定阈值沿用上表。

---

## 6. 小游戏外壳（Cocos 工程）

### 6.1 模块

```
assets/
├─ scripts/
│  ├─ boot.ts           首个场景 onLoad 里的启动逻辑（§6.2）
│  ├─ scenes/           BootScene / TankScene / ShopScene / CollectionScene / SettingsScene / CheckinScene
│  ├─ ui/               Cocos UI 组件脚本（§7）
│  ├─ state/            从 engine Snapshot 派生视图模型（纯函数，可测）
│  └─ sync/             存档同步状态机（§8.3）
├─ resources/           主包资源（首屏必需）
└─ bundles/             Asset Bundle：鱼、水草、装备、背景（勾选「小游戏分包」）
```

`src/engine` 不复制到 `assets/scripts/`：通过 npm workspace 或构建期同步引用 **[未核实 U14]**。其余平台能力统一走 `src/platform/`（§4），Cocos 脚本只做启动、场景切换与数据绑定。

### 6.2 启动时序

```
Cocos 引擎启动
 1. 首个场景 onLoad：boot.ts 初始化 platform（src/platform/minigame）
 2. wx.cloud.init({ env })                    同步且廉价，必须先于任何 callFunction；失败不阻塞
 3. session = await platform.session.init()   调 ping 云函数，超时 2s 视为离线
 4. localSave = storage.read('save')          同步 API，包 Promise
 5. if online: cloudSave = rpc('save', { action: 'pull' })   超时 3s 放弃，用本地
 6. envelope = resolveState(localEnvelope, cloudSave)         见 §8.3
 7. state = migrate(envelope.state)           复用 src/persistence/migrate.ts
 8. engine = createEngine(state)
 9. offline = await engine.fastForwardAsync(min((now - state.savedAt) * TIME_SCALE, MAX_OFFLINE_GAME_SECONDS))
    ↑ 与 Web 的 TankPage 一致：用让出主线程的异步版，避免手机上长时间阻塞首帧
10. 切换 / 加载主场景（TankScene），把 Snapshot 绑定到 Cocos UI（§7）
11. 签到弹层按 §9 规则决定是否出现
```

步骤 3、5 的网络等待都有超时，**启动不依赖网络**。首屏资源全部在主包内。

`MAX_OFFLINE_GAME_SECONDS`（8 游戏小时）目前是 `src/app/pages/TankPage.tsx:38` 的模块常量。两端必须用同一个值，因此把它上提到 `src/engine/balance/constants.ts`（它是规则，不是 UI），Web 改为 import。这是 T2 的一部分。

### 6.3 前后台切换

| 事件 | 处理 |
|---|---|
| `onHide` | 停 rAF；立即 `storage.write('save')`；若在线则 `rpc('save.push')`（不等待完成） |
| `onShow` | 恢复 rAF；`engine.fastForward(now - savedAt)`；若离线期间有未推送的本地改动，触发一次同步 |

小游戏切后台后 JS 会被挂起，不能依赖 rAF 继续推进，所以离线结算是必须的，不是可选优化。

---

## 7. UI（Cocos UI）

### 7.1 UI 组件选型

小游戏端使用 Cocos 自带 UI 组件，不再自绘 canvas：

| 组件 | 用途 | 对应 Web |
|---|---|---|
| `Widget` / `Layout` | 锚定与线性 / 网格布局、自适应 | 页面骨架与 `.panel` 排布 |
| `Label` | 单行 / 多行文本 | 数值、名称、提示文案 |
| `Sprite` | 图标、图片、九宫格底 | 卡片与按钮底图 |
| `ScrollView` | 纵向滚动与回弹 | 图鉴 / 商店列表（`onReachEnd` 逻辑用 Cocos 事件接） |
| `Button` | 点击与按下态 | 底部栏与操作按钮 |

触摸、滚动惯性与手势由 Cocos UI 组件和引擎事件处理，业务层只订阅 Button / ScrollView 事件；最小点击区与字号沿用移动端可读性要求（≥ 88×88 逻辑像素、字号 ≥ 24）。

### 7.2 布局与数据绑定

- 页面结构落在 `.scene` / prefab 上，由组件脚本持有节点引用并绑定数据。
- `state/` 仍是纯函数「Snapshot → 视图模型」，可直接用 vitest 测；UI 脚本只消费视图模型，不在组件里写引擎逻辑。
- 弹层（签到、事件提示、冲突选择）用独立节点 / 预制体控制显隐，复用 §8.3 的冲突分支文案。

### 7.3 输入

触摸命中、滚动与坐标换算由 Cocos 引擎处理，本文不再定义自绘 UI 的命中检测与坐标输入层。

### 7.4 与 Web 端的信息一致性

页面结构与 Web 端一一对应，避免两端认知割裂：缸（主场景）、底部栏（商店 / 图鉴 / 装备 / 设置）、水质面板（右侧可折叠）、签到弹层。Web 端 `TankPage.tsx` 的「Snapshot → 视图模型」逻辑可作为参考，但 React 组件本身不可复用；UI 用 Cocos 现成组件搭建，主要是布局与数据绑定，**代码量显著减少**（不再是 1200-1800 行自绘 canvas）。

---

## 8. 存档与同步

### 8.1 原则

1. `PersistedState` 结构不变、`CURRENT_SAVE_VERSION` 迁移链不变，两端存档可互通。
2. 本地永远有一份完整存档，离线可玩。
3. 云端是**多设备合并的仲裁者**，不是每秒同步的目标。
4. 签到与广告发放在云端计数，防止跨设备重复领取与改时间。

### 8.2 云数据库 `players`（已实现，见 `cloud/functions/player/`）

文档 `_id = openid`，权限规则：`read: doc._openid == auth.openid`，`write: false`（所有写入走云函数，客户端不能绕过版本检查）。

| 字段 | 类型 | 说明 |
|---|---|---|
| `rev` | number | 每次 `save push` 成功 +1，乐观并发版本号。签到/广告**不改** rev |
| `state` | object \| null | `PersistedState` 原样；只签到未上传过存档时为 null |
| `clientSavedAt` | number | 客户端写入 `state.savedAt` |
| `serverSavedAt` | number | 云函数 `db.serverDate()` |
| `checkin` | `{ day, streak, coins }` | `day` 为 `YYYY-MM-DD`（UTC+8）；`coins` 记录当日实际发放额，供幂等补发 |
| `ad` | `{ day, count }` | 当日已发放的广告奖励次数 |

**金币余额只存在于客户端存档。** 服务端只裁定「今天是否允许发」，不向 `state.coins` 写值。原因：云端 `state` 是客户端某次推送的快照，服务端单独给它加金币，客户端若没拿到响应就会在下次 push 时撞上 REV_CONFLICT（04 的 F-06 曾用「采纳服务端 rev」绕开，现已不需要）。代价是金币余额可被改客户端伪造，这在 §14 已明确接受。

单文档体积：当前存档约 2-8KB，远低于 1MB 上限；`save push` 仍校验序列化后 ≤ 800KB。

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

**启动时的 `resolveState(local, cloud)`（已实现：`src/sync/envelope.ts`，`tests/sync.test.ts`）：**

| 情况 | 结果 |
|---|---|
| 两边都没有存档（云端只有签到记录不算存档） | `fresh` / `keep-local`：以本地为准，有变更就推送 |
| 只有云端 | `take-cloud` |
| 都有，本地无未推送改动（`!dirty`） | `take-cloud` |
| 都有，本地有未推送改动且 `local.rev === cloud.rev` | `push-local`：直接推送，无需拉取 |
| 都有，本地有未推送改动且 `rev` 不一致 | `conflict`，附 `newer`（按 `state.savedAt` 比较）→ 弹层让用户选「保留本机 / 使用云端」 |

因此本地存档额外存四个元字段（不进 `PersistedState`，放在外层信封）：`{ rev, dirty, state, lastCheckinDay }`。`rev = 0` 表示从未与云端同步过。

**签到幂等（关键）：** 客户端调 `checkin` 得到 `{ coins }` 后才 `engine.grantCoins(coins)` 并把 `lastCheckinDay` 记为当天。若响应丢失（服务端已记账、客户端没入账），下次启动 `ping` 返回的 `player.checkin.day === today && lastCheckinDay !== today`，由 `unbookedCheckin()` 按云端记录的 `streak` 算出应补发额，补一次 `grantCoins`。同日再次点签到，服务端返回 `ALREADY` 并附带当日 `{ coins, streak }`，客户端同样只在 `lastCheckinDay !== today` 时入账。这样全程不涉及 rev 变化。

**触发点（非定时）：** 购买/安装/喂食/换水/签到/广告奖励后 3 秒去抖；`onHide`；每 60 秒若有改动。按 100 日活、每人每天 200 次写入估算，2 万次/日，低于云开发写配额 3 万/日。

**写配额提醒：** 若日活超过约 150，需要把节流间隔拉长或改为「仅关键事件推送」。

### 8.4 离线结算

沿用 `engine.fastForward(seconds)`，上限与 Web 一致。小游戏切后台再回来时 `now - savedAt` 可能很大，按上限截断；若设备时间倒退导致差值为负，按 0 处理（现有 `offlineAsync` 测试已覆盖该逻辑，小游戏端复用）。

---

## 9. 云函数（已实现，见 `cloud/functions/player/`）

**一个云函数 `player`，按 `event.action` 路由**：`ping | save | checkin | adGrant`。原因：开发者工具按函数目录独立上传，拆成四个函数就得把共享规则复制四份；单函数一次部署。业务逻辑在 `lib/handlers.js`，只通过 `ctx = { db, cmd, openid, now }` 访问外部，`index.js` 只负责取 `cloud.getWXContext().OPENID`、初始化 SDK 和兜底 `INTERNAL`。`tests/cloud.test.ts` 用内存假库覆盖了下面的每条分支。

通用约定：
- 身份一律取 `OPENID`，客户端不传、不可信。
- 日期一律 `beijingDay(now)`：`new Date(now + 8h).toISOString().slice(0,10)`。云函数默认 UTC，必须显式换算。
- 所有写入都是**条件更新**，以 `stats.updated === 1` 判定成功；读-改-写竞态下输掉的一方按「已被抢先」处理。
- 新玩家文档用 `add({ _id: openid, ... })` 创建，`_id` 重复即视为已存在，走更新分支。

### 9.1 `ping`

```
入参：{ action: 'ping' }
出参：{ ok: true, serverTime, day, player: { rev, state, checkin, ad, serverSavedAt } | null }
用途：启动探活 + 一次拿齐裁决所需信息（替代单独 pull），serverTime 仅用于展示
```

### 9.2 `save`

```
入参：{ action: 'pull' }                      → { ok: true, doc: PlayerDoc | null }
入参：{ action: 'push', baseRev, state, clientSavedAt }
处理：
  1. baseRev 非非负整数 → BAD_REQUEST；validateState 失败 → SAVE_INVALID / SAVE_TOO_LARGE
  2. baseRev === 0：add({ _id: openid, rev: 1, state, clientSavedAt, serverSavedAt })，_id 冲突 → REV_CONFLICT（附 current）
  3. 否则：where({ _id: openid, rev: baseRev }).update({ rev: _.inc(1), state, clientSavedAt, serverSavedAt })
     stats.updated === 1 → { ok: true, rev: baseRev + 1 }；否则重读 → { ok: false, code: 'REV_CONFLICT', current }
validateState：version === SAVE_VERSION(10，与引擎 CURRENT_SAVE_VERSION 一致，测试有断言)、savedAt/coins 为有限数、coins ≥ 0、
               fishes 为数组、序列化 ≤ 800KB
```

### 9.3 `checkin`

```
入参：{ action: 'checkin' }
处理：
  1. doc.checkin.day === today → { ok: false, code: 'ALREADY', day, coins, streak }（客户端据此幂等补入账）
  2. result = nextCheckin(doc.checkin, today)：昨日连续 → streak = prev % 7 + 1，否则 1；coins = CHECKIN_TABLE[streak - 1]
  3. doc 不存在 → add({ _id, rev: 0, state: null, checkin: result, ad: { day: null, count: 0 } })；_id 冲突 → 重读，按 1 处理
  4. where({ _id: openid, 'checkin.day': _.neq(today) }).update({ checkin: _.set(result) })
     updated === 1 → { ok: true, ...result }；否则重读，当日已签 → ALREADY，否则 RETRY
不改 rev、不改 state。
```

**离线时：** 签到按钮置灰并显示「需要联网签到」。展示「明天是第 N 天」用 `ping.player.checkin.streak`，不用于判定。

### 9.4 `adGrant`

```
入参：{ action: 'adGrant' }
处理：
  1. doc 不存在 → add({ _id, rev: 0, state: null, checkin: null, ad: { day: today, count: 0 } })
  2. ad.day !== today → where({ _id, 'ad.day': _.neq(today) }).update({ ad: _.set({ day: today, count: 0 }) })；未命中 → RETRY
  3. count >= AD_DAILY_LIMIT → LIMIT
  4. where({ _id, 'ad.day': today, 'ad.count': _.lt(AD_DAILY_LIMIT) }).update({ 'ad.count': _.inc(1) })
     updated === 1 → { ok: true, coins: AD_REWARD_COINS, remaining }；否则 → LIMIT
不改 rev、不改 state。slot 暂不校验（两个广告位共用同一个每日计数）。
```

**为什么要拆成重置与自增两步：** 「跨天重置」和「当日上限内自增」是两个不同的条件，合成一个 `where` 会让 `_.inc` 在重置那天从昨天的计数往上加。

**奖励发放顺序与已知风险：** 客户端先 `RewardGate.play()` 拿到 `isEnded === true`，再调 `adGrant`。客户端可以不看完直接调 `adGrant` 骗取每日 3 次奖励。这是**已知且接受**的风险：金额小、每日上限 3 次。若要堵住，需要广告服务端回调 **[未核实 U13]**，列为上线后迭代项。

### 9.5 数值常量（集中在云函数 `lib/rules.js`，与客户端 `balance/` 分离）

| 常量 | 值 | 说明 |
|---|---|---|
| `CHECKIN_TABLE` | `[30, 40, 50, 60, 70, 80, 150]` | 7 天一轮，第 7 天后回到第 1 天 |
| `AD_DAILY_LIMIT` | `3` | 每人每日广告奖励次数 |
| `AD_REWARD_COINS` | `40` | 每次 |
| `SAVE_VERSION` | `10` | 必须与 `src/engine/core/types.ts` 的 `CURRENT_SAVE_VERSION` 同步 |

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

## 11. 构建管线（Cocos 构建发布）

### 11.1 产物结构

```
game/                          ← Cocos 构建产出，微信开发者工具导入此目录
├─ project.config.json         appid、cloudfunctionRoot: "./cloudfunctions/"
├─ game.json                   由构建发布产出，subpackages 由 Asset Bundle 自动生成
├─ Cocos 构建产物               引擎由微信引擎插件缓存，不计入主包（见 05 §3）
├─ resources/…                 主包资源：首屏必需资源
├─ bundles/…                   分包资源：鱼、水草、装备、背景
└─ cloudfunctions/
   ├─ ping/  save/  checkin/  adGrant/
```

`game/` 是构建产物，整体加入 `.gitignore`；仓库里只保留 Cocos 工程、`tools/game-template/` 与资源清单。工程内 `.meta`、场景与 prefab JSON 的提交策略见 05 §4 的前提（忽略或接受 diff 噪音）。

### 11.2 构建流程

| 步骤 | 内容 |
|---|---|
| 1 | 在 Cocos Creator 3.8 LTS 里打开工程，用构建发布面板选「微信小游戏」产出到 `game/`；命令行 `--build platform=wechatgame` 能否集成进脚本 **[未核实 U17]** |
| 2 | 资源按主包 / Asset Bundle 配置，勾选「小游戏分包」后 `game.json` 的 `subpackages` 自动生成 |
| 3 | 复制 `game.json` / `project.config.json` 模板。模板源文件放在 `tools/game-template/`；`project.config.json` 的 `appid` 从 `.env.local` 读取，不入库 |
| 4 | **体积校验**：构建后运行校验脚本，主包目录 > 4M 或总包 > 30M 直接失败并打印各目录体积 |
| 5 | 输出体积报表 |

不再使用 `tools/build-game.mjs` + vite lib 模式产出 `game.js`。体积校验脚本保留，作为 Cocos 构建后的独立检查步骤。

### 11.3 体积预算

| 包 | 内容 | 预算 | 现有数据 |
|---|---|---|---|
| 主包 | Cocos 业务脚本 + `src/engine` + 首屏资源 | ≤ 3.5M（留 0.5M 余量） | **Cocos 引擎由插件缓存，不计入主包**；首屏 1 条鱼 190K、1 张背景约 214K（6.85M/32） |
| 鱼 / 水草 / 装备 Bundle | 其余模型 | 约 2.6M | models 3.11M − 首屏 0.19M |
| 背景 Bundle | 背景图 | 各约 3.4M | backgrounds 6.85M 按皮肤对半 |
| 不打包 | `videos/`（仅落地页用）、`icons/` 中 Web 专用图标 | — | 2.79M / 0.43M |
| 合计 | | 约 13M，上限 30M | |

小游戏端没有落地页，视频资源整体不进包。引擎插件在「首次启动且本机无缓存」时的实际增量下载耗时 **[未核实 U18]**。

### 11.4 分包加载时机

| 分包 | 加载时机 |
|---|---|
| 鱼 / 水草 / 装备 Bundle | 进入缸场景后加载；打开商店前必须加载完成 |
| 背景 Bundle（当前皮肤） | 启动时预下载；切换皮肤时按需加载对应 Bundle |

`game.json` 的 `subpackages` 由 Asset Bundle 勾选「小游戏分包」自动生成，无需手工维护；资源加载接口的具体用法 **[未核实 U17]**。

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
| Cocos 真机测试 | Cocos 构建产物在 iOS / Android 真机跑最小闭环 | 场景加载、UI 触摸与滚动、帧率、首帧耗时 **[未核实 U16]** |
| 云函数 | 本地用 `wx-server-sdk` 的 mock 或在开发者工具云函数本地调试 | 条件更新的并发分支用两次并发调用验证 |
| 真机 | 开发者工具 + iOS/Android 各一台 | 首帧、帧率、内存（30 分钟）、分包加载、广告、前后台切换 |

---

## 13. 可观测性与调试

| 项 | 做法 |
|---|---|
| 实时日志 | `wx.getRealtimeLogManager()` 包一层 `logger`，`info/warn/error` 分级；Web 实现为 `console` |
| 关键事件 | 启动耗时、首帧耗时、分包加载耗时、云函数耗时与错误码、同步冲突次数 |
| 性能探针 | Cocos 端用引擎自带的 `Profiler`（`cc.profiler`）采集帧率与 draw call，小游戏端在设置页提供「性能面板」入口（仅开发版显示）；`src/render/PerformanceMonitor` 是 three 专属，不进小游戏包 |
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
| T1 | 建 Cocos Creator 3.8 LTS 工程骨架 + engine 接入 spike（U14）：workspace 或构建期同步，跑通一个纯 TS import | 能启动的空场景 + 决策记录 | Cocos 内可调用 `src/engine` 的纯函数；无引擎源码副本 | 工具链已安装（Cocos Dashboard + Creator 3.8 LTS） |
| T2 | `platform/types.ts` + Web 实现（把 `saveRepository` 迁入）+ `tests/boundaries.test.ts` + `MAX_OFFLINE_GAME_SECONDS` 上提到 `src/engine/balance/constants.ts` | 平台层骨架 | 124 测试全过；Web 行为不变 | 无 |
| T3 | glb 导入验证（U15）：材质、顶点色、动画是否完整保留 | 导入决策与资源规范 | 一条现有鱼 glb 在 Cocos 场景中显示正确 | T1 |
| T4 | 移动优先渲染 spike（U16 + 帧率）：Bloom / 后处理可用性、像素比上限、透明层叠、鱼群合批 | 渲染档位与决策记录 | 中低端真机帧率达标；低档无后期 | T1、T3 |
| T5 | Cocos UI 最小闭环：场景 + Widget/Layout/Label/Sprite/ScrollView/Button + `state/` | 可玩的最小闭环 | 能喂食、换水、买鱼；触摸与滚动正常；`onHide/onShow` 离线结算正确 | T1、T2、T4 |
| T6 | 云开发环境 + 4 个云函数 + `sync/` 状态机 + 本地信封 | 云存档 | 换设备存档一致；两设备冲突弹层；断网可玩 | T5 |
| T7 | `engine.grantCoins` + 签到 UI + `RewardGate` 小游戏实现 + 两个广告位入口 | 签到与广告奖励 | 跨日、断签、重复点击、离线置灰；未看完不发；每日上限由云端判定；无广告时置灰 | T6、流量主开通 |
| T8 | 提审材料与配置：类目、自审报告、软著（视 U2）、`game.json` | 上线 | 审核通过 | T7、U2 |

T1 与 T2 可并行；T3 依赖 T1；T4 依赖 T1/T3；T5 在渲染与平台骨架就绪后开始。U14–U17 在「建工程时」逐项验证，U18 在真机首次启动时测；若 spike 触发 05 §4 的回退条件，按 ADR 切到方案 B。

**进度（2026-11-30）**

| 项 | 状态 | 说明 |
|---|---|---|
| T7 `engine.grantCoins` | 完成 | `Engine` 接口新增，`tests/grantCoins.test.ts` |
| T2 `MAX_OFFLINE_GAME_SECONDS` 上提 | 完成 | 移到 `balance/constants.ts`，`TankPage` 改为引用 |
| T6 纯逻辑部分（不依赖 Cocos） | 完成 | `src/sync/envelope.ts`（信封、`resolveState`、`unbookedCheckin`）；`cloud/functions/player/`（ping/save/checkin/adGrant）；`tests/sync.test.ts`、`tests/cloud.test.ts` |
| T2 `platform/types.ts` + Web 实现 + 边界测试 | 未开始 | 等 T1 定下 Cocos 工程 import 引擎的方式后再定 `platform/` 放哪一侧 |
| T1 Cocos 工程骨架 | 阻塞 | 本机未装 Cocos Dashboard / Creator 3.8，也未装微信开发者工具；AppID 已有 |
| T3–T5、T6 的 Cocos 侧接线、T7 签到 UI / RewardGate、T8 | 未开始 | 依赖 T1 |

---

## 16. 开放问题

| 编号 | 问题 | 影响 | 何时能回答 |
|---|---|---|---|
| U14 | Cocos Creator 3.8 工程能否直接 `import` 仓库内 `src/engine`（workspace 或 node_modules 方式），或必须同步拷贝 | 引擎接入方式、是否产生源码副本 | T1，见 05 §6 |
| U15 | Cocos 3.8 对 glb 的导入：材质、顶点色、动画是否完整保留 | 资源管线与视觉还原 | T3，见 05 §6 |
| U16 | Cocos 3.8 是否内置 Bloom 等后处理，或在移动端的可用性；`view` / `game.setFrameRate` 的像素比与帧率 API 细节 | 画质档位与移动端帧率 | T4，见 05 §6 |
| U17 | Cocos 3.8 的命令行构建（`--build platform=wechatgame`）是否可集成到脚本，减少手工点编辑器；Asset Bundle 加载接口用法 | 构建管线自动化 | 构建阶段，见 05 §6 |
| U18 | 引擎插件在「首次启动且本机无缓存」时的实际增量下载耗时 | 冷启动体验 | 真机，见 05 §6 |
| U13 | 云函数能否接收激励广告服务端回调 | 广告奖励能否做服务端校验 | 上线后 |
| U2 | 提审是否强制软著 | 上线时间 | 注册账号后在后台查看 |

---

## 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-30 | 初稿：实现级技术设计 |
| 2026-11-30 | 自评修正（见 04）：签到/广告后采纳服务端 rev（F-06）；新用户首次签到 add 分支（F-07）；广告跨天重置两步条件更新（F-08）；云函数显式 UTC+8（F-09）；`wx.cloud.init` 先于 ping（F-10）；离线结算改用 `fastForwardAsync` 并上提封顶常量（F-05）；`game/` 产物 gitignore（F-12）；画质升档改按真实帧率（F-13） |
| 2026-11-30 | 按选 A（Cocos）重写 §1/§2/§3/§4/§5/§6/§7/§11/§12/§15/§16；保留 §8/§9/§10/§13/§14 |
| 2026-11-30 | 实现阶段（见 04 F-18~F-21）：§8.2 集合改 `players`、服务端不再写 `state.coins`/抬 rev；§8.3 裁决表对齐 `resolveState` 实现，签到幂等改为 `lastCheckinDay` + `unbookedCheckin`；§9 四个云函数合并为单函数 `player` 按 action 路由；§15 增加进度表 |
