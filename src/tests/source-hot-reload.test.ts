/*
 * Background page-source hot reload.
 *
 * The server watches page files and announces edits over one read-only SSE endpoint. The client
 * refreshes the open reading view (article, breadcrumbs, title and sidebar) without a browser
 * reload, but never replaces an active editor's draft. The integration half uses a real child
 * process and file write; the UI half drives the bundled client through a minimal EventSource.
 */
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { JSDOM } from 'jsdom';

const ROOT = path.resolve(__dirname, '../..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(check: () => boolean, label: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await wait(20);
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>(resolve => {
    child.once('exit', () => resolve());
    child.kill();
  });
}

/** Real server: writing a template page must broadcast an event and expose the new bytes. */
async function serverEventTest(): Promise<void> {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'doclight-source-events-'));
  const release = path.join(temp, 'release');
  fs.mkdirSync(release, { recursive: true });
  fs.cpSync(path.join(ROOT, 'dist'), path.join(release, 'dist'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'template'), path.join(release, 'template'), { recursive: true });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(release, 'node_modules'), 'dir');
  const port = await freePort();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(port),
    DOCLIGHT_STRICT_PORT: '1',
    DOCLIGHT_HOST: '127.0.0.1',
    DOCLIGHT_DATA_DIR: path.join(temp, 'data'),
    DOCLIGHT_CONFIG: path.join(temp, 'absent.toml'),
  };
  delete env.DOCLIGHT_BASE_PATH;
  delete env.DOCLIGHT_DEV_MODE;
  const child = spawn(process.execPath, [path.join(release, 'dist/server.js')], {
    cwd: release,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk.toString(); });
  child.stderr.on('data', chunk => { output += chunk.toString(); });
  const controller = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  try {
    await waitFor(() => output.includes(`http://localhost:${port}`), 'isolated server startup', 15_000);
    const response = await fetch(`http://127.0.0.1:${port}/api/events`, { signal: controller.signal });
    assert.equal(response.status, 200, 'SSE 接口应成功建立连接');
    assert.match(response.headers.get('content-type') || '', /text\/event-stream/, 'SSE 应返回事件流');
    assert.equal(response.headers.get('x-accel-buffering'), 'no', 'SSE 应阻止代理缓冲');
    reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let received = '';
    const readChunk = (): Promise<ReadableStreamReadResult<Uint8Array>> => {
      let timer: NodeJS.Timeout | undefined;
      return Promise.race([
        reader!.read(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error(`timed out waiting for SSE data; received: ${received}`)), 5_000);
        }),
      ]).finally(() => { if (timer) clearTimeout(timer); });
    };

    const first = await readChunk();
    assert.equal(first.done, false);
    received += decoder.decode(first.value, { stream: true });
    assert.match(received, /: connected/, '连接建立时应先发送就绪注释');

    const sourcePage = path.join(release, 'template', 'pages', 'latex.md');
    fs.appendFileSync(sourcePage, '\n热更新探针\n');
    while (!received.includes('event: source')) {
      const next = await readChunk();
      assert.equal(next.done, false, '文件变化后 SSE 连接不应提前关闭');
      received += decoder.decode(next.value, { stream: true });
    }
    assert.match(received, /event: source\ndata: changed/, '页面文件变化应广播 source 事件');

    const detailResponse = await fetch(`http://127.0.0.1:${port}/api/pages/doclight-default-latex`);
    assert.equal(detailResponse.status, 200);
    const detail = await detailResponse.json() as { content: string };
    assert.match(detail.content, /热更新探针/, '事件后的页面读取应拿到磁盘上的新内容');
  } finally {
    await reader?.cancel().catch(() => {});
    controller.abort();
    await stopChild(child);
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

interface TestPage {
  slug: string;
  space: string;
  parent: string | null;
  title: string;
  content: string;
  createdAt: number;
  updatedAt: number;
}

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  private listeners = new Map<string, Array<() => void>>();
  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, listener: () => void): void {
    const list = this.listeners.get(type) || [];
    list.push(listener);
    this.listeners.set(type, list);
  }
  emit(type: string): void {
    for (const listener of this.listeners.get(type) || []) listener();
  }
  close(): void {}
}

