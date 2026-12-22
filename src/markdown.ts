/*
 * Markdown <-> HTML conversion, shared by the server migration and the browser editor.
 *
 * The server stores page content as Markdown (database v4). Legacy v3 databases held
 * HTML, so the first read after upgrading converts every page once with `htmlToMarkdown`.
 * The browser reverses the direction to render the reading view and to load the visual
 * editor, then converts back on save.
 *
 * Formats Markdown cannot express (underline, alignment, colour) are intentionally kept
 * as raw inline HTML so the conversion is lossless — `marked` passes raw HTML through and
 * the client sanitises the result with DOMPurify before it reaches the DOM.
 */
import { Lexer, Marked, Tokenizer, type MarkedExtension, type Token, type Tokens } from 'marked';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import katex from 'katex';
import { mathjax } from '@mathjax/src/js/mathjax.js';
import { TeX } from '@mathjax/src/js/input/tex.js';
import { SVG } from '@mathjax/src/js/output/svg.js';
import { liteAdaptor } from '@mathjax/src/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from '@mathjax/src/js/handlers/html.js';
import '@mathjax/src/js/input/tex/ams/AmsConfiguration.js';
import '@mathjax/src/js/input/tex/amscd/AmsCdConfiguration.js';
import '@mathjax/src/js/input/tex/boldsymbol/BoldsymbolConfiguration.js';
import '@mathjax/src/js/input/tex/color/ColorConfiguration.js';
import '@mathjax/src/js/input/tex/enclose/EncloseConfiguration.js';
import '@mathjax/src/js/input/tex/extpfeil/ExtpfeilConfiguration.js';
import '@mathjax/src/js/input/tex/newcommand/NewcommandConfiguration.js';

/** Turndown options shared by every conversion site, so migration and editing stay identical. */
const TURNDOWN_OPTIONS = {
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  emDelimiter: '*',
  strongDelimiter: '**',
  bulletListMarker: '-',
  hr: '---',
} as const;

/* ---------------------------------------------------------------- GitHub callouts
 * GitHub's alert syntax is not a Markdown construct of its own: `[!NOTE]` is simply the
 * first line of a blockquote. Recognising it as a dedicated block token lets the reader
 * view render a coloured card, while the turndown rules at the bottom turn the card back
 * into the original blockquote, so opening and saving a page never rewrites the source.
 */

export const CALLOUT_TYPES = ['note', 'tip', 'important', 'warning', 'caution'] as const;
export type CalloutType = (typeof CALLOUT_TYPES)[number];

interface CalloutToken extends Tokens.Generic {
  type: 'callout';
  raw: string;
  text: string;
  calloutType: CalloutType;
  tokens: Token[];
}

/** The marker may only be followed by whitespace: `> [!NOTE] 补充` stays a plain quote. */
const CALLOUT_START = /^ {0,3}>[ \t]?\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n|$)/i;

/** Titles follow the UI language, as GitHub does: the content language is the author's. */
const CALLOUT_LABELS: Record<CalloutType, string> = {
  note: '注意',
  tip: '提示',
  important: '重要',
  warning: '警告',
  caution: '危险',
};

