// The overload matrix: which overloads of the LEAN API a JavaScript call cannot tell apart.
//
// A JS argument carries less type information than a C# one: every number is a double, a function fits every delegate,
// null fits every reference type, a string also makes a Symbol, an array fits every sequence type. For each method (and
// constructor) of api-manifest.json with several overloads of the same arity, the parameters are mapped to the kind a JS
// value would present, and overloads whose kind signatures coincide form a group the bridge must separate by its scoring
// rules (lean/Lean.Node/Bridge/Marshal.cs TryConvert, MemberResolver.TryBind) or report as ambiguous.
//
//   node scripts/overload-matrix.mjs            # writes tests/bridge/overload-matrix.json and prints a summary
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'api-manifest.json'), 'utf8'));

const NUMBERS = new Set(['System.Int32', 'System.Int64', 'System.Int16', 'System.Byte', 'System.SByte', 'System.UInt32', 'System.UInt64', 'System.UInt16', 'System.Decimal', 'System.Double', 'System.Single']);
const enums = new Set(manifest.types.filter((t) => t.kind === 'enum').map((t) => t.fullName));
const delegates = new Set(manifest.types.filter((t) => t.kind === 'delegate').map((t) => t.fullName));
const enumValues = new Map(manifest.types.filter((t) => t.kind === 'enum').map((t) => [t.fullName, t.values ?? {}]));
// enums of the base class library the manifest does not describe (it lists LEAN's types)
const SYSTEM_ENUMS = new Set(['System.DayOfWeek', 'System.StringComparison', 'System.IO.FileMode', 'System.IO.SearchOption']);

/** the kind a JS value presents for a parameter type, and the exact C# spelling for the report */
export function jsKind(type) {
  if (type.gp) return 'generic:' + type.gp; // a type parameter of a generic method: closed by inference from the arguments
  if (type.arr) return 'sequence';
  const n = type.n;
  if (n === 'System.Nullable`1' && type.a?.length === 1) return jsKind(type.a[0]) + '?';
  if (NUMBERS.has(n)) return 'number';
  if (enums.has(n) || SYSTEM_ENUMS.has(n)) return 'number(enum)';
  if (n === 'System.String' || n === 'System.Char') return 'string';
  if (n === 'QuantConnect.Symbol') return 'string|Symbol';
  if (n === 'System.Boolean') return 'boolean';
  if (n === 'System.DateTime' || n === 'System.DateTimeOffset') return 'date';
  if (n === 'System.TimeSpan') return 'timespan';
  if (n === 'System.Type') return 'type';
  if (n === 'System.Object') return 'any';
  if (delegates.has(n) || /^System\.(Action|Func|Predicate|Comparison|EventHandler)(`\d+)?$/.test(n)) return 'function';
  if (/^System\.Collections\.Generic\.(IEnumerable|IList|List|IReadOnlyList|IReadOnlyCollection|ICollection|HashSet|ISet)`1$/.test(n) || n === 'System.Collections.IEnumerable') return 'sequence';
  if (/^System\.Collections\.Generic\.(IDictionary|Dictionary|IReadOnlyDictionary)`2$/.test(n)) return 'object';
  return 'proxy:' + n; // a class or interface: a proxy of that type (or a JS object implementing an interface)
}

const spell = (type) => type.gp ? type.gp : type.arr ? spell(type.arr) + '[]' : type.n.replace(/`\d+$/, '') + (type.a ? `<${type.a.map(spell).join(', ')}>` : '');

export function buildMatrix() {
  const groups = [];
  for (const t of manifest.types) {
    if (t.kind === 'enum' || t.kind === 'delegate') continue;
    const members = [...(t.ctors ?? []).map((c) => ({ ...c, name: '#ctor' })), ...(t.methods ?? [])];
    const byName = new Map();
    for (const m of members) {
      if (m.static) continue; // static members are addressed through a different path and rarely overlap; the instance view is the risk
      const key = m.name;
      if (!byName.has(key)) byName.set(key, []);
      byName.get(key).push(m);
    }
    for (const [name, overloads] of byName) {
      if (overloads.length < 2) continue;
      // arities a JS call can present: every count from the required parameters to all of them
      const byArity = new Map();
      for (const m of overloads) {
        const params = m.params ?? [];
        const required = params.filter((p) => !p.optional && p.default === undefined && !p.params).length;
        for (let n = required; n <= params.length; n++) {
          const sig = params.slice(0, n).map((p) => jsKind(p.type)).join(', ');
          const key = `${n}:${sig}`;
          if (!byArity.has(key)) byArity.set(key, []);
          byArity.get(key).push({ signature: params.map((p) => `${spell(p.type)} ${p.name}`).join(', '), params, arity: n });
        }
      }
      for (const [key, same] of byArity) {
        const distinct = new Set(same.map((s) => s.signature));
        if (distinct.size < 2) continue;
        const [arity, kinds] = [Number(key.slice(0, key.indexOf(':'))), key.slice(key.indexOf(':') + 1)];
        // hints for the sample arguments of the matrix test: the enum at a position, the element types of a sequence
        const hints = {};
        for (let i = 0; i < arity; i++) {
          const types = same.map((s) => s.params[i].type);
          const enumType = types.find((x) => enums.has(x.n) || SYSTEM_ENUMS.has(x.n))?.n;
          if (enumType) hints[i] = { enum: enumType, value: Object.values(enumValues.get(enumType) ?? {})[0] ?? 0 };
          if (kinds.split(', ')[i] !== 'sequence') continue;
          const elements = types.map((x) => x.arr ? spell(x.arr) : x.a?.length === 1 ? spell(x.a[0]) : null).filter(Boolean);
          if (elements.length) hints[i] = { ...hints[i], elements: [...new Set(elements)] };
        }
        groups.push({ type: t.fullName, member: name, arity, jsSignature: kinds, hints, overloads: [...distinct].sort() });
      }
    }
  }
  return groups.sort((a, b) => a.type.localeCompare(b.type) || a.member.localeCompare(b.member) || a.arity - b.arity);
}

/** the first kind pair that makes the group collide: for the summary by cause */
export function causes(group) {
  const found = new Set();
  const kinds = group.jsSignature.split(', ').filter(Boolean);
  for (const kind of kinds) {
    if (kind.startsWith('number')) found.add('number');
    else if (kind === 'function') found.add('function');
    else if (kind === 'string|Symbol' || kind === 'string') found.add('string');
    else if (kind === 'sequence') found.add('sequence');
    else if (kind.endsWith('?')) found.add('nullable');
    else if (kind.startsWith('proxy:')) found.add('proxy');
    else found.add(kind);
  }
  return [...found].sort();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const groups = buildMatrix();
  const out = path.join(repoRoot, 'tests', 'bridge', 'overload-matrix.json');
  fs.writeFileSync(out, JSON.stringify({ lean: manifest.lean, groups }, null, 1) + '\n');
  const byCause = {};
  for (const g of groups) for (const c of causes(g)) byCause[c] = (byCause[c] ?? 0) + 1;
  const algorithm = groups.filter((g) => g.type === 'QuantConnect.Algorithm.QCAlgorithm');
  console.error(`${groups.length} colliding overload groups in ${new Set(groups.map((g) => g.type)).size} types; QCAlgorithm: ${algorithm.length}; by kind involved: ${JSON.stringify(byCause)}`);
  for (const g of algorithm.slice(0, 400)) console.error(`  ${g.member}(${g.jsSignature}) [${g.arity}]\n    ${g.overloads.join('\n    ')}`);
}
