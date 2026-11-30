# 技术栈决策：小游戏端渲染与 UI 方案

> 状态：待确认 ｜ 日期：2026-11-30 ｜ 类型：ADR（架构决策记录）
>
> 触发：用户在 2026-11-30 明确两点——① 每日陪伴奖励下调（已执行：`DAILY_REWARD_COINS` 40 → 10，124 测试通过）；② 小游戏端技术栈**以小程序最佳匹配为准，不强制复用 Web 端**，优先级是用户体验、流畅度、性能开销。
>
> 本决策取代 [03-technical-design.md](03-technical-design.md) 中「强制复用现有 `Renderer`」的前提（§3 分层、§5 渲染接入、§7 UI 合成）。

---

## 1. 决策问题

在「不再要求复用 Web 渲染层」的前提下，小游戏端用什么引擎与 UI 方案，能在微信里做到：冷启动快、UI 操作顺、帧率稳、包体小，同时一个人 + AI 能把它做出来。

## 2. 候选方案

| 方案 | 内容 | 结论 |
|---|---|---|
| A. Cocos Creator 3.8 LTS | 小游戏端用 Cocos 新建工程；引擎（`src/engine`）作为纯 TS 模块引入；3D 与 UI 都在 Cocos 内完成 | **推荐** |
| B. three.js 移动优先重写 | 继续用 three，但不复用现有 `Renderer.ts`，为小游戏写一套无后期管线、低像素比的渲染；UI 自绘 canvas | 备选（回退路径） |
| C. 复用现有 `Renderer`（03 原方案） | 通过 `RenderHost` 把 1910 行桌面管线塞进小游戏 | 否决：桌面管线（Bloom + MSAA HalfFloat + PMREM）正是移动端的性能负担；用户已解除复用约束 |
| D. Unity / UE 转换 | Unity WebGL → 小游戏转换方案 | 否决：wasm 约 30M、压缩后约 6M，启动要先下载并编译 wasm，与「冷启动快」直接冲突（官方 WasmSplit 文档数据） |

## 3. 评估

评分是工程判断，不是实测；**证据**列只写本轮核实到的事实。

