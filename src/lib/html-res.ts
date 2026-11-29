import { getImage } from 'astro:assets';
import type { ImageMetadata } from 'astro';
import { htmlResRefs, resRefToRelative } from './html-res-refs.mjs';

const images = import.meta.glob<ImageMetadata>(
  '/src/content/res/**/*.{png,jpg,jpeg,webp,gif,svg,avif}',
  { eager: true, import: 'default' },
);

const ATTR = /\b(src|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
const RES = /\.\.\/\.\.\/res\/[^\s"',)]+/g;

function capSrcset(srcset: string, maxWidth: number): string {
  return srcset
    .split(',')
    .map((part) => part.trim())
    .filter((part) => {
      const width = part.match(/(\d+)w\s*$/)?.[1];
      return !width || Number(width) <= maxWidth;
    })
    .join(', ');
}

function setAttr(tag: string, name: string, value: string): string {
  const attr = `${name}="${value.replaceAll('"', '&quot;')}"`;
  const current = new RegExp(`\\b${name}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'=<>\`]+)`, 'i');
  if (current.test(tag)) return tag.replace(current, attr);
  return tag.replace(/<img\b/i, `<img ${attr}`);
}

function removeAttr(tag: string, name: string): string {
  return tag.replace(
    new RegExp(`\\s\\b${name}\\s*=\\s*(?:"[^"]*"|'[^']*'|[^\\s"'=<>\`]+)`, 'i'),
    '',
  );
}

function readAttr(tag: string, name: string): string | undefined {
  const match = tag.match(
    new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, 'i'),
  );
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

function authoredPixels(tag: string, name: string): number | null {
  const raw = readAttr(tag, name);
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * 把 HTML 正文里的 `../../res/…` 换成 Astro 生成的地址（含站点 base）。
 * 找不到文件就抛错，让构建失败，迁移才能回滚。
 */
export async function rewriteHtmlRes(html: string, articleId: string): Promise<string> {
  const refs = htmlResRefs(html);
  if (refs.length === 0) return html;
  const missing: string[] = [];
  const urls = new Map<string, { src: string; srcset: string; width: number; height: number }>();
  for (const ref of refs) {
    const rel = resRefToRelative(ref);
    const meta = rel ? images[`/${rel}`] : undefined;
    if (!rel || !meta) {
      missing.push(ref);
      continue;
    }
    const svg = meta.format === 'svg';
    const image = await getImage({
      src: meta,
      format: svg ? 'svg' : 'webp',
      // 配置里的 constrained 会给小图补一串 w 描述符。没有 sizes 时浏览器按 100vw 放大。
      // SVG 保持原尺寸，不补 srcset。
      ...(svg ? { layout: 'none' as const } : {}),
    });
    const width = meta.width;
    const srcset = svg ? '' : capSrcset(image.srcSet.attribute, width);
    urls.set(ref, {
      src: image.src,
      srcset,
      width,
      height: meta.height,
    });
  }
  if (missing.length > 0) {
    throw new Error(`文章 ${articleId} 的图片找不到：${missing.join('、')}`);
  }
  const replaced = html.replace(
    ATTR,
    (full, name: string, dq?: string, sq?: string, uq?: string) => {
      const value = dq ?? sq ?? uq ?? '';
      const quote = full.includes('"') ? '"' : "'";
      const next = value.replace(RES, (ref) => urls.get(ref)?.src ?? ref);
      return `${name}=${quote}${next}${quote}`;
    },
  );
  return replaced.replace(/<img\b[^>]*>/gi, (tag) => {
    let next = tag;
    if (!/\bsrc\s*=/i.test(next) && /\bsrcset\s*=/i.test(next)) {
      const first = readAttr(next, 'srcset')?.trim().split(/\s+/)[0];
      if (first) next = next.replace(/<img\b/i, `<img src="${first}"`);
    }
    const src = readAttr(next, 'src');
    const entry = [...urls.values()].find((item) => item.src === src);
    if (!src || !entry) return next;
    const authoredWidth = authoredPixels(next, 'width');
    const authoredHeight = authoredPixels(next, 'height');
    let width = authoredWidth ?? entry.width;
    let height = authoredHeight ?? entry.height;
    if (authoredWidth && !authoredHeight && entry.width > 0) {
      height = Math.max(1, Math.round((authoredWidth * entry.height) / entry.width));
    }
    if (authoredHeight && !authoredWidth && entry.height > 0) {
      width = Math.max(1, Math.round((authoredHeight * entry.width) / entry.height));
    }
    if (!authoredWidth && width > 0) next = setAttr(next, 'width', String(width));
    if (!authoredHeight && height > 0) next = setAttr(next, 'height', String(height));
    if (!entry.srcset) {
      next = removeAttr(next, 'srcset');
      return next;
    }
    next = setAttr(next, 'srcset', entry.srcset);
    return setAttr(next, 'sizes', `(min-width: ${width}px) ${width}px, 100vw`);
  });
}
