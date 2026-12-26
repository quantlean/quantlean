#!/usr/bin/env python3
"""
py2ts: draft TypeScript port of a LEAN Python algorithm (Algorithm.Python/X.py → tests/parity/X/main.ts).

    python3 scripts/py2ts.py Name [Name...] [--force] [--stdout]

The output is a starting point, not a faithful compiler: it maps the PEP8 LEAN API to the camelCase bridge names using
api-manifest.json, keyword arguments to positional ones (by overload parameter names), Python built-ins to the helpers of
tests/parity/_prelude/py.ts, datetime/timedelta to Date/TimeSpan, and marks everything it cannot translate with
`TODO(py2ts)`. Modules imported from other Algorithm.Python files are ported too: regression algorithms into their own
tests/parity/<Name>/main.ts, shared bases into tests/parity/_lib/<Name>.ts.
"""
import ast
import json
import os
import re
import sys
import tokenize
from collections import Counter, defaultdict

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# a port whose header carries this text was edited by hand: py2ts never overwrites it (not even with --force)
MANUAL_MARK = 'py2ts: manual'
PY_DIR = os.path.join(REPO, 'lean', 'upstream', 'Algorithm.Python')
PARITY = os.path.join(REPO, 'tests', 'parity')
MANIFEST = json.load(open(os.path.join(REPO, 'api-manifest.json')))
CATALOG = {e['name'] for e in json.load(open(os.path.join(REPO, 'tests', 'regression', 'catalog.json')))}
_NATIVE = os.path.join(REPO, 'tests', 'regression', 'native-reference.json')
if os.path.exists(_NATIVE):  # algorithms whose reference comes from a native LEAN run are regression cases too
    CATALOG |= set(json.load(open(_NATIVE)).get('algorithms', {}))

# ------------------------------------------------------------------------------------------------ manifest lookups
BY_FULL = {t['fullName']: t for t in MANIFEST['types']}
GLOBAL_FULL = {g['name']: g['fullName'] for g in MANIFEST['globals']}
GLOBAL_NAMES = set(GLOBAL_FULL)


def camel(name):
    if not name:
        return name
    if re.fullmatch(r'[A-Z0-9]+', name):
        return name.lower()
    m = re.match(r'^([A-Z]+)([A-Z][a-z0-9])', name)
    if m:
        return m.group(1).lower() + name[len(m.group(1)):]
    return name[0].lower() + name[1:]


def norm(name):
    return name.lower().replace('_', '')


def type_info(name):
    full = GLOBAL_FULL.get(name)
    return BY_FULL.get(full) if full else None


def ancestors(t):
    out = []
    while t:
        out.append(t)
        base = t.get('base', {}).get('n')
        t = BY_FULL.get(base) if base else None
    return out


# camel member names by normalized key, with frequency across the API (for `x.some_member` with unknown x)
MEMBER_BY_NORM = defaultdict(Counter)
for _t in MANIFEST['types']:
    for _m in _t.get('methods', []):
        MEMBER_BY_NORM[norm(_m['name'])][camel(_m['name'])] += 1
    for _p in _t.get('props', []):
        if _p.get('indexParams'):
            continue
        MEMBER_BY_NORM[norm(_p['name'])][camel(_p['name'])] += 1
    for _f in _t.get('fields', []):
        MEMBER_BY_NORM[norm(_f['name'])][camel(_f['name'])] += 1
    for _e in _t.get('events', []):
        MEMBER_BY_NORM[norm(_e['name'])][camel(_e['name'])] += 1


def members_of(t):
    """all members of a type and its ancestors: norm → (kind, js name, raw)"""
    out = {}
    for a in reversed(ancestors(t)):
        for v in a.get('values', {}) or {}:
            out[norm(v)] = ('enum', v, v)
        for f in a.get('fields', []):
            js = f['name'] if f.get('static') and f.get('readonly') else camel(f['name'])
            out[norm(f['name'])] = ('field', js, f)
        for p in a.get('props', []):
            if p.get('indexParams'):
                continue
            js = p['name'] if p.get('static') and p.get('get') and not p.get('set') else camel(p['name'])
            out[norm(p['name'])] = ('prop', js, p)
        for m in a.get('methods', []):
            out.setdefault(norm(m['name']), ('method', camel(m['name']), m))
        for e in a.get('events', []):
            out[norm(e['name'])] = ('event', camel(e['name']), e)
    return out


MEMBERS_CACHE = {}


def resolve_member(type_name, py_name):
    t = type_info(type_name)
    if not t:
        return None
    if type_name not in MEMBERS_CACHE:
        MEMBERS_CACHE[type_name] = members_of(t)
    return MEMBERS_CACHE[type_name].get(norm(py_name))


EVENT_NAMES = {norm(e['name']) for t in MANIFEST['types'] for e in t.get('events', [])}


def _extension_methods():
    """norm(name) → (owner type name, js name) for extension methods (static classes *Extensions) whose name is never an instance member:
    Python calls them as instance methods (`order_event.status.is_fill()`), TS calls `OrderExtensions.isFill(status)`"""
    owners = {}
    instance = set()
    for t in MANIFEST['types']:
        for m in t.get('methods', []):
            if m.get('static') and t['name'].endswith('Extensions') and m.get('params') and not m['params'][0]['type'].get('gp'):
                owners.setdefault(norm(m['name']), set()).add((t['name'], camel(m['name'])))
            elif not m.get('static'):
                instance.add(norm(m['name']))
        for pr in t.get('props', []):
            instance.add(norm(pr['name']))
    unique = {k: next(iter(v)) for k, v in owners.items() if len({o for o, _ in v}) == 1}
    return {k: v for k, v in unique.items() if k not in instance}, {k: v for k, v in unique.items() if k in instance and k in enum_first}


def _enum_extension_names():
    """extension methods whose first parameter is an enum (OrderStatus.IsFill()): norm(name) → snake_case enum type name"""
    enums = {t['fullName']: t['name'] for t in MANIFEST['types'] if t.get('kind') == 'enum'}
    out = {}
    for t in MANIFEST['types']:
        for m in t.get('methods', []):
            if m.get('static') and t['name'].endswith('Extensions') and m.get('params') and m['params'][0]['type'].get('n') in enums:
                out[norm(m['name'])] = re.sub(r'(?<!^)(?=[A-Z])', '_', enums[m['params'][0]['type']['n']]).lower()
    return out


enum_first = _enum_extension_names()
EXTENSION_METHODS, ENUM_EXTENSION_METHODS = _extension_methods()
NESTED = {}  # (declaring fullName, nested name) → nested type
for _t in MANIFEST['types']:
    if _t.get('declaringType'):
        NESTED[(_t['declaringType'], _t['name'])] = _t


def static_owner(node):
    """the manifest type an expression denotes when it is a type reference: Name of a global, or Type.Nested(.Nested)"""
    if isinstance(node, ast.Name):
        name = TYPE_RENAMES.get(node.id, node.id)
        return type_info(name)
    if isinstance(node, ast.Attribute):
        parent = static_owner(node.value)
        if parent:
            return NESTED.get((parent['fullName'], node.attr))
    return None


def resolve_member_of(t, py_name):
    key = t['fullName']
    if key not in MEMBERS_CACHE:
        MEMBERS_CACHE[key] = members_of(t)
    return MEMBERS_CACHE[key].get(norm(py_name))


FULL_TO_GLOBAL = {g['fullName']: g['name'] for g in MANIFEST['globals']}
INSTANCE_MEMBER_NAMES = {norm(m['name']) for t in MANIFEST['types'] for key in ('methods', 'props', 'fields') for m in t.get(key, []) if not m.get('static')}
# generic type definitions are not globals: short name → full name (QuantConnect.Util.CircularQueue`1), unambiguous names only
GENERIC_DEFINITIONS = {}
for _t in MANIFEST['types']:
    if _t.get('typeParams') and not _t.get('declaringType'):
        GENERIC_DEFINITIONS[_t['name']] = None if _t['name'] in GENERIC_DEFINITIONS else _t['fullName']
GENERIC_DEFINITIONS = {k: v for k, v in GENERIC_DEFINITIONS.items() if v}
TS_PRIMITIVES = {'System.Void': 'void', 'System.Boolean': 'boolean', 'System.String': 'string', 'System.Object': 'any', 'System.DateTime': 'Date',
                 'System.Char': 'string'}
TS_NUMBERS = {'System.Double', 'System.Decimal', 'System.Single', 'System.Int32', 'System.Int64', 'System.Int16', 'System.Byte', 'System.UInt32',
              'System.UInt64', 'System.UInt16', 'System.SByte'}


TYPES_BY_FULL = {t['fullName']: t for t in MANIFEST['types']}


def type_info_by_full(full_name):
    return TYPES_BY_FULL.get(full_name)


def ts_type_of(ref):
    """TS spelling of a manifest type reference, for the few annotations the translator writes itself"""
    if not ref or ref.get('gp'):
        return 'any'
    if ref.get('arr'):
        return f'{ts_type_of(ref["arr"])}[]'
    n = ref.get('n')
    if n in TS_PRIMITIVES:
        return TS_PRIMITIVES[n]
    if n in TS_NUMBERS:
        return 'number'
    if n == 'System.Nullable`1':
        return f'{ts_type_of(ref["a"][0])} | null'
    name = FULL_TO_GLOBAL.get(n)
    return name if name and not ref.get('a') else 'any'


def member_name(py_name, owner_type=None):
    """Python snake_case member → camelCase bridge name"""
    if owner_type:
        r = resolve_member(owner_type, py_name)
        if r:
            return r[1]
    counts = MEMBER_BY_NORM.get(norm(py_name))
    if counts:
        return counts.most_common(1)[0][0]
    return snake_to_camel(py_name)


def snake_to_camel(name):
    if name.startswith('__') and name.endswith('__'):
        return name
    if '_' not in name.strip('_'):
        return name
    lead = len(name) - len(name.lstrip('_'))
    parts = name.strip('_').split('_')
    out = parts[0] + ''.join(p[:1].upper() + p[1:] for p in parts[1:])
    return '_' * lead + out


def overloads(type_name, py_member, ctor=False):
    """all method/ctor overloads (param lists) of a member across the type's ancestry"""
    t = type_info(type_name)
    if not t:
        return []
    out = []
    for a in ancestors(t):
        if ctor:
            out.extend(a.get('ctors', []))
            break
        for m in a.get('methods', []):
            if norm(m['name']) == norm(py_member):
                out.append(m)
    return out


TYPE_RENAMES = {
    'ETFConstituentData': 'ETFConstituentUniverse',  # the Python stubs still name the obsolete type
    'Symbol': 'QCSymbol', 'PythonData': 'JsData', 'PythonIndicator': 'JsIndicator', 'PythonSlice': 'Slice',
    'PythonConsolidator': 'JsConsolidator', 'Decimal': 'Number', 'bool': 'Boolean', 'str': 'String', 'float': 'Number', 'int': 'Number',
}
PY_EXCEPTIONS = {'Exception', 'AssertionError', 'ValueError', 'TypeError', 'KeyError', 'RuntimeError', 'NotImplementedError',
                 'IndexError', 'AttributeError', 'ZeroDivisionError', 'StopIteration', 'ArgumentException'}
DATE_ATTRS = {'year', 'month', 'day', 'hour', 'minute', 'second'}
# keyword arguments of the pandas flavoured history() overloads: no meaning for the managed enumerables
PANDAS_KWARGS = {'flatten'}

OVERRIDE_TYPES = {
    'on_data': ['data: Slice'], 'on_order_event': ['orderEvent: OrderEvent'], 'on_securities_changed': ['changes: SecurityChanges'],
    'on_end_of_day': ['symbol: QCSymbol'], 'on_margin_call': ['requests: ManagedList<SubmitOrderRequest>'],
    'on_assignment_order_event': ['assignmentEvent: OrderEvent'], 'on_brokerage_message': ['messageEvent: BrokerageMessageEvent'],
    'on_delistings': ['delistings: Delistings'], 'on_splits': ['splits: Splits'], 'on_dividends': ['dividends: Dividends'],
    'on_symbol_changed_events': ['symbolsChanged: SymbolChangedEvents'], 'on_framework_data': ['slice: Slice'],
    'on_framework_securities_changed': ['changes: SecurityChanges'],
}
TS_RESERVED = {'default', 'delete', 'new', 'function', 'var', 'let', 'const', 'class', 'enum', 'export', 'import', 'in', 'of',
               'typeof', 'instanceof', 'void', 'with', 'yield', 'switch', 'case', 'this', 'null', 'true', 'false', 'arguments',
               'debugger', 'do', 'extends', 'finally', 'super', 'throw', 'try', 'catch', 'interface', 'package', 'private',
               'protected', 'public', 'static', 'implements'}


def ident(name):
    if name == 'self':
        return 'this'
    out = snake_to_camel(name) if not name.isupper() else name
    if out in TS_RESERVED:
        out += '_'
    return out


def js_string(s):
    return json.dumps(s, ensure_ascii=False)


class Todo(Exception):
    pass