| 维度 | A. Cocos Creator 3.8 | B. three.js 移动优先 | 证据 / 说明 |
|---|---|---|---|
| 引擎代码是否计入主包、是否跨游戏缓存 | **否 / 是**：Cocos 在微信官方「游戏引擎插件」列表内，引擎由微信客户端缓存，首启可复用或增量下载 | **是 / 否**：官方插件列表只有 Cocos、LayaAir、白鹭，没有 three | [插件列表](https://developers.weixin.qq.com/minigame/dev/guide/base-ability/plugins.html) · [引擎插件机制](https://developers.weixin.qq.com/minigame/dev/guide/base-ability/game-engine-plugin) |
| 分包 | Asset Bundle 勾选「小游戏分包」即自动生成 `game.json` 的 `subpackages` | 手工维护目录、`game.json` 与加载时机 | [Cocos 分包](https://docs.cocos.com/creator/3.8/manual/zh/editor/publish/subpackage.html) |
| 主包约束 | 主包 ≤ 4M，**含代码与资源**；包内资源在启动时一次性加载完再进页面 | 同左（平台规则，与引擎无关） | [Cocos 发布微信小游戏](https://docs.cocos.com/creator/3.0/manual/zh/editor/publish/publish-wechatgame.html) |
| UI 系统 | 引擎自带 2D UI、布局、滚动、文本渲染、Tween（未在本轮核实具体版本能力） | **全部自绘**：按钮、列表、滚动惯性、文本换行、动效，预估 1200-1800 行且易出现滚动卡顿与文字发虚 | 03 §7 |
| 渲染性能上限 | 同一 WebGL，无先天优势；但自带的合批、资源释放、LOD 工具是现成的 | 同一 WebGL；性能工具需自建（现有 `PerformanceMonitor` 可复用） | 性能主要取决于我们的渲染路径（后期、像素比、透明层叠），不是引擎品牌 |
| JS 解析体积 | 引擎约 MB 级，插件缓存后仍需解析 | three 约 0.5M，解析更快 | B 在这一项占优 |
| 视觉定制（玻璃、水体、光束） | Cocos Effect 语法，AI 熟悉度低于 GLSL/three | three 的 `ShaderMaterial` 与现有写法接近，`fishMotion`、水草摆动等纯数学模块可直接搬 | B 在这一项占优 |
| 资产管线 | Blender → glb → 编辑器导入（glb 导入支持情况 **未核实**） | Blender → glb → 直接 `parse` 加载，与现有规范一致 | 两者都可行，B 更贴近现状 |
| 开发效率与 AI 协作 | 编辑器工作流：场景/prefab/meta 文件；AI 可写全部 TS 组件，节点树也可纯代码构建，但构建发布需要操作编辑器 | 纯代码，与现有仓库一致，AI 协作效率最高 | B 明显占优 |
| 平台适配与踩坑成本 | 引擎团队已消化大部分平台差异 | 需依赖 `three-platformize` 之类的社区移植，版本跟随风险（U11/U12） | A 占优 |

## 4. 推荐：A（Cocos Creator 3.8 LTS），附带前提

**为什么是 A 而不是 B**

1. 用户明确的优先级是「小程序最佳匹配 + 流畅 + 低开销」。在这三项上，A 有两个 B 拿不到的硬优势：引擎插件缓存（直接影响冷启动与主包预算）、成熟的 UI 系统（直接影响操作手感，而 UI 自绘是小游戏里最常见的卡顿来源）。
2. B 的优势是开发效率与视觉定制自由度。这些优势对「一个人 + AI」很重要，但它们是**开发期**的成本，不是**用户期**的体验。按用户给的优先级排序，应让位于 A。
3. 引擎品牌对帧率的影响远小于渲染路径设计。无论选哪个，「无桌面后期管线、像素比上限 1-1.5、控制透明层叠、鱼群合批」这些移动优先原则都要执行，A 不会在这点上吃亏。

**必须接受的前提（否则应选 B）**

| 前提 | 说明 |
|---|---|
| 接受编辑器工作流 | 构建发布、资源导入、真机预览都要在 Cocos Creator 里操作。AI 可以写代码，但不能替你点编辑器 |
| 安装新工具链 | Cocos Dashboard + Creator 3.8 LTS，体积在 GB 级 |
| 仓库里出现编辑器元数据 | `.meta`、场景与 prefab 的 JSON，提交时需要忽略或接受其 diff 噪音 |
| 动效与视觉用 Cocos 的方式重做 | 卡册揭示动效、玻璃、水体、光束都要用 Cocos 的 Tween / Effect 重写，不是搬运 |

**引擎仍然复用，但方式变了**

`src/engine` 是纯 TS、零平台依赖、有 124 个测试覆盖——复用它不是「迁就 Web」，而是不重写已经验证过的东西。接入 Cocos 的方式：把 `src/engine` 作为独立包（npm workspace 或构建期同步到 Cocos 工程的 `assets/scripts/engine/`），由 Cocos 脚本 `import`。`PersistedState` 与迁移链原样保留，两端存档互通。具体 import 路径支持情况在 spike 验证（U14）。

**回退到 B 的触发条件**

- Spike 证明 Cocos 3.8 在中低端 Android 上跑现有规模的场景（玻璃 + 水体 + 12 条鱼 + 水草）帧率不达标，且 three 移动优先方案在同类机型上明显更好；
- Cocos 的 glb 导入丢失现有材质或顶点色；
- 编辑器工作流在实际推进中造成连续阻塞。

## 5. 对既有文档的影响

| 文档 | 影响 |
|---|---|
| 03 §3 分层与依赖规则 | 作废。不再有 `RenderHost` 与 `src/game` canvas 外壳；改为 `src/engine`（共享包）+ Cocos 工程 |
| 03 §5 渲染接入 | 作废。按 Cocos 的渲染管线重新设计，移动优先原则保留 |
| 03 §7 canvas UI 框架 | 作废。改用 Cocos UI |
| 03 §11 构建管线 | 重写。由 Cocos 构建发布面板 / 命令行产出，体积校验脚本保留 |
| 03 §4、§6.3、§8、§9、§10、§12-14 | **保留**。平台层接口、前后台切换、存档同步状态机、云函数契约、广告封装、测试策略、可观测性、防作弊边界与引擎无关 |
| 02 §5.2 | Q2 已拍板：方案 A，每日奖励 40 → 10 |

## 6. 本轮新开放的问题

| 编号 | 问题 | 何时能答 |
|---|---|---|
| U14 | Cocos Creator 3.8 工程能否直接 `import` 仓库内 `src/engine`（workspace 或 node_modules 方式），或必须同步拷贝 | 建工程时 |
| U15 | Cocos 3.8 对 glb 的导入：材质、顶点色、动画是否完整保留 | 建工程时 |
| U16 | Cocos 3.8 是否内置 Bloom 等后处理，或在移动端的可用性 | 建工程时 |
| U17 | Cocos 3.8 的命令行构建（`--build platform=wechatgame`）是否可集成到脚本，减少手工点编辑器 | 建工程时 |
| U18 | 引擎插件在「首次启动且本机无缓存」时的实际增量下载耗时 | 真机 |

## 7. 待用户确认

1. 是否接受「编辑器工作流」这个前提——这是选 A 唯一的硬条件。
2. 确认后我将：把 03 重写为 Cocos 版本（渲染、UI、构建三节），并建 `minigame/` 工程骨架与 spike 清单。

---

## 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-30 | 初稿：候选方案、评估、推荐 A 及前提、对 03 的影响 |