const CALLOUT_ICON_PATHS: Record<CalloutType, string> = {
  note: 'M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z',
  tip: 'M8 1.5c-2.363 0-4 1.69-4 3.75 0 .984.424 1.625.984 2.304l.214.253c.223.264.47.556.673.848.284.411.537.896.621 1.49a.75.75 0 0 1-1.484.211c-.04-.282-.163-.547-.37-.847a8.456 8.456 0 0 0-.542-.68c-.084-.1-.173-.205-.268-.32C3.201 7.75 2.5 6.766 2.5 5.25 2.5 2.31 4.863 0 8 0s5.5 2.31 5.5 5.25c0 1.516-.701 2.5-1.328 3.259-.095.115-.184.22-.268.319-.207.245-.383.453-.541.681-.208.3-.33.565-.37.847a.751.751 0 0 1-1.485-.212c.084-.593.337-1.078.621-1.489.203-.292.45-.584.673-.848.075-.088.147-.173.213-.253.561-.679.985-1.32.985-2.304 0-2.06-1.637-3.75-4-3.75ZM5.75 12h4.5a.75.75 0 0 1 0 1.5h-4.5a.75.75 0 0 1 0-1.5ZM6 15.25a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 0 1.5h-2.5a.75.75 0 0 1-.75-.75Z',
  important: 'M0 1.75C0 .784.784 0 1.75 0h12.5C15.216 0 16 .784 16 1.75v9.5A1.75 1.75 0 0 1 14.25 13H8.06l-2.573 2.573A1.458 1.458 0 0 1 3 14.543V13H1.75A1.75 1.75 0 0 1 0 11.25Zm1.75-.25a.25.25 0 0 0-.25.25v9.5c0 .138.112.25.25.25h2a.75.75 0 0 1 .75.75v2.19l2.72-2.72a.749.749 0 0 1 .53-.22h6.5a.25.25 0 0 0 .25-.25v-9.5a.25.25 0 0 0-.25-.25Zm7 2.25v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 9a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  warning: 'M6.457 1.047c.659-1.234 2.427-1.234 3.086 0l6.082 11.378A1.75 1.75 0 0 1 14.082 15H1.918a1.75 1.75 0 0 1-1.543-2.575Zm1.763.707a.25.25 0 0 0-.44 0L1.698 13.132a.25.25 0 0 0 .22.368h12.164a.25.25 0 0 0 .22-.368Zm.53 3.996v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0ZM9 11a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  caution: 'M4.47.22A.749.749 0 0 1 5 0h6c.199 0 .389.079.53.22l4.25 4.25c.141.14.22.331.22.53v6a.749.749 0 0 1-.22.53l-4.25 4.25A.749.749 0 0 1 11 16H5a.749.749 0 0 1-.53-.22L.22 11.53A.749.749 0 0 1 0 11V5c0-.199.079-.389.22-.53Zm.84 1.28L1.5 5.31v5.38l3.81 3.81h5.38l3.81-3.81V5.31L10.69 1.5ZM8 4a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 8 4Zm0 8a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z',
};

function iconSvg(type: CalloutType): string {
  return '<svg class="callout-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="currentColor">'
    + `<path d="${CALLOUT_ICON_PATHS[type]}"/></svg>`;
}

function renderCallout(type: CalloutType, body: string): string {
  return `<div class="callout callout-${type}">`
    + `<div class="callout-title">${iconSvg(type)}<span>${CALLOUT_LABELS[type]}</span></div>`
    + `${body}</div>\n`;
}

const callout: MarkedExtension = {
  extensions: [
    {
      name: 'callout',
      level: 'block',
      start(src) {
        const match = CALLOUT_START.exec(src);
        return match ? match.index : undefined;
      },
      tokenizer(src) {
        const head = CALLOUT_START.exec(src);
        if (!head) return undefined;
        // Use Marked's blockquote rules for lazy continuation and block boundaries rather than
        // consuming only `>`-prefixed lines. A separate lexer prevents recursive callout parsing.
        const tokenizer = new Tokenizer({ gfm: true });
        // Lexer initialization attaches the tokenizer's rules and lexer context.
        new Lexer({ gfm: true, tokenizer });
        const quote = tokenizer.blockquote(src);
        if (!quote) return undefined;
        const raw = quote.raw;
        const text = quote.text.replace(/^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\r?\n|$)/i, '');
        return {
          type: 'callout',
          raw,
          text,
          calloutType: head[1].toLowerCase() as CalloutType,
          tokens: this.lexer.blockTokens(text, []),
        };
      },
      renderer(token) {
        const typed = token as unknown as CalloutToken;
        return renderCallout(typed.calloutType, this.parser.parse(typed.tokens));
      },
    },
  ],
};