# ------------------------------------------------------------------------------------------------ translator
class Module:
    def __init__(self, name, source):
        self.name = name  # module name (shadowed method renamed: name_expr)
        self.source = source
        self.tree = ast.parse(source)
        self.comments = self._comments(source)
        self.todos = []
        self.notes = []
        self.imports = []  # ts import lines
        self.deps = []  # other Algorithm.Python modules
        self.uses_py = False
        self.module_classes = {n.name for n in self.tree.body if isinstance(n, ast.ClassDef)}
        self.imported_classes = set()  # classes imported from other Algorithm.Python modules (`from CustomDataRegressionAlgorithm import Bitcoin`)
        self.py_signatures = {}  # method/function name → [param names without self] (this module and imported Algorithm.Python modules)
        self.math_names = set()  # `from math import copysign, floor`: bare calls map to Math.* / py.*
        self.json_alias = None  # `import Newtonsoft.Json as json`: json.JsonConvert.serialize_object(x) → JSON.stringify(x)
        self.class_methods = {}  # python class name → names of its plain methods (no properties)
        self.class_static_methods = {n.name: {f.name for f in n.body if isinstance(f, ast.FunctionDef)
                                              and any(isinstance(d, ast.Name) and d.id == 'staticmethod' for d in f.decorator_list)}
                                     for n in self.tree.body if isinstance(n, ast.ClassDef)}
        self.class_static_attrs = {}  # python class name → class level attributes never assigned through self (emitted static)
        self.class_bases_all = {}
        # `global x` in a function that assigns x: the module-level binding is a `let`, not a `const`
        self.module_globals = {name for n in ast.walk(self.tree) if isinstance(n, ast.Global) for name in n.names}
        # `self.X = …` anywhere in the module's classes: an attribute read through another receiver keeps the TS field name (symbol_data.EMA)
        self.class_fields_all = {n.attr for n in ast.walk(self.tree) if isinstance(n, ast.Attribute) and isinstance(n.ctx, ast.Store)
                                 and isinstance(n.value, ast.Name) and n.value.id == 'self'}
        self._collect_signatures(self.tree)
        for node in self.tree.body:
            if isinstance(node, ast.ImportFrom) and node.module and os.path.exists(os.path.join(PY_DIR, node.module + '.py')):
                try:
                    imported = ast.parse(open(os.path.join(PY_DIR, node.module + '.py')).read())
                    self._collect_signatures(imported)
                    defined = {n.name for n in imported.body if isinstance(n, ast.ClassDef)}
                    self.imported_classes.update(a.name for a in node.names if a.name in defined)
                except Exception:
                    pass
        self.class_bases = {}
        self.needs_regression_exception = False

    def _collect_signatures(self, tree):
        referenced = defaultdict(set)  # class name → attributes read/written as ClassName.attr anywhere in the module
        for n in ast.walk(tree):
            if isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and n.value.id[:1].isupper():
                referenced[n.value.id].add(n.attr)
        for n in ast.walk(tree):
            if isinstance(n, ast.FunctionDef):
                names = [a.arg for a in n.args.args if a.arg not in ('self', 'cls')] + [a.arg for a in n.args.kwonlyargs]
                self.py_signatures.setdefault(n.name, [{'name': p} for p in names])
            if isinstance(n, ast.ClassDef):
                class_level = set()
                self_assigned = set()
                for item in n.body:
                    if isinstance(item, ast.Assign):
                        class_level.update(t.id for t in item.targets if isinstance(t, ast.Name))
                    elif isinstance(item, ast.AnnAssign) and isinstance(item.target, ast.Name):
                        class_level.add(item.target.id)
                for sub in ast.walk(n):
                    if isinstance(sub, (ast.Assign, ast.AugAssign, ast.AnnAssign)):
                        for tgt in (sub.targets if isinstance(sub, ast.Assign) else [sub.target]):
                            for leaf in self.leaf_targets(tgt):
                                if isinstance(leaf, ast.Attribute) and isinstance(leaf.value, ast.Name) and leaf.value.id == 'self':
                                    self_assigned.add(leaf.attr)
                # a class level attribute stays an instance field (subclasses override it by redeclaring) unless the module
                # reaches it through the class name (ExampleCustomData.custom_data_key = ...): then it must be static
                self.class_static_attrs[n.name] = (class_level - self_assigned) & referenced[n.name]
                self.class_methods[n.name] = {f.name for f in n.body if isinstance(f, ast.FunctionDef) and not f.name.startswith('__')
                                              and not any(isinstance(d, ast.Name) and d.id == 'property' for d in f.decorator_list)}
                self.class_bases_all[n.name] = n.bases[0].id if n.bases and isinstance(n.bases[0], ast.Name) else None

    @staticmethod
    def _comments(source):
        out = {}
        try:
            for tok in tokenize.generate_tokens(iter(source.splitlines(True)).__next__):
                if tok.type == tokenize.COMMENT:
                    out.setdefault(tok.start[0], tok.string)
        except Exception:
            pass
        return out

    def todo(self, what, node=None):
        line = getattr(node, 'lineno', '?')
        self.todos.append(f'line {line}: {what}')
        return f'/* TODO(py2ts): {what} */'

    def note(self, what, node=None):
        """a lossless-by-design drop (pandas only arguments): reported to stderr, not marked TODO in the file"""
        line = getattr(node, 'lineno', '?')
        self.notes.append(f'line {line}: {what}')

    # ---------------------------------------------------------------------------------------- module
    def translate(self):
        body = []
        for node in self.tree.body:
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                self.import_(node)
            elif isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant) and isinstance(node.value.value, str):
                body.append(self.doc_comment(node.value.value, ''))
            elif isinstance(node, ast.ClassDef):
                body.append(self.class_(node))
            elif isinstance(node, ast.FunctionDef):
                body.append(self.function_(node, Scope(None), top=True))
            else:
                body.append(self.statement(node, Scope(None), ''))
        header = [f'// Port of Algorithm.Python/{self.name}.py (draft by scripts/py2ts.py, then hand edited).']
        if self.name in CATALOG:
            header[0] = header[0][:-1] + f' Expected statistics: Algorithm.CSharp/{self.name}.cs.'
        lines = header
        if self.uses_py:
            rel = '../_prelude/py' if self.name in CATALOG else '../_prelude/py'
            lines.append(f"import * as py from '{rel}';")
        lines.extend(self.imports)
        if self.todos:
            lines.append('// TODO(py2ts) items: ' + str(len(self.todos)))
        lines.append('')
        lines.append('\n\n'.join(b for b in body if b.strip()))
        return '\n'.join(lines).rstrip() + '\n'

    def import_(self, node):
        if isinstance(node, ast.ImportFrom):
            mod = node.module or ''
            if mod == 'AlgorithmImports' or mod.startswith('QuantConnect') or mod.split('.')[0] in ('Alphas', 'Portfolio', 'Risk', 'Selection', 'Execution'):
                return  # framework models and the API are globals
            if mod in ('datetime', 'collections', 'typing', 'math', 'cmath', 'time', 'itertools', 'json', 'random', 'os'):
                if mod == 'math':
                    self.math_names.update(a.asname or a.name for a in node.names)
                return  # covered by the prelude / JS built-ins (or TODO at use site)
            if node.names and all(a.name in GLOBAL_NAMES or TYPE_RENAMES.get(a.name) in GLOBAL_NAMES for a in node.names):
                return  # `from Orders.Slippage.VolumeShareSlippageModel import VolumeShareSlippageModel`: managed types are globals
            if os.path.exists(os.path.join(PY_DIR, mod + '.py')):
                self.deps.append(mod)
                names = [a.name for a in node.names]
                if names == ['*']:
                    dep_tree = ast.parse(open(os.path.join(PY_DIR, mod + '.py')).read())
                    names = [n.name for n in dep_tree.body if isinstance(n, (ast.ClassDef, ast.FunctionDef))]
                target = f'../{mod}/main' if mod in CATALOG else f'../_lib/{mod}'
                self.imports.append(f"import {{ {', '.join(ident(n) if not n[:1].isupper() else n for n in names)} }} from '{target}';")
                return
            self.imports.append(self.todo(f'import from {mod}: {", ".join(a.name for a in node.names)}', node))
        else:
            for a in node.names:
                if a.name in ('numpy', 'pandas', 'torch', 'tensorflow', 'talib', 'scipy', 'sklearn', 'statsmodels'):
                    self.imports.append(self.todo(f'import {a.name}: not available in TypeScript, rewrite the dependent code', node))
                elif a.name in ('itertools', 'math', 'json', 'random', 'time', 'os', 'datetime', 'collections'):
                    pass
                elif a.name == 'Newtonsoft.Json':
                    self.json_alias = a.asname or 'Json'  # JsonConvert.SerializeObject → JSON.stringify (managed proxies serialize through Newtonsoft via toJSON)
                else:
                    self.imports.append(self.todo(f'import {a.name}', node))

    # ---------------------------------------------------------------------------------------- comments
    def doc_comment(self, text, indent):
        text = text.strip()
        if not text:
            return ''
        lines = [l.rstrip() for l in text.splitlines()]
        if len(lines) == 1:
            return f'{indent}/** {lines[0]} */'
        return f'{indent}/**\n' + '\n'.join(f'{indent} * {l}'.rstrip() for l in lines) + f'\n{indent} */'

    def leading_comments(self, node, prev_end, indent):
        out = []
        for ln in range(prev_end + 1, node.lineno):
            c = self.comments.get(ln)
            if c:
                out.append(f'{indent}// {c.lstrip("#").strip()}')
        return out

    def trailing_comment(self, node):
        c = self.comments.get(getattr(node, 'end_lineno', node.lineno))
        if c and self.source.splitlines()[node.lineno - 1].strip().startswith('#') is False:
            # only comments that share the statement's last line
            line = self.source.splitlines()[node.end_lineno - 1]
            if '#' in line and not line.strip().startswith('#'):
                return ' // ' + c.lstrip('#').strip()
        return ''

    # ---------------------------------------------------------------------------------------- classes
    def class_(self, node):
        bases = [self.expr(b, Scope(None)) for b in node.bases]
        base = bases[0] if bases else None
        if len(bases) > 1:
            base = bases[0]
        py_base = node.bases[0].id if node.bases and isinstance(node.bases[0], ast.Name) else None
        self.class_bases[node.name] = py_base
        api_members = set()
        owner_type = None
        if py_base in GLOBAL_NAMES or TYPE_RENAMES.get(py_base) in GLOBAL_NAMES:
            owner_type = TYPE_RENAMES.get(py_base, py_base)
            t = type_info(owner_type)
            if t:
                api_members = set(members_of(t).keys())
        cls = ClassCtx(node.name, py_base, owner_type, api_members, self)
        # collect self.x assignments across methods and class level assignments
        class_fields = []
        methods = []
        self_assigned = set()
        for sub in ast.walk(node):
            if isinstance(sub, (ast.Assign, ast.AugAssign, ast.AnnAssign)):
                targets = sub.targets if isinstance(sub, ast.Assign) else [sub.target]
                for tgt in targets:
                    for leaf in self.leaf_targets(tgt):
                        if isinstance(leaf, ast.Attribute) and isinstance(leaf.value, ast.Name) and leaf.value.id == 'self':
                            self_assigned.add(leaf.attr)
        for item in node.body:
            if isinstance(item, ast.Assign):
                for tgt in item.targets:
                    if isinstance(tgt, ast.Name):
                        class_fields.append((tgt.id, item.value))
                        cls.declared.add(tgt.id)
            elif isinstance(item, ast.AnnAssign) and isinstance(item.target, ast.Name):
                class_fields.append((item.target.id, item.value))
                cls.declared.add(item.target.id)
            elif isinstance(item, ast.FunctionDef):
                methods.append(item)
                for sub in ast.walk(item):
                    if isinstance(sub, (ast.Assign, ast.AugAssign, ast.AnnAssign)):
                        targets = sub.targets if isinstance(sub, ast.Assign) else [sub.target]
                        for tgt in targets:
                            for leaf in self.leaf_targets(tgt):
                                if isinstance(leaf, ast.Attribute) and isinstance(leaf.value, ast.Name) and leaf.value.id == 'self':
                                    cls.fields.add(leaf.attr)
        indent = '  '
        lines = []
        docstring = ast.get_docstring(node)
        if docstring:
            lines.append(self.doc_comment(docstring, ''))
        ext = f' extends {base}' if base else ''
        lines.append(f'export class {node.name}{ext} {{')
        if base in ('JsData', 'PythonData'):
            lines.append(f'{indent}[key: string]: any; // custom data: Reader sets the columns as dynamic properties (obj_data["open"] = …)')
        for name, value in class_fields:
            if name in self.class_static_attrs.get(node.name, ()) and norm(name) not in api_members:
                cls.static_attrs.add(name)
                lines.append(f'{indent}static {ident(name)}: any = {self.expr(value, Scope(cls))};')
            else:
                lines.append(f'{indent}{ident(name)}: any = {self.expr(value, Scope(cls))};')
        for f in sorted(cls.fields):
            if (norm(f) in api_members and not f.startswith('_')) or f in cls.declared:
                continue
            if cls.py_base and cls.py_base in self.module_classes:
                continue  # fields of a base defined in this module are declared there (both get the same set below)
            lines.append(f'{indent}declare {ident(f)}: any;')
        if class_fields or cls.fields:
            lines.append('')
        prev_end = node.lineno
        for i, m in enumerate(methods):
            lines.extend(self.leading_comments(m, prev_end, indent))
            lines.append(self.method_(m, cls, indent))
            if i < len(methods) - 1:
                lines.append('')
            prev_end = m.end_lineno
        lines.append('}')
        return '\n'.join(lines)

    def leaf_targets(self, tgt):
        if isinstance(tgt, (ast.Tuple, ast.List)):
            for e in tgt.elts:
                yield from self.leaf_targets(e)
        elif isinstance(tgt, ast.Starred):
            yield from self.leaf_targets(tgt.value)
        else:
            yield tgt

    def method_(self, node, cls, indent):
        scope = Scope(cls)
        scope.single = single_assigned(node)
        scope.api_override = bool(cls.owner_type and norm(node.name) in cls.api_members)
        decorators = [self.expr(d, scope) for d in node.decorator_list]
        is_static = 'staticmethod' in decorators
        is_prop = 'property' in decorators
        params = node.args.args[1:] if not is_static and node.args.args and node.args.args[0].arg in ('self', 'cls') else node.args.args
        for a in params:
            scope.declare(a.arg, param=True)
        name = node.name
        if name == '__init__':
            ts_name = 'constructor'
        elif name.startswith('__') and name.endswith('__'):
            ts_name = {'__str__': 'toString', '__repr__': 'toString'}.get(name, name)
        else:
            ts_name = member_name(name, cls.owner_type) if cls.owner_type and norm(name) in cls.api_members else ident(name)
        override_types = OVERRIDE_TYPES.get(name)
        if override_types is not None and len(override_types) != len(params):
            override_types = None
        if override_types is None and cls.owner_type and norm(name) in cls.api_members and not is_static and not is_prop:
            # ExecutionModel.OnOrderEvent(algorithm, orderEvent): parameter types from the base overload with the same arity
            same = [m for m in overloads(cls.owner_type, name) if len(m.get('params', [])) == len(params)]
            if len(same) == 1:
                override_types = [f'{ident(a.arg)}: {ts_type_of(p["type"])}' for a, p in zip(params, same[0]['params'])]
        sig = self.params(node.args, params, scope, override_types)
        if cls.owner_type and norm(name) in cls.api_members and not is_static and not is_prop:
            # an override must accept every overload of the base: pad with optional parameters
            longest = max((len(m.get('params', [])) for m in overloads(cls.owner_type, name)), default=0)
            extra = longest - len(params)
            if extra > 0:
                sig = sig + (', ' if sig else '') + ', '.join(f'_arg{i}?: any' for i in range(extra))
        body_lines = self.block(node.body, scope, indent + '  ', skip_docstring=True)
        if ts_name == 'constructor' and cls.py_base:
            if not any('super(' in l for l in body_lines):
                body_lines.insert(0, f'{indent}  super();')
            else:
                # Python may call super().__init__() after touching self; TypeScript needs super() before any `this`
                k = next(i for i, l in enumerate(body_lines) if 'super(' in l)
                if k > 0 and 'this' not in body_lines[k] and any('this' in l for l in body_lines[:k]):
                    body_lines.insert(0, body_lines.pop(k))
        if ts_name != 'constructor' and not is_prop:
            returns_value = any(isinstance(n, ast.Return) and n.value is not None for n in ast.walk(node))
            last = node.body[-1] if node.body else None
            if returns_value and not isinstance(last, (ast.Return, ast.Raise)):
                body_lines.append(f'{indent}  return null as any; // Python falls through to None')  # keeps the inferred return type free of `undefined`
        decls = scope.declarations(indent + '  ')
        doc = ast.get_docstring(node)
        head = ''
        if doc:
            head = self.doc_comment(doc, indent) + '\n'
        prefix = 'static ' if is_static else 'get ' if is_prop else ''
        ret = ''
        if ts_name == 'toString':
            ret = ': string'
        elif cls.owner_type and norm(name) in cls.api_members and not is_static and not is_prop:
            # an override of a method with `out` parameters returns the tuple [result, out1, ...]: annotate it, TS would infer an array
            for m in overloads(cls.owner_type, name):
                outs = [p for p in m.get('params', []) if p.get('out')]
                if outs and len(m.get('params', [])) == len(params):
                    returns = ts_type_of(m.get('returns'))
                    ret = ': [' + ', '.join(([] if returns == 'void' else [returns]) + [ts_type_of(p['type']) + ' | null' for p in outs]) + ']'
                    break
        elif name.startswith('on_') and ts_name != 'constructor' and not is_prop and not any(isinstance(n, ast.Return) and n.value is not None for n in ast.walk(node)):
            ret = ': void'
        body = '\n'.join(decls + body_lines)
        return f'{head}{indent}{prefix}{ts_name}({sig}){ret} {{\n{body}\n{indent}}}' if body.strip() else f'{head}{indent}{prefix}{ts_name}({sig}){ret} {{}}'

    def params(self, args, params, scope, override_types=None):
        out = []
        defaults = args.defaults
        n_no_default = len(params) - len(defaults)
        for i, a in enumerate(params):
            ann = self.annotation(a.annotation) if a.annotation else None
            if override_types and i < len(override_types) and not ann:
                out.append(override_types[i].replace(override_types[i].split(':')[0], ident(a.arg)))
                scope.param_types[a.arg] = override_types[i].split(':', 1)[1].strip()
                continue
            if ann:
                scope.param_types[a.arg] = ann
            d = defaults[i - n_no_default] if i >= n_no_default else None
            if d is not None:
                out.append(f'{ident(a.arg)}: {ann or "any"} = {self.expr(d, scope)}')
            else:
                out.append(f'{ident(a.arg)}: {ann or "any"}')
        if args.vararg:
            scope.declare(args.vararg.arg, param=True)
            out.append(f'...{ident(args.vararg.arg)}: any[]')
        for kw in args.kwonlyargs:
            scope.declare(kw.arg, param=True)
            out.append(f'{ident(kw.arg)}: any = undefined')
        return ', '.join(out)

    def annotation(self, node):
        if isinstance(node, ast.Name):
            n = node.id
            return {'str': 'string', 'int': 'number', 'float': 'number', 'bool': 'boolean', 'datetime': 'Date', 'date': 'Date', 'timedelta': 'TimeSpan', 'list': 'any[]', 'dict': 'Map<any, any>',
                    'Callable': '(...args: any[]) => any', 'object': 'any', 'Any': 'any'}.get(n, TYPE_RENAMES.get(n, n))
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            return TYPE_RENAMES.get(node.value, node.value)
        if isinstance(node, ast.Subscript):
            base = self.annotation(node.value)
            if base in ('List', 'list'):
                return f'Iterable<{self.annotation(node.slice)}>'
            return 'any'
        return 'any'

    def function_(self, node, scope, top=False, indent=''):
        inner = Scope(scope.cls, parent=scope)
        inner.single = single_assigned(node)
        for a in node.args.args:
            inner.declare(a.arg, param=True)
        sig = self.params(node.args, node.args.args, inner)
        body = self.block(node.body, inner, indent + '  ', skip_docstring=True)
        decls = inner.declarations(indent + '  ')
        doc = ast.get_docstring(node)
        head = (self.doc_comment(doc, indent) + '\n') if doc else ''
        kw = 'export function' if top else 'const'
        if top:
            return f'{head}{indent}export function {ident(node.name)}({sig}) {{\n' + '\n'.join(decls + body) + f'\n{indent}}}'
        scope.declare(node.name, const=True)
        return f'{head}{indent}const {ident(node.name)} = ({sig}) => {{\n' + '\n'.join(decls + body) + f'\n{indent}}};'

    # ---------------------------------------------------------------------------------------- statements
    def block(self, stmts, scope, indent, skip_docstring=False):
        lines = []
        prev_end = stmts[0].lineno - 1 if stmts else 0
        for i, s in enumerate(stmts):
            if skip_docstring and i == 0 and isinstance(s, ast.Expr) and isinstance(s.value, ast.Constant) and isinstance(s.value.value, str):
                prev_end = s.end_lineno
                continue
            lines.extend(self.leading_comments(s, prev_end, indent))
            text = self.statement(s, scope, indent)
            if text:
                lines.append(text)
            prev_end = s.end_lineno
        return lines

    def statement(self, node, scope, indent):
        try:
            return self._statement(node, scope, indent)
        except Todo as e:
            return f'{indent}{self.todo(str(e), node)}'

    def _statement(self, node, scope, indent):
        tc = self.trailing_comment(node)
        if isinstance(node, ast.Expr):
            if isinstance(node.value, ast.Constant) and isinstance(node.value.value, str):
                return self.doc_comment(node.value.value, indent)
            return f'{indent}{self.expr(node.value, scope)};{tc}'
        if isinstance(node, ast.Assign):
            value = self.expr(node.value, scope)
            if isinstance(node.value, ast.Call) and isinstance(node.value.func, ast.Name) and node.value.func.id in self.module_classes:
                for t in node.targets:
                    if isinstance(t, ast.Name):
                        scope.var_class[t.id] = node.value.func.id
            elif self.is_array_expr(node.value):
                for t in node.targets:
                    if isinstance(t, ast.Name):
                        scope.var_class[t.id] = '$array'
                    elif isinstance(t, ast.Attribute) and isinstance(t.value, ast.Name) and t.value.id == 'self' and scope.cls:
                        scope.cls.array_fields.add(t.attr)
            elif self.returns_enumerable(node.value, scope):
                for t in node.targets:
                    if isinstance(t, ast.Name):
                        scope.var_class[t.id] = '$managed:$list'
                    elif isinstance(t, ast.Attribute) and isinstance(t.value, ast.Name) and t.value.id == 'self' and scope.cls:
                        scope.cls.managed_fields[t.attr] = '$list'
            elif self.managed_class_of_value(node.value):
                cls_name = self.managed_class_of_value(node.value)
                for t in node.targets:
                    if isinstance(t, ast.Name):
                        scope.var_class[t.id] = '$managed:' + cls_name
                    elif isinstance(t, ast.Attribute) and isinstance(t.value, ast.Name) and t.value.id == 'self' and scope.cls:
                        scope.cls.managed_fields[t.attr] = cls_name
            elif self.collection_kind(node.value):
                kind = self.collection_kind(node.value)
                for t in node.targets:
                    if isinstance(t, ast.Name):
                        scope.var_class[t.id] = kind
                    elif isinstance(t, ast.Attribute) and isinstance(t.value, ast.Name) and t.value.id == 'self' and scope.cls:
                        scope.cls.collection_fields[t.attr] = kind
            elif isinstance(node.value, (ast.Name, ast.Attribute)) and not self.is_js_array(node.value, scope):
                for t in node.targets:
                    if isinstance(t, ast.Name) and scope.class_of(t.id) == '$array':
                        scope.var_class[t.id] = None
            if len(node.targets) == 1:
                return f'{indent}{self.assign(node.targets[0], value, scope, node.value)}{tc}'
            tmp = scope.temp()
            lines = [f'{indent}const {tmp} = {value};']
            for t in node.targets:
                lines.append(f'{indent}{self.assign(t, tmp, scope)}')
            return '\n'.join(lines)
        if isinstance(node, ast.AnnAssign):
            if node.value is None:
                if isinstance(node.target, ast.Name):
                    scope.declare(node.target.id)
                return ''
            return f'{indent}{self.assign(node.target, self.expr(node.value, scope), scope)}{tc}'
        if isinstance(node, ast.AugAssign):
            target = self.expr(node.target, scope)
            value = self.expr(node.value, scope)
            op = type(node.op).__name__
            if op in ('Add', 'Sub') and isinstance(node.target, ast.Attribute) and self.looks_like_event(node.target, node.value):
                # managed event subscription: consolidator.data_consolidated += self.handler
                return f'{indent}{target}.{"add" if op == "Add" else "remove"}({value});{tc}'
            if op in ('BitOr', 'BitAnd') and isinstance(node.value, (ast.BoolOp, ast.Compare)) or op in ('BitOr', 'BitAnd') and isinstance(node.value, ast.UnaryOp) and isinstance(node.value.op, ast.Not):
                # bool |= bool: keep it boolean (TS `|=` would coerce to a number)
                return f'{indent}{target} = {target} {"||" if op == "BitOr" else "&&"} ({value});{tc}'
            if op == 'Add' and not isinstance(node.target, ast.Subscript) and (self.is_js_array(node.target, scope) or self.is_array_expr(node.value)):
                self.uses_py = True
                return f'{indent}{target}.push(...py.list({value}));{tc}'  # list += iterable (extend in place)
            if op in ('Add', 'Sub', 'Mult', 'Div') and self.needs_runtime_arith(node.target, node.value):
                fn = {'Add': 'add', 'Sub': 'sub', 'Mult': 'mul', 'Div': 'div'}[op]
                self.uses_py = True
                if isinstance(node.target, ast.Subscript):
                    return f'{indent}{self.assign(node.target, f"py.{fn}({target}, {value})", scope)}{tc}'
                return f'{indent}{target} = py.{fn}({target}, {value});{tc}'
            if isinstance(node.target, ast.Subscript):
                return f'{indent}{self.assign(node.target, f"{target} {self.binop(op)} {value}", scope)}{tc}'
            if op == 'FloorDiv':
                return f'{indent}{target} = Math.floor({target} / {value});{tc}'
            return f'{indent}{target} {self.binop(op)}= {value};{tc}'
        if isinstance(node, ast.Return):
            if isinstance(node.value, ast.Constant) and node.value.value is None and scope.cls and (not scope.cls.py_base or scope.api_override):
                return f'{indent}return null as any;{tc}'  # the managed member's return type is not nullable (Reader → BaseData, duck typed interfaces)
            return f'{indent}return{" " + self.expr(node.value, scope) if node.value is not None else ""};{tc}'
        if isinstance(node, ast.Pass):
            return ''
        if isinstance(node, ast.Break):
            return f'{indent}break;'
        if isinstance(node, ast.Continue):
            return f'{indent}continue;'
        if isinstance(node, ast.If):
            return self.if_(node, scope, indent)
        if isinstance(node, ast.For):
            return self.for_(node, scope, indent)
        if isinstance(node, ast.While):
            body = self.block(node.body, scope, indent + '  ')
            return f'{indent}while ({self.cond(node.test, scope)}) {{\n' + '\n'.join(body) + f'\n{indent}}}'
        if isinstance(node, ast.Raise):
            return f'{indent}throw {self.exception(node.exc, scope)};{tc}' if node.exc else f'{indent}throw {scope.caught or "new Error()"};'
        if isinstance(node, ast.Assert):
            msg = self.expr(node.msg, scope) if node.msg else js_string('assertion failed')
            return f'{indent}if (!({self.cond(node.test, scope)})) throw new Error({msg});'
        if isinstance(node, ast.Try):
            return self.try_(node, scope, indent)
        if isinstance(node, ast.FunctionDef):
            return self.function_(node, scope, indent=indent)
        if isinstance(node, ast.ClassDef):
            return self.todo(f'nested class {node.name}', node)
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            self.import_(node)
            return ''
        if isinstance(node, ast.Delete):
            self.uses_py = True
            out = []
            for t in node.targets:
                if isinstance(t, ast.Subscript):
                    out.append(f'{indent}py.delItem({self.expr(t.value, scope)}, {self.expr(t.slice, scope)});')
                else:
                    out.append(f'{indent}{self.expr(t, scope)} = undefined;')
            return '\n'.join(out)
        if isinstance(node, ast.With):
            body = self.block(node.body, scope, indent + '  ')
            items = ', '.join(self.expr(i.context_expr, scope) for i in node.items)
            return f'{indent}{self.todo(f"with {items}", node)}\n{indent}{{\n' + '\n'.join(body) + f'\n{indent}}}'
        if isinstance(node, (ast.Global, ast.Nonlocal)):
            scope.globals.update(node.names)
            return ''
        raise Todo(f'statement {type(node).__name__}')

    def interface_typed(self, value_node, scope):
        """`self.benchmark`: an API property declared with an interface type; Python code reads the concrete type's members, so the local is `any`"""
        if not (isinstance(value_node, ast.Attribute) and isinstance(value_node.value, ast.Name) and value_node.value.id == 'self' and scope.cls):
            return False
        member = resolve_member(scope.cls.owner_type, value_node.attr) if scope.cls.owner_type else None
        if not member or member[0] not in ('prop', 'field'):
            return False
        ref = (member[2] or {}).get('type') or {}
        t = type_info_by_full(ref.get('n')) if isinstance(ref, dict) else None
        return bool(t and t.get('kind') == 'interface')

    def assign(self, target, value, scope, value_node=None):
        if isinstance(target, ast.Name):
            if scope.is_module():
                scope.declare(target.id, const=True)
                ann = ': any[]' if value == '[]' else ': Set<any>' if value == 'new Set()' else ''
                kw = 'let' if target.id in self.module_globals else 'const'
                return f'{kw} {ident(target.id)}{ann} = {value};'
            if target.id in scope.declared_globals():
                return f'{ident(target.id)} = {value};'  # `global x`: assigns the module-level binding
            if target.id in scope.single and target.id not in scope.vars and not scope.is_param_upstream(target.id) and target.id not in scope.loop_vars:
                # assigned exactly once, at the top level of the function: a const with an inferred type
                scope.declare(target.id, const=True)
                ann = ': any' if self.interface_typed(value_node, scope) else ': any[]' if value == '[]' else ': Set<any>' if value == 'new Set()' else ''
                return f'const {ident(target.id)}{ann} = {value};'
            first = scope.declare(target.id)
            return f'{ident(target.id)} = {value};'
        if isinstance(target, ast.Attribute):
            return f'{self.expr(target, scope)} = {value};'
        if isinstance(target, ast.Subscript):
            container = self.expr(target.value, scope)
            key = self.expr(target.slice, scope)
            if self.is_numeric_index(target.slice):
                return f'{container}[{key}] = {value};'
            if isinstance(target.slice, ast.Constant) and isinstance(target.slice.value, str) and self.is_custom_data(target.value, scope):
                return f'{container}.{camel(target.slice.value)} = {value};'  # dynamic property of a JsData (PythonData) instance
            self.uses_py = True
            return f'py.setItem({container}, {key}, {value});'
        if isinstance(target, (ast.Tuple, ast.List)):
            names = []
            all_new = True
            for e in target.elts:
                if isinstance(e, ast.Name):
                    if not scope.declare(e.id):
                        all_new = False
                    names.append(ident(e.id))
                elif isinstance(e, ast.Starred) and isinstance(e.value, ast.Name):
                    scope.declare(e.value.id)
                    names.append('...' + ident(e.value.id))
                else:
                    all_new = False
                    names.append(self.expr(e, scope))
            return f'[{", ".join(names)}] = {value};'
        raise Todo(f'assignment target {type(target).__name__}')

    def if_(self, node, scope, indent):
        lines = [f'{indent}if ({self.cond(node.test, scope)}) {{']
        lines.extend(self.block(node.body, scope, indent + '  '))
        cur = node
        while cur.orelse:
            if len(cur.orelse) == 1 and isinstance(cur.orelse[0], ast.If):
                cur = cur.orelse[0]
                lines.append(f'{indent}}} else if ({self.cond(cur.test, scope)}) {{')
                lines.extend(self.block(cur.body, scope, indent + '  '))
            else:
                lines.append(f'{indent}}} else {{')
                lines.extend(self.block(cur.orelse, scope, indent + '  '))
                break
        lines.append(f'{indent}}}')
        return '\n'.join(lines)

    def for_(self, node, scope, indent):
        if node.orelse:
            raise Todo('for/else')
        it = node.iter
        # for i in range(...)
        if isinstance(it, ast.Call) and isinstance(it.func, ast.Name) and it.func.id == 'range' and isinstance(node.target, ast.Name):
            args = [self.expr(a, scope) for a in it.args]
            v = ident(node.target.id)
            scope.push_loop_var(node.target.id)
            if len(args) == 1:
                head = f'for (let {v} = 0; {v} < {args[0]}; {v}++)'
            elif len(args) == 2:
                head = f'for (let {v} = {args[0]}; {v} < {args[1]}; {v}++)'
            else:
                step = args[2]
                cmp = '>' if step.startswith('-') else '<'
                head = f'for (let {v} = {args[0]}; {v} {cmp} {args[1]}; {v} += {step})'
            body = self.block(node.body, scope, indent + '  ')
            scope.pop_loop_var(node.target.id)
            return f'{indent}{head} {{\n' + '\n'.join(body) + f'\n{indent}}}'
        iterable = self.iterable(it, scope)
        if isinstance(it, (ast.Name, ast.Attribute)) and not self.is_js_array(it, scope) and not self.enum_values_expr(it, scope):
            self.uses_py = True
            iterable = f'py.iter({iterable})'  # a dict iterates over its keys; managed enumerations stay lazy
        target = self.loop_target(node.target, scope)
        body = self.block(node.body, scope, indent + '  ')
        for leaf in self.leaf_targets(node.target):
            if isinstance(leaf, ast.Name):
                scope.pop_loop_var(leaf.id)
        return f'{indent}for (const {target} of {iterable}) {{\n' + '\n'.join(body) + f'\n{indent}}}'

    def loop_target(self, target, scope):
        if isinstance(target, ast.Name):
            scope.push_loop_var(target.id)
            return ident(target.id)
        if isinstance(target, (ast.Tuple, ast.List)):
            return '[' + ', '.join(self.loop_target(e, scope) for e in target.elts) + ']'
        raise Todo('loop target')

    def iterable(self, it, scope):
        """an expression usable in for…of: dict.items()/keys()/values() → py helpers, managed dictionaries → KeyValuePair iteration"""
        if isinstance(it, ast.Call) and isinstance(it.func, ast.Attribute) and not it.args and it.func.attr in ('items', 'keys', 'values'):
            self.uses_py = True
            return f'py.{it.func.attr}({self.expr(it.func.value, scope)})'
        enum_values = self.enum_values_expr(it, scope)
        if enum_values:
            return enum_values
        return self.expr(it, scope)

    def try_(self, node, scope, indent):
        lines = [f'{indent}try {{']
        lines.extend(self.block(node.body, scope, indent + '  '))
        if node.handlers:
            var = None
            for h in node.handlers:
                if h.name:
                    var = ident(h.name)
            var = var or 'e'
            lines.append(f'{indent}}} catch ({var}: any) {{')
            saved = scope.caught
            scope.caught = var
            if len(node.handlers) == 1:
                h = node.handlers[0]
                if h.name:
                    scope.declare(h.name, param=True)
                lines.extend(self.block(h.body, scope, indent + '  '))
            else:
                first = True
                for h in node.handlers:
                    if h.name:
                        scope.declare(h.name, param=True)
                    test = 'true' if h.type is None else self.exception_test(h.type, var, scope)
                    lines.append(f'{indent}  {"if" if first else "}} else if"} ({test}) {{')
                    lines.extend(self.block(h.body, scope, indent + '    '))
                    first = False
                lines.append(f'{indent}  }} else throw {var};')
            scope.caught = saved
        if node.finalbody:
            lines.append(f'{indent}}} finally {{')
            lines.extend(self.block(node.finalbody, scope, indent + '  '))
        if node.orelse:
            lines.append(f'{indent}{self.todo("try/else", node)}')
        lines.append(f'{indent}}}')
        return '\n'.join(lines)

    def exception_test(self, type_node, var, scope):
        names = type_node.elts if isinstance(type_node, ast.Tuple) else [type_node]
        tests = []
        for n in names:
            if isinstance(n, ast.Name) and (n.id in PY_EXCEPTIONS or self.is_unknown_exception(n.id)):
                tests.append('true' if n.id == 'Exception' else f'{var}?.name === {js_string(n.id)}')
            else:
                tests.append(f'{var} instanceof {self.expr(n, scope)}')
        return ' || '.join(tests)

    @staticmethod
    def is_boolish(node):
        """an operand of and/or that is a boolean for sure: comparisons, not, bool literals, isinstance()/any()/all(), is_*/has_* members"""
        if isinstance(node, (ast.Compare, ast.BoolOp)):
            return True
        if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.Not):
            return True
        if isinstance(node, ast.Constant) and isinstance(node.value, bool):
            return True
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in ('isinstance', 'any', 'all', 'bool', 'hasattr', 'callable'):
            return True
        name = node.attr if isinstance(node, ast.Attribute) else node.id if isinstance(node, ast.Name) else node.func.attr if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) else ''
        return bool(re.match(r'(is|has|can|should|contains|invested|ready)(_|$)', name))

    def value_boolop(self, node, scope):
        """`a and b` / `a or b` as a value (the operand itself, not a boolean): py.and_(a, () => b) / py.or_(a, () => b)"""
        self.uses_py = True
        fn = 'py.and_' if isinstance(node.op, ast.And) else 'py.or_'
        values = list(node.values)
        out = self.expr(values[-1], scope)
        for v in reversed(values[:-1]):
            out = f'{fn}({self.expr(v, scope)}, () => {out})'
        return out

    def is_unknown_exception(self, name):
        """an exception type that exists neither in the manifest nor in the module (System.AggregateException): a plain Error carrying the name"""
        return (name.endswith('Exception') or name.endswith('Error')) and name not in GLOBAL_NAMES and name not in TYPE_RENAMES \
            and name not in self.module_classes and name not in self.imported_classes

    def exception(self, exc, scope):
        if isinstance(exc, ast.Call) and isinstance(exc.func, ast.Name):
            name = exc.func.id
            args = ', '.join(self.expr(a, scope) for a in exc.args)
            if name in PY_EXCEPTIONS or self.is_unknown_exception(name):
                if name == 'Exception' or not args:
                    return f'new Error({args})'
                return f'Object.assign(new Error({args}), {{ name: {js_string(name)} }})'
            return f'new {self.expr(exc.func, scope)}({args})'
        if isinstance(exc, ast.Name) and exc.id in PY_EXCEPTIONS:
            return f'new Error({js_string(exc.id)})'
        return self.expr(exc, scope)

    # ---------------------------------------------------------------------------------------- expressions
    def cond(self, node, scope):
        """an expression in boolean position: Python truthiness for collections"""
        if isinstance(node, (ast.Compare, ast.BoolOp)) or (isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.Not)):
            return self.expr(node, scope)
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id in ('len', 'any', 'all', 'isinstance', 'bool', 'hasattr'):
            return self.expr(node, scope)
        if isinstance(node, (ast.Name, ast.Attribute, ast.Subscript, ast.Call)):
            if isinstance(node, ast.Attribute) and (node.attr.startswith('is_') or node.attr.startswith('has_') or node.attr in ('invested', 'is_ready', 'live_mode', 'has_data')):
                return self.expr(node, scope)
            if isinstance(node, ast.Name) and node.id in scope.loop_vars_or_locals():
                self.uses_py = True
                return f'py.truthy({self.expr(node, scope)})'
            if isinstance(node, (ast.Subscript, ast.Call)) or (isinstance(node, ast.Attribute) and node.attr in ('symbols', 'securities', 'values', 'keys', 'insights', 'orders', 'contracts')):
                self.uses_py = True
                return f'py.truthy({self.expr(node, scope)})'
            if isinstance(node, ast.Attribute) and self.is_collection_typed(node, scope):
                self.uses_py = True
                return f'py.truthy({self.expr(node, scope)})'
        return self.expr(node, scope)

    def is_collection_typed(self, node, scope):
        """the API property has a collection type (IReadOnlyList<Security>, Dictionary, array): Python truthiness is non-emptiness"""
        if not (isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name)):
            return False
        if node.value.id == 'self':
            owner = scope.cls.owner_type if scope.cls else None
            member = resolve_member(owner, node.attr) if owner else None
        else:
            ptype = scope.param_type(node.value.id)
            t = type_info(ptype) if ptype and ptype in GLOBAL_NAMES else None
            member = resolve_member_of(t, node.attr) if t else None
        if not member or member[0] not in ('prop', 'field'):
            return False
        ref = (member[2] or {}).get('type') or {}
        if not isinstance(ref, dict):
            return False
        if ref.get('arr'):
            return True
        n = ref.get('n') or ''
        return n in self.ENUMERABLE_RETURNS or n.startswith('System.Collections.Generic.') and '`' in n

    def expr(self, node, scope):
        try:
            return self._expr(node, scope)
        except Todo as e:
            return f'{self.todo(str(e), node)} undefined'

    def _expr(self, node, scope):
        if isinstance(node, ast.Constant):
            v = node.value
            if v is None:
                return 'null'
            if v is True:
                return 'true'
            if v is False:
                return 'false'
            if isinstance(v, str):
                return js_string(v)
            if isinstance(v, bytes):
                raise Todo('bytes literal')
            if isinstance(v, complex):
                raise Todo('complex literal')
            return repr(v)
        if isinstance(node, ast.Name):
            return self.name_expr(node.id, scope)
        if isinstance(node, ast.Attribute):
            return self.attribute(node, scope)
        if isinstance(node, ast.Call):
            return self.call(node, scope)
        if isinstance(node, ast.Subscript):
            return self.subscript(node, scope)
        if isinstance(node, ast.BinOp):
            return self.binop_expr(node, scope)
        if isinstance(node, ast.UnaryOp):
            operand = self.expr(node.operand, scope)
            if isinstance(node.op, ast.Not):
                inner = self.cond(node.operand, scope)
                return f'!{inner}' if re.fullmatch(r'[\w.()\[\]!?\'"]+', inner) else f'!({inner})'
            if isinstance(node.op, ast.USub):
                return f'-{operand}'
            if isinstance(node.op, ast.UAdd):
                return f'+{operand}'
            return f'~{operand}'
        if isinstance(node, ast.BoolOp):
            op = ' && ' if isinstance(node.op, ast.And) else ' || '
            return '(' + op.join(self.cond(v, scope) for v in node.values) + ')'
        if isinstance(node, ast.Compare):
            return self.compare(node, scope)
        if isinstance(node, ast.IfExp):
            return f'({self.cond(node.test, scope)} ? {self.expr(node.body, scope)} : {self.expr(node.orelse, scope)})'
        if isinstance(node, ast.Lambda):
            inner = Scope(scope.cls, parent=scope)
            for a in node.args.args:
                inner.declare(a.arg, param=True)
            params = ', '.join(ident(a.arg) + ': any' for a in node.args.args)
            if isinstance(node.body, ast.BoolOp) and not all(self.is_boolish(v) for v in node.body.values):
                # `lambda bar: self.called() and bar` returns bar, not a boolean: Python's value semantics of and/or
                return f'({params}): any => {self.value_boolop(node.body, inner)}'
            return f'({params}) => {self.expr(node.body, inner)}'
        if isinstance(node, (ast.List, ast.Tuple)):
            items = '[' + ', '.join(self.expr(e, scope) for e in node.elts) + ']'
            if node.elts and all(isinstance(e, ast.Name) and e.id in GLOBAL_NAMES and (type_info(e.id) or {}).get('kind') == 'class' for e in node.elts):
                return items + ' as any[]'  # [QuoteBar, TradeBar, Tick]: a union of class types defeats ManagedType<T> inference
            return items
        if isinstance(node, ast.Set):
            return 'new Set([' + ', '.join(self.expr(e, scope) for e in node.elts) + '])'
        if isinstance(node, ast.Dict):
            if all(isinstance(k, ast.Constant) and isinstance(k.value, str) and re.fullmatch(r'[A-Za-z_]\w*', k.value) for k in node.keys if k is not None):
                pairs = [f'{k.value}: {self.expr(v, scope)}' for k, v in zip(node.keys, node.values)]
                return '{ ' + ', '.join(pairs) + ' }' if pairs else 'new Map<any, any>()'  # `{}` is a dict: Map, not an object literal
            pairs = ', '.join(f'[{self.expr(k, scope)}, {self.expr(v, scope)}]' for k, v in zip(node.keys, node.values) if k is not None)
            return f'new Map([{pairs}])' if pairs else 'new Map<any, any>()'
        if isinstance(node, ast.JoinedStr):
            return self.fstring(node, scope)
        if isinstance(node, ast.GeneratorExp) and len(node.generators) == 1 and not isinstance(node.generators[0].iter, ast.Call) \
                or isinstance(node, ast.GeneratorExp) and len(node.generators) == 1 and self.is_lazy_source(node.generators[0].iter):
            # lazy: any(x for x in history) must not materialize the history enumeration
            g = node.generators[0]
            inner = Scope(scope.cls, parent=scope)
            self.uses_py = True
            it = self.iterable(g.iter, inner)
            target = self.loop_target(g.target, inner)
            body = self.expr(node.elt, inner)
            conds = ' && '.join(f'({self.cond(c, inner)})' for c in g.ifs)
            tail = f', ({target}: any) => {conds}' if conds else ''
            return f'py.gen({it}, ({target}: any) => {body}{tail})'
        if isinstance(node, (ast.ListComp, ast.GeneratorExp)):
            return self.comprehension(node.elt, node.generators, scope)
        if isinstance(node, ast.SetComp):
            return f'new Set({self.comprehension(node.elt, node.generators, scope)})'
        if isinstance(node, ast.DictComp):
            tuple_elt = ast.Tuple(elts=[node.key, node.value], ctx=ast.Load())
            return f'new Map({self.comprehension(tuple_elt, node.generators, scope)})'
        if isinstance(node, ast.Starred):
            return f'...{self.expr(node.value, scope)}'
        if isinstance(node, ast.Slice):
            raise Todo('bare slice')
        if isinstance(node, ast.Await):
            return f'await {self.expr(node.value, scope)}'
        if isinstance(node, ast.NamedExpr):
            scope.declare(node.target.id)
            return f'({ident(node.target.id)} = {self.expr(node.value, scope)})'
        raise Todo(f'expression {type(node).__name__}')

    def name_expr(self, name, scope):
        if name == 'self':
            return 'this'
        if name in ('date', 'time', 'datetime', 'timedelta', 'str', 'list', 'dict', 'int', 'float', 'bool', 'set') \
                and (scope.kind_of(name) or scope.is_param_upstream(name) or name in scope.loop_vars):
            return ident(name)  # a local shadows the datetime import or a builtin (`for date in dates:`, `str = self.download(...)`)
        if name in ('True', 'False', 'None'):
            return {'True': 'true', 'False': 'false', 'None': 'null'}[name]
        if name in TYPE_RENAMES:
            return TYPE_RENAMES[name]
        if name in ('datetime', 'timedelta', 'date'):
            self.uses_py = True
            return f'py.{name}'
        if name in ('np', 'numpy'):
            self.uses_py = True
            return 'py.np'
        if name in ('pd', 'pandas'):
            raise Todo(f'{name} (pandas) is not available')
        if name in self.module_classes or name in GLOBAL_NAMES or name[:1].isupper():
            return name
        return ident(name)

    def attribute(self, node, scope, callee=False):
        attr = node.attr
        # datetime module members and class attributes
        if isinstance(node.value, ast.Name):
            base = node.value.id
            if base == 'datetime':
                self.uses_py = True
                if attr == 'min':
                    return 'py.datetime(1, 1, 1)'
                if attr == 'max':
                    return 'py.datetime(9999, 12, 31, 23, 59, 59)'
                if attr in ('strptime', 'now', 'utcnow', 'today', 'fromtimestamp'):
                    return f'py.{attr}' if attr == 'strptime' else '(() => new Date())'
            if base == 'math':
                return {'pi': 'Math.PI', 'e': 'Math.E', 'inf': 'Infinity', 'nan': 'NaN'}.get(attr, f'Math.{attr}')
            if self.json_alias and base == self.json_alias and attr == 'JsonConvert':
                return 'JSON'
            if base in ('sys', 'os'):
                raise Todo(f'{base}.{attr}')
            if (base in TYPE_RENAMES or base in GLOBAL_NAMES) and not (scope.kind_of(base) or scope.is_param_upstream(base) or base in scope.loop_vars):
                owner = TYPE_RENAMES.get(base, base)
                t = type_info(owner)
                if t and (t['fullName'], attr) in NESTED:
                    return f'{owner}.{attr}'
                r = resolve_member(owner, attr)
                if r:
                    return f'{owner}.{r[1]}'
                if attr.isupper() and (t is None or t.get('kind') == 'enum'):
                    return f'{owner}.{"".join(w.capitalize() for w in attr.split("_"))}'  # DayOfWeek.WEDNESDAY → DayOfWeek.Wednesday (System enum, not in the manifest)
                return f'{owner}.{attr if attr[:1].isupper() else camel(attr) if "_" not in attr else snake_to_camel(attr)}'
        # Type.Nested.MEMBER (Futures.Indices.SP500EMINI, OptionPriceModels.QuantLib.barone_adesi_whaley)
        owner_t = static_owner(node.value)
        if owner_t and isinstance(node.value, ast.Attribute):
            if (owner_t['fullName'], attr) in NESTED:
                return f'{self.expr(node.value, scope)}.{attr}'
            r = resolve_member_of(owner_t, attr)
            if r:
                return f'{self.expr(node.value, scope)}.{r[1]}'
        if attr in ('__name__',) and isinstance(node.value, ast.Attribute) and node.value.attr == '__class__':
            self.uses_py = True
            return f'py.typeName({self.expr(node.value.value, scope)})'
        if attr == '__class__':
            return f'{self.expr(node.value, scope)}.constructor'
        if attr == '__name__':
            if isinstance(node.value, ast.Call) and isinstance(node.value.func, ast.Name) and node.value.func.id == 'type' and len(node.value.args) == 1:
                self.uses_py = True
                return f'py.typeName({self.expr(node.value.args[0], scope)})'  # type(x).__name__: JS class or managed type name
            return f'{self.expr(node.value, scope)}.name'
        if attr == 'count' and self.is_js_array(node.value, scope):
            return f'{self.expr(node.value, scope)}.length'  # List.Count on a value that is a JS array on this side
        value = self.expr(node.value, scope)
        if value == 'this' and scope.cls:
            cls = scope.cls
            if cls.owner_type and norm(attr) in cls.api_members and attr not in cls.fields and not attr.startswith('_'):
                r = resolve_member(cls.owner_type, attr)
                if r and r[0] in ('method', 'prop', 'field') and (r[2] or {}).get('static'):
                    return f'{cls.owner_type}.{r[1]}'  # a (protected) static member of the managed base: self.data_provider → LocalDiskShortableProvider.dataProvider
                if not callee and r and r[0] == 'method':
                    return f'this.{member_name(attr, cls.owner_type)}.bind(this)'  # self.get_last_known_prices passed as a callback
                return f'this.{member_name(attr, cls.owner_type)}'
            if attr in cls.static_attrs:
                return f'{cls.name}.{ident(attr)}'
            owner_cls = self.static_attr_owner(cls.py_base, attr)
            if owner_cls:
                return f'{owner_cls}.{ident(attr)}'
            if not callee and attr in cls.methods_defined() and attr not in cls.fields and attr not in cls.declared:
                # a method used as a value (callback): keep `this` bound
                return f'this.{ident(attr)}.bind(this)'
            if attr in cls.fields or attr in cls.declared or attr in cls.methods_defined():
                return f'this.{ident(attr)}'
            if cls.owner_type:
                return f'this.{member_name(attr, cls.owner_type)}'
            return f'this.{ident(attr)}'
        if attr in DATE_ATTRS and self.looks_like_date(node.value):
            self.uses_py = True
            return f'py.{attr}({value})'
        if attr == 'date' and self.looks_like_date(node.value):
            self.uses_py = True
            return f'py.dateOf({value})'
        if attr == 'microsecond' and self.looks_like_date(node.value):
            return f'({value}.getUTCMilliseconds() * 1000)'
        if attr in self.class_fields_all and attr.isupper() and len(attr) > 1:
            return f'{value}.{ident(attr)}'  # symbol_data.EMA: a field of a module class (managed members are snake_case in Python)
        return f'{value}.{member_name(attr)}'

    ARRAY_MAKERS = {'list', 'sorted', 'range', 'reversed', 'enumerate', 'zip', 'map', 'filter', 'split', 'str', 'tuple'}

    def collection_kind(self, node):
        """'$set' / '$dict' for expressions that build a JS Set / Map (set(), {…}, dict(), comprehensions)"""
        if isinstance(node, (ast.Set, ast.SetComp)):
            return '$set'
        if isinstance(node, (ast.Dict, ast.DictComp)):
            return '$dict'
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            if node.func.id in ('set', 'frozenset'):
                return '$set'
            if node.func.id in ('dict', 'defaultdict', 'OrderedDict'):
                return '$dict'
        return None

    OPERATOR_TYPES = {'SecurityChanges', 'Insight'}  # manifest types whose Python `+`/`-` are user-defined operators

    def managed_class_of_value(self, node):
        """the manifest type of `Type.MEMBER` / `Type(...)` values for types with user-defined operators (SecurityChanges.NONE)"""
        base = None
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
            base = node.value.id
        elif isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            base = node.func.id
        name = TYPE_RENAMES.get(base, base) if base else None
        return name if name in self.OPERATOR_TYPES else None

    def is_managed_operand(self, node, scope):
        if isinstance(node, ast.Name):
            return str(scope.class_of(node.id) or '').startswith('$managed:')
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id == 'self' and scope.cls:
            return node.attr in scope.cls.managed_fields
        return False

    def is_collection(self, node, scope):
        if isinstance(node, ast.Name):
            return scope.class_of(node.id) in ('$set', '$dict')
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id == 'self' and scope.cls:
            return node.attr in scope.cls.collection_fields
        return bool(self.collection_kind(node))

    def is_lazy_source(self, node):
        """a call whose result is a managed enumeration worth iterating lazily (history requests)"""
        return isinstance(node, ast.Call) and 'history' in ast.unparse(node.func).lower()

    def is_array_expr(self, node):
        if isinstance(node, (ast.List, ast.ListComp, ast.Tuple)):
            return True
        if isinstance(node, ast.Call):
            f = node.func
            return (isinstance(f, ast.Name) and f.id in self.ARRAY_MAKERS) or (isinstance(f, ast.Attribute) and f.attr in ('split', 'keys', 'values', 'items', 'splitlines', 'where'))
        if isinstance(node, ast.Subscript) and isinstance(node.slice, ast.Slice):
            return True
        if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
            return self.is_array_expr(node.left) or self.is_array_expr(node.right)
        return False

    def is_js_array(self, node, scope):
        """the expression is known to be a JS array (local built from a list expression, or a list expression itself)"""
        if self.is_array_expr(node):
            return True
        if isinstance(node, ast.Name):
            return scope.class_of(node.id) == '$array'
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id == 'self' and scope.cls:
            return node.attr in scope.cls.array_fields
        return False

    def is_custom_data(self, node, scope):
        """the expression denotes an instance of a module class deriving from PythonData (JsData): x = MyData(); x["Open"] = …"""
        name = None
        if isinstance(node, ast.Name):
            name = scope.class_of(node.id)
        elif isinstance(node, ast.Name) and node.id == 'self' and scope.cls:
            name = scope.cls.name
        if name is None and isinstance(node, ast.Name) and node.id == 'self' and scope.cls:
            name = scope.cls.name
        seen = set()
        while name and name not in seen:
            seen.add(name)
            if name == 'PythonData':
                return True
            name = self.class_bases_all.get(name)
        return False

    def looks_like_event(self, target, value):
        if norm(target.attr) in EVENT_NAMES:
            return True
        if isinstance(value, ast.Lambda):
            return True
        return isinstance(value, ast.Attribute) and isinstance(value.value, ast.Name) and value.value.id == 'self' and any(value.attr in m for m in self.class_methods.values())

    def static_attr_owner(self, class_name, attr):
        seen = set()
        while class_name and class_name not in seen:
            seen.add(class_name)
            if attr in self.class_static_attrs.get(class_name, ()):
                return class_name
            class_name = self.class_bases_all.get(class_name)
        return None

    def looks_like_date(self, node):
        text = ast.unparse(node)
        return bool(re.search(r'(^|\.)(time|utc_time|end_time|start_date|end_date|expiry|date|now|today|dt|datetime|timestamp|day|current_date|start|end)(\(|$)', text)) or 'datetime' in text or 'date' in text.lower()

    def call(self, node, scope):
        func = node.func
        args = node.args
        kwargs = node.keywords
        # super().x(...)
        if isinstance(func, ast.Attribute) and isinstance(func.value, ast.Call) and isinstance(func.value.func, ast.Name) and func.value.func.id == 'super':
            a = self.args(args, kwargs, scope)
            if func.attr == '__init__':
                return f'super({a})'
            cls = scope.cls
            owner = cls.owner_type if cls else None
            if owner is None and cls and cls.py_base:
                owner = self.class_bases.get(cls.py_base)
            name = member_name(func.attr, owner) if owner else ident(func.attr)
            return f'super.{name}({a})'
        if isinstance(func, ast.Name):
            return self.builtin_call(func.id, node, scope)
        if isinstance(func, ast.Attribute) and isinstance(func.value, ast.Name) and func.value.id[:1].isupper() and args and isinstance(args[0], ast.Name) and args[0].id == 'self' and scope.cls:
            # Base.method(self, ...) → super.method(...) (or Base.prototype.method.call(this, ...) for an indirect base)
            rest = self.args(args[1:], kwargs, scope)
            name = ident(func.attr)
            if func.value.id == scope.cls.py_base:
                return f'super.{name}({rest})'
            return f'{func.value.id}.prototype.{name}.call(this{", " + rest if rest else ""})'
        if isinstance(func, ast.Attribute):
            return self.method_call(func, node, scope)
        if isinstance(func, ast.Subscript):
            # generic: self.history[TradeBar](...)  List[Symbol]()  Dictionary[Symbol, int]()
            base = func.value
            targs = func.slice.elts if isinstance(func.slice, ast.Tuple) else [func.slice]
            if isinstance(base, ast.Name) and base.id in ('List', 'list', 'HashSet'):
                return '[]' if base.id != 'HashSet' else 'new Set()'
            if isinstance(base, ast.Name) and base.id in ('Dictionary', 'dict'):
                return 'new Map<any, any>()'
            if isinstance(base, ast.Name) and base.id in GLOBAL_NAMES:
                return f'new {base.id}({self.args(args, kwargs, scope)})' + self.todo('generic type arguments dropped: ' + ', '.join(ast.unparse(t) for t in targs), node)
            generic = GENERIC_DEFINITIONS.get(base.id) if isinstance(base, ast.Name) else None
            if generic:
                # an open generic class (CircularQueue<T>): Lean.type() gives its constructor, the type arguments go first
                a = self.args(args, kwargs, scope)
                types = ', '.join(self.type_arg(t, scope) for t in targs)
                return f'new (Lean.type({js_string(generic)}))({types}{", " + a if a else ""})'
            callee = self.attribute(base, scope, callee=True) if isinstance(base, ast.Attribute) else self.expr(base, scope)
            a = self.args(args, kwargs, scope)
            types = ', '.join(self.type_arg(t, scope) for t in targs)
            return f'{callee}({types}{", " + a if a else ""})'
        return f'{self.expr(func, scope)}({self.args(args, kwargs, scope)})'

    def type_arg(self, node, scope):
        if isinstance(node, ast.Name):
            return TYPE_RENAMES.get(node.id, node.id)
        return self.expr(node, scope)

    def args(self, args, kwargs, scope, params=None):
        out = [self.expr(a, scope) for a in args]
        out = ['null!' if v == 'null' else v for v in out]  # None for a reference parameter under strictNullChecks
        if kwargs:
            if params is None:
                for kw in kwargs:
                    if kw.arg is None:
                        out.append(f'...{self.expr(kw.value, scope)}')
                    elif kw.arg in PANDAS_KWARGS:
                        self.note(f'dropped pandas keyword argument {kw.arg}=', kw.value)
                    else:
                        out.append(self.todo(f'keyword argument {kw.arg}=', kw.value) + ' ' + self.expr(kw.value, scope))
            else:
                values = {norm(kw.arg): self.expr(kw.value, scope) for kw in kwargs if kw.arg}
                names = [norm(p['name']) for p in params]
                for i in range(len(out), len(names)):
                    n = names[i]
                    if n in values:
                        out.append(values.pop(n))
                    elif values:
                        out.append('undefined')
                    else:
                        break
                for kw in kwargs:
                    if kw.arg is None:
                        out.append(f'...{self.expr(kw.value, scope)}')
                for k, v in values.items():
                    if k in PANDAS_KWARGS:
                        self.note(f'dropped pandas keyword argument {k}=', None)
                        continue
                    out.append(self.todo(f'keyword argument {k}= not found in the overload', None) + ' ' + v)
                while out and out[-1] == 'undefined':
                    out.pop()
        return ', '.join(out)

    @staticmethod
    def is_stringish(node):
        """the Python expression is a string for sure: literal, f-string, str(...), '%' / '+' / '.format' / '.join' of strings"""
        if isinstance(node, ast.JoinedStr):
            return True
        if isinstance(node, ast.Constant):
            return isinstance(node.value, str)
        if isinstance(node, ast.Call):
            if isinstance(node.func, ast.Name) and node.func.id in ('str', 'repr', 'format'):
                return True
            if isinstance(node.func, ast.Attribute) and node.func.attr in ('format', 'join', 'upper', 'lower', 'strip', 'replace', 'to_string', 'ToString'):
                return True
        if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Mod)):
            return Module.is_stringish(node.left) or Module.is_stringish(node.right)
        return False

    STRING_ATTRS = {'value', 'name', 'ticker', 'message', 'currency', 'account_currency', 'quote_currency', 'base_currency', 'market', 'symbol_value',
                    'tag', 'status', 'text', 'key', 'exchange', 'error_message', 'description', 'id', 'unit'}

    @classmethod
    def looks_like_string(cls, node):
        """an attribute that is a string in the LEAN API (symbol.value, order.tag, event.message)"""
        if isinstance(node, ast.Attribute):
            return node.attr in cls.STRING_ATTRS and node.attr != 'key'  # `.key` of a KeyValuePair is a Symbol more often than a string
        if isinstance(node, ast.Subscript) and isinstance(node.value, ast.Name) and node.value.id in ('data', 'line', 'parts', 'csv', 'fields'):
            return True
        if isinstance(node, ast.Name):
            return node.id in ('ticker', 'name', 'line', 'key', 'tag', 'text', 'message', 'currency', 'market')
        return False

    @staticmethod
    def rough_kind(node):
        """a coarse static type of a Python argument expression, for ruling overloads out: 'list', 'num', 'str', 'bool',
        'timedelta', 'datetime', 'enum:<Name>' or None (unknown)"""
        if isinstance(node, (ast.List, ast.Tuple, ast.ListComp)):
            return 'list'
        if isinstance(node, ast.Constant):
            if isinstance(node.value, bool):
                return 'bool'
            if isinstance(node.value, (int, float)):
                return 'num'
            if isinstance(node.value, str):
                return 'str'
            return None
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            if node.func.id == 'timedelta':
                return 'timedelta'
            if node.func.id in ('datetime', 'date'):
                return 'datetime'
            if node.func.id in ('list', 'sorted'):
                return 'list'
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id in GLOBAL_NAMES:
            info = type_info(node.value.id)
            if info and info.get('kind') == 'enum':
                return 'enum:' + node.value.id
        if isinstance(node, ast.Attribute) and node.attr in ('start_date', 'end_date', 'time', 'utc_time', 'end_time'):
            return 'datetime'
        return None

    @staticmethod
    def param_accepts(param, kind):
        """whether a manifest parameter can take an argument of rough_kind `kind` (unknown kinds always can)"""
        if kind is None:
            return True
        t = param.get('type') or {}
        n = t.get('n') or ''
        if t.get('gp'):
            return True
        if n == 'System.Nullable`1':
            t = t['a'][0]
            n = t.get('n') or ''
        if n == 'System.Object' or n == 'Python.Runtime.PyObject':
            return True
        if kind == 'list':
            return bool(t.get('arr')) or 'Enumerable' in n or 'List' in n or 'Collection' in n or 'Dictionary' in n
        if kind == 'num':
            return n in TS_NUMBERS or n == 'System.TimeSpan' or (type_info_by_full(n) or {}).get('kind') == 'enum'
        if kind == 'bool':
            return n == 'System.Boolean'
        if kind == 'str':
            return n in ('System.String', 'QuantConnect.Symbol', 'System.Char') or n.endswith('Symbol')
        if kind == 'timedelta':
            return n == 'System.TimeSpan'
        if kind == 'datetime':
            return n == 'System.DateTime'
        if kind.startswith('enum:'):
            info = type_info_by_full(n)
            return bool(info) and info.get('kind') == 'enum' and info['name'] == kind[5:]
        return True

    def pick_overload(self, candidates, n_pos, kwnames, arg_nodes=None):
        """the overload whose positional prefix fits n_pos arguments and that has every keyword after it; exact fit of the
        required parameters wins, then the shortest parameter list"""
        best = None
        best_key = None
        kinds = [self.rough_kind(a) for a in arg_nodes] if arg_nodes is not None else [None] * n_pos
        type_first = bool(arg_nodes) and self.is_type_name(arg_nodes[0])
        for m in candidates:
            params = m.get('params', [])
            pnames = [p['name'] for p in params]
            n_fit, k_fit = n_pos, kinds
            if type_first and m.get('typeParams'):
                n_fit, k_fit = n_pos - 1, kinds[1:]  # self.add_data(Bitcoin, ticker, …): the type argument is not a parameter of AddData<T>
            if len(pnames) < n_fit + len(kwnames) or n_fit > len(pnames):
                continue
            if not all(self.param_accepts(params[i], k_fit[i]) for i in range(n_fit)):
                continue
            pnorm = [norm(n) for n in pnames]
            kwnorm = [norm(k) for k in kwnames]
            if not all(k in pnorm[n_fit:] for k in kwnorm):
                continue
            required = [i for i, p in enumerate(params) if 'default' not in p and not p.get('optional')]
            if any(i >= n_fit and pnorm[i] not in kwnorm for i in required):
                continue
            # positional arguments named like the parameters (properties, exchange_hours) tell the overloads apart
            offset = n_pos - n_fit
            matches = sum(1 for i in range(n_fit) if arg_nodes is not None and isinstance(arg_nodes[i + offset], ast.Name) and norm(arg_nodes[i + offset].id) == pnorm[i])
            key = (0 if len(required) == n_fit else 1, -matches, len(pnames))
            if best is None or key < best_key:
                best, best_key = m, key
        return best

    def enum_values_expr(self, node, scope):
        """`DataMappingMode` used as an iterable → py.enumValues(DataMappingMode); None when `node` is not an enum type"""
        if isinstance(node, ast.Name) and node.id in GLOBAL_NAMES:
            info = type_info(node.id)
            if info and info.get('kind') == 'enum':
                self.uses_py = True
                return f'py.enumValues({node.id})'
        return None

    MATH_BARE = {'copysign': 'py.copysign', 'sqrt': 'Math.sqrt', 'floor': 'Math.floor', 'ceil': 'Math.ceil', 'exp': 'Math.exp', 'log': 'Math.log',
                 'log10': 'Math.log10', 'log2': 'Math.log2', 'fabs': 'Math.abs', 'trunc': 'Math.trunc', 'isnan': 'Number.isNaN', 'isinf': 'py.isinf',
                 'isclose': 'py.isclose', 'pow': 'Math.pow', 'sin': 'Math.sin', 'cos': 'Math.cos', 'tan': 'Math.tan', 'atan': 'Math.atan', 'hypot': 'Math.hypot'}

    def builtin_call(self, name, node, scope):
        args = node.args
        kwargs = node.keywords
        a = lambda i: self.expr(args[i], scope)
        def py(fn, *extra):
            self.uses_py = True
            return f'py.{fn}({", ".join(list(self.expr(x, scope) for x in args) + list(extra))})'
        if name == 'pow' and len(args) == 2:
            return f'Math.pow({a(0)}, {a(1)})'
        if name in self.math_names and name in self.MATH_BARE and not scope.kind_of(name) and name not in self.py_signatures:
            fn = self.MATH_BARE[name]
            if fn.startswith('py.'):
                self.uses_py = True
            return f'{fn}({self.args(args, [], scope)})'
        if name == 'Random' and name not in self.module_classes and name not in self.imported_classes:
            self.uses_py = True
            return f'new py.Random({self.args(args, [], scope)})'  # System.Random: the same seeded generator in TypeScript (CustomFillModel)
        if name == 'len':
            enum_values = self.enum_values_expr(args[0], scope) if len(args) == 1 else None
            return f'{enum_values}.length' if enum_values else py('len')
        if name == 'str':
            if not args:
                return '""'
            return py('str')
        if name == 'list' and len(args) == 1 and isinstance(args[0], ast.Call) and isinstance(args[0].func, ast.Name) and args[0].func.id == 'bytes':
            return a(0)  # list(bytes(...)) feeds a byte[] parameter: keep the buffer
        if name in ('float', 'int', 'bool', 'abs', 'any', 'all', 'sum', 'list', 'enumerate', 'zip', 'range', 'divmod', 'next', 'isclose', 'round'):
            if name == 'round' and len(args) == 1:
                return f'Math.round({a(0)})'
            if name == 'range' and len(args) == 1:
                return py('range')
            if name == 'float' and len(args) == 1 and isinstance(args[0], ast.Constant) and isinstance(args[0].value, str):
                return {'inf': 'Infinity', '-inf': '-Infinity', 'nan': 'NaN'}.get(args[0].value.strip().lower(), f'Number({js_string(args[0].value)})')
            if name in ('float', 'int') and len(args) == 1 and isinstance(args[0], ast.Constant):
                return self.expr(args[0], scope) if name == 'float' else str(int(args[0].value))
            return py(name)
        if name in ('min', 'max', 'sorted'):
            key = next((kw.value for kw in kwargs if kw.arg == 'key'), None)
            rev = next((kw.value for kw in kwargs if kw.arg == 'reverse'), None)
            if name == 'sorted':
                self.uses_py = True
                parts = [a(0), self.expr(key, scope) if key is not None else 'null']
                if rev is not None:
                    parts.append(self.expr(rev, scope))
                return f'py.sorted({", ".join(parts)})'
            if key is not None:
                self.uses_py = True
                return f'py.{name}By({a(0)}, {self.expr(key, scope)})'
            if len(args) > 1 and all(isinstance(x, (ast.Constant, ast.Name, ast.Attribute, ast.BinOp, ast.Call)) for x in args) and not any(self.looks_like_date(x) for x in args):
                return f'Math.{name}({", ".join(self.expr(x, scope) for x in args)})'
            return py(name)
        if name == 'print':
            return f'console.log({self.args(args, [], scope)})'
        if name == 'isinstance':
            self.uses_py = True
            types = args[1]
            tlist = types.elts if isinstance(types, ast.Tuple) else [types]
            ts = [self.type_arg(t, scope) if not (isinstance(t, ast.Name) and t.id in ('float', 'int')) else 'Number' for t in tlist]
            return f'py.isinstance({a(0)}, [{", ".join(ts)}])' if len(ts) > 1 else f'({a(0)} instanceof {ts[0]})' if ts[0] not in ('Number', 'String', 'Boolean') else f'py.isinstance({a(0)}, {ts[0]})'
        if name == 'hasattr':
            return f'({self.expr(args[1], scope)} in {a(0)})'
        if name == 'getattr':
            return f'{a(0)}[{self.expr(args[1], scope)}]' + (f' ?? {a(2)}' if len(args) > 2 else '')
        if name == 'type':
            return f'{a(0)}.constructor'
        if name == 'set':
            if args:
                self.uses_py = True
                return f'py.set({a(0)})'  # equal managed values (Symbol) count once, as in a Python set
            return 'new Set()'
        if name == 'dict':
            return f'new Map({a(0)})' if args else 'new Map<any, any>()'
        if name == 'tuple':
            return py('list')
        if name == 'iter':
            return f'{a(0)}[Symbol.iterator]()' if False else py('list')
        if name == 'filter':
            return f'py.list({a(1)}).filter({a(0)})' if (self.uses_py or True) and not self.set_py() else ''
        if name == 'map':
            self.uses_py = True
            return f'py.list({a(1)}).map({a(0)})'
        if name == 'reversed':
            self.uses_py = True
            return f'py.list({a(0)}).reverse()'
        if name == 'datetime':
            self.uses_py = True
            return f'py.datetime({self.args(args, [], scope)})'
        if name == 'date' and not (scope.kind_of(name) or scope.is_param_upstream(name)):
            self.uses_py = True
            return f'py.date({self.args(args, [], scope)})'
        if name == 'time':
            vals = [self.expr(x, scope) for x in args] + ['0'] * (3 - len(args))
            return f'new TimeSpan({", ".join(vals[:3])})'
        if name == 'timedelta':
            self.uses_py = True
            if kwargs and not args:
                parts = ', '.join(f'{kw.arg}: {self.expr(kw.value, scope)}' for kw in kwargs)
                return f'py.timedelta({{ {parts} }})'
            if len(args) == 1 and not kwargs:
                return f'py.timedelta({{ days: {a(0)} }})'
            parts = []
            for i, x in enumerate(args):
                parts.append(f'{["days", "seconds", "microseconds", "milliseconds", "minutes", "hours", "weeks"][i]}: {self.expr(x, scope)}')
            parts += [f'{kw.arg}: {self.expr(kw.value, scope)}' for kw in kwargs]
            return f'py.timedelta({{ {", ".join(parts)} }})'
        if name == 'deque':
            self.uses_py = True
            maxlen = next((self.expr(kw.value, scope) for kw in kwargs if kw.arg == 'maxlen'), 'null')
            return f'py.deque({a(0) if args else "[]"}, {maxlen})'
        if name == 'super':
            return 'super'
        if name == 'bytes':
            return f'Buffer.from({a(0)}, "utf-8")' if args else 'new Uint8Array()'
        if name == 'list' and len(args) == 1 and isinstance(args[0], ast.Call) and isinstance(args[0].func, ast.Name) and args[0].func.id == 'bytes':
            return a(0)
        if name in PY_EXCEPTIONS:
            return self.exception(node, scope)
        if name == 'RegressionTestException':
            return f'new RegressionTestException({self.args(args, kwargs, scope)})'
        if name in ('Decimal', 'Decimal.Parse'):
            return f'Number({a(0)})' if args else '0'
        if name in self.module_classes or name[:1].isupper():
            # constructor of a managed type or of a local class
            ctor_params = None
            if kwargs and name in self.module_classes and '__init__' in self.py_signatures:
                ctor_params = self.py_signatures['__init__']
            elif kwargs and name in GLOBAL_NAMES or kwargs and TYPE_RENAMES.get(name) in GLOBAL_NAMES:
                over = overloads(TYPE_RENAMES.get(name, name), '', ctor=True)
                picked = self.pick_overload(over, len(args), [kw.arg for kw in kwargs if kw.arg], args)
                ctor_params = picked.get('params') if picked else None
            return f'new {self.name_expr(name, scope)}({self.args(args, kwargs, scope, ctor_params)})'
        # local function
        return f'{ident(name)}({self.args(args, kwargs, scope)})'

    def set_py(self):
        self.uses_py = True
        return False

    ENUMERABLE_RETURNS = {'System.Collections.Generic.List`1', 'System.Collections.Generic.IEnumerable`1', 'System.Collections.Generic.IList`1',
                          'System.Collections.Generic.IReadOnlyList`1', 'System.Collections.Generic.IReadOnlyCollection`1'}

    def static_methods_of(self, cls_name):
        """@staticmethod names of a module class and its module bases"""
        out, seen = set(), set()
        while cls_name and cls_name not in seen:
            seen.add(cls_name)
            out |= self.class_static_methods.get(cls_name, set())
            cls_name = self.class_bases_all.get(cls_name)
        return out

    def static_class_of(self, cls_name, method):
        seen = set()
        while cls_name and cls_name not in seen:
            seen.add(cls_name)
            if method in self.class_static_methods.get(cls_name, set()):
                return ident(cls_name)
            cls_name = self.class_bases_all.get(cls_name)
        return ident(cls_name or '')

    def returns_enumerable(self, node, scope):
        """the call returns a managed list (order_factory.combo_limit_order(...)): `a + b` concatenates, not op_Addition"""
        if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)):
            return False
        recv = node.func.value
        if isinstance(recv, ast.Name) and recv.id == 'self' and scope.cls and scope.cls.owner_type:
            r = resolve_member(scope.cls.owner_type, node.func.attr)
        else:
            t = self.api_prop_type(recv, scope)
            r = resolve_member_of(t, node.func.attr) if t else None
        if not r or r[0] != 'method':
            return False
        ret = (r[2] or {}).get('returns') or {}
        return isinstance(ret, dict) and (ret.get('n') in self.ENUMERABLE_RETURNS or bool(ret.get('arr')))

    def api_prop_type(self, node, scope):
        """the manifest type of `self.<api property>` (self.market_hours_database → MarketHoursDatabase), None when unknown"""
        if not (isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name)):
            return None
        if node.value.id == 'self':
            if not (scope.cls and scope.cls.owner_type):
                return None
            member = resolve_member(scope.cls.owner_type, node.attr)
        else:
            ptype = scope.param_type(node.value.id)
            t = type_info(ptype) if ptype and ptype in GLOBAL_NAMES else None
            member = resolve_member_of(t, node.attr) if t else None
        if not member or member[0] not in ('prop', 'field'):
            return None
        ref = (member[2] or {}).get('type') or {}
        return type_info_by_full(ref.get('n')) if isinstance(ref, dict) else None

    def is_type_name(self, node):
        """the expression names a type (a type argument of a generic method): a module/imported class or a manifest class/interface"""
        if not isinstance(node, ast.Name):
            return False
        if node.id in self.module_classes or node.id in self.imported_classes:
            return True
        name = TYPE_RENAMES.get(node.id, node.id)
        return name in GLOBAL_NAMES and (type_info(name) or {}).get('kind') in ('class', 'interface')

    def method_call(self, func, node, scope):
        attr = func.attr
        recv = func.value
        args = node.args
        kwargs = node.keywords
        recv_text = ast.unparse(recv)
        a = lambda i: self.expr(args[i], scope)
        def py(fn, *extra):
            self.uses_py = True
            return f'py.{fn}({", ".join([self.expr(recv, scope)] + [self.expr(x, scope) for x in args] + list(extra))})'
        if isinstance(recv, ast.Name) and recv.id == 'Object' and attr in ('ReferenceEquals', 'reference_equals') and len(args) == 2:
            return f'({a(0)} === {a(1)})'
        if isinstance(recv, ast.Name) and recv.id == 'self' and attr in ('debug', 'log', 'error', 'quit') and len(args) == 1 and not kwargs and not self.is_stringish(args[0]):
            # Python's Debug(PyObject) stringifies anything; the managed overloads take string/number
            self.uses_py = True
            return f'this.{attr}(py.str({a(0)}))'
        if isinstance(recv, ast.Name) and recv.id == 'self' and scope.cls and scope.cls.owner_type and len(args) == 1 and not kwargs:
            over = overloads(scope.cls.owner_type, attr)
            if over and isinstance(args[0], (ast.List, ast.Tuple, ast.ListComp)) and any(m.get('params') and m['params'][-1].get('params') for m in over) \
                    and norm(attr) not in {norm(m) for m in scope.cls.methods_defined()}:
                # `emit_insights([a, b])` → EmitInsights(params Insight[]): spread the list
                return f'this.{member_name(attr, scope.cls.owner_type)}(...{self.expr(args[0], scope)})'
        # string literal methods
        if isinstance(recv, ast.Constant) and isinstance(recv.value, str):
            if attr == 'join':
                self.uses_py = True
                return f'py.list({a(0)}).join({self.expr(recv, scope)})'
            if attr == 'format':
                self.uses_py = True
                return f'py.format({self.expr(recv, scope)}, {self.args(args, [], scope)})'
        is_static_recv = static_owner(recv) is not None and not (isinstance(recv, ast.Name) and (scope.kind_of(recv.id) or scope.is_param_upstream(recv.id) or recv.id in scope.loop_vars)) \
            or isinstance(recv, ast.Name) and recv.id in ('datetime', 'date', 'time', 'timedelta', 'np', 'numpy', 'math', 'os', 'sys', 'base64', 'pd', 'pandas', 'json', 're', 'random', 'itertools', 'collections') \
            and not scope.kind_of(recv.id)  # Python runtime modules/classes: datetime.combine(...) is not PositionExtensions.Combine
        # extension method called Python-style on the value: status.is_fill() → OrderExtensions.isFill(status). Names that are also
        # instance members somewhere are only rewritten when the receiver reads like a value of the enum (`order_event.status.is_closed()`)
        ext = EXTENSION_METHODS.get(norm(attr))
        if ext is None and norm(attr) in ENUM_EXTENSION_METHODS and isinstance(recv, ast.Attribute) and enum_first[norm(attr)].endswith(recv.attr):
            ext = ENUM_EXTENSION_METHODS[norm(attr)]
        if ext and not kwargs and not is_static_recv and not (isinstance(recv, ast.Name) and recv.id == 'self') \
                and not (scope.cls and attr in scope.cls.methods_defined()) and attr not in self.py_signatures:
            owner, js = ext
            return f'{owner}.{js}({", ".join([self.expr(recv, scope)] + [self.expr(x, scope) for x in args])})'
        if attr == 'splitlines' and not args and not kwargs:
            return py('splitlines')
        if attr in ('append',) and not kwargs and len(args) == 1:
            return f'{self.expr(recv, scope)}.push({a(0)})'
        if attr == 'extend' and len(args) == 1:
            self.uses_py = True
            return f'{self.expr(recv, scope)}.push(...py.list({a(0)}))'
        if attr == 'insert' and len(args) == 2:
            return f'{self.expr(recv, scope)}.splice({a(0)}, 0, {a(1)})'
        if attr == 'appendleft' and len(args) == 1:
            return f'{self.expr(recv, scope)}.appendleft({a(0)})'
        if attr == 'popleft':
            return f'{self.expr(recv, scope)}.shift()'
        if attr == 'pop':
            if not args:
                return f'{self.expr(recv, scope)}.pop()'
            if len(args) == 1 and isinstance(args[0], ast.Constant) and args[0].value == 0:
                return f'{self.expr(recv, scope)}.shift()'
            return py('pop')
        if attr in ('items', 'keys', 'values') and not args:
            return py(attr)
        is_type_arg = lambda n: isinstance(n, ast.Name) and (n.id in self.module_classes or n.id in self.imported_classes
                                                              or (n.id in GLOBAL_NAMES and (type_info(n.id) or {}).get('kind') == 'class'))
        if attr == 'get' and 1 <= len(args) <= 2 and not kwargs and not (isinstance(recv, ast.Name) and recv.id == 'self') \
                and not (scope.cls and 'get' in scope.cls.methods_defined()) and not is_type_arg(args[0]):  # data.get(LinkedData) is Get<T>()
            # dict.get / managed dictionary TryGetValue semantics: None when the key is missing (the managed indexer throws)
            return py('get')
        if attr in ('isdigit', 'isalpha', 'isalnum', 'isnumeric', 'isspace', 'isupper', 'islower') and not args and not kwargs:
            return py(attr)
        if attr == 'timestamp' and not args and not kwargs and self.looks_like_date(recv):
            return py('timestamp')
        if attr == 'update' and len(args) == 1 and not kwargs and self.is_collection(recv, scope):
            self.uses_py = True
            return f'py.update({self.expr(recv, scope)}, {self.expr(args[0], scope)})'  # set.update(iterable) / dict.update(mapping)
        if attr == 'join' and isinstance(recv, ast.Attribute) and isinstance(recv.value, ast.Name) and recv.value.id == 'os' and recv.attr == 'path':
            self.uses_py = True
            return f'py.pathJoin({", ".join(self.expr(a, scope) for a in args)})'
        if attr in ('b64encode', 'b64decode') and isinstance(recv, ast.Name) and recv.id == 'base64' and len(args) == 1:
            self.uses_py = True
            return f'py.{attr}({self.expr(args[0], scope)})'
        if attr == 'encode' and len(args) <= 1 and not kwargs and (isinstance(recv, ast.Constant) and isinstance(recv.value, str) or self.looks_like_string(recv)):
            enc = self.expr(args[0], scope) if args else '"utf-8"'
            return f'Buffer.from({self.expr(recv, scope)}, {enc} as BufferEncoding)'
        if attr == 'decode' and len(args) <= 1 and not kwargs:
            self.uses_py = True
            return f'py.decode({self.expr(recv, scope)})'
        if attr == 'setdefault':
            return py('setdefault')
        if attr == 'remove' and len(args) == 1 and not kwargs:
            return py('remove')
        if attr == 'copy' and not args:
            return py('copy')
        if attr == 'count' and len(args) == 1:
            return py('countOf')
        if attr == 'index' and len(args) == 1:
            return py('indexOf')
        if attr == 'sort':
            key = next((self.expr(kw.value, scope) for kw in kwargs if kw.arg == 'key'), None)
            rev = next((self.expr(kw.value, scope) for kw in kwargs if kw.arg == 'reverse'), 'false')
            self.uses_py = True
            r = self.expr(recv, scope)
            return f'{r}.splice(0, {r}.length, ...py.sorted({r}, {key or "null"}, {rev}))'
        if attr in ('strip', 'lstrip', 'rstrip') and not args:
            return f'{self.expr(recv, scope)}.{ {"strip": "trim", "lstrip": "trimStart", "rstrip": "trimEnd"}[attr] }()'
        if attr == 'lower' and not args:
            return f'{self.expr(recv, scope)}.toLowerCase()'
        if attr == 'upper' and not args:
            return f'{self.expr(recv, scope)}.toUpperCase()'
        if attr in ('startswith', 'endswith') and len(args) == 1:
            return f'{self.expr(recv, scope)}.{"startsWith" if attr == "startswith" else "endsWith"}({a(0)})'
        if attr == 'replace' and len(args) == 2 and not kwargs and not self.looks_like_date(recv):
            return f'{self.expr(recv, scope)}.replaceAll({a(0)}, {a(1)})'
        if attr == 'replace' and kwargs and self.looks_like_date(recv):
            kws = [kw for kw in kwargs if kw.arg != 'tzinfo']  # dates carry no time zone on this side
            if not kws:
                return self.expr(recv, scope)
            self.uses_py = True
            parts = ', '.join(f'{kw.arg}: {self.expr(kw.value, scope)}' for kw in kws)
            return f'py.replace({self.expr(recv, scope)}, {{ {parts} }})'
        if attr == 'format':
            self.uses_py = True
            return f'py.format({self.expr(recv, scope)}, {self.args(args, [], scope)})'
        if attr == 'split' and not args:
            return f'{self.expr(recv, scope)}.split(/\\s+/)'
        if attr in ('strftime',) and len(args) == 1:
            return py('strftime')
        if attr == 'sort_index' and not args:
            ascending = not any(kw.arg == 'ascending' and isinstance(kw.value, ast.Constant) and kw.value.value is False for kw in kwargs)
            self.uses_py = True
            return f'py.sorted({self.expr(recv, scope)}, (x: any) => x.endTime{"" if ascending else ", true"})'
        if attr == 'total_seconds' and not args:
            return f'{self.expr(recv, scope)}.totalSeconds'
        if attr == 'date' and not args and not kwargs:
            self.uses_py = True
            return f'py.dateOf({self.expr(recv, scope)})'
        if attr == 'time' and not args and not kwargs:
            self.uses_py = True
            return f'py.timeOfDay({self.expr(recv, scope)})'
        if attr == 'weekday' and not args:
            self.uses_py = True
            return f'py.weekday({self.expr(recv, scope)})'
        if attr == 'isoformat' and not args:
            return f'{self.expr(recv, scope)}.toISOString().slice(0, 19)'
        if attr == 'add' and len(args) == 1 and isinstance(recv, ast.Name) and recv.id in scope.set_like:
            return f'{self.expr(recv, scope)}.add({a(0)})'
        if attr == 'update' and isinstance(recv, ast.Name) and recv.id in scope.set_like:
            self.uses_py = True
            return f'py.list({a(0)}).forEach((v) => {self.expr(recv, scope)}.add(v))'
        # numpy/pandas
        if isinstance(recv, ast.Name) and recv.id in ('np', 'numpy'):
            if attr in ('float64', 'float32', 'float', 'int64', 'int32', 'int'):
                return f'Number({a(0)})'
            if attr in ('sqrt', 'log', 'exp', 'abs', 'floor', 'ceil', 'round', 'sign', 'log10', 'log2'):
                return f'Math.{attr}({self.args(args, [], scope)})'
            if attr in ('mean', 'std', 'sum', 'array', 'max', 'min', 'prod', 'cumsum', 'diff', 'var', 'median'):
                self.uses_py = True
                return f'py.np.{attr}({self.args(args, [], scope)})'
            if attr == 'isnan':
                return f'Number.isNaN({a(0)})'
            raise Todo(f'{recv.id}.{attr}(...) (numpy)')
        if isinstance(recv, ast.Name) and recv.id in ('pd', 'pandas'):
            raise Todo(f'{recv.id}.{attr}(...) (pandas)')
        if isinstance(recv, ast.Name) and recv.id == 'math':
            return f'Math.{ {"floor": "floor", "ceil": "ceil", "sqrt": "sqrt", "log": "log", "exp": "exp", "pow": "pow", "fabs": "abs", "isnan": "isNaN", "isclose": "isclose"}.get(attr, attr) }({self.args(args, [], scope)})' if attr != 'isnan' else f'Number.isNaN({a(0)})'
        if isinstance(recv, ast.Name) and recv.id == 'json':
            return f'JSON.{ {"dumps": "stringify", "loads": "parse"}.get(attr, attr) }({self.args(args, [], scope)})'
        if isinstance(recv, ast.Name) and recv.id == 'datetime' and attr == 'strptime':
            self.uses_py = True
            return f'py.strptime({self.args(args, [], scope)})'
        if isinstance(recv, ast.Name) and recv.id == 'datetime' and attr in ('now', 'utcnow', 'today'):
            return 'new Date()'
        if isinstance(recv, ast.Name) and recv.id == 'random':
            return {'random': 'Math.random()', 'randint': f'Math.floor(Math.random() * ({self.args(args, [], scope).replace(", ", " - ") if len(args) == 2 else "1"} + 1))'}.get(attr, self.todo(f'random.{attr}', node))
        if attr == 'get_level_values' and isinstance(recv, ast.Attribute) and recv.attr == 'index' and len(args) == 1 and isinstance(args[0], ast.Constant):
            level = {'time': 'endTime', 'symbol': 'symbol', 'expiry': 'expiry', 'strike': 'strike', 'type': 'optionRight'}.get(str(args[0].value).lower(), camel(str(args[0].value)))
            self.uses_py = True
            return f'py.list({self.expr(recv.value, scope)}).map((row: any) => row.{level})'  # pandas MultiIndex level → one value per row
        if isinstance(recv, ast.Name) and recv.id == 'itertools':
            if attr == 'groupby' and 1 <= len(args) <= 2:
                self.uses_py = True
                return f'py.groupby({self.args(args, kwargs, scope, [{"name": "iterable"}, {"name": "key"}])})'
            if attr == 'chain':
                return f'[{", ".join("..." + self.expr(a, scope) for a in args)}]'
            raise Todo(f'itertools.{attr}')
        if isinstance(recv, ast.Name) and recv.id == 'time' and attr == 'sleep':
            return '/* time.sleep removed */ undefined'
        if self.json_alias and isinstance(recv, ast.Attribute) and isinstance(recv.value, ast.Name) and recv.value.id == self.json_alias and recv.attr == 'JsonConvert':
            # Newtonsoft through pythonnet: JSON.stringify serializes managed proxies with Newtonsoft (toJSON)
            if attr in ('serialize_object', 'SerializeObject') and args:
                return f'JSON.stringify({a(0)})'
            if attr in ('deserialize_object', 'DeserializeObject') and args:
                return f'JSON.parse({a(len(args) - 1)})'
        if attr == 'clear' and not args and not kwargs and (self.is_js_array(recv, scope) or self.is_collection(recv, scope)):
            return py('clear')  # list.clear() on a JS array
        if attr == 'where' and len(args) == 1 and isinstance(args[0], ast.Lambda) and not kwargs and not (isinstance(recv, ast.Name) and recv.id == 'self'):
            self.uses_py = True
            return f'py.list({self.expr(recv, scope)}).filter({self.expr(args[0], scope)})'  # LINQ Where through pythonnet → array filter
        # `self.market_hours_database.get_database_symbol_key(x)`: a static method reached through an instance property
        recv_type = self.api_prop_type(recv, scope)
        if recv_type:
            r = resolve_member_of(recv_type, attr)
            if r and r[0] == 'method' and r[2].get('static') and recv_type['fullName'] in FULL_TO_GLOBAL:
                return f'{FULL_TO_GLOBAL[recv_type["fullName"]]}.{r[1]}({self.args(args, kwargs, scope)})'
        # the managed API: resolve overload for keyword arguments
        params = None
        owner = None
        if isinstance(recv, ast.Name) and recv.id == 'self' and scope.cls:
            owner = scope.cls.owner_type
        elif isinstance(recv, ast.Name) and (recv.id in GLOBAL_NAMES or recv.id in TYPE_RENAMES):
            owner = TYPE_RENAMES.get(recv.id, recv.id)
        if kwargs:
            kwnames = [kw.arg for kw in kwargs if kw.arg]
            if attr in self.py_signatures and all(k in self.py_signatures[attr] and True or any(p['name'] == k for p in self.py_signatures[attr]) for k in kwnames):
                params = self.py_signatures[attr]
            else:
                candidates = overloads(owner, attr) if owner else [m for t in MANIFEST['types'] for m in t.get('methods', []) if norm(m['name']) == norm(attr)]
                picked = self.pick_overload(candidates, len(args), kwnames, args)
                params = picked.get('params') if picked else None
                if params is not None and picked.get('typeParams') and args and self.is_type_name(args[0]):
                    params = [{'name': '$type'}] + params  # self.add_data(Bitcoin, ticker, …): the type argument precedes the parameters
                if params is None and attr in self.py_signatures:
                    params = self.py_signatures[attr]
        callee = self.attribute(func, scope, callee=True)
        if isinstance(recv, ast.Name) and recv.id == 'self' and scope.cls and attr in self.static_methods_of(scope.cls.name):
            callee = f'{self.static_class_of(scope.cls.name, attr)}.{ident(attr)}'  # self.static_method(...) → ClassName.staticMethod(...)
        call = f'{callee}({self.args(args, kwargs, scope, params)})'
        if attr == 'history' and any(kw.arg == 'flatten' and isinstance(kw.value, ast.Constant) and kw.value.value is True for kw in kwargs):
            self.uses_py = True
            return f'py.flatten({call})'  # history(..., flatten=True): one row per data point of each collection/dictionary step
        return call

    def subscript(self, node, scope):
        value = node.value
        idx = node.slice
        container = self.expr(value, scope)
        if isinstance(idx, ast.Slice):
            self.uses_py = True
            lo = self.expr(idx.lower, scope) if idx.lower is not None else 'null'
            hi = self.expr(idx.upper, scope) if idx.upper is not None else 'null'
            if idx.step is not None:
                return f'py.slice({container}, {lo}, {hi}, {self.expr(idx.step, scope)})'
            if hi == 'null':
                return f'py.slice({container}, {lo})'
            return f'py.slice({container}, {lo}, {hi})'
        # generic type subscript used as a value (e.g. List[Symbol]) handled in call(); here a type → first arg
        if isinstance(value, ast.Name) and value.id in ('List', 'Dict', 'Optional', 'Tuple', 'Set', 'Union'):
            return 'any'
        key = self.expr(idx, scope)
        if isinstance(idx, ast.Constant) and isinstance(idx.value, int) and idx.value < 0:
            self.uses_py = True
            return f'py.at({container}, {key})'
        if isinstance(idx, ast.UnaryOp) and isinstance(idx.op, ast.USub):
            self.uses_py = True
            return f'py.at({container}, {key})'
        if self.is_numeric_index(idx):
            if self.is_js_array(value, scope):
                return f'{container}[{key}]'
            self.uses_py = True
            return f'py.getItem({container}, {key})'  # a managed IList has get(i), a JS array [i]: py.getItem does both
        if isinstance(idx, ast.Constant) and isinstance(idx.value, str):
            if self.is_custom_data(value, scope):
                return f'{container}.{camel(idx.value)}'
            self.uses_py = True
            return f'py.getItem({container}, {key})'
        if isinstance(idx, ast.Tuple):
            raise Todo('multi-dimensional index (pandas?)')
        # managed indexers, Maps, dynamic custom data properties: py.getItem dispatches on the container
        self.uses_py = True
        return f'py.getItem({container}, {key})'

    def is_numeric_index(self, idx):
        if isinstance(idx, ast.Constant) and isinstance(idx.value, int) and idx.value >= 0:
            return True
        if isinstance(idx, ast.Name) and re.fullmatch(r'i|j|k|n|idx|index|pos|i\d', idx.id):
            return True
        if isinstance(idx, ast.BinOp) and isinstance(idx.op, (ast.Add, ast.Sub, ast.Mult, ast.FloorDiv, ast.Mod)):
            return self.is_numeric_index(idx.left) or self.is_numeric_index(idx.right) or isinstance(idx.left, ast.Call)
        if isinstance(idx, ast.Call) and isinstance(idx.func, ast.Name) and idx.func.id in ('len', 'int'):
            return True
        return False

    def binop(self, op):
        return {'Add': '+', 'Sub': '-', 'Mult': '*', 'Div': '/', 'Mod': '%', 'Pow': '**', 'BitAnd': '&', 'BitOr': '|', 'BitXor': '^', 'LShift': '<<', 'RShift': '>>', 'FloorDiv': '/'}[op]

    def needs_runtime_arith(self, left, right):
        if isinstance(left, ast.Constant) or isinstance(right, ast.Constant):
            return False
        if isinstance(left, ast.JoinedStr) or isinstance(right, ast.JoinedStr):
            return False
        return self.looks_like_date(left) or self.looks_like_date(right) or self.looks_like_span(left) or self.looks_like_span(right)

    def looks_like_span(self, node):
        text = ast.unparse(node)
        return 'timedelta' in text or 'period' in text.lower() or text.endswith('.time') or 'span' in text.lower()

    def binop_expr(self, node, scope):
        op = type(node.op).__name__
        left = self.expr(node.left, scope)
        right = self.expr(node.right, scope)
        if op == 'Mod' and (isinstance(node.left, ast.Constant) and isinstance(node.left.value, str) or isinstance(node.left, ast.JoinedStr)):
            self.uses_py = True
            return f'py.percentFormat({left}, {right})'
        if op in ('Add', 'Sub', 'Mult', 'Div') and self.needs_runtime_arith(node.left, node.right):
            self.uses_py = True
            return f'py.{ {"Add": "add", "Sub": "sub", "Mult": "mul", "Div": "div"}[op] }({left}, {right})'
        if op == 'FloorDiv':
            return f'Math.floor({left} / {right})'
        if op == 'Mult' and (isinstance(node.left, ast.Constant) and isinstance(node.left.value, str) or isinstance(node.right, ast.Constant) and isinstance(node.right.value, str)):
            self.uses_py = True
            return f'py.mul({left}, {right})'
        if op == 'Add' and (self.is_js_array(node.left, scope) or self.is_js_array(node.right, scope)):
            self.uses_py = True
            return f'py.add({left}, {right})'  # list + list
        if op in ('Add', 'Sub') and (self.is_managed_operand(node.left, scope) or self.is_managed_operand(node.right, scope)):
            self.uses_py = True
            return f'py.{"add" if op == "Add" else "sub"}({left}, {right})'  # SecurityChanges + SecurityChanges: op_Addition through the bridge
        if op == 'Mult' and (isinstance(node.left, ast.List) or isinstance(node.right, ast.List)):
            self.uses_py = True
            return f'py.mul({left}, {right})'
        if op == 'Mod' and (self.looks_like_span(node.left) or self.looks_like_span(node.right) or self.needs_runtime_arith(node.left, node.right)):
            self.uses_py = True
            return f'py.mod({left}, {right})'  # timedelta % timedelta
        if op == 'Mod':
            return f'(({left} % {right}) + {right}) % {right}' if not isinstance(node.right, ast.Constant) or not isinstance(node.left, ast.Constant) else f'{left} % {right}'
        return f'({left} {self.binop(op)} {right})'

    def compare(self, node, scope):
        parts = []
        left_node = node.left
        left = self.expr(left_node, scope)
        for op, right_node in zip(node.ops, node.comparators):
            right = self.expr(right_node, scope)
            parts.append(self.compare_one(op, left_node, left, right_node, right, scope))
            left_node, left = right_node, right
        return parts[0] if len(parts) == 1 else '(' + ' && '.join(parts) + ')'

    def compare_one(self, op, ln, left, rn, right, scope):
        kind = type(op).__name__
        if kind in ('Is', 'IsNot'):
            is_type_call = lambda n: isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id == 'type' and len(n.args) == 1
            if is_type_call(ln) and not is_type_call(rn):
                r = f'{self.expr(ln.args[0], scope)} instanceof {right}'
                return r if kind == 'Is' else f'!({r})'
            if right == 'null' or left == 'null':
                return f'{left} {"==" if kind == "Is" else "!="} {right}'
            return f'{left} {"===" if kind == "Is" else "!=="} {right}'
        if kind in ('In', 'NotIn'):
            self.uses_py = True
            r = f'py.contains({right}, {left})'
            return r if kind == 'In' else f'!{r}'
        if kind in ('Eq', 'NotEq'):
            # a string literal against a managed object (`x.key == "?AAPL"`: Symbol.Equals(string)) needs py.eq; numbers, bools,
            # None and enum members compare with ===
            str_literal = lambda n: isinstance(n, ast.Constant) and isinstance(n.value, str)
            if (str_literal(ln) and not self.is_stringish(rn) and not self.looks_like_string(rn)) or (str_literal(rn) and not self.is_stringish(ln) and not self.looks_like_string(ln)):
                self.uses_py = True
                return f'py.eq({left}, {right})' if kind == 'Eq' else f'!py.eq({left}, {right})'
            num_literal = lambda n: isinstance(n, ast.Constant) and isinstance(n.value, (int, float)) and not isinstance(n.value, bool)
            if (num_literal(ln) and self.is_js_array(rn, scope)) or (num_literal(rn) and self.is_js_array(ln, scope)):
                self.uses_py = True  # `vega == 0` where vega is a list: never equal in Python, a type error for TypeScript
                return f'py.eq({left}, {right})' if kind == 'Eq' else f'!py.eq({left}, {right})'
            literal = lambda n: isinstance(n, ast.Constant) or (isinstance(n, ast.Attribute) and isinstance(n.value, ast.Name) and n.value.id in GLOBAL_NAMES and type_info(n.value.id) and type_info(n.value.id).get('kind') == 'enum')
            if literal(ln) or literal(rn) or (isinstance(ln, ast.Call) and isinstance(ln.func, ast.Name) and ln.func.id in ('len', 'str', 'int', 'float', 'type')) or (isinstance(rn, ast.Call) and isinstance(rn.func, ast.Name) and rn.func.id in ('len', 'str', 'int', 'float', 'type')):
                return f'{left} {"===" if kind == "Eq" else "!=="} {right}'
            self.uses_py = True
            return f'py.eq({left}, {right})' if kind == 'Eq' else f'!py.eq({left}, {right})'
        sym = {'Lt': '<', 'LtE': '<=', 'Gt': '>', 'GtE': '>='}[kind]
        return f'{left} {sym} {right}'

    def fstring(self, node, scope):
        out = []
        for v in node.values:
            if isinstance(v, ast.Constant):
                out.append(v.value.replace('\\', '\\\\').replace('`', '\\`').replace('${', '\\${'))
            elif isinstance(v, ast.FormattedValue):
                e = self.expr(v.value, scope)
                spec = None
                if v.format_spec is not None:
                    spec = ''.join(c.value if isinstance(c, ast.Constant) else '${' + self.expr(c.value, scope) + '}' for c in v.format_spec.values)
                if spec:
                    self.uses_py = True
                    spec_js = js_string(spec) if '${' not in spec else '`' + spec + '`'
                    out.append(f'${{py.fmt({e}, {spec_js})}}')
                elif self.looks_like_date(v.value) or v.conversion == 115:
                    self.uses_py = True
                    out.append(f'${{py.str({e})}}')
                else:
                    out.append(f'${{{e}}}')
        return '`' + ''.join(out) + '`'

    def comprehension(self, elt, generators, scope):
        inner = Scope(scope.cls, parent=scope)
        self.uses_py = True
        text = None
        for gi, g in enumerate(generators):
            it = self.iterable(g.iter, inner)
            target = self.loop_target(g.target, inner)
            chain = f'py.list({it})' if gi == 0 else f'py.list({it})'
            for cond in g.ifs:
                chain += f'.filter(({target}: any) => {self.cond(cond, inner)})'
            if text is None:
                text = chain
                first_target = target
            else:
                text = f'{text}.flatMap(({first_target}: any) => {chain}'
                first_target = target
        body = self.expr(elt, inner)
        depth = len(generators)
        if depth == 1:
            return f'{text}.map(({first_target}: any) => {body})'
        return f'{text}.map(({first_target}: any) => {body})' + ')' * (depth - 1)


