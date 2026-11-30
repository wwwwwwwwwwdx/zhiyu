# 微信小游戏端技术方案

> 状态：草稿 ｜ 日期：2026-11-30 ｜ 关联：[01-platform-research.md](01-platform-research.md)
>
> 前提：主体为个人；形态为小游戏；变现走 IAA（签到 + 广告），不接内购。

---

## 0. 决策摘要

| 编号 | 决策 | 理由 |
|---|---|---|
| D1 | 单仓库双入口，不复制引擎 | `src/engine` 26 条 import 全为内部相对路径，零浏览器依赖，可原样复用；复制会立刻产生两份数值，鱼价与氮循环参数迟早不一致 |
| D2 | 新增平台抽象层，`engine` / `render` 不改逻辑 | 平台差异集中在 app 层注入，Web 端零回归风险 |
| D3 | 小游戏端不出现任何付费入口 | 个人主体无内购通道；商店出现付费入口会显著提高提审驳回概率 |
| D4 | 账号走 `wx.login` + 云开发，云函数内取 openid | 免自建服务器、免域名备案、免 code2session；上线后 15 天转 19.9 元/月 |
| D5 | 金币与签到以云端为准 | 本地时间可改；签到若客户端算，等于把发币权交给玩家 |
| D6 | Web 端保留本地存档，暂不接入账号 | Web 无微信登录，做账号需自建服务端；先不为此扩范围 |

---

## 1. 现状盘点

| 层 | 文件数 / 行数 | 浏览器依赖 | 小游戏端处理 |
|---|---|---|---|
| `engine` | 15 / 1227 | 0 处 | 原样复用 |
| `render` | 9 / 2620 | 15 处 | 走适配层，能否复用待 spike 验证 |
| `app` | 9 / 2215 | React + DOM | 整体重写为 canvas 外壳 |
| `persistence` | 2 / 187 | IndexedDB (`idb`) | 替换为 wx storage + 云存档 |
| `payment` | 1 / 24 | 无 | 新增「不可购买」与「广告换金币」两个实现 |

引擎不需要任何改造的证据：`src/engine` 内全部 import 为目标相对路径，`PaymentGateway` 已是注入式接口（`engine.ts:349` 调用 `gateway.purchase`）。

**必须注意的经济漏洞：** 现有「每日陪伴奖励」按**游戏日**发放（`engine.ts:92`，`currentDay = floor(gameTime / GAME_DAY)`），而 `TIME_SCALE = 60`（现实 1 秒 = 游戏 60 秒），即 1 游戏日 = 24 分钟现实时间。当前实际是**每 24 分钟发 40 金币**，一天可领约 60 次。这套逻辑不能直接当签到用。

---

## 2. 目录结构

```
zhiyu/
├─ src/
│  ├─ engine/                 # 共享，不改
│  ├─ render/                 # 共享，仅替换资源加载入口
│  ├─ platform/               # 新增：平台抽象接口 + 两套实现
│  │  ├─ types.ts             # 接口定义
│  │  ├─ web/                 # IndexedDB / fetch / URL 加载 / raf
│  │  └─ minigame/            # wx storage / wx.request / wx.downloadFile / wx raf
│  ├─ app/                    # Web 外壳，原样保留
│  └─ game/                   # 新增：小游戏外壳（canvas UI）
│     ├─ main.ts              # 启动、场景装配
│     ├─ ui/                  # canvas 组件：面板、按钮、列表、滚动
│     ├─ scenes/              # 缸 / 商店 / 图鉴 / 签到 / 设置
│     └─ platform.ts          # 注入 minigame 实现
├─ game/                      # 小游戏工程根（上传用）
│  ├─ game.js                 # 入口（IIFE，含 weapp-adapter）
│  ├─ game.json               # 分包与窗口配置
│  └─ project.config.json     # AppID 等
├─ tools/build-game.mjs       # 小游戏构建：vite 产物 → 单文件 IIFE + 资源拷贝
└─ doc/07-release/wechat-minigame/
```