/** Client: source events reconcile the full reading view, while an editor keeps its draft. */
async function clientReloadTest(): Promise<void> {
  const html = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8')
    .replace(/<script src="\/app\.js[^\"]*" defer><\/script>/, '')
    .replace(/<script>[\s\S]*?<\/script>/, '');
  const dom = new JSDOM(html, {
    url: 'http://localhost:4173/docs/guide',
    pretendToBeVisual: true,
    runScripts: 'outside-only',
  });
  const window = dom.window as unknown as any;
  const document = window.document as Document;
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.scrollTo = () => {};
  window.Element.prototype.scrollTo = window.Element.prototype.scrollTo || function () {};
  window.Element.prototype.scrollIntoView = window.Element.prototype.scrollIntoView || function () {};
  window.EventSource = FakeEventSource as unknown as typeof EventSource;
  FakeEventSource.instances = [];

  let page: TestPage = {
    slug: 'guide', space: 'docs', parent: null, title: '旧标题',
    content: '# 旧标题\n\n旧正文。', createdAt: 1, updatedAt: 1,
  };
  const space = { slug: 'docs', title: '文档', desc: '', home: null, createdAt: 1, updatedAt: 1 };
  const puts: Array<{ title: string; content: string }> = [];
  const pageMeta = () => {
    const { content: _content, ...meta } = page;
    return meta;
  };
  const reply = async (data: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
  window.fetch = async (input: unknown, opts: any = {}) => {
    const url = String(input);
    const method = opts.method || 'GET';
    if (url.endsWith('/api/auth/state')) return reply({ mode: 'ready', authed: true, user: 'tester', salt: '00', iters: 1 });
    if (url.endsWith('/api/tree')) return reply({ spaces: [space], pages: [pageMeta()] });
    if (url.includes('/api/pages/')) {
      if (method === 'PUT') {
        const body = JSON.parse(opts.body);
        puts.push(body);
        page = { ...page, title: body.title, content: body.content, updatedAt: page.updatedAt + 1 };
      }
      return reply(page);
    }
    return reply({ error: 'Not Found' }, 404);
  };

  const $ = <T extends Element = HTMLElement>(selector: string): T => {
    const node = document.querySelector<T>(selector);
    assert.ok(node, `missing ${selector}`);
    return node!;
  };
  const click = (selector: string): void => {
    $(selector).dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
  };
  const updateSource = (title: string, content: string, updatedAt: number): void => {
    page = { ...page, title, content, updatedAt };
  };

  try {
    window.eval(fs.readFileSync(path.join(PUBLIC_DIR, 'app.js'), 'utf8'));
    await waitFor(() => ($('#article').textContent || '').includes('旧正文'), 'initial article render');
    assert.equal(FakeEventSource.instances.length, 1, '客户端应建立一条 SSE 连接');
    assert.equal(new URL(FakeEventSource.instances[0].url, window.location.href).href,
      'http://localhost:4173/api/events', 'SSE 应连接站点的相对接口');
    const events = FakeEventSource.instances[0];

    updateSource('新标题', '# 新标题\n\n新正文。', 2);
    events.emit('source');
    await waitFor(() => ($('#article').textContent || '').includes('新正文'), 'article hot reload');
    assert.equal(window.location.pathname, '/docs/guide', '热更新不得整页刷新或改变地址');
    assert.equal(document.title, '新标题 · DocLight', '文档标题应同步源文件标题');
    assert.equal(($('#article .crumbs .cur')?.textContent || '').trim(), '新标题', '面包屑应同步源文件标题');
    assert.equal(($('#page-list .page-item .t')?.textContent || '').trim(), '新标题', '侧栏标题应同步更新');

    click('#btn-edit');
    await waitFor(() => !$('#edit-wrap').hidden, 'editor to open');
    assert.equal(($('#title-input') as HTMLInputElement).value, '新标题');
    assert.match($('#editor').textContent || '', /新正文/);

    updateSource('后台标题', '# 后台标题\n\n后台正文。', 3);
    events.emit('source');
    await wait(80);
    assert.equal($('#edit-wrap').hidden, false, '编辑模式不得被后台更新打断');
    assert.equal(($('#title-input') as HTMLInputElement).value, '新标题', '外部标题不得覆盖编辑中的标题');
    assert.match($('#editor').textContent || '', /新正文/, '外部正文不得覆盖编辑中的草稿');
    assert.doesNotMatch($('#editor').textContent || '', /后台正文/);

    click('#btn-cancel');
    await waitFor(() => $('#edit-wrap').hidden === true && ($('#article').textContent || '').includes('后台正文'), 'exit edit to catch up');
    assert.equal(document.title, '后台标题 · DocLight');

    updateSource('重连标题', '# 重连标题\n\n重连正文。', 4);
    events.emit('open');
    await waitFor(() => ($('#article').textContent || '').includes('重连正文'), 'reconnect reconciliation');
    assert.equal(($('#page-list .page-item .t')?.textContent || '').trim(), '重连标题');

    /* ---- Save conflict: baseline changed on disk even without an SSE notification ---- */
    click('#btn-edit');
    await waitFor(() => !$('#edit-wrap').hidden, 'second editor session');
    const titleInput = $('#title-input') as HTMLInputElement;
    titleInput.value = '本地草稿';
    titleInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    $('#editor').innerHTML = '<h1>本地草稿</h1><p>尚未保存的本地正文。</p>';
    $('#editor').dispatchEvent(new window.Event('input', { bubbles: true }));

    updateSource('后台冲突标题', '# 后台冲突标题\n\n后台冲突正文。', 5);
    click('#btn-save');
    await waitFor(() => !$('#modal-root').hidden, 'source conflict modal');
    assert.match($('#modal-root').textContent || '', /覆盖保存会替换后台更新/, '冲突提示应解释覆盖风险');
    assert.ok($('#modal-root [data-x="continue"]'), '应允许继续编辑');
    assert.ok($('#modal-root [data-x="discard"]'), '应允许放弃草稿');
    assert.ok($('#modal-root [data-x="overwrite"]'), '应允许覆盖保存');
    assert.equal(puts.length, 0, '冲突提示出现前不得写入文件');

    click('#modal-root [data-x="continue"]');
    await waitFor(() => $('#modal-root').hidden === true, 'continue editing after conflict');
    assert.equal($('#edit-wrap').hidden, false, '继续编辑应保持编辑状态');
    assert.equal(titleInput.value, '本地草稿', '继续编辑不得覆盖当前草稿');
    assert.equal(puts.length, 0);

    click('#btn-save');
    await waitFor(() => !$('#modal-root').hidden, 'second source conflict modal');
    click('#modal-root [data-x="discard"]');
    await waitFor(() => $('#edit-wrap').hidden === true && ($('#article').textContent || '').includes('后台冲突正文'), 'discard to latest source');
    assert.equal(document.title, '后台冲突标题 · DocLight', '放弃草稿应载入最新源文件');
    assert.equal(puts.length, 0, '放弃草稿不得写入后台版本');

    /* ---- Explicit overwrite writes the draft after confirmation ---- */
    click('#btn-edit');
    await waitFor(() => !$('#edit-wrap').hidden, 'overwrite editor session');
    titleInput.value = '覆盖草稿';
    titleInput.dispatchEvent(new window.Event('input', { bubbles: true }));
    $('#editor').innerHTML = '<h1>覆盖草稿</h1><p>覆盖后的正文。</p>';
    $('#editor').dispatchEvent(new window.Event('input', { bubbles: true }));
    updateSource('另一份后台更新', '# 另一份后台更新\n\n尚未同步的后台正文。', 6);

    click('#btn-save');
    await waitFor(() => !$('#modal-root').hidden, 'overwrite conflict modal');
    click('#modal-root [data-x="overwrite"]');
    await waitFor(() => $('#edit-wrap').hidden === true && ($('#article').textContent || '').includes('覆盖后的正文'), 'confirmed overwrite save');
    assert.equal(puts.length, 1, '确认覆盖后才写入一次');
    assert.equal(puts[0].title, '覆盖草稿');
    assert.match(puts[0].content, /覆盖后的正文/, '覆盖保存应提交当前草稿');
  } finally {
    dom.window.close();
  }
}

async function main(): Promise<void> {
  await serverEventTest();
  await clientReloadTest();
  console.log('source hot reload assertions passed');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