class ClassCtx:
    def __init__(self, name, py_base, owner_type, api_members, module):
        self.name = name
        self.py_base = py_base
        self.owner_type = owner_type
        self.api_members = api_members
        self.fields = set()
        self.declared = set()
        self.static_attrs = set()
        self.array_fields = set()  # self.x fields assigned a JS array (list literal, comprehension, sorted(), ...) anywhere in the class
        self.collection_fields = {}  # self.x fields assigned a Set / Map (set(), dict(), {…}): attr → '$set' | '$dict'
        self.managed_fields = {}  # self.x fields assigned a managed value with user-defined operators (SecurityChanges.NONE): attr → type name
        self.module = module
        self._methods = None

    def methods_defined(self):
        if self._methods is None:
            self._methods = set()
            name, seen = self.name, set()
            while name and name not in seen:
                seen.add(name)
                self._methods |= self.module.class_methods.get(name, set())
                name = self.module.class_bases_all.get(name)
        return self._methods


def single_assigned(fn):
    """names bound exactly once in `fn`, by a plain `name = value` statement directly in its body (not inside if/for/try)"""
    bindings = defaultdict(int)
    def bind(t):
        if isinstance(t, ast.Name):
            bindings[t.id] += 1
        elif isinstance(t, (ast.Tuple, ast.List)):
            for e in t.elts:
                bind(e)
        elif isinstance(t, ast.Starred):
            bind(t.value)
    for n in ast.walk(fn):
        if isinstance(n, ast.Assign):
            for t in n.targets:
                bind(t)
        elif isinstance(n, (ast.AugAssign, ast.AnnAssign, ast.For, ast.comprehension, ast.NamedExpr)):
            bind(n.target)
        elif isinstance(n, ast.With):
            for item in n.items:
                if item.optional_vars is not None:
                    bind(item.optional_vars)
        elif isinstance(n, (ast.FunctionDef, ast.ClassDef)) and n is not fn:
            bindings[n.name] += 1
        elif isinstance(n, ast.ExceptHandler) and n.name:
            bindings[n.name] += 1
        elif isinstance(n, ast.Delete):
            for t in n.targets:
                bind(t)
    top = set()
    for st in fn.body:
        if isinstance(st, ast.Assign) and len(st.targets) == 1 and isinstance(st.targets[0], ast.Name):
            top.add(st.targets[0].id)
    return {name for name in top if bindings[name] == 1}