**为什么不移动 `src/app`：** 移动需要改全部相对路径与构建配置，回归面大且收益为零。新增目录不改动现有入口，Web 端行为完全不变。

---

## 3. 平台抽象层

`src/platform/types.ts` 定义六个接口，两套实现分别落在 `web/` 与 `minigame/`：

```ts
export interface StorageAdapter {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface HttpAdapter {
  // 云函数 / 后端统一走这里
  post<T>(path: string, body: unknown): Promise<T>;
}

export interface AssetSource {
  // Web: 直接返回 public URL；小游戏: 先 downloadFile 到本地再返回路径
  resolve(relPath: string): Promise<string>;
}

export interface Clock {
  now(): number;            // 毫秒
  frame(cb: (dtMs: number) => void): () => void;
}

export interface AuthProvider {
  // Web: 返回 null；小游戏: wx.login → 云函数 → openid
  signIn(): Promise<{ userId: string; token?: string } | null>;
}

export interface RewardGate {
  // Web: 直接发放；小游戏: 拉起激励视频，看完才发
  grant(amount: number, reason: string): Promise<boolean>;
}
```

约束：`engine` 与 `render` 只允许从 `platform/types.ts` 引入**类型**，不允许引入具体实现，避免两端各绑一份代码。

---

## 4. 账户体系

### 4.1 登录与存档时序

```
启动
 └─ wx.login()                    拿到 code
 └─ 云函数 login(code)            getWXContext() → openid、unionid
 └─ 云数据库读 saves/{openid}     无则新建
 └─ 本地缓存读 saves/current      对比 savedAt
     ├─ 本地新 → 本地为准，异步回写云端
     └─ 云端新 → 云端覆盖本地
 └─ 引擎初始化（PersistedState 直接喂给 createEngine）
```

### 4.2 数据模型

云数据库集合 `saves`，文档 `_id = openid`：

| 字段 | 类型 | 说明 |
|---|---|---|
| `state` | string | `PersistedState` 序列化后的 JSON（压缩后约 2-8KB） |
| `savedAt` | number | 客户端写入时间戳 |
| `serverSavedAt` | number | 云函数写入时间，用于防篡改排序 |
| `coins` | number | 金币余额镜像，供云函数校验 |
| `lastCheckInDay` | string | `YYYY-MM-DD`，服务器时区 |
| `streak` | number | 连续签到天数 |

拆出 `coins` 与 `lastCheckInDay` 单独存，是因为这两项必须能脱离 `state` 被云函数读写——不能每次发币都解析整份存档。

### 4.3 权威边界

| 数据 | 权威方 | 说明 |
|---|---|---|
| 签到、金币发放 | 云函数 | 客户端只发起请求，结果落盘 |
| 水流、氮循环、鱼的状态 | 客户端引擎 | 纯模拟，无经济价值，不必上云 |
| 购买（未来） | 云函数 | 现在不实现 |
| 图鉴、成就 | 客户端 | 由引擎根据缸内状态推导，云端存快照 |

**关键取舍：** 缸内模拟不上云。把每秒 tick 送到云端既贵又没必要，它是可重建的——存档里有 `fishes`/`plants`/`water`/`gameTime`，重放即可。

---

## 5. 签到与经济

### 5.1 签到设计

以**真实自然日**为准（服务器时区），与游戏内时间解耦：

| 天 | 金币 |
|---|---|
| 1 | 30 |
| 2 | 40 |
| 3 | 50 |
| 4 | 60 |
| 5 | 70 |
| 6 | 80 |
| 7 | 150 |
| 断签 | 回到第 1 天，不清零金币 |

一个月满签约 30 + 40 + 50 + 60 + 70 + 80 + 150 ≈ 480，加四周循环 ≈ 1900-2000 金币。对照现有物价（孔雀鱼 12、斗鱼 30、装备 8 种），这个量级大约能支撑每月买 1-2 条中档鱼，属于「维持留存但不破坏节奏」。

