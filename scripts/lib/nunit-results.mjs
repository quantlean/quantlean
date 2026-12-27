/** Reading NUnit3 result and explore XML without an XML library (the files are machine-written and regular). */

const decode = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const attr = (attrs, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(attrs); return m ? decode(m[1]) : null; };

/** the test cases of a result file: { fullname, result, label, message, duration } */
export function parseResults(xml) {
  const cases = [];
  // the start tag: attributes are quoted strings or characters other than '>' and '"'; a passed test is usually a
  // self-closing element, a failed one holds <failure>/<message> children up to </test-case>
  const re = /<test-case\b((?:[^>"]|"[^"]*")*?)(\/?)>/g;
  let m;
  while ((m = re.exec(xml))) {
    const attrs = m[1];
    let body = '';
    if (m[2] !== '/') {
      const end = xml.indexOf('</test-case>', re.lastIndex);
      body = end === -1 ? '' : xml.slice(re.lastIndex, end);
      if (end !== -1) re.lastIndex = end + '</test-case>'.length;
    }
    const message = /<message><!\[CDATA\[([\s\S]*?)\]\]><\/message>/.exec(body)?.[1] ?? '';
    cases.push({ fullname: attr(attrs, 'fullname'), result: attr(attrs, 'result'), label: attr(attrs, 'label'), message: message.trim(), duration: Number(attr(attrs, 'duration') ?? 0) });
  }
  return cases;
}

/** the fixtures of an explore file with the full names of their test cases: Map<fixtureFullName, string[]> */
export function parseExplore(xml) {
  const fixtures = new Map();
  const suiteRe = /<test-suite type="(TestFixture|ParameterizedFixture|GenericFixture)"([^>]*)>/g;
  let m;
  const starts = [];
  while ((m = suiteRe.exec(xml))) starts.push({ name: attr(m[2], 'fullname'), index: m.index });
  for (let i = 0; i < starts.length; i++) {
    const end = i + 1 < starts.length ? starts[i + 1].index : xml.length;
    const chunk = xml.slice(starts[i].index, end);
    const cases = [...chunk.matchAll(/<test-case\b([^>]*)\/?>/g)].map((c) => attr(c[1], 'fullname')).filter(Boolean);
    if (cases.length) fixtures.set(starts[i].name, [...(fixtures.get(starts[i].name) ?? []), ...cases]);
  }
  return fixtures;
}

/** 'Ns.Fixture.Method(args)' → 'Method' */
export function methodOf(fullname, fixture) {
  const rest = fullname.startsWith(fixture + '.') ? fullname.slice(fixture.length + 1) : fullname.slice(fullname.lastIndexOf('.', fullname.indexOf('(') === -1 ? undefined : fullname.indexOf('(')) + 1);
  return rest.replace(/\(.*$/s, '');
}
