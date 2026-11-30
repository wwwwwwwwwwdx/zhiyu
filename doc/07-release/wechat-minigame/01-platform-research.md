# 微信小游戏平台约束调研

> 状态：草稿 ｜ 调研日期：2026-11-30 ｜ 适用范围：知鱼移植到微信小游戏端
>
> 标注约定：
> - **[已核实]** — 来自微信官方文档原文，附链接，可直接作为决策依据。
> - **[未核实]** — 未找到官方依据，或仅有社区/第三方说法。
> - **[冲突]** — 两处官方文档给出不一致的说法，需以后台实际提交页为准。

---

## 0. 摘要

1. **个人主体可以注册小游戏**，但一级类目只能是「游戏」，注册时勾选，之后不可修改、不可删除。
2. **个人主体没有内购通道。** 小游戏虚拟支付进件要求主体为个体工商户或企业，并具备版号与软著。个人只能走 IAA 备案，即声明「当前及未来均不需要开通虚拟支付」。
3. **变现只有广告，但这条路是通的。** 个人主体可开通流量主，官方开通条件（UV > 500 或游戏圈活跃）未设主体限制。真正的上限来自流量规模与广告触点数量，不来自主体形态。
4. **提审材料有不确定性。** IAA 路径下《游戏自审自查报告》必交；《计算机软件著作权登记证书》是否必交，官方两处文档说法不一致。
5. **运行环境没有 BOM/DOM**，界面只能画在 canvas 上。three.js 需使用移植版本，官方示例为 `threejs-miniprogram`。
6. **容量是硬约束。** 主包 ≤ 4M、全部代码包 ≤ 30M；本地缓存 10M（单 key 1M），因此存档必须上云才能跨设备。

---

## 1. 账号、主体与类目

| 项 | 结论 | 状态 |
|---|---|---|
| 个人主体能否注册小游戏 | 可以。个人主体仅被限制在二级类目选择上 | 已核实 |
| 一级类目 | 固定为「游戏」，注册时勾选，无法更换或删除；选错只能重新注册 | 已核实 |
| 二级类目 | 发布前可改（文化互动除外），发布后不可改；与游戏内容不符会在提审时驳回 | 已核实 |
| 个人主体受限类目 | 不支持「文化互动」「角色类」「牌类」三种 | 已核实 |
| 账号数量上限 | 同一微信账号 / 手机号 / 身份证，各自名下小程序需少于 5 个，任一超限则无法继续注册 | 已核实 |
| 管理员变更 | 个人主体的小游戏**不支持更换管理员**，需先将主体升级为企业 | 已核实 |
| 类目可逆性 | 一旦选择游戏类目，不可改为其他小程序类目 | 已核实 |

**对知鱼的影响：** 类目应选「游戏 - 休闲游戏」一类的二级类目。名称、头像、简介必须与「游戏」定位一致，不能写成「工具」「记录器」——因为类目不可逆，这一步相当于一次性定型。

来源：
- 类目设置 https://developers.weixin.qq.com/minigame/introduction/guide/type.html
- 企业主体创建小游戏与管理上限 https://developers.weixin.qq.com/community/minigame/doc/000226e8f08e20da1d14455026a408
- 平台运营规范（3.1 游戏类目选择规范）https://developers.weixin.qq.com/minigame/product/

---

## 2. 提审资质

| 路径 | 要求材料 | 状态 |
|---|---|---|
| IAA（不开通虚拟支付） | 《游戏自审自查报告》必交。IAA 备案时，仅在**游戏名称含英文或「软件」字样**，或**涉及品牌、公众人物合作**时，才需额外提交软著 | 已核实（2026-04-01 文档） |
| 早期官方口径 | 个人主体需提交《计算机软件著作权登记证书》+《游戏自审自查报告》，无需版号 | 已核实（2018 年文档，可能已过期） |
| 类目设置页提示 | 游戏类目小程序在提交代码审核时，需提交软著、自审自查报告等材料 | 已核实（页面文字） |
| IAP（开通虚拟支付） | 《网络游戏出版物号核发单》必填 + 软著必填 + 运营授权书（可选） | 已核实 |