/** Keep the original delimiters and TeX separate from the renderer's presentational DOM. */
function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/\r/g, '&#13;').replace(/\n/g, '&#10;');
}

interface MathToken extends Tokens.Generic {
  raw: string;
  text: string;
}

const MAX_MATH_LENGTH = 16 * 1024;
// These commands live in MathJax's enclose, extpfeil, and amscd packages, which
// KaTeX does not implement. Keep KaTeX as the default renderer and reserve the
// MathJax path for formulas that actually need one of those packages.
const MATHJAX_EXTENSION_SYNTAX = new RegExp(
  '\\\\(?:enclose|xtofrom|xtwoheadrightarrow|xtwoheadleftarrow|xmapsto|xlongequal|Newextarrow)\\b'
  + '|\\\\begin\\s*\\{\\s*CD\\s*\\}',
);
const MATHJAX_REQUIRE_SYNTAX = /\\require\s*\{\s*(?:enclose|extpfeil|amscd)\s*\}/g;

const mathJaxAdaptor = liteAdaptor();
RegisterHTMLHandler(mathJaxAdaptor);
const mathJaxDocument = mathjax.document('', {
  InputJax: new TeX({
    packages: ['base', 'ams', 'amscd', 'boldsymbol', 'color', 'enclose', 'extpfeil', 'newcommand'],
  }),
  OutputJax: new SVG({ fontCache: 'none' }),
});

function renderWithMathJax(tex: string, display: boolean): string | null {
  try {
    // `\require` exists in the browser component loader, which is not used by this
    // direct renderer. The required packages are already registered above, so the
    // directive can be removed without changing the typeset result.
    const source = tex.replace(MATHJAX_REQUIRE_SYNTAX, '').trim();
    const node = mathJaxDocument.convert(source, { display });
    return mathJaxAdaptor.innerHTML(node);
  } catch {
    return null;
  }
}

function mathMarkup(rendered: string, raw: string, display: boolean, renderer: 'katex' | 'mathjax' | 'source'): string {
  const tag = display ? 'div' : 'span';
  return `<${tag} class="doclight-math${display ? ' doclight-math-block' : ''}" data-math-source="${escapeHtml(raw)}" data-math-renderer="${renderer}" contenteditable="false">${rendered}</${tag}>`;
}

function renderMath(token: Pick<MathToken, 'raw' | 'text'>, display: boolean): string {
  try {
    // Bound work even for an untrusted document containing one enormous expression.
    if (token.text.length > MAX_MATH_LENGTH) throw new Error('math expression too long');
    if (MATHJAX_EXTENSION_SYNTAX.test(token.text)) {
      const rendered = renderWithMathJax(token.text, display);
      if (rendered) return mathMarkup(rendered, token.raw, display, 'mathjax');
    }
    const rendered = katex.renderToString(token.text, {
      displayMode: display,
      throwOnError: false,
      trust: false,
      strict: 'ignore',
      maxExpand: 1000,
      maxSize: 50,
    });
    return mathMarkup(rendered, token.raw, display, 'katex');
  } catch {
    // Even a renderer failure must leave the source recoverable and safely displayed.
    return mathMarkup(escapeHtml(token.raw), token.raw, display, 'source');
  }
}

/** Serialise a standalone TeX expression with the delimiters the Markdown parser expects. */
export function formulaMarkdown(tex: string, display: boolean): string {
  const source = String(tex ?? '').trim();
  if (!display) return '$' + source + '$';
  return source.includes('\n') ? '$$\n' + source + '\n$$' : '$$' + source + '$$';
}

/** Render a standalone formula without running it through the full Markdown pipeline. */
export function renderFormula(tex: string, display: boolean): string {
  const source = String(tex ?? '').trim();
  return renderMath({ raw: formulaMarkdown(source, display), text: source }, display);
}