### 5.2 与现有每日奖励的关系（必须处理）

现有 `lastDailyRewardDay` 是**每 24 分钟**发 40 金币。上线小游戏端后会出现「签到 30 金币」和「挂机 24 分钟 40 金币」并存，前者的意义会被稀释。三种处理：

| 方案 | 做法 | 代价 |
|---|---|---|
| A（推荐） | 保留游戏内每日奖励但下调至 10 金币，作为「陪伴感」而非「收入」 | 改一个常量，需重跑数值测试 |
| B | 删掉，全部走签到与广告 | 破坏现有「零氪可持续」的承诺 |
| C | 保留原样 | 签到形同虚设，不建议 |

### 5.3 广告接入

第一阶段只做**激励视频**，场景限定为「签到补签」与「金币加速」，且必须是用户主动点击才触发：

- 不开屏弹、不自动弹、不阻断任何基础功能。
- 每自然日限次（建议 3-5 次），限额在云函数里判，客户端只展示剩余次数。
- 插屏广告第一阶段不接——养鱼是低刺激场景，插屏对留存伤害大于收益。

---

## 6. 商店与商品结构

### 6.1 现状

`src/engine/balance/paidShop.ts` 四个商品：`pack-small` 6 元 500 金币、`pack-medium` 12 元 1200、`pack-large` 30 元 3500、`monthly-pass` 18 元 30 天每日 60 金币。全部走 `MockPaymentGateway`。

### 6.2 改造方向

按「金币包 → 道具直购」调整目录结构，但**先不接任何支付通道**：

```ts
// 建议形态（示意）
export type ShopItem = {
  id: string;
  name: string;
  costCoins: number;        // 金币价，本期唯一支付方式
  purchasable: false;       // 人民币购买：本期恒为 false
  grant: { kind: 'fish' | 'plant' | 'equipment' | 'skin'; ref: string };
};
```

- 商店只展示「用金币买道具」。
- `monthlyPass` 字段与月卡逻辑本期保留在类型里，但不给入口——删字段会触发存档迁移，成本大于收益。
- 未来若主体升级为企业并取得版号，再补虚拟支付，此时 `purchasable` 才可能为 true。

### 6.3 为什么不做「金币包 + 免费金币双通道」

个人虚拟支付文档明确「只做道具直购，不引入代币等额外功能」。虽然该文档对应的是小程序形态，但同一条红线在审核语境下对小游戏同样适用。直接卖金币等于卖代币，风险不值得冒。

---

## 7. 界面方案（canvas）

小游戏没有 DOM，React 那 2215 行不可用。建议：

| 项 | 选择 | 理由 |
|---|---|---|
| 渲染方式 | 单个 WebGL canvas 做 3D；2D UI 叠一个 2D canvas（`wx.createCanvas()` 可创建多个离屏与上屏 canvas） | 3D 与 UI 刷新频率不同，分开避免每帧重绘文字 |
| UI 组件 | 自绘：`Panel` / `Button` / `List`（带惯性滚动）/ `Modal` | 不引入 React canvas 渲染器，避免多一层适配风险 |
| 交互 | `wx.onTouchStart/Move/End`，坐标换算到 UI 坐标系 | 与 Web 的 pointer 事件抽象成同一套 `InputEvent` |
| 字体 | 系统字体，字号 ≥ 24px（按逻辑分辨率） | 小屏可读性 |

页面与现有 Web 端一一对应，保证两端认知一致：

```
缸（主场景）
 ├─ 底部栏：商店 / 图鉴 / 装备 / 设置
 ├─ 右侧：水质面板（可折叠）
 └─ 弹层：签到、事件提示、卡册详情
```

**UI 工作量估计：** Web 端 2215 行里，页面布局约 60% 可以复用到 canvas 组件的构建逻辑（数据 → 视图），但绘制与命中检测是全新代码。粗估 1000-1500 行新代码。

