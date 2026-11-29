import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  collectReferenceProblems,
  referencePathProblem,
  reservedFromRelativeFiles,
  storedReference,
} from '../src/lib/page-path.mjs';
import { configFieldErrors, slugErrors } from '../src/lib/rules.mjs';
import { checkBuiltSite, htmlPostProblems, pagePathProblems } from '../src/lib/validate.mjs';

const root = path.dirname(fileURLToPath(new URL('../package.json', import.meta.url)));

const missingUrl = configFieldErrors({
  version: 1,
  site: { base: '/', lang: 'zh-CN', title: '晓', description: '说明' },
  theme: { hue: 20 },
});
if (!missingUrl.includes('site.url')) throw new Error('坏配置没有指出 site.url');

const slugs = slugErrors(['Hello', 'hello', 'hello']);
if (
  !slugs.some((item) => item.includes('不合法')) ||
  !slugs.some((item) => item.includes('重复'))
) {
  throw new Error('slug 规则没有同时覆盖非法和重复');
}

const dir = mkdtempSync(path.join(tmpdir(), 'xiao-links-'));
mkdirSync(path.join(dir, 'about'), { recursive: true });
writeFileSync(path.join(dir, 'about', 'index.html'), '<a href="/missing">x</a>');
const dead = checkBuiltSite(dir);
rmSync(dir, { recursive: true, force: true });
if (!dead.some((item) => item.includes('/missing'))) throw new Error('死链没有被发现');

const quoted = mkdtempSync(path.join(tmpdir(), 'xiao-html-date-'));
mkdirSync(path.join(quoted, 'draft-html'), { recursive: true });
writeFileSync(
  path.join(quoted, 'draft-html', 'index.html'),
  '---\ntitle: "HTML 草稿"\ndate: "2026-11-18 00:00:00"\ndraft: "true"\nnoindex: "false"\nstandalone: "true"\n---\n<article><p>正文</p></article>\n',
);
const quotedOk = htmlPostProblems(quoted, ['draft-html']);
writeFileSync(
  path.join(quoted, 'draft-html', 'index.html'),
  '---\ntitle: "HTML 草稿"\ndate: "yesterday"\n---\n<p>x</p>\n',
);
const quotedBad = htmlPostProblems(quoted, ['draft-html']);
rmSync(quoted, { recursive: true, force: true });
if (quotedOk.length > 0) throw new Error(`带引号的日期不该失败：${quotedOk.join('；')}`);
if (!quotedBad.some((item) => item.includes('date 格式不对'))) {
  throw new Error('不合法的日期没有被拦住');
}

