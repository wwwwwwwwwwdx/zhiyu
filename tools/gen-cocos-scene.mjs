// 生成 Cocos 场景文件：一个挂了 TankController 的节点 + 相机 + 光照。
// 用脚本构造避免手动在编辑器里拖拽（TankController 会在 onLoad 里自动建 HUD、加载鱼）。
// 用法：node tools/gen-cocos-scene.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const PROJ = 'D:/software/CocosProject/zhiyu';
const SCENE_PATH = resolve(PROJ, 'assets/scenes/Tank.scene');
const META_PATH = SCENE_PATH + '.meta';

// 读 TankController 的 uuid（Cocos 用 uuid 把脚本组件绑定到场景）
const scriptMeta = JSON.parse(readFileSync(resolve(PROJ, 'assets/scripts/game/TankController.ts.meta'), 'utf8'));
const scriptUuid = scriptMeta.uuid;

// 分段式场景：每段一个对象，用 __id__ 交叉引用（Cocos 3.x 格式）
let id = 0;
const seg = {};
const push = (obj) => { seg[id] = obj; return id++; };

const sceneObjId = push({ __type__: 'cc.Scene', _name: 'Tank', _objFlags: 0, _parent: null, _children: [], _active: true, _components: [], _prefab: null });
const sceneAssetId = push({ __type__: 'cc.SceneAsset', _name: 'Tank', _objFlags: 0, _native: '', scene: { __id__: sceneObjId } });

// 相机节点
const camNodeId = push({
  __type__: 'cc.Node', _name: 'Main Camera', _objFlags: 0,
  _parent: { __id__: sceneObjId }, _children: [], _active: true,
  _components: null, _prefab: null,
  _lpos: { __type__: 'cc.Vec3', x: 0, y: 0, z: 10 },
  _lrot: { __type__: 'cc.Quat', x: 0, y: 0, z: 0, w: 1 },
  _lscale: { __type__: 'cc.Vec3', x: 1, y: 1, z: 1 },
  _id: 'camera-node',
});
const camCompId = push({
  __type__: 'cc.Camera', _name: '', _objFlags: 0, node: { __id__: camNodeId },
  _enabled: true, __prefab: null, _projection: 1, _priority: 0, _fov: 45,
  _fovAxis: 0, _orthoHeight: 5, _near: 0.1, _far: 1000,
  _color: { __type__: 'cc.Color', r: 30, g: 40, b: 50, a: 255 },
  _depth: 1, _id: 'camera-comp',
});
seg[camNodeId]._components = [{ __id__: camCompId }];

// 光照节点
const lightNodeId = push({
  __type__: 'cc.Node', _name: 'Main Light', _objFlags: 0,
  _parent: { __id__: sceneObjId }, _children: [], _active: true,
  _components: null, _prefab: null,
  _lpos: { __type__: 'cc.Vec3', x: -3, y: 5, z: 5 },
  _lrot: { __type__: 'cc.Quat', x: -0.22, y: 0.3, z: 0, w: 0.93 },
  _lscale: { __type__: 'cc.Vec3', x: 1, y: 1, z: 1 },
  _id: 'light-node',
});
const lightCompId = push({
  __type__: 'cc.DirectionalLight', _name: '', _objFlags: 0, node: { __id__: lightNodeId },
  _enabled: true, __prefab: null,
  _color: { __type__: 'cc.Color', r: 255, g: 255, b: 255, a: 255 },
  _illuminance: 100000, _id: 'light-comp',
});
seg[lightNodeId]._components = [{ __id__: lightCompId }];

// 游戏主控节点：挂 TankController（用脚本 uuid 绑定）
const gameNodeId = push({
  __type__: 'cc.Node', _name: 'GameRoot', _objFlags: 0,
  _parent: { __id__: sceneObjId }, _children: [], _active: true,
  _components: null, _prefab: null,
  _lpos: { __type__: 'cc.Vec3', x: 0, y: 0, z: 0 },
  _lrot: { __type__: 'cc.Quat', x: 0, y: 0, z: 0, w: 1 },
  _lscale: { __type__: 'cc.Vec3', x: 1, y: 1, z: 1 },
  _id: 'game-root',
});
const controllerId = push({
  __type__: scriptUuid,
  _name: '', _objFlags: 0, node: { __id__: gameNodeId },
  _enabled: true, __prefab: null, _id: 'tank-controller',
});
seg[gameNodeId]._components = [{ __id__: controllerId }];

seg[sceneObjId]._children = [{ __id__: camNodeId }, { __id__: lightNodeId }, { __id__: gameNodeId }];
seg[sceneObjId]._globals = { __id__: push({
  __type__: 'cc.SceneGlobals',
  ambient: { __type__: 'cc.AmbientInfo', skyColor: { __type__: 'cc.Vec3', x: 0.2, y: 0.3, z: 0.4 } },
}) };

// 场景 meta（uuid 固定，Cocos 靠它识别资源）
const sceneUuid = 'a1b2c3d4-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const meta = {
  ver: '4.0.24', importer: 'scene', imported: true, uuid: sceneUuid,
  files: [], subMetas: {}, userData: {},
};

writeFileSync(SCENE_PATH, JSON.stringify(seg));
writeFileSync(META_PATH, JSON.stringify(meta, null, 2));
console.log(`[gen-scene] 场景已生成: ${SCENE_PATH}`);
console.log(`[gen-scene] TankController uuid: ${scriptUuid}`);
console.log('[gen-scene] 在 Cocos 里打开 assets/scenes/Tank.scene 即可看到游戏');