---

## 8. 资源与分包

| 包 | 内容 | 预估体积 |
|---|---|---|
| 主包 | 引擎、three、canvas UI 框架、首屏 1-2 条鱼、1 个布景 | 需压到 4M 以内，构建后实测 |
| 分包 A（普通，不限） | 其余 11 条鱼 + 5 种水草 | ~2.4M |
| 分包 B（普通，不限） | backgrounds 32 张 | 6.85M |
| 远程 | videos 4 个 | 2.79M，走 `wx.downloadFile` 缓存 |

主包风险最高：three 未压缩构建产物已 511KB，加引擎与 UI 框架后余量不大。若超标，第一步是把 three 的 `examples/jsm` 按需裁剪（只保留 GLTFLoader、OrbitControls 所需部分），第二步是把首屏鱼改为分包预下载（`wx.preDownloadSubpackage`）。

---

## 9. 里程碑

| 阶段 | 内容 | 验收标准 | 前置 |
|---|---|---|---|
| M1 | 平台抽象层 + 目录骨架 | Web 端 124 个测试全过、构建产物体积不变 | 无 |
| M2 | 渲染 spike | 开发者工具 + 真机各渲染出 1 条现有 glb，帧率 ≥ 30fps | 微信开发者工具、AppID |
| M3 | canvas 外壳最小闭环 | 缸可看、可喂食、商店可买鱼 | M2 |
| M4 | 账号与云存档 | 换设备登录后存档一致；改本地时间刷不出金币 | 云开发环境 |
| M5 | 签到 + 激励视频 | 断签重算正确；广告限次由云端判定 | 流量主开通 |
| M6 | 提审上线 | 备案完成、资质齐全、审核通过 | 软著/自审报告 |

M1 与 M2 互不阻塞，可以并行。M4 依赖云开发环境创建，建议尽早建（免费环境有 15 天到期限制，注意别在开发期就起算）。

---

## 10. 风险

| 编号 | 风险 | 影响 | 应对 |
|---|---|---|---|
| R1 | 个人主体不能开通流量主（U1） | 小游戏端零收入 | 上线后立刻实测；不行则回到「纯纪念品」定位，不指望变现 |
| R2 | 提审强制软著（U2） | 上线推迟 1-2 个月 | 尽早启动软著申请，材料一次备齐 |
| R3 | 类目不可逆（U6） | 选错只能重新注册账号 | 注册前先把游戏简介、截图、玩法写成「休闲游戏」口径 |
| R4 | 主包 4M 超标（U5） | 首屏加载慢或必须砍资源 | 裁剪 three、首屏只留 1 条鱼 |
| R5 | iOS 内存崩溃（U7） | 长时间游玩闪退 | 资源分级加载 + 切场景 dispose + 真机 30 分钟压测 |
| R6 | 云端存档冲突 | 玩家丢进度（最伤留存） | 双时间戳（本地 + 服务器）取新；保留上一版快照可回滚 |
| R7 | 云开发上线 15 天到期 | 到期未付费会停服 | 上线前把环境转付费，19.9 元/月 |
| R8 | 签到与游戏内每日奖励重叠 | 金币产出失衡 | 按 5.2 方案 A 下调每日奖励 |

---

## 11. 待拍板

| 编号 | 问题 | 选项 | 建议 |
|---|---|---|---|
| Q1 | Web 端要不要账号 | ①不做，仅本地存档 ②做手机号/邮箱账号（需自建服务端） | ①，本期不扩范围 |
| Q2 | 签到与每日奖励是否合并 | A 下调至 10 金币 / B 删除 / C 保留 | A |
| Q3 | 月卡是否彻底下线 | 保留字段不给入口 / 完全删除 | 保留字段 |
| Q4 | 首屏是否只留 1 条鱼 | 是 / 否（尝试 2 条） | 先按 1 条做，实测后有空间再加 |

---

## 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-30 | 初稿：架构、账户、经济、里程碑与风险 |
