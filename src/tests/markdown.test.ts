/*
 * Markdown storage and rendering tests (database v4).
 *
 * Page content is stored as Markdown, but the editor is still a WYSIWYG surface and the
 * author may keep formatting Markdown cannot express (underline, alignment, colour) as raw
 * inline HTML. Two properties therefore matter:
 *
 *   1. Conversion is lossless for the supported set — a save must not silently drop content.
 *   2. Rendering raw HTML is still safe — anything that survives the converter is sanitised
 *      in the browser before it reaches the DOM, so inline preservation is not an XSS hole.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import createDOMPurify from 'dompurify';
import { htmlToMarkdown, markdownToHtml, sanitizeMarkdown } from '../markdown.js';

const root = path.resolve(__dirname, '../..');
const publicDir = path.join(root, 'public');

/* ---------------------------------------------------- conversion (server + client) */

// Markdown-native formatting becomes clean Markdown.
assert.equal(htmlToMarkdown('<h1>标题</h1>'), '# 标题');
assert.equal(htmlToMarkdown('<p><b>粗</b>与<i>斜</i></p>'), '**粗**与*斜*');
assert.equal(htmlToMarkdown('<ul><li>甲</li><li>乙</li></ul>'), '- 甲\n- 乙');
assert.equal(htmlToMarkdown('<ol><li>甲</li><li>乙</li></ol>'), '1. 甲\n2. 乙');
assert.equal(htmlToMarkdown('<blockquote><p>引用</p></blockquote>'), '> 引用');
assert.equal(htmlToMarkdown('<pre><code>npm install</code></pre>'), '```\nnpm install\n```');
assert.equal(htmlToMarkdown('<p>看<a href="#/guide">指南</a></p>'), '看[指南](#/guide)');

// List padding is normalized, but a code block whose lines look like list items is untouched.
assert.equal(htmlToMarkdown('<ul><li>甲<ul><li>乙</li></ul></li></ul>'), '- 甲\n    - 乙');
assert.equal(
  htmlToMarkdown('<pre><code>- 保持原样\n    - 缩进也保持</code></pre>'),
  '```\n- 保持原样\n    - 缩进也保持\n```',
);

// Code fences at any list depth must protect their contents, including nested quotes and
// fence-like lines shorter than the opening delimiter.
for (const html of [
  '<ul><li>甲<pre><code>-   foo\n1.   bar</code></pre></li></ul>',
  '<ul><li>甲<ul><li>乙<pre><code>-   foo\n1.   bar</code></pre></li></ul></li></ul>',
  '<blockquote><ul><li>甲<pre><code>-   foo\n1.   bar</code></pre></li></ul></blockquote>',
  '<ul><li>甲<pre><code>```\n-   foo\n~~~\n1.   bar</code></pre></li></ul>',
]) {
  const saved = htmlToMarkdown(html);
  const code = new JSDOM(markdownToHtml(saved)).window.document.querySelector('pre code');
  assert.ok(code, '代码块应在保存后保留');
  assert.match(code.textContent || '', /-   foo\n(?:~~~\n)?1\.   bar/, '代码内容中的空格应保持原样');
  assert.equal(htmlToMarkdown(markdownToHtml(saved)), saved, '嵌套围栏二次保存应稳定');
}

assert.match(
  htmlToMarkdown('<ul><li>甲<pre><code>~~~\n-   foo</code></pre></li><li>乙</li></ul>'),
  /```\n[ \t]+~~~\n[ \t]+-   foo\n[ \t]+```\n(?:[ \t]*\n)?- 乙$/,
  '围栏结束后应恢复同级列表标记规范化',
);

// Markdown has no underline syntax: the tag is preserved so the round-trip keeps it.
assert.equal(htmlToMarkdown('<p><u>下划线</u></p>'), '<u>下划线</u>');

// GFM constructs that the visual editor can produce must survive a save, not collapse to text.
assert.equal(
  htmlToMarkdown('<table><thead><tr><th>甲</th><th>乙</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>'),
  '| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |',
);
assert.equal(htmlToMarkdown('<p><s>删除线</s></p>'), '~~删除线~~');
assert.equal(
  htmlToMarkdown('<ul><li><input type="checkbox" checked disabled> 完成</li><li><input type="checkbox" disabled> 未完成</li></ul>'),
  '- [x] 完成\n- [ ] 未完成',
);

// Inline style is preserved verbatim (alignment / colour); dropping it would lose intent.
assert.equal(
  htmlToMarkdown('<p style="text-align:center;color:#8a8f9f">居中</p>'),
  '<p style="text-align:center;color:#8a8f9f">居中</p>',
);

// Empty content stays empty rather than becoming a stray newline.
assert.equal(htmlToMarkdown(''), '');
assert.equal(htmlToMarkdown('   '), '');

