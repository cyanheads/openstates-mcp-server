/**
 * @fileoverview Extract one page away from the server thread. No network or server context.
 * @module services/openstates/bill-text-worker
 */
import { parentPort, workerData } from 'node:worker_threads';
import type { ParseRequest } from './bill-text.js';

const blocks = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'center',
  'dd',
  'div',
  'dl',
  'dt',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'tr',
  'ul',
]);
const skip = new Set(['head', 'script', 'style', 'template', 'noscript', 'title']);
const deletions = new Set(['s', 'strike', 'del']);
/** Title words that legislature navigation also uses, so finding one says nothing about the page. */
const common = new Set('bill bills making other relating shall state their under which'.split(' '));

interface HtmlNode {
  /** Absent on the document node. */
  getAttribute?(name: string): string | null;
  lastChild: HtmlNode | null;
  nodeName: string;
  nodeType: number;
  previousSibling: HtmlNode | null;
  textContent: string | null;
}

/** Whether a declaration list draws a line through its text. */
function strikes(declarations: string) {
  return declarations
    .toLowerCase()
    .split(';')
    .some((declaration) => {
      const colon = declaration.indexOf(':');
      const property = declaration.slice(0, Math.max(colon, 0)).trim();
      return (
        (property === 'text-decoration' || property === 'text-decoration-line') &&
        declaration.includes('line-through', colon)
      );
    });
}

/**
 * Class selectors a page's own stylesheet strikes, as `.class` or `tag.class`. Arizona and Michigan
 * mark deleted law this way. Indexed scans keep an unclosed comment or rule linear.
 */
function struckSelectors(css: string) {
  let rules = '';
  for (let at = 0; at < css.length; ) {
    const open = css.indexOf('/*', at);
    rules += css.slice(at, open < 0 ? css.length : open);
    const close = open < 0 ? -1 : css.indexOf('*/', open + 2);
    if (close < 0) break;
    at = close + 2;
  }
  const struck = new Set<string>();
  for (const rule of rules.split('}')) {
    const brace = rule.lastIndexOf('{');
    if (brace < 0 || !strikes(rule.slice(brace + 1))) continue;
    // An enclosing at-rule or an HTML comment opener can precede the selector.
    const prelude = rule.slice(rule.lastIndexOf('{', brace - 1) + 1, brace).replace('<!--', '');
    for (const selector of prelude.split(',')) {
      const [, tag = '', name] = /^([a-z][\w-]*)?\.([\w-]+)$/i.exec(selector.trim()) ?? [];
      if (name) struck.add(`${tag.toLowerCase()}.${name}`);
    }
  }
  return struck;
}

/** Treat inline legislative annotations literally. A stack keeps deep documents off the call stack. */
async function htmlText(html: string) {
  const { DOMParser } = await import('linkedom/worker');
  const document = new DOMParser().parseFromString(html, 'text/html');
  const stack: (HtmlNode | string)[] = [document];
  const parts: string[] = [];
  const styles: Iterable<HtmlNode> = document.querySelectorAll('style');
  const struck = struckSelectors(Array.from(styles, (style) => style.textContent ?? '').join('\n'));
  const isDeletion = (node: HtmlNode, tag: string) =>
    deletions.has(tag) ||
    strikes(node.getAttribute?.('style') ?? '') ||
    (struck.size > 0 &&
      (node.getAttribute?.('class') ?? '')
        .split(/\s/)
        .some((name) => struck.has(`.${name}`) || struck.has(`${tag}.${name}`)));
  let pre = 0;
  let deleted = 0;
  let atBreak = true;
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (typeof node === 'string') {
      if (node === 'pre') pre--;
      else if (node === '\n') {
        if (!atBreak) parts.push(node);
        atBreak = true;
      } else {
        // Nested strikes share the outermost pair of markers.
        if (node !== '~~' || --deleted === 0) parts.push(node);
      }
      continue;
    }
    if (node.nodeType === 3) {
      const raw = node.textContent ?? '';
      const text = pre ? raw : raw.replace(/[\t\n\f\r ]+/g, ' ');
      const hasContent = /\S/u.test(text);
      if (!pre && atBreak && !hasContent) continue;
      parts.push(text);
      if (hasContent) atBreak = false;
      continue;
    }
    if (node.nodeType !== 1 && node.nodeType !== 9) continue;
    const tag = node.nodeName.toLowerCase();
    if (skip.has(tag)) continue;
    if (tag === 'br') {
      parts.push('\n');
      atBreak = true;
      continue;
    }
    if (blocks.has(tag)) {
      if (!atBreak) parts.push('\n');
      atBreak = true;
      stack.push('\n');
    }
    if (tag === 'pre') {
      pre++;
      stack.push('pre');
    }
    if (!atBreak && (tag === 'td' || tag === 'th')) parts.push('\t');
    if (isDeletion(node, tag)) {
      if (deleted++ === 0) parts.push('~~');
      stack.push('~~');
    } else if (tag === 'ins' || tag === 'u') {
      parts.push('<' + tag + '>');
      stack.push('</' + tag + '>');
    }
    for (let child = node.lastChild; child; child = child.previousSibling) stack.push(child);
  }
  return parts.join('').trim();
}

async function extract({ bytes, format, charset }: ParseRequest) {
  if (format === 'pdf') {
    const { getDocumentProxy, extractText } = await import('unpdf');
    const pdf = await getDocumentProxy(bytes, {
      verbosity: 0,
      useWorkerFetch: false,
      maxImageSize: 0,
    });
    try {
      if (pdf.numPages > 5000) return;
      return (await extractText(pdf)).text.join('\n');
    } finally {
      await pdf.loadingTask.destroy();
    }
  }
  const decoded = new TextDecoder(charset, { fatal: true }).decode(bytes);
  return format === 'html' ? htmlText(decoded) : decoded;
}

if (!parentPort) throw new Error('Bill text extraction must run in a worker.');
const input: ParseRequest = workerData;
const result = await extract(input);
if (result === undefined) parentPort.postMessage('document_too_large');
else if (!result.trim()) parentPort.postMessage('document_empty');
else {
  let totalCharacters = 0;
  let start = result.length;
  let end = result.length;
  let index = 0;
  for (const char of result) {
    if (totalCharacters === input.offset) start = index;
    if (totalCharacters === input.offset + input.limit) end = index;
    totalCharacters++;
    index += char.length;
  }
  const words =
    (input.format === 'html' ? input.title?.toLowerCase().match(/\p{L}{4,}/gu) : null)?.filter(
      (word) => !common.has(word),
    ) ?? [];
  const page = result.toLowerCase();
  const unrelated = words.length > 0 && words.every((word) => !page.includes(word));
  parentPort.postMessage({
    text: result.slice(start, end),
    totalCharacters,
    ...(unrelated && { unrelated }),
  });
}