const math: MarkedExtension = {
  extensions: [
    {
      name: 'mathBlock',
      level: 'block',
      start(src) {
        const match = /(?:^|\n) {0,3}\$\$/.exec(src);
        return match ? match.index + (match[0][0] === '\n' ? 1 : 0) : undefined;
      },
      tokenizer(src) {
        // Delimiters occupy their own lines, or the entire formula is on one line.
        const match = /^ {0,3}\$\$([^\n]*?)\$\$[ \t]*(?:\n|$)/.exec(src)
          || /^ {0,3}\$\$[ \t]*\n([\s\S]*?)\n {0,3}\$\$[ \t]*(?:\n|$)/.exec(src);
        if (!match) return undefined;
        return { type: 'mathBlock', raw: match[0], text: match[1] };
      },
      renderer(token) { return renderMath(token as MathToken, true) + '\n'; },
    },
    {
      name: 'mathInline',
      level: 'inline',
      start(src) { const index = src.indexOf('$'); return index < 0 ? undefined : index; },
      tokenizer(src) {
        if (src[0] !== '$' || !src[1] || /[\s$]/.test(src[1])) return undefined;
        for (let i = 1; i < src.length && i <= MAX_MATH_LENGTH && src[i] !== '\n'; i++) {
          if (src[i] === '\\') { i++; continue; }
          if (src[i] === '$') {
            if (!/\s/.test(src[i - 1]) && !/\d/.test(src[i + 1] || '')) {
              return { type: 'mathInline', raw: src.slice(0, i + 1), text: src.slice(1, i) };
            }
            return undefined;
          }
        }
        return undefined;
      },
      renderer(token) { return renderMath(token as MathToken, false); },
    },
  ],
};

const markdownParser = new Marked(callout, math);
markdownParser.setOptions({ gfm: true });

/**
 * Render stored Markdown to HTML. Output is not sanitised here — the browser runs it through
 * DOMPurify before inserting it into the DOM, and raw HTML in the source passes through.
 */
export function markdownToHtml(markdown: unknown): string {
  const source = String(markdown ?? '');
  if (!source.trim()) return '';
  return markdownParser.parse(source, { async: false }) as string;
}

/* ---------------------------------------------------------------- HTML -> Markdown */

/** Structural view of a DOM node, so this file needs no DOM lib on the server build. */
interface DomNodeLike {
  nodeType: number;
  nodeName?: string;
  classList?: { contains(name: string): boolean };
}

function hasClass(node: unknown, name: string): boolean {
  const el = node as DomNodeLike | null;
  return !!el && el.nodeType === 1 && !!el.classList?.contains(name);
}

function mathSourceMarkdown(node: Element): string | null {
  if (!hasClass(node, 'doclight-math') || !node.hasAttribute('data-math-source')) return null;
  const source = node.getAttribute('data-math-source') || '';
  return hasClass(node, 'doclight-math-block') ? `\n\n${source.trim()}\n\n` : source;
}

function calloutTypeOf(node: unknown): CalloutType | null {
  for (const type of CALLOUT_TYPES) {
    if (hasClass(node, `callout-${type}`)) return type;
  }
  return null;
}