class Scope:
    def __init__(self, cls, parent=None):
        self.cls = cls
        self.parent = parent
        self.vars = {}
        self.param_types = {}  # parameter → TS type (annotation or override type): `changes: SecurityChanges`
        self.globals = set()  # names declared `global` in this function
        self.var_class = {}  # local variable → python class of the module it was constructed from
        self.loop_vars = []
        self.caught = None
        self.set_like = set()
        self.single = set()  # names assigned exactly once, by a top-level statement of the function (emitted as const)
        self.api_override = parent.api_override if parent else False  # inside a method overriding a managed member
        self._tmp = 0

    def is_module(self):
        return self.cls is None and self.parent is None

    def declare(self, name, param=False, const=False):
        if name in self.vars or self.is_param_upstream(name) or name in self.loop_vars:
            return False
        self.vars[name] = 'param' if param else 'const' if const else 'let'
        return True

    def is_param_upstream(self, name):
        p = self.parent
        while p:
            if name in p.vars or name in p.loop_vars:
                return True
            p = p.parent
        return False

    def push_loop_var(self, name):
        self.loop_vars.append(name)

    def pop_loop_var(self, name):
        if name in self.loop_vars:
            self.loop_vars.remove(name)

    def class_of(self, name):
        s = self
        while s:
            if name in s.var_class:
                return s.var_class[name]
            s = s.parent
        return None

    def kind_of(self, name):
        s = self
        while s:
            if name in s.vars:
                return s.vars[name]
            s = s.parent
        return None

    def declared_globals(self):
        s, out = self, set()
        while s:
            out |= s.globals
            s = s.parent
        return out

    def param_type(self, name):
        s = self
        while s:
            if name in s.param_types:
                return s.param_types[name]
            s = s.parent
        return None

    def loop_vars_or_locals(self):
        return set(self.loop_vars) | {k for k, v in self.vars.items() if v != 'const'}

    def temp(self):
        self._tmp += 1
        return f'_tmp{self._tmp}'

    def declarations(self, indent):
        names = [ident(n) for n, k in self.vars.items() if k == 'let']
        return [f'{indent}let {n}: any;' for n in names] if names else []


