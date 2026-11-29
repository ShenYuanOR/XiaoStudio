/**
 * 独立页面的引用路径。
 * 空值表示不写 frontmatter `path`，运行时用 `/app/<slug>`。
 * 文章不走这套地址，也不占用 `/app/`。
 */
import { readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * @typedef {{ slug: string, title?: string, format: string, standalone?: boolean, path?: string }} PathOccupant
 * @typedef {{ exact: string[], prefixes: string[] }} ReservedRoutes
 */

export function defaultReference(slug) {
  return `/app/${slug}`;
}

/**
 * @param {string} raw
 * @returns {{ ok: true, path: string } | { ok: false, reason: string }}
 */
export function normalizeReferencePath(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return { ok: true, path: '' };
  if (value.includes('?') || value.includes('#')) {
    return { ok: false, reason: '路径不能带查询串或井号' };
  }
  if (value.includes('..')) return { ok: false, reason: '路径不能包含 ..' };
  if (!value.startsWith('/')) return { ok: false, reason: '路径要以 / 开头' };
  if (value.includes('\\') || /\s/.test(value)) return { ok: false, reason: '路径不合法' };
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return { ok: false, reason: '路径包含非法编码' };
  }
  if (decoded.includes('?') || decoded.includes('#')) {
    return { ok: false, reason: '路径不能带查询串或井号' };
  }
  if (decoded.includes('..')) return { ok: false, reason: '路径不能包含 ..' };
  if (value === '/') return { ok: false, reason: '这个地址是首页，不能占用' };
  const path = value.length > 1 ? value.replace(/\/+$/, '') : value;
  const parts = path.split('/').slice(1);
  if (parts.length === 0 || parts.some((part) => part === '' || part === '.' || part === '..')) {
    return { ok: false, reason: '路径不合法' };
  }
  return { ok: true, path };
}

/** 独立页面实际打开的地址。非法或空值退回 `/app/<slug>`。 */
export function effectiveReference(slug, raw) {
  const parsed = normalizeReferencePath(raw ?? '');
  if (parsed.ok && parsed.path) return parsed.path;
  return defaultReference(slug);
}

/**
 * 要写入 frontmatter 的值。空字符串表示删掉 `path`。
 * 非法时返回 null，调用方不得写盘。
 * @returns {string | null}
 */
export function storedReference(raw, slug) {
  const parsed = normalizeReferencePath(raw ?? '');
  if (!parsed.ok) return null;
  if (!parsed.path || parsed.path === defaultReference(slug)) return '';
  return parsed.path;
}

/** 给人看、给人复制的地址。输入非法时用默认地址，不把非法文本当成地址。 */
export function displayReference(raw, slug) {
  const parsed = normalizeReferencePath(raw ?? '');
  if (parsed.ok && parsed.path) return parsed.path;
  return defaultReference(slug);
}

/**
 * 由 `src/pages` 下的相对路径得出固定路由。
 * 根上的 `[...permalink].astro` 是独立页面自己的路由，不算占用。
 * @param {string[]} files
 * @returns {ReservedRoutes}
 */
/** `src/pages` 下的相对路径。给 getStaticPaths 用，它不能调用同文件里的函数。 */
export function listPageFiles(dir, root = dir) {
  const found = [];
  let entries = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...listPageFiles(full, root));
    else found.push(path.relative(root, full).replaceAll('\\', '/'));
  }
  return found;
}

export function reservedFromRelativeFiles(files) {
  /** @type {string[]} */
  const exact = [];
  /** @type {string[]} */
  const prefixes = [];
  const seenExact = new Set();
  const seenPrefix = new Set();
  for (const file of files) {
    const rel = String(file).replaceAll('\\', '/');
    const match = /^(.*)\.(astro|ts|js|mjs)$/.exec(rel);
    if (!match) continue;
    const route = match[1] ?? '';
    if (!route.includes('/') && route.startsWith('[...')) continue;
    const parts = route.split('/');
    const fileName = parts[parts.length - 1] ?? '';
    const segments = fileName === 'index' ? parts.slice(0, -1) : parts;
    const dynamic = segments.findIndex((part) => part.includes('['));
    if (dynamic === -1) {
      const url = segments.length === 0 ? '/' : `/${segments.join('/')}`;
      if (!seenExact.has(url)) {
        seenExact.add(url);
        exact.push(url);
      }
      continue;
    }
    const head = segments.slice(0, dynamic);
    if (head.length === 0) continue;
    const prefix = `/${head.join('/')}`;
    if (!seenPrefix.has(prefix)) {
      seenPrefix.add(prefix);
      prefixes.push(prefix);
    }
  }
  return { exact, prefixes };
}

/**
 * @param {string} pathname
 * @param {ReservedRoutes | undefined} reserved
 */
export function reservedHitFor(pathname, reserved) {
  const exact = new Set((reserved?.exact ?? []).map((item) => item.replace(/\/+$/, '') || '/'));
  if (exact.has(pathname)) return pathname;
  for (const prefix of reserved?.prefixes ?? []) {
    const base = String(prefix).replace(/\/+$/, '');
    if (!base || base === '/') continue;
    if (pathname === base || pathname.startsWith(`${base}/`)) return base;
  }
  return '';
}

function isStandalone(item) {
  return item.format === 'html' && item.standalone === true;
}

function occupiedPath(item) {
  if (isStandalone(item)) return effectiveReference(item.slug, item.path ?? '');
  const parsed = normalizeReferencePath(`/posts/${item.slug}`);
  return parsed.ok && parsed.path ? parsed.path : `/posts/${item.slug}`;
}

/**
 * @param {string} pathname
 * @param {{ selfSlug: string, occupants: PathOccupant[] }} context
 */
function duplicateOf(pathname, context) {
  for (const item of context.occupants) {
    if (item.slug === context.selfSlug) continue;
    if (occupiedPath(item) !== pathname) continue;
    const name = String(item.title ?? '').trim() || item.slug;
    return `这个地址已经被「${name}」占用`;
  }
  return '';
}

/**
 * 空路径合法。返回空字符串表示可以写；否则是属性栏要显示的原因。
 * @param {string} raw
 * @param {{ selfSlug: string, occupants?: PathOccupant[], reserved?: ReservedRoutes }} context
 */
export function referencePathProblem(raw, context) {
  const parsed = normalizeReferencePath(raw);
  if (!parsed.ok) return parsed.reason;
  if (!parsed.path) return '';
  const duplicate = duplicateOf(parsed.path, {
    selfSlug: context.selfSlug,
    occupants: context.occupants ?? [],
  });
  if (duplicate) return duplicate;
  const reserved = reservedHitFor(parsed.path, context.reserved);
  if (reserved) return `这个地址和已有页面冲突：${reserved}`;
  return '';
}

/**
 * 检查每篇独立页面自己的 `path`。文章不检查、不占用 `/app/`。
 * @param {PathOccupant[]} occupants
 * @param {ReservedRoutes} reserved
 */
export function collectReferenceProblems(occupants, reserved) {
  /** @type {string[]} */
  const problems = [];
  for (const item of occupants) {
    if (!isStandalone(item)) continue;
    const reason = referencePathProblem(item.path ?? '', {
      selfSlug: item.slug,
      occupants,
      reserved,
    });
    if (reason) problems.push(`页面 ${item.slug} 的引用路径不合法：${reason}`);
  }
  return problems;
}