**[冲突]** 最新 IAA 文档把软著降为条件性材料，但类目设置页与早期 Q&A 仍提示需提交软著。务实处理：**按最坏情况准备软著**。知鱼名称不含英文，若走 IAA 备案理论上可不交，但提审页面若强制要求，现场会被卡住。

来源：
- IAA 资质审核 https://developers.weixin.qq.com/minigame/introduction/guide/zzsh-iaa.html
- IAP 资质审核 https://developers.weixin.qq.com/minigame/introduction/guide/zzsh-iap.html
- 小游戏 Q&A（历史口径）https://developers.weixin.qq.com/community/minigame/doc/0008a6233cc930eaa367579bf51808

---

## 3. 变现通道

### 3.1 虚拟支付（内购）

| 条件 | 要求 | 状态 |
|---|---|---|
| 主体 | 个体工商户或企业，且小游戏已认证 | 已核实 |
| 实名认证 | 已接入中宣部实名认证系统 | 已核实 |
| 资质 | 版号 + 软著 + 自审自查报告 + 授权书 | 已核实 |

**结论：个人主体的小游戏不存在内购通道。** 个人虚拟支付只适用于「小程序 + 工具类目」形态，且明确写明「只做道具直购，不引入代币等额外功能」，不适用于小游戏。

来源：
- 小游戏虚拟支付进件 https://developers.weixin.qq.com/minigame/introduction/commercialization/virtual-payment/
- 个人主体虚拟支付（小程序）https://developers.weixin.qq.com/miniprogram/dev/platform-capabilities/business-capabilities/virtual-payment/person

### 3.2 IAA 备案

选择 IAA 即声明「小游戏当前及未来均不需要开通虚拟支付」，办理时限较 IAP 长。这意味着**上线后想加内购需要重新走备案**，不是补个资质就行。

来源：https://developers.weixin.qq.com/minigame/introduction/guide/zzsh-iaa.html

### 3.3 广告（流量主）

满足以下任一条件即可接入官方广告组件：

| 条件 | 内容 |
|---|---|
| 条件一 | 小程序累计独立访客（UV）> 500，且无刷粉与严重违规记录 |
| 条件二 | 开通内置游戏圈并产生有效活跃，且发布官方帖 5 篇 |
| 条件三 | 同主体名下已有小程序已开通流量主，并持续一个季度有变现、无违规 |

**[已核实]** 个人主体可以开通流量主。依据有三：开通条件文档只限定 UV 与违规记录，未设主体门槛；官方流量主财务 FAQ 中明确存在「个人类型账户收款」的结算规则，并对「个人主体的账号委托企业账户收款」给出现行限制，说明个人主体确实持有流量主账号；2018 年官方公告亦写明门槛为「累计独立访问用户不低于 1000」，同样无主体限制。

需要区分两件事：**开通资格**与**广告组件审核**。历史上出现的个人主体被驳回案例，驳回原因是「强制观看激励视频」「基础功能被广告阻断」，属于内容合规问题，不是主体资格问题。这恰好说明广告接入的合规约束比资格门槛更容易踩雷。

来源：
- 广告开通条件 https://developers.weixin.qq.com/minigame/introduction/commercialization/ad/
- 流量主财务结算 FAQ（个人类型收款、主体一致性校验）https://developers.weixin.qq.com/community/minigame/doc/000caa991c8e40258814e073269c09
- 个人主体提交广告组件被驳回的案例（内容合规问题）https://developers.weixin.qq.com/community/develop/doc/00042e5afb0ae0ffb85485e226ec00

### 3.4 运营红线（与商店设计直接相关）