const reserved = reservedFromRelativeFiles([
  'index.astro',
  'about.astro',
  'posts/[...slug].astro',
  'tags/[tag].astro',
  'tags/index.astro',
  '[...permalink].astro',
  'robots.txt.ts',
]);
if (
  !reserved.exact.includes('/') ||
  !reserved.exact.includes('/about') ||
  !reserved.exact.includes('/robots.txt')
) {
  throw new Error(`固定路由没扫全：${reserved.exact.join(',')}`);
}
if (reserved.prefixes.includes('/') || reserved.exact.some((item) => item.includes('permalink'))) {
  throw new Error('独立页面自己的路由被当成了固定页面');
}
if (!reserved.prefixes.includes('/posts') || !reserved.prefixes.includes('/tags')) {
  throw new Error('posts / tags 前缀没避开');
}
const occupants = [
  { slug: 'hello', title: '你好', format: 'md', standalone: false, path: '' },
  { slug: 'links', title: '链接', format: 'html', standalone: true, path: '' },
  { slug: 'card', title: '卡片', format: 'html', standalone: true, path: '/card' },
];
const cases = [
  ['', ''],
  ['/links', ''],
  ['links', '路径要以 / 开头'],
  ['/a/../b', '路径不能包含 ..'],
  ['/links?x=1', '路径不能带查询串或井号'],
  ['/tags/note', '这个地址和已有页面冲突：/tags'],
  ['/', '这个地址是首页，不能占用'],
  ['/posts/hello', '这个地址已经被「你好」占用'],
  ['/card', '这个地址已经被「卡片」占用'],
  ['/app/links', ''],
];
for (const [raw, reason] of cases) {
  const got = referencePathProblem(raw, { selfSlug: 'links', occupants, reserved });
  if (got !== reason) throw new Error(`路径「${raw}」期望「${reason}」，得到「${got}」`);
}
if (storedReference('/app/links', 'links') !== '') throw new Error('默认地址不该写入 path');
if (storedReference('/links/', 'links') !== '/links') throw new Error('自定义地址该收掉末尾斜杠');
if (storedReference('nope', 'links') !== null) throw new Error('非法地址不该有写入值');
const clash = referencePathProblem('/app/links', { selfSlug: 'other', occupants, reserved });
if (!clash.includes('链接')) throw new Error(`默认地址被占用时没有指出：${clash}`);
if (
  collectReferenceProblems(
    [{ slug: 'hello', title: '你好', format: 'md', standalone: false, path: '/app/hello' }],
    reserved,
  ).length !== 0
) {
  throw new Error('文章不该因为 path 字段失败，也不该占用 /app/');
}
const pathRoot = mkdtempSync(path.join(tmpdir(), 'xiao-page-path-'));
mkdirSync(path.join(pathRoot, 'src', 'pages', 'posts'), { recursive: true });
mkdirSync(path.join(pathRoot, 'src', 'content', 'posts', 'links'), { recursive: true });
writeFileSync(path.join(pathRoot, 'src', 'pages', 'about.astro'), '');
writeFileSync(path.join(pathRoot, 'src', 'pages', 'posts', '[...slug].astro'), '');
writeFileSync(
  path.join(pathRoot, 'src', 'content', 'posts', 'links', 'index.html'),
  '---\ntitle: 链接\ndate: 2026-11-18\nstandalone: true\npath: /about\n---\n<p>x</p>\n',
);
const pathBad = pagePathProblems(pathRoot);
writeFileSync(
  path.join(pathRoot, 'src', 'content', 'posts', 'links', 'index.html'),
  '---\ntitle: 链接\ndate: 2026-11-18\nstandalone: true\n---\n<p>x</p>\n',
);
const pathOk = pagePathProblems(pathRoot);
rmSync(pathRoot, { recursive: true, force: true });
if (!pathBad.some((item) => item.includes('冲突：/about'))) {
  throw new Error(`撞上固定路由没有被拦住：${pathBad.join('；')}`);
}
if (pathOk.length > 0) throw new Error(`空 path 不该失败：${pathOk.join('；')}`);

const configPath = path.join(root, 'xiao.config.json');
const original = readFileSync(configPath, 'utf8');
const broken = JSON.parse(original);
delete broken.site.url;
writeFileSync(configPath, JSON.stringify(broken, null, 2));
const build = spawnSync('pnpm exec astro build', { shell: true, encoding: 'utf8', cwd: root });
writeFileSync(configPath, original);
if (build.status === 0 || !`${build.stdout}\n${build.stderr}`.includes('site.url')) {
  throw new Error('改坏配置后构建没有报 site.url');
}

const custom = readFileSync(path.join(root, 'dist', 'posts', 'custom-note', 'index.html'), 'utf8');
const plain = readFileSync(path.join(root, 'dist', 'posts', 'hello', 'index.html'), 'utf8');
if (!custom.includes('自定义布局') || plain.includes('>自定义布局<')) {
  throw new Error('自定义布局分发不正确');
}
if (
  !plain.includes('--hue:250') ||
  !plain.includes('width=device-width') ||
  !plain.includes('BlogPosting')
) {
  throw new Error('主题或 SEO 标记缺失');
}

console.log('TEMPLATE_CHECKS_OK');
