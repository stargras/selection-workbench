// 仅用于 Node 原生 test runner 加载浏览器侧 TS：相对无扩展名导入补 .ts，
// 并把浏览器侧的 @shared 别名映射到仓库 shared 目录（Vite 侧由 tsconfig 处理）。
// 业务构建不受此钩子影响；不改变任何源码导入写法。
const SHARED_PREFIX = '@shared/';

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith(SHARED_PREFIX)) {
    const rest = specifier.slice(SHARED_PREFIX.length);
    const suffix = /\.(?:[cm]?[jt]sx?|json)$/.test(rest) ? '' : '.ts';
    return {
      url: new URL(`../../shared/${rest}${suffix}`, import.meta.url).href,
      shortCircuit: true,
    };
  }
  const isRelative = specifier.startsWith('./') || specifier.startsWith('../');
  if (isRelative && !/\.(?:[cm]?[jt]sx?|json)$/.test(specifier)) {
    try {
      return await nextResolve(`${specifier}.ts`, context);
    } catch {
      // 落到默认解析，保留原始报错
    }
  }
  return nextResolve(specifier, context);
}