// sanitizeMarkdown normalises line endings and bounds the stored size (1MB body / 500KB cap).
assert.equal(sanitizeMarkdown('a\r\nb'), 'a\nb');
assert.equal(sanitizeMarkdown('x'.repeat(600 * 1024)).length, 500 * 1024);
assert.equal(sanitizeMarkdown(null), '');

/* ---------------------------------------------------- mathematical notation */
{
  const dom = new JSDOM('<!doctype html><body></body>');
  const purify = createDOMPurify(dom.window as unknown as Parameters<typeof createDOMPurify>[0]);
  const render = (source: string): string => purify.sanitize(markdownToHtml(source), {
    ADD_ATTR: ['target'],
    FORBID_TAGS: ['form', 'button', 'select', 'textarea', 'option', 'optgroup', 'fieldset', 'legend'],
  });
  const roundTrip = (source: string): string => htmlToMarkdown(render(source));
  const examples = [
    '行内 $x^2 + y^2$ 公式。',
    '$\\frac{a}{b}$ 与 $x_1$',
    '$$x^2 + y^2$$',
    '$$\n\\begin{aligned}\na &= b \\\\\n-   c &= d\n\\end{aligned}\n$$',
    '> [!TIP]\n> 圆周率 $\\pi$。',
    '- 第一项 $x$\n- 第二项 $y$',
    '异常 $\\unknowncommand{x}$ 仍保留。',
    '$\\text{<img src=x onerror="alert(1)">}$',
  ];
  for (const source of examples) {
    const html = render(source);
    assert.match(html, /class="doclight-math/, `公式应渲染：${source}`);
    assert.equal(roundTrip(source), source, `公式必须经净化并保留源文：${source}`);
    assert.equal(roundTrip(roundTrip(source)), source, '重复保存公式应稳定');
  }
  // KaTeX lacks these TeX packages; the fallback renderer must emit safe SVG and
  // preserve the exact Markdown source through the editor round trip.
  const extendedExamples = [
    String.raw`$$\require{enclose}4 \enclose{longdiv}{52}$$`,
    String.raw`行内 $\require{extpfeil}A \xtofrom[\text{对偶}]{\text{变换}} B$ 公式。`,
    String.raw`$$\begin{CD}A @>a>> B\\ @V b V V= @VV c V\\ C @>>d> D\end{CD}$$`,
  ];
  for (const source of extendedExamples) {
    const html = render(source);
    assert.match(html, /data-math-renderer="mathjax"/, `扩展公式应使用 MathJax：${source}`);
    assert.match(html, /<svg\b/, `扩展公式应输出 SVG：${source}`);
    assert.doesNotMatch(html, /class="katex"/, `扩展公式不应退回 KaTeX：${source}`);
    assert.equal(roundTrip(source), source, `扩展公式必须保留源文：${source}`);
    assert.equal(roundTrip(roundTrip(source)), source, '扩展公式重复保存应稳定');
  }
  const code = render('`$x$`\n\n```tex\n$$\nx\n$$\n```');
  assert.doesNotMatch(code, /doclight-math/, '代码内的美元符号不应被渲染');
  assert.doesNotMatch(render('\\$x$ 和 $ 未闭合'), /doclight-math/, '转义或不完整分隔符应保持文本');
  assert.doesNotMatch(render('价格 $5 和 $10'), /doclight-math/, '货币金额不应被识别为公式');
  const styled = roundTrip('<span style="color:red">公式 $x^2$</span>');
  assert.equal(styled, '<span style="color:red">公式 $x^2$</span>', '样式元素内也必须保留公式源文');
  const tooLong = '$$\n' + 'x'.repeat(16 * 1024 + 1) + '\n$$';
  assert.equal(roundTrip(tooLong), tooLong, '超长公式不渲染但仍须保留原文');
  const unsafe = render('$\\htmlClass{bad}{x}$ <img src=x onerror="alert(1)">');
  const doc = new JSDOM(unsafe).window.document;
  assert.equal(doc.querySelector('[onerror]'), null, '公式及普通 HTML 都不得保留事件处理器');
  assert.equal(doc.querySelector('.bad'), null, '不可信的 TeX 命令不得添加 HTML class');
}

/* ---------------------------------------------------- seed round-trip stability
   Opening a page renders stored Markdown, and saving serialises the editor DOM back. That
   cycle must be idempotent: otherwise every save would rewrite a page to something slightly
   different and the stored file would churn. The shipped sample pages are the fixtures. */
{
  const domForPurify = new JSDOM('<!doctype html><body></body>');
  // jsdom's Window is structurally compatible with DOMPurify's WindowLike at runtime, but the
  // bundled types require the DOM globals to be declared on the same object.
  const purify = createDOMPurify(domForPurify.window as unknown as Parameters<typeof createDOMPurify>[0]);
  const roundTrip = (markdown: string): string =>
    htmlToMarkdown(purify.sanitize(markdownToHtml(markdown)));
  // The sample site is laid out like the store: each page is its own Markdown file.
  const pagesDir = path.join(root, 'template', 'pages');
  const files = fs.readdirSync(pagesDir).filter(name => name.endsWith('.md'));
  assert.ok(files.length > 0, '示例站点应包含 Markdown 页面文件');
  for (const file of files) {
    const raw = fs.readFileSync(path.join(pagesDir, file), 'utf8');
    const body = (raw.match(/^---\n[\s\S]*?\n---\n\n?([\s\S]*)$/)?.[1] ?? raw).replace(/\n$/, '');
    const once = roundTrip(body);
    assert.equal(once, body.trim(), `${file}: 打开再保存不应改动内容`);
    assert.equal(roundTrip(once), once, `${file}: 二次往返应稳定`);
  }
}

/* ---------------------------------------------------- browser rendering + sanitize */

const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8')
  .replace(/<script src="\/app\.js[^\"]*" defer><\/script>/, '')
  .replace(/<script>[\s\S]*?<\/script>/, '');
const dom = new JSDOM(html, { url: 'http://localhost:4173/default/welcome', pretendToBeVisual: true, runScripts: 'outside-only' });
const window = dom.window as unknown as any;
const document = window.document as Document;

window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
Object.defineProperty(window, 'localStorage', {
  value: { _s: {} as Record<string, string>, getItem(key: string) { return this._s[key] ?? null; }, setItem(key: string, value: string) { this._s[key] = value; } },
  configurable: true,
});
window.scrollTo = () => {};
window.Element.prototype.scrollTo = window.Element.prototype.scrollTo || function () {};

// A page whose Markdown mixes legitimate formatting with injection attempts.
const EVIL_CONTENT = [
  '# 标题',
  '',
  '正文 **粗体** 文本。',
  '',
  '<script>window.__pwned = true</script>',
  '',
  '<img src=x onerror="window.__pwned = true">',
  '',
  '<form action="https://evil.example"><input name="pwd" type="password"><button>登录</button></form>',
  '',
  '- [x] 已完成',
  '',
  '> [!TIP]',
  '> 标注块中的提示。',
  '',
  '<u>保留的下划线</u>',
].join('\n');

window.fetch = async (url: string) => {
  if (url.includes('/api/auth/state')) return { ok: true, json: async () => ({ mode: 'ready', authed: true, user: 'tester', salt: '00', iters: 1 }) };
  if (url.includes('/api/tree')) {
    return { ok: true, json: async () => ({
      spaces: [{ slug: 'default', title: '空间', desc: '', home: 'welcome', createdAt: Date.now(), updatedAt: Date.now() }],
      pages: [{ slug: 'welcome', space: 'default', parent: null, title: '标题', createdAt: Date.now(), updatedAt: Date.now() }],
    }) };
  }
  return { ok: true, json: async () => ({
    slug: 'welcome', space: 'default', parent: null, title: '标题',
    content: EVIL_CONTENT, createdAt: Date.now(), updatedAt: Date.now(),
  }) };
};

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function main(): Promise<void> {
  window.eval(fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8'));
  await wait(80);

  const article = document.querySelector<HTMLElement>('#article')!;
  const rendered = article.innerHTML;

  // Markdown was rendered to real markup.
  assert.match(rendered, /<h1[^>]*>标题<\/h1>/, '标题 should render as an h1');
  assert.match(rendered, /<strong>粗体<\/strong>/, 'emphasis should render as strong');

  // Injection attempts are neutralised before reaching the DOM.
  assert.equal(article.querySelector('script'), null, 'script tags must be stripped');
  assert.equal(article.querySelector('[onerror]'), null, 'inline event handlers must be stripped');
  assert.equal(window.__pwned, undefined, 'no injected script may execute');

  // Form controls carry no legitimate use in a rendered document and are dropped, so a
  // pasted form cannot collect input. The GFM task-list checkbox is the one exception.
  assert.equal(article.querySelector('form'), null, 'form elements must be stripped');
  assert.equal(article.querySelector('button'), null, 'buttons must be stripped');
  assert.equal(article.querySelector('input[type="password"]'), null, 'password inputs must be stripped');
  const checkboxes = article.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  assert.equal(checkboxes.length, 1, 'the GFM task-list checkbox must survive');
  assert.ok(checkboxes[0].disabled, 'the surviving checkbox must be inert');

  // The supported inline HTML survives sanitising, so the author keeps their formatting.
  assert.ok(article.querySelector('u'), 'preserved <u> should survive the sanitize pass');

  // GitHub callouts render as a styled card; the `[!TIP]` marker is consumed, not displayed.
  const callout = article.querySelector<HTMLElement>('.callout.callout-tip');
  assert.ok(callout, 'callout should render as a card');
  assert.ok(callout.querySelector('.callout-title'), 'callout card should carry a title');
  assert.ok(!(article.textContent || '').includes('[!TIP]'), 'callout marker must not leak into the text');

  console.log('markdown assertions passed');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