- 虚拟商品必须接入虚拟支付，不得引导用户到 App、公众号、H5 完成支付。
- 小游戏虚拟道具支付仅限已获得出版审批的游戏。
- 广告不得阻碍基础功能使用：激励视频必须是可选入口，不得自动弹出、不得作为使用基础功能的前置条件。

**对知鱼的影响：** 第一阶段（个人主体、IAA）**商店里不能出现任何付费入口**，哪怕只是展示。否则提审风险很高。金币只能通过签到、广告、正常游玩获得。

来源：https://developers.weixin.qq.com/miniprogram/product/index.html

---

## 4. 运行环境与渲染

| 项 | 结论 | 状态 |
|---|---|---|
| BOM / DOM | 小游戏运行时没有 `window`、`document`、`localStorage`，只提供 `wx` API；`weapp-adapter` 的模拟不完整，官方不保证所有引擎无缝接入 | 已核实 |
| Canvas | 支持 `type="webgl"`，官方示例用 `threejs-miniprogram` 的 `createScopedThreejs(canvas)` | 已核实 |
| three.js 移植方案 | ① 官方 `threejs-miniprogram`（示例较老，功能裁剪）；② 社区 `three-platformize`（支持小游戏真机、GLTFLoader 含带纹理 GLB） | 已核实存在，兼容性未验证 |
| WebAssembly | 微信 8.0 之后原生 WebAssembly API 不可用，需 `WXWebAssembly`，且只支持包内 wasm。会影响 Draco / meshopt 压缩模型的解码 | 已核实（第三方文档陈述） |
| iOS 内存 | `three-platformize` 文档自述：3MB 模型在 iPhone 7 上反复打开 30 次会崩，dispose 不彻底 | 未核实（第三方自述） |

**对知鱼的直接影响：**
- `src/render/` 现有 2620 行里有 15 处浏览器 API 调用，`src/app/` 有 React + DOM。渲染层与外壳都必须经过适配或重写。
- 现有 glb 未经 Draco / meshopt 压缩（每条鱼约 190KB），在小游戏里不需要 wasm 解码器，反而降低风险。若后续为了压缩体积引入，要按 `WXWebAssembly` 走。
- iOS 内存是真实风险，需要在真机上做长时间压测，不能只在开发者工具里验证。

来源：
- 运行环境与适配 https://developers.weixin.qq.com/minigame/dev/guide/runtime/adapter.html
- 引擎接入 https://developers.weixin.qq.com/minigame/dev/guide/game-engine/cocos-laya-egret.html
- three.js 官方示例 https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/visionkit/base.html
- three-platformize https://www.jsdelivr.com/package/npm/three-platformize

---

## 5. 容量限制

| 限制项 | 数值 | 状态 |
|---|---|---|
| 主包 | ≤ 4M | 已核实 |
| 全部代码包（主包 + 分包） | ≤ 30M | 已核实 |
| 单个普通分包 | 不限大小 | 已核实 |
| 单个独立分包 | ≤ 4M | 已核实 |
| 本地上传文件白名单 | 含 `glb`、`gltf`、`png`、`jpg`、`mp4`、`mp3`，因此模型与贴图可直接进包 | 已核实 |
| 本地缓存 storage | 单 key ≤ 1M，总量 ≤ 10M，按微信用户维度隔离 | 已核实 |
| 文件系统（缓存文件 + 用户文件） | 合计 ≤ 200M，可申请提升至 1G | 已核实 |

### 与现有资源的对照

| 资产 | 体积 | 处理方式 |
|---|---|---|
| `models/fish` | 2.63M（12 条） | 进普通分包；首屏鱼可留主包 |
| `models/plants` | 0.27M（5 种） | 进普通分包 |
| `models/equipment` | 0.09M（8 种） | 进主包或分包 |
| `models/props` | 0.11M（4 种） | 进普通分包 |
| `backgrounds` | 6.85M（32 张，两套皮肤） | 进普通分包；或改从 CDN 下载，按需缓存 |
| `videos` | 2.79M（4 个） | 不进包，走 CDN 下载 |
| 合计 `public/` | 13.18M | 30M 总额够用，但主包 4M 必须严格控制 |

