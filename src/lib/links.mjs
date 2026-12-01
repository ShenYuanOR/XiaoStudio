import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name.endsWith('.html')) out.push(full);
  }
  return out;
}

function routeOf(file, dist) {
  const rel = path.relative(dist, file).replaceAll('\\', '/');
  if (rel === 'index.html') return '/';
  if (rel.endsWith('/index.html')) return `/${rel.slice(0, -'/index.html'.length)}`;
  return `/${rel.replace(/\.html$/, '')}`;
}

function siteBase() {
  try {
    const config = JSON.parse(readFileSync(path.join(process.cwd(), 'xiao.config.json'), 'utf8'));
    const base = typeof config.site?.base === 'string' ? config.site.base : '/';
    if (base === '/') return '';
    return base.endsWith('/') ? base.slice(0, -1) : base;
  } catch {
    return '';
  }
}

function normalizeHref(href, base) {
  let bare = decodeURIComponent(href.split('#')[0].split('?')[0]);
  if (base && (bare === base || bare.startsWith(`${base}/`))) bare = bare.slice(base.length) || '/';
  return bare.replace(/\/+$/, '') || '/';
}

function scanBuiltSite(dist) {
  const files = walk(dist).filter((file) => !file.includes(`${path.sep}pagefind${path.sep}`));
  const known = new Set(files.map((file) => routeOf(file, dist)));
  const base = siteBase();
  const errors = [];
  const missing = new Set();
  for (const file of files) {
    const html = readFileSync(file, 'utf8');
    for (const match of html.matchAll(/href="([^"]+)"/g)) {
      const href = match[1];
      if (!href.startsWith('/') || href.startsWith('//')) continue;
      const normalized = normalizeHref(href, base);
      if (/\.[a-z0-9]+$/i.test(normalized)) continue;
      if (known.has(normalized)) continue;
      errors.push(`${routeOf(file, dist)} -> ${href}`);
      missing.add(normalized);
    }
  }
  return { errors, missing, base };
}

export function checkBuiltSite(dist) {
  return scanBuiltSite(dist).errors;
}

function escapeAttr(value) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/** 现有 404 页在产物里是 `404.html`。地址带上 site.base，例如 `/XiaoStudio/404.html`。 */
function notFoundHref(base) {
  return `${base}/404.html`;
}

function redirectPage(href) {
  const safe = escapeAttr(href);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="refresh" content="0; url=${safe}">
<title>这个地址没有页面</title>
</head>
<body>
<a href="${safe}">这个地址没有页面</a>
</body>
</html>
`;
}

/**
 * 站内死链不让构建失败。每个缺页只写一次，立刻跳到已有的 404 页。
 * 带扩展名的资源链接仍跳过。产物目录不含 site.base，地址里才带。
 */
export function redirectMissingPages(dist) {
  const { missing, base } = scanBuiltSite(dist);
  const href = notFoundHref(base);
  const root = path.resolve(dist);
  for (const route of missing) {
    if (!route.startsWith('/') || route.includes('..')) continue;
    const parts = route.split('/').filter(Boolean);
    if (parts.length === 0 || parts.some((part) => part === '.' || part === '..')) continue;
    const file = path.resolve(root, ...parts, 'index.html');
    const rel = path.relative(root, file);
    if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
    if (existsSync(file)) continue;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, redirectPage(href));
  }
}