function createTurndown(): TurndownService {
  const td = new TurndownService({
    ...TURNDOWN_OPTIONS,
    blankReplacement: (_content, node) => {
      // MathJax's SVG contains only paths, so its wrapper has empty textContent and
      // Turndown treats it as blank before consulting rule filters. Recover the source
      // from the wrapper here, where the node is already known to be blank.
      const math = mathSourceMarkdown(node);
      if (math !== null) return math;
      return (node as HTMLElement & { isBlock?: boolean }).isBlock ? '\n\n' : '';
    },
  });
  // GFM covers tables and task list items. It is registered before the hand-written rules so
  // those still win where they overlap: the plugin treats `<s>` as strikethrough too, and the
  // explicit rule below keeps the delimiter stable across round-trips.
  td.use(gfm);
  // A callout makes the whole list loose on the next render, including its sibling items.
  const hasCalloutItem = (list: Element | null): boolean => !!list
    && Array.from(list.children).some(item =>
      Array.from(item.children).some(child => hasClass(child, 'callout')));
  td.addRule('callout-list-item', {
    filter: (node) => node.nodeName === 'LI' && hasCalloutItem(node.parentElement),
    replacement: (content, node, options) => {
      const parent = node.parentElement!;
      const index = Array.from(parent.children).indexOf(node);
      const start = parent.getAttribute('start')?.trim() ?? '';
      const startNumber = /^[+-]?\d+$/.test(start) ? Number(start) : 1;
      const prefix = parent.nodeName === 'OL'
        ? `${(Number.isSafeInteger(startNumber) && startNumber >= 0 && startNumber + index <= 999999999 ? startNumber : 1) + index}.  `
        : `${options.bulletListMarker}   `;
      const item = content.replace(/^\n+|\n+$/g, '').replace(/\n/g, `\n${' '.repeat(prefix.length)}`);
      return prefix + item + (node.nextElementSibling ? '\n\n' : '');
    },
  });
  // A nested list after inline text must also acquire the paragraph boundary that Marked
  // will emit for a loose item; otherwise the second save inserts an extra blank line.
  td.addRule('callout-sibling-nested-list', {
    filter: (node) => (node.nodeName === 'UL' || node.nodeName === 'OL')
      && node.parentElement?.nodeName === 'LI'
      && hasCalloutItem(node.parentElement.parentElement),
    replacement: (content) => `\n\n${content}\n\n`,
  });
  // In a loose task list Marked wraps the checkbox in a paragraph; the GFM plugin only handles
  // checkboxes that are direct children of an LI.
  td.addRule('loose-task-checkbox', {
    filter: (node) => node.nodeName === 'INPUT' && node.getAttribute('type') === 'checkbox'
      && node.parentElement?.nodeName === 'P' && node.parentElement.parentElement?.nodeName === 'LI'
      && node.parentElement.firstElementChild === node,
    replacement: (_content, node) => node.hasAttribute('checked') ? '[x] ' : '[ ] ',
  });
  // Underline has no Markdown syntax: keep the tag so the round-trip is lossless.
  td.addRule('underline', {
    filter: ['u'],
    replacement: (content) => `<u>${content}</u>`,
  });
  // Strikethrough is GFM `~~text~~`; `<del>` comes from `marked` rendering `~~…~~`.
  td.addRule('strikethrough', {
    filter: (node) => node.nodeType === 1 && /^(S|STRIKE|DEL)$/.test(node.nodeName),
    replacement: (content) => `~~${content}~~`,
  });
  // A callout card is a blockquote with a marker line, so the title (icon + label) is
  // generated decoration and must not leak back into the stored Markdown.
  td.addRule('callout-title', {
    filter: (node) => hasClass(node, 'callout-title'),
    replacement: () => '',
  });
  td.addRule('callout', {
    filter: (node) => hasClass(node, 'callout') && (node.nodeName === 'DIV'),
    replacement: (content, node) => {
      const type = calloutTypeOf(node);
      if (!type) return content;
      const marker = `> [!${type.toUpperCase()}]`;
      const body = content.trim();
      // Keep a block boundary before the marker, including when nested inside a list item.
      if (!body) return `\n\n${marker}\n\n`;
      const quoted = body.split('\n').map((line) => (line ? `> ${line}` : '>')).join('\n');
      return `\n\n${marker}\n${quoted}\n\n`;
    },
  });
  // Any element carrying an inline style (alignment, colour, ...) is preserved verbatim:
  // Markdown has no representation for it and dropping it would lose the author's intent.
  td.addRule('keep-styled', {
    filter: (node) => node.nodeType === 1
      && node.nodeName !== 'CODE'
      && !!(node.getAttribute && node.getAttribute('style')),
    replacement: (_content, node) => {
      // A styled ancestor is kept as HTML rather than recursing through Turndown. Replace
      // formula descendants with their original text on a clone, not KaTeX's generated DOM.
      const clone = node.cloneNode(true) as Element;
      for (const formula of clone.querySelectorAll('.doclight-math[data-math-source]')) {
        formula.replaceWith(clone.ownerDocument.createTextNode(formula.getAttribute('data-math-source') || ''));
      }
      return clone.outerHTML;
    },
  });
  // Register after keep-styled so KaTeX's internal style attributes cannot win over the
  // outer source-bearing node. Never serialize KaTeX's visual or accessibility markup.
  td.addRule('math', {
    filter: (node) => hasClass(node, 'doclight-math') && node.hasAttribute('data-math-source'),
    replacement: (_content, node) => mathSourceMarkdown(node) || '',
  });
  return td;
}