Web 构建产物参考：three 511KB、index 179KB、react 158KB、css 14KB。小游戏端不引入 React，可省掉 react 与路由的体积。

来源：
- 代码包 https://developers.weixin.qq.com/minigame/dev/guide/base-ability/code-package.html
- 分包加载 https://developers.weixin.qq.com/minigame/dev/guide/base-ability/subPackage/useSubPackage.html
- 本地缓存 https://developers.weixin.qq.com/minigame/dev/guide/base-ability/storage.html
- 文件系统 https://developers.weixin.qq.com/minigame/dev/guide/base-ability/file-system.html

---

## 6. 账号与数据

| 项 | 结论 | 状态 |
|---|---|---|
| 本地存储隔离 | storage 以微信用户维度隔离，同一设备不同微信用户、不同设备之间都不共享 | 已核实 |
| 跨设备存档 | 因此跨设备存档**必须**有云端存储，纯本地方案不成立 | 推论，已核实前提 |
| 云开发支持小游戏 | 支持，文档路径位于 `/minigame/dev/wxcloud/` | 已核实 |
| 云开发计费 | 基础套餐 19.9 元/月；2025-02-19 起，每个无云环境的小程序账号可建 1 个免费环境，上线后 15 天到期；活动截止 2026-12-31 | 已核实 |
| 云开发配额 | 数据库 2G、读 5 万/日、写 3 万/日；云函数 20 万次/月；单次出包 16M | 已核实 |
| 云函数直接取 openid | 云函数内可通过 `cloud.getWXContext()` 获取 openid，无需自建 code2session 服务 | 未核实（待实现时验证） |

**对知鱼的影响：** 云开发是当前成本最低的账号方案——不用自建服务器、不用备案域名、云函数里直接拿 openid。代价是上线 15 天后要转 19.9 元/月的付费环境，以及免费环境的其他功能限制。

来源：
- 云开发计费 https://developers.weixin.qq.com/minigame/dev/wxcloud/billing/price.html
- 云开发配额 https://developers.weixin.qq.com/minigame/dev/wxcloud/reference/quota.html

---

## 7. 未核实清单（需要实测或追官方答复）

| 编号 | 事项 | 影响 | 验证方式 |
|---|---|---|---|
| U1 | 广告填充率与人均 eCPM | 决定单个 UV 的变现效率，直接对应收入天花板 | 上线后看流量主后台数据；无公开参考值 |
| U2 | 提审时软著是否强制 | 决定上线前是否需先办软著（周期约 1-2 个月） | 后台提审页实际查看必填项 |
| ~~U3~~ | ~~现有 `Renderer.ts` 能否在 `three-platformize` 下跑通~~ | 已关闭：技术栈选 A（Cocos），`src/render` 不进小游戏包。替代问题见 05 的 U14–U16 | — |
| U4 | 云函数 `getWXContext` 取 openid 的实际行为 | 决定账号方案是否需要自建服务端 | M4 实现时验证 |
| U5 | 主包 4M 能否容纳 three + 引擎 + 首屏 | 决定首屏体验 | 构建后实测包体积 |
| U6 | 后台是否允许「养鱼养成」题材选休闲游戏类目 | 决定能否过审 | 提审实测，类目不可逆 |
| U7 | iOS 长时间运行的内存表现 | 决定是否需要资源分级加载与降级 | 真机压测 |

---

## 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-30 | 初稿，完成平台约束调研 |
| 2026-11-30 | 修正：流量主开通资格由「未核实」改为「已核实（个人主体可开）」，并区分开通资格与广告组件内容审核两类问题；U1 改为 eCPM |