def port(name, force=False, to_stdout=False, done=None):
    done = done if done is not None else set()
    if name in done:
        return
    done.add(name)
    src_path = os.path.join(PY_DIR, name + '.py')
    if not os.path.exists(src_path):
        print(f'no such Python algorithm: {src_path}', file=sys.stderr)
        return
    mod = Module(name, open(src_path, encoding='utf-8').read())
    text = mod.translate()
    if name in CATALOG:
        out_dir = os.path.join(PARITY, name)
        out_path = os.path.join(out_dir, 'main.ts')
    else:
        out_dir = os.path.join(PARITY, '_lib')
        out_path = os.path.join(out_dir, name + '.ts')
    if to_stdout:
        sys.stdout.write(text)
    else:
        if os.path.exists(out_path) and MANUAL_MARK in open(out_path, encoding='utf-8').read(400):
            print(f'hand edited, kept: {os.path.relpath(out_path, REPO)}', file=sys.stderr)
        elif os.path.exists(out_path) and not force:
            print(f'exists (use --force): {os.path.relpath(out_path, REPO)}', file=sys.stderr)
        else:
            os.makedirs(out_dir, exist_ok=True)
            open(out_path, 'w', encoding='utf-8').write(text)
            print(f'{os.path.relpath(out_path, REPO)}: {len(text.splitlines())} lines, {len(mod.todos)} TODO', file=sys.stderr)
            for t in mod.todos:
                print(f'    {t}', file=sys.stderr)
            for t in mod.notes:
                print(f'    note: {t}', file=sys.stderr)
    for dep in mod.deps:
        port(dep, force=force, to_stdout=to_stdout, done=done)


if __name__ == '__main__':
    argv = [a for a in sys.argv[1:] if not a.startswith('--')]
    force = '--force' in sys.argv
    to_stdout = '--stdout' in sys.argv
    for n in argv:
        port(n, force=force, to_stdout=to_stdout)