/**
 * Turndown pads list markers for alignment (`-   item`, `1.  item`). Collapse that padding
 * to a single space so stored Markdown reads naturally; the leading indentation that marks
 * nesting depth is preserved. Lines inside a fenced code block are left byte-for-byte alone,
 * otherwise a code line like `- foo` would be reformatted. Blockquote prefixes (a callout
 * holds a list at `>` depth) are kept in front: the padding is inside the quoted content.
 */
function tidyListMarkers(markdown: string): string {
  let fence: { char: string; length: number } | null = null;
  let mathBlock = false;
  return markdown.split('\n').map((line) => {
    // Turndown indents fences in lists; remove container prefixes only for detection, never
    // from the saved line. A closing fence must match the opening character and length.
    const fenceLine = line.replace(/^(?:[ \t]*>[ \t]?)*[ \t]*/, '');
    if (fence) {
      const close = /^(`+|~+)[ \t]*$/.exec(fenceLine);
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = null;
      return line;
    }
    const mathLine = fenceLine.replace(/^(?:[-*+]|\d+\.)[ \t]+/, '');
    if (mathBlock) {
      if (/^\$\$[ \t]*$/.test(mathLine)) mathBlock = false;
      return line;
    }
    if (/^\$\$[ \t]*$/.test(mathLine)) {
      mathBlock = true;
      return line;
    }
    const open = /^(?:(?:[-*+]|\d+\.)[ \t]+)?(`{3,}|~{3,})(.*)$/.exec(fenceLine);
    if (open && (open[1][0] !== '`' || !open[2].includes('`'))) {
      fence = { char: open[1][0], length: open[1].length };
      return line;
    }
    const quoted = /^((?: {0,3}> ?)+)/.exec(line);
    const prefix = quoted ? quoted[1] : '';
    const body = line.slice(prefix.length);
    return prefix + body
      .replace(/^(\s*)([-*+]|\d+\.)\s{1,}/, '$1$2 ')
      // The GFM task-list rule emits `- [x]  text`; collapse that extra space too.
      .replace(/^(\s*[-*+] \[[ xX]\])\s{1,}/, '$1 ');
  }).join('\n');
}

/** Convert author HTML (editor output or legacy content) into Markdown. */
export function htmlToMarkdown(html: unknown): string {
  const source = String(html ?? '');
  if (!source.trim()) return '';
  try {
    return tidyListMarkers(createTurndown().turndown(source).trim());
  } catch {
    // A malformed fragment must never take down a save or a migration; fall back to the input.
    return source;
  }
}

/**
 * Cap stored Markdown length (matches the 1MB request limit, with room for the rest of the
 * record). Markdown is opaque text at rest — XSS is handled when rendering, not here, so a
 * regex tag scrubber would only corrupt code blocks containing HTML examples.
 */
export function sanitizeMarkdown(text: unknown): string {
  return String(text ?? '').replace(/\r\n/g, '\n').slice(0, 500 * 1024);
}
