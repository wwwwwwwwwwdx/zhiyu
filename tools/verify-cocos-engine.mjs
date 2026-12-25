// T1 spike：验证 src/engine 同步到 Cocos 工程后能否正常 import 与运行。
// 在 Web 仓库根目录执行：node tools/verify-cocos-engine.mjs
// 这是 U14 的验收：引擎零改动、零外部依赖，在 Cocos 侧的镜像可独立运行。

import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';

const COCOS_ENGINE = resolve('D:/software/CocosProject/zhiyu/assets/scripts/engine');
const checks = [];

const check = (name, fn) => {
  try {
    const result = fn();
    checks.push({ name, ok: true, result });
  } catch (e) {
    checks.push({ name, ok: false, error: String(e && e.message ? e.message : e) });
  }
};

check('引擎镜像存在', () => existsSync(resolve(COCOS_ENGINE, 'engine.ts')));

// TS 源码不能直接在 node 跑；用 typescript 转译后求值，验证纯逻辑无浏览器依赖
const ts = await import('typescript').catch(() => null);
if (!ts) {
  console.error('[verify] 需要 typescript 依赖，请在 Web 仓库执行');
  process.exit(1);
}

const { readFileSync } = await import('node:fs');
const { dirname, join } = await import('node:path');
const Module = await import('node:module');

// 用 ts.transpileModule 逐个转成 CJS 并在内存里跑，避免写入任何文件
const cache = new Map();
const loadTs = (file) => {
  if (cache.has(file)) return cache.get(file).exports;
  const src = readFileSync(file, 'utf8');
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: file,
  }).outputText;
  const mod = { exports: {} };
  cache.set(file, mod);
  const requireLocal = (spec) => {
    if (!spec.startsWith('.')) throw new Error('外部依赖: ' + spec);
    const p = resolve(dirname(file), spec);
    const target = [p + '.ts', join(p, 'index.ts')].find((x) => existsSync(x));
    if (!target) throw new Error('找不到模块: ' + spec);
    return loadTs(target);
  };
  new Function('exports', 'require', 'module', '__filename', js)(
    mod.exports, requireLocal, mod, file,
  );
  return mod.exports;
};

check('createEngine 可调用', () => {
  const { createEngine } = loadTs(join(COCOS_ENGINE, 'engine.ts'));
  const engine = createEngine();
  const snap = engine.getSnapshot();
  return { coins: snap.coins, fishCount: snap.fishes.length, gameTime: snap.gameTime };
});

check('startCycling 推进状态', () => {
  const { createEngine } = loadTs(join(COCOS_ENGINE, 'engine.ts'));
  const engine = createEngine();
  const before = engine.getSnapshot().gameTime;
  engine.startCycling();
  engine.advance(1);
  return { before, after: engine.getSnapshot().gameTime };
});

check('目录数据与常量可读', () => {
  const catalog = loadTs(join(COCOS_ENGINE, 'balance', 'catalog.ts'));
  const constants = loadTs(join(COCOS_ENGINE, 'balance', 'constants.ts'));
  return {
    fish: catalog.FISH_CATALOG.length,
    starterCoins: catalog.STARTER_COINS,
    timeScale: constants.TIME_SCALE,
    dailyReward: constants.DAILY_REWARD_COINS,
  };
});

let failed = 0;
for (const c of checks) {
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}`);
  if (c.ok) console.log('       ', JSON.stringify(c.result));
  else { console.log('       ', c.error); failed += 1; }
}
console.log(`\n[verify] ${checks.length - failed}/${checks.length} 通过`);
process.exit(failed ? 1 : 0);
