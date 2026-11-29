/** 从 src / srcset 里抽出约定路径 `../../res/…`。不管双引号、单引号还是不写引号。 */
const ATTR = /\b(src|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
const RES = /\.\.\/\.\.\/res\/[^\s"',)]+/g;

export function htmlResRefs(html) {
  const found = new Set();
  for (const match of String(html ?? '').matchAll(ATTR)) {
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    for (const ref of value.matchAll(RES)) {
      if (ref[0]) found.add(ref[0]);
    }
  }
  return [...found];
}

/** 约定路径换成站点相对路径。含 `..` 或不是图片时返回 null。 */
export function resRefToRelative(ref) {
  const tail = String(ref ?? '').slice('../../res/'.length);
  if (!tail || tail.split('/').some((segment) => !segment || segment === '.' || segment === '..')) {
    return null;
  }
  if (!/\.(?:png|jpe?g|webp|gif|svg|avif)$/i.test(tail)) return null;
  return `src/content/res/${tail}`;
}
