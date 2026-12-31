import { marked } from 'marked';
import DOMPurify from 'dompurify';

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener');
  }
  if (node.hasAttribute('href') && /^javascript:/i.test(node.getAttribute('href') ?? '')) {
    node.removeAttribute('href');
  }
});

const MD_CSS = `
.md { line-height: 1.55; word-break: break-word; }
.md > :first-child { margin-top: 0; }
.md > :last-child { margin-bottom: 0; }
.md p { margin: 0 0 .5em; }
.md h1, .md h2, .md h3, .md h4, .md h5, .md h6 { font-weight: 600; margin: .9em 0 .35em; line-height: 1.3; }
/* Preflight makes strong/bolder (700); pin to 600 like headings and th. */
.md strong { font-weight: 600; }
.md h1 { font-size: 1.25em; } .md h2 { font-size: 1.15em; } .md h3 { font-size: 1.05em; }
.md h4, .md h5, .md h6 { font-size: 1em; }
/* Tailwind preflight zeroes list-style/padding, so restore markers here. */
.md ul { margin: 0 0 .5em; padding-left: 1.4em; list-style: disc; }
.md ol { margin: 0 0 .5em; padding-left: 1.4em; list-style: decimal; }
.md li { margin: .15em 0; }
.md li > ul { margin: .15em 0; list-style: circle; }
.md li > ol { margin: .15em 0; list-style: lower-alpha; }
.md blockquote { margin: 0 0 .5em; border-left: 2px solid var(--color-line); padding-left: .8em; color: var(--color-dim); }
.md a { color: var(--color-accent); text-decoration: underline; text-underline-offset: 2px; }
/* Inline code: plain mono, muted blue (links are accent). */
.md code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: .9em; color: var(--color-code);
}
.md pre {
  background: var(--color-bg); border: 1px solid var(--color-line); border-radius: 6px;
  padding: .6em .75em; margin: 0 0 .5em; overflow-x: auto;
}
.md pre code { background: none; border: 0; padding: 0; font-size: .85em; }
/* Tables stay real width:100% tables (display:block killed the layout) in a scrolling wrap. */
.md .table-wrap { margin: 0 0 .5em; overflow-x: auto; }
.md table { border-collapse: collapse; width: 100%; }
/* Cells: normal breaking — .md break-word shrinks short columns to ~2 chars. */
.md th, .md td { border: 1px solid var(--color-line); padding: .3em .6em; text-align: left; vertical-align: top; word-break: normal; overflow-wrap: normal; }
.md th { background: var(--color-panel); font-weight: 600; }
.md hr { border: 0; border-top: 1px solid var(--color-line); margin: .8em 0; }
.md img { max-width: 100%; }
.md del { color: var(--color-dim); }
`;

if (!document.getElementById('md-css')) {
  const el = document.createElement('style');
  el.id = 'md-css';
  el.textContent = MD_CSS;
  document.head.appendChild(el);
}

const md = (text: string) => marked.parse(text, { gfm: true, breaks: true, async: false });

const render = (text: string) =>
  DOMPurify.sanitize(md(text)).replace(
    /<table[\s\S]*?<\/table>/g,
    (t) => `<div class="table-wrap">${t}</div>`,
  );

export namespace Markdown {
  export interface Props {
    text: string;
    class?: string | null;
  }
}

export const Markdown = ({ text, class: className = null }: Markdown.Props) =>
  <div class={className ? `md ${className}` : 'md'} dangerouslySetInnerHTML={{ __html: render(text) }} />;
