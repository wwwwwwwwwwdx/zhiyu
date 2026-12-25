import { describe, it, expect } from 'vitest';

// 平台边界的静态守卫：用源码文本扫描代替 ESLint 新依赖（03 §3）。
// 目的不是替代类型检查，而是防止「往纯引擎里塞一句 localStorage」这类
// 无声漂移——Web 端跑得好好的，小游戏端却在运行时崩掉。
//
// 用 Vite 的 glob + ?raw 读取源码：零 @types/node 依赖、随构建缓存、只扫目标目录。
const engineSources = import.meta.glob('../src/engine/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const platformTypes = import.meta.glob('../src/platform/types.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const allSources = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const platformSources = import.meta.glob('../src/platform/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

// 注释与字符串里的词不算依赖，做一次粗剥离
const stripCommentsAndStrings = (src: string): string => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\/\/[^\n]*/g, '')
  .replace(/'(?:[^'\\]|\\.)*'/g, "''")
  .replace(/"(?:[^"\\]|\\.)*"/g, '""')
  .replace(/`(?:[^`\\]|\\.)*`/g, '``');

describe('平台边界规则', () => {
  it('R-A: src/engine 与 platform/types 不得出现浏览器 API', () => {
    const sources = { ...engineSources, ...platformTypes };
    const banned = [
      'document', 'window', 'localStorage', 'indexedDB', 'navigator',
      'fetch(', 'requestAnimationFrame', 'performance', 'new Image',
    ];
    const violations: string[] = [];
    for (const [file, src] of Object.entries(sources)) {
      const code = stripCommentsAndStrings(src);
      for (const token of banned) {
        if (code.includes(token)) violations.push(`${file} → ${token}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it('R-C: wx. 只允许出现在 platform/minigame 内', () => {
    const violations: string[] = [];
    for (const [file, src] of Object.entries(allSources)) {
      if (file.includes('/platform/minigame/')) continue;
      if (/\bwx\s*\./.test(stripCommentsAndStrings(src))) violations.push(file);
    }
    expect(violations).toEqual([]);
  });

  it('R-D: platform 层不依赖 app / render 外壳', () => {
    const violations: string[] = [];
    for (const [file, src] of Object.entries(platformSources)) {
      if (/from\s+['"][^'"]*(?:\/app\/|\/render\/)/.test(src)) violations.push(file);
    }
    expect(violations).toEqual([]);
  });

  it('平台接口只含类型、无运行时实现', () => {
    const code = stripCommentsAndStrings(Object.values(platformTypes)[0] ?? '');
    expect(code).not.toMatch(/\bclass\s+\w+/);
    expect(code).not.toMatch(/\bexport\s+function\b/);
    expect(code).not.toMatch(/\bwx\s*\./);
  });
});
