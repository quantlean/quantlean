/**
 * Reads C# XML documentation files into a map docId → { summary, params: {name: text}, returns, remarks }.
 * A tiny regex-based parser is enough: the compiler writes well-formed `<member name="...">` blocks.
 */
import fs from 'node:fs';
import path from 'node:path';

export function loadXmlDocs(dirs) {
  const docs = new Map();
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.xml') || !file.startsWith('QuantConnect')) continue;
      parseXml(fs.readFileSync(path.join(dir, file), 'utf8'), docs);
    }
  }
  return docs;
}

function parseXml(xml, docs) {
  const memberRe = /<member name="([^"]+)">([\s\S]*?)<\/member>/g;
  let m;
  while ((m = memberRe.exec(xml))) {
    const [, id, body] = m;
    const entry = { summary: text(tag(body, 'summary')), returns: text(tag(body, 'returns')), remarks: text(tag(body, 'remarks')), params: {} };
    const paramRe = /<param name="([^"]+)"\s*(?:\/>|>([\s\S]*?)<\/param>)/g;
    let p;
    while ((p = paramRe.exec(body))) entry.params[p[1]] = text(p[2] ?? '');
    const typeParamRe = /<typeparam name="([^"]+)"\s*>([\s\S]*?)<\/typeparam>/g;
    while ((p = typeParamRe.exec(body))) entry.params[p[1]] = text(p[2] ?? '');
    docs.set(id, entry);
  }
}

function tag(body, name) {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(body);
  return m ? m[1] : '';
}

export function text(fragment) {
  if (!fragment) return '';
  return fragment
    .replace(/<see\s+cref="[A-Z]:([^"(]+)[^"]*"\s*\/>/g, (_, ref) => '`' + ref.split('.').pop() + '`')
    .replace(/<see\s+cref="[A-Z]:([^"(]+)[^"]*"\s*>([\s\S]*?)<\/see>/g, (_, ref, inner) => '`' + (inner.trim() || ref.split('.').pop()) + '`')
    .replace(/<see\s+href="([^"]+)"\s*\/>/g, '$1')
    .replace(/<see\s+href="([^"]+)"\s*>([\s\S]*?)<\/see>/g, '$2 ($1)')
    .replace(/<seealso[^>]*\/>/g, '')
    .replace(/<paramref\s+name="([^"]+)"\s*\/>/g, '`$1`')
    .replace(/<typeparamref\s+name="([^"]+)"\s*\/>/g, '`$1`')
    .replace(/<c>([\s\S]*?)<\/c>/g, '`$1`')
    .replace(/<code>([\s\S]*?)<\/code>/g, '`$1`')
    .replace(/<para>([\s\S]*?)<\/para>/g, '$1\n')
    .replace(/<br\s*\/?>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/\*\//g, '*\\/')
    .split('\n').map((l) => l.trim()).filter((l, i, a) => l || (i > 0 && a[i - 1])).join('\n').trim();
}
