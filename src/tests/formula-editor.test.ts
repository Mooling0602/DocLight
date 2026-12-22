/*
 * Formula editing in the visual editor.
 *
 * Rendered formulas carry their original TeX in `data-math-source`. Clicking one must open
 * the anchored formula bubble without dropping that source, while the toolbar button must
 * insert new inline or block formulas and serialize them back to Markdown on save.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { formulaMarkdown } from '../markdown.js';

const root = path.resolve(__dirname, '../..');
const publicDir = path.join(root, 'public');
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
window.navigator.clipboard = { writeText: async () => {} };

const STORED = '行内公式 $x^2$。\n\n$$\n\\frac{a}{b}\n$$\n\n$$\n\\begin{CD}\nA @>a>> B\\\\\n@V b V V= @VV c V\\\\\nC @>>d> D\n\\end{CD}\n$$';
let current = STORED;
const puts: Array<Record<string, unknown>> = [];
window.fetch = async (url: string, opts: any = {}) => {
  if (url.includes('/api/auth/state')) return { ok: true, json: async () => ({ mode: 'ready', authed: true, user: 'tester', salt: '00', iters: 1 }) };
  if (url.includes('/api/tree')) {
    return { ok: true, json: async () => ({
      spaces: [{ slug: 'default', title: '空间', desc: '', home: 'welcome', createdAt: Date.now(), updatedAt: Date.now() }],
      pages: [{ slug: 'welcome', space: 'default', parent: null, title: '欢迎', createdAt: Date.now(), updatedAt: Date.now() }],
    }) };
  }
  if (opts.method === 'PUT') {
    const body = JSON.parse(opts.body);
    current = body.content;
    puts.push(body);
    return { ok: true, json: async () => ({ slug: 'welcome', space: 'default', parent: null, title: body.title, content: body.content, createdAt: Date.now(), updatedAt: Date.now() }) };
  }
  return { ok: true, json: async () => ({
    slug: 'welcome', space: 'default', parent: null, title: '欢迎', content: current,
    createdAt: Date.now(), updatedAt: Date.now(),
  }) };
};

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const $ = <T extends Element = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const $$ = <T extends Element = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)];
const click = (selector: string) => $(selector).dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
const visible = (selector: string) => !$(selector).hasAttribute('hidden');

function inputFormula(value: string): void {
  const input = $('#formula-input') as HTMLTextAreaElement;
  input.value = value;
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

function clickFormula(formula: Element): void {
  formula.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
}

async function main(): Promise<void> {
  assert.equal(formulaMarkdown('x^2', false), '$x^2$');
  assert.equal(formulaMarkdown('x^2', true), '$$x^2$$');
  assert.equal(formulaMarkdown('a &= b\nc &= d', true), '$$\na &= b\nc &= d\n$$');

  window.eval(fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8'));
  await wait(80);

  assert.ok($('#toolbar [data-cmd="insertformula"]'), '工具栏应包含公式按钮');
  click('#btn-edit');
  await wait(30);

  let formulas = $$('#editor .doclight-math');
  assert.equal(formulas.length, 3, '页面中的行内、块级与扩展公式都应渲染');
  assert.equal(formulas[0].tagName, 'SPAN');
  assert.equal(formulas[1].tagName, 'DIV');
  assert.equal(formulas[0].getAttribute('role'), 'button', '可视化公式应可交互');
  assert.equal(formulas[0].getAttribute('tabindex'), '0', '可视化公式应可键盘聚焦');
  assert.equal(formulas[0].getAttribute('contenteditable'), 'false', '行内公式应作为原子对象阻止光标进入渲染器 DOM');
  assert.equal(formulas[1].getAttribute('contenteditable'), 'false', '块级公式也应保持不可编辑');
  assert.equal(formulas[2].getAttribute('data-math-renderer'), 'mathjax', 'CD 交换图应使用 MathJax 渲染');
  assert.match(formulas[2].innerHTML, /<svg\b/, '扩展公式应保留 SVG 输出');
  assert.equal(formulas[0].getAttribute('title'), '点击编辑公式');

  // Clicking an existing formula opens the bubble with its editable TeX and live preview.
  Object.defineProperty(window, 'innerWidth', { value: 1433, configurable: true });
  Object.defineProperty(window, 'innerHeight', { value: 783, configurable: true });
  $('.scroll-area').getBoundingClientRect = () => ({
    left: 244, top: 112, right: 1433, bottom: 783, width: 1189, height: 671, x: 244, y: 112, toJSON() { return this; },
  }) as DOMRect;
  formulas[0].getBoundingClientRect = () => ({
    left: 270, top: 220, right: 292, bottom: 240, width: 22, height: 20, x: 270, y: 220, toJSON() { return this; },
  }) as DOMRect;
  clickFormula(formulas[0]);
  assert.equal(visible('#formula-popover'), true, '点击公式应打开编辑气泡');
  const popoverLeft = Number.parseFloat($('#formula-popover').style.left);
  assert.ok(popoverLeft >= 256, '公式气泡应限制在主内容区内，不能覆盖左侧栏');
  assert.equal($('#formula-title').textContent, '编辑公式');
  assert.equal(($('#formula-input') as HTMLTextAreaElement).value, 'x^2', '气泡应去掉定界符并预填 TeX');
  assert.equal($('#formula-kind-label').hidden, false, '编辑已有公式时应显示其类型');
  assert.equal($('#formula-kind-label').textContent, '行内公式');
  assert.equal($('#formula-kind-picker').hidden, true, '编辑已有公式不应切换行内/块级结构');
  assert.equal($('#formula-delete').hidden, false);
  assert.match($('#formula-preview').innerHTML, /class="katex"/, '气泡应实时预览公式');

  // Empty input is rejected without closing or mutating the formula.
  inputFormula('');
  click('#formula-apply');
  assert.equal(visible('#formula-popover'), true);
  assert.match($('#formula-error').textContent || '', /请输入公式内容/);

  // Editing replaces the visible formula and keeps Markdown serialization in sync.
  inputFormula('a^2 + b^2 = c^2');
  click('#formula-apply');
  await wait(0);
  assert.equal(visible('#formula-popover'), false, '更新后应关闭气泡');
  formulas = $$('#editor .doclight-math');
  assert.equal(formulas[0].getAttribute('data-math-source'), '$a^2 + b^2 = c^2$');
  assert.equal(formulas[0].getAttribute('role'), 'button', '重新渲染的公式仍应可点击编辑');
  assert.equal(formulas[0].getAttribute('contenteditable'), 'false', '更新后的公式仍应阻止光标进入内部 DOM');
  const updatedSelection = window.getSelection()!;
  assert.equal(updatedSelection.anchorNode?.nodeType, window.Node.TEXT_NODE);
  assert.equal(updatedSelection.anchorOffset, 0, '更新后光标应落在公式后的相邻文本首部');
  assert.match(updatedSelection.anchorNode?.textContent || '', /^。/, '光标应位于公式右侧的文字节点内');

  // Even a stale selection inside the rendered formula must be recovered when the bubble is cancelled.
  const editor = $('#editor') as HTMLElement;
  const insideBlockText = document.createTreeWalker(formulas[1], window.NodeFilter.SHOW_TEXT).nextNode()!;
  const trappedBlockRange = document.createRange();
  trappedBlockRange.setStart(insideBlockText, 0);
  trappedBlockRange.collapse(true);
  let selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(trappedBlockRange);
  clickFormula(formulas[1]);
  assert.equal(($('#formula-input') as HTMLTextAreaElement).value, '\\frac{a}{b}');
  assert.equal($('#formula-kind-label').textContent, '块级公式');
  click('#formula-popover [data-formula-action="cancel"]');
  assert.equal(visible('#formula-popover'), false, '取消编辑应关闭气泡');
  selection = window.getSelection()!;
  assert.equal(formulas[1].contains(selection.anchorNode), false, '取消编辑后光标不能留在公式内部');
  assert.ok(editor.contains(selection.anchorNode), '取消编辑后光标应在编辑区内');

  // Opening a MathJax-backed formula keeps its source and renders the live preview the same way.
  clickFormula(formulas[2]);
  assert.match(($('#formula-input') as HTMLTextAreaElement).value, /\\begin\{CD\}/, 'MathJax 公式应预填原始 TeX');
  assert.match($('#formula-preview').innerHTML, /data-math-renderer="mathjax"/, '气泡应实时预览 MathJax 扩展公式');
  assert.match($('#formula-preview').innerHTML, /<svg\b/);
  click('#formula-popover [data-formula-action="cancel"]');

  // Arrow keys also escape a stale renderer-internal selection instead of walking through its DOM.
  const insideInlineText = document.createTreeWalker(formulas[0], window.NodeFilter.SHOW_TEXT).nextNode()!;
  const trappedInlineRange = document.createRange();
  trappedInlineRange.setStart(insideInlineText, 0);
  trappedInlineRange.collapse(true);
  selection.removeAllRanges();
  selection.addRange(trappedInlineRange);
  editor.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
  assert.equal(formulas[0].contains(selection.anchorNode), false, '左方向键应把光标移出公式');
  assert.equal(selection.anchorOffset, (selection.anchorNode?.textContent || '').length, '左方向键应停在公式前一文本的末尾');
  selection.removeAllRanges();
  selection.addRange(trappedInlineRange);
  editor.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
  assert.equal(formulas[0].contains(selection.anchorNode), false, '右方向键应把光标移出公式');
  assert.equal(selection.anchorOffset, 0, '右方向键应停在公式后一文本的开头');

  // Toolbar insertion at a caret creates an inline formula.
  const paragraph = document.createElement('p');
  paragraph.textContent = '新增：';
  editor.appendChild(paragraph);
  editor.focus();
  let range = document.createRange();
  range.selectNodeContents(paragraph);
  range.collapse(false);
  selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  click('#toolbar [data-cmd="insertformula"]');
  assert.equal(visible('#formula-popover'), true, '工具栏按钮应打开插入气泡');
  assert.equal($('#formula-title').textContent, '插入公式');
  assert.equal($('#formula-kind-picker').hidden, false, '新公式应可选择行内或块级');
  assert.equal($('#formula-delete').hidden, true);
  assert.equal($('#formula-apply').textContent, '插入');
  inputFormula('E = mc^2');
  assert.match($('#formula-preview').innerHTML, /class="katex"/);
  click('#formula-apply');
  await wait(0);
  const insertedInline = paragraph.querySelector('.doclight-math');
  assert.ok(insertedInline, '行内公式应插入到光标所在段落');
  assert.equal(insertedInline.getAttribute('data-math-source'), '$E = mc^2$');
  assert.equal(insertedInline.getAttribute('contenteditable'), 'false', '新插入的公式也应不可进入内部');

  // The same toolbar entry can insert a multiline block formula anchored after its paragraph.
  click('#toolbar [data-cmd="insertformula"]');
  click('#formula-kind-picker [data-math-kind="block"]');
  assert.equal($('#formula-kind-picker [data-math-kind="block"]').getAttribute('aria-pressed'), 'true');
  const aligned = '\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}';
  inputFormula(aligned);
  click('#formula-apply');
  await wait(0);
  const blocks = $$('#editor .doclight-math-block');
  const block = blocks[blocks.length - 1];
  assert.ok(block, '块级公式应插入为独立块');
  assert.equal(block.parentElement, editor, '块级公式不能嵌套在段落内');
  assert.equal(block.getAttribute('data-math-source'), '$$\n' + aligned + '\n$$');

  // Saving with a bubble still open applies its pending edit before serializing the page.
  clickFormula(paragraph.querySelector('.doclight-math')!);
  inputFormula('E = mc^3');
  click('#btn-save');
  await wait(80);
  assert.equal(puts.length, 1, '保存应发出一次 PUT');
  assert.equal(visible('#formula-popover'), false, '保存时应先提交并关闭公式气泡');
  const saved = String(puts[0].content);
  assert.match(saved, /\$a\^2 \+ b\^2 = c\^2\$/, '编辑后的行内公式应回存为 Markdown');
  assert.match(saved, /\$E = mc\^3\$/, '保存前未点“更新”的公式修改也应回存');
  assert.match(saved, /\$\$\n\\frac\{a\}\{b\}\n\$\$/, '原有块级公式应保留');
  assert.match(saved, /\$\$\n\\begin\{aligned\}[\s\S]*\\end\{aligned\}\n\$\$/, '新增块级公式应回存为 Markdown');

  console.log('formula editor assertions passed');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
