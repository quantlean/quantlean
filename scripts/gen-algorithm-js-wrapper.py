#!/usr/bin/env python3
"""
Generates lean/Lean.Node/Wrappers/AlgorithmJsWrapper.cs from LEAN's AlgorithmPythonWrapper.cs.

The Python wrapper delegates ~80 IAlgorithm members to the managed base algorithm and routes the user hooks to Python;
this script keeps the delegating members verbatim and rewrites constructor, hooks and Python-only helpers for JavaScript.

    python3 scripts/gen-algorithm-js-wrapper.py
"""
import re, pathlib, sys

root = pathlib.Path(__file__).resolve().parent.parent
src = root / 'lean/upstream/AlgorithmFactory/Python/Wrappers/AlgorithmPythonWrapper.cs'
dst = root / 'lean/Lean.Node/Wrappers/AlgorithmJsWrapper.cs'
lines = src.read_text().splitlines()

def find_member(name_pattern):
    """index of the line declaring the member and index of its closing brace line (or same line for expression bodies)"""
    rx = re.compile(r'^\s*public .*\b' + name_pattern + r'\s*\(')
    for i, line in enumerate(lines):
        if rx.match(line) and not line.strip().startswith('///'):
            if '=>' in line and line.rstrip().endswith(';'):
                return i, i
            depth = 0
            started = False
            for j in range(i, len(lines)):
                depth += lines[j].count('{') - lines[j].count('}')
                if '{' in lines[j]:
                    started = True
                if started and depth == 0:
                    return i, j
    raise SystemExit(f'member {name_pattern} not found')

def doc_start(i):
    """include the preceding /// comment block and attributes"""
    while i > 0 and (lines[i-1].strip().startswith('///') or lines[i-1].strip().startswith('[')):
        i -= 1
    return i

# members whose body is rewritten (hooks + python-only helpers); OnEndOfDay has two overloads
rewrites = {}
hook_bodies = {
    'OnBrokerageDisconnect': ('void', '', 'onBrokerageDisconnect', ''),
    'OnBrokerageMessage': ('void', 'BrokerageMessageEvent messageEvent', 'onBrokerageMessage', 'messageEvent'),
    'OnBrokerageReconnect': ('void', '', 'onBrokerageReconnect', ''),
    'OnData': ('void', 'Slice slice', 'onData', 'slice'),
    'OnSplits': ('void', 'Splits splits', 'onSplits', 'splits'),
    'OnDividends': ('void', 'Dividends dividends', 'onDividends', 'dividends'),
    'OnDelistings': ('void', 'Delistings delistings', 'onDelistings', 'delistings'),
    'OnSymbolChangedEvents': ('void', 'SymbolChangedEvents symbolsChanged', 'onSymbolChangedEvents', 'symbolsChanged'),
    'OnEndOfAlgorithm': ('void', '', 'onEndOfAlgorithm', ''),
    'OnMarginCallWarning': ('void', '', 'onMarginCallWarning', ''),
    'OnOrderEvent': ('void', 'OrderEvent newEvent', 'onOrderEvent', 'newEvent'),
    'OnAssignmentOrderEvent': ('void', 'OrderEvent assignmentEvent', 'onAssignmentOrderEvent', 'assignmentEvent'),
    'OnSecuritiesChanged': ('void', 'SecurityChanges changes', 'onSecuritiesChanged', 'changes'),
    'OnFrameworkSecuritiesChanged': ('void', 'SecurityChanges changes', 'onFrameworkSecuritiesChanged', 'changes'),
    'OnFrameworkData': ('void', 'Slice slice', 'onFrameworkData', 'slice'),
    'OnWarmupFinished': ('void', '', 'onWarmupFinished', ''),
    'Initialize': ('void', '', 'initialize', ''),
}

out = []
skip_until = -1
ctor_start, ctor_end = find_member('AlgorithmPythonWrapper')
ctor_start = doc_start(ctor_start)

# collect ranges to replace
ranges = {}
for name in hook_bodies:
    s, e = find_member(name)
    ranges[doc_start(s)] = (e, name)
for name in ['OnEndOfDay', 'OnMarginCall', 'OnCommand', 'ToString', 'Dispose', 'SetObjectStore', 'TryConvert<T>']:
    rx = name.replace('<T>', r'<T>')
    # all overloads
    r = re.compile(r'^\s*(public|private) .*\b' + re.escape(name) + r'\s*\(')
    for i, line in enumerate(lines):
        if r.match(line):
            s, e = i, None
            if '=>' in line and line.rstrip().endswith(';'):
                e = i
            else:
                depth = 0; started = False
                for j in range(i, len(lines)):
                    depth += lines[j].count('{') - lines[j].count('}')
                    if '{' in lines[j]: started = True
                    if started and depth == 0:
                        e = j; break
            ranges[doc_start(s)] = (e, name)
ranges[ctor_start] = (ctor_end, '__ctor__')

i = 0
while i < len(lines):
    if i in ranges:
        e, name = ranges[i]
        if name == '__ctor__':
            out.append('        //// CONSTRUCTOR ////')
        elif name in hook_bodies:
            ret, params, js, args = hook_bodies[name]
            call_args = (', ' + args) if args else ''
            base_args = args
            out.append('        /// <summary>')
            out.append(f'        /// {name}: routed to the JS algorithm when it defines <c>{js}</c>, otherwise to the managed base')
            out.append('        /// </summary>')
            out.append(f'        public {ret} {name}({params})')
            out.append('        {')
            out.append(f'            if (_has{name}) InvokeJs("{js}"{call_args});')
            out.append(f'            else _baseAlgorithm.{name}({base_args});')
            out.append('        }')
        else:
            out.append(f'        //// {name} ////')
        i = e + 1
        continue
    out.append(lines[i])
    i += 1

text = '\n'.join(out) + '\n'

text = text.replace('using Python.Runtime;\n', '')
text = text.replace('using QuantConnect.Python;\n', 'using QuantConnect.Node.Bridge;\nusing System.Linq;\nusing System.Runtime.InteropServices.JavaScript;\n')
text = text.replace('namespace QuantConnect.AlgorithmFactory.Python.Wrappers', 'namespace QuantConnect.Node.Wrappers')
text = re.sub(r'public class AlgorithmPythonWrapper : BasePythonWrapper<IAlgorithm>, IAlgorithm\w*', 'public class AlgorithmJsWrapper : IAlgorithmWrapper', text)
text = text.replace('AlgorithmPythonWrapper', 'AlgorithmJsWrapper')
text = re.sub(r'\n        private (readonly )?dynamic _on\w+;', '', text)
text = text.replace('''        /// <summary>
        /// True if the underlying python algorithm implements "OnEndOfDay"
        /// </summary>
        public bool IsOnEndOfDayImplemented { get; }

        /// <summary>
        /// True if the underlying python algorithm implements "OnEndOfDay(symbol)"
        /// </summary>
        public bool IsOnEndOfDaySymbolImplemented { get; }
''', '''        /// <summary>
        /// True if the JS algorithm implements "onEndOfDay()" (no parameters)
        /// </summary>
        public bool IsOnEndOfDayImplemented { get; }

        /// <summary>
        /// True if the JS algorithm implements "onEndOfDay(symbol)"
        /// </summary>
        public bool IsOnEndOfDaySymbolImplemented { get; }

        /// <summary>
        /// The JS algorithm instance
        /// </summary>
        public JSObject Instance { get; }
''')

ctor = '''        private readonly bool _hasInitialize;
        private readonly bool _hasOnData;
        private readonly bool _hasOnFrameworkData;
        private readonly bool _hasOnBrokerageDisconnect;
        private readonly bool _hasOnBrokerageMessage;
        private readonly bool _hasOnBrokerageReconnect;
        private readonly bool _hasOnSplits;
        private readonly bool _hasOnDividends;
        private readonly bool _hasOnDelistings;
        private readonly bool _hasOnSymbolChangedEvents;
        private readonly bool _hasOnEndOfAlgorithm;
        private readonly bool _hasOnMarginCall;
        private readonly bool _hasOnMarginCallWarning;
        private readonly bool _hasOnOrderEvent;
        private readonly bool _hasOnCommand;
        private readonly bool _hasOnAssignmentOrderEvent;
        private readonly bool _hasOnSecuritiesChanged;
        private readonly bool _hasOnFrameworkSecuritiesChanged;
        private readonly bool _hasOnWarmupFinished;

        /// <summary>
        /// Wraps a JavaScript algorithm instance (a subclass of the QCAlgorithm proxy) around its managed base algorithm.
        /// Hooks defined on the JS side are invoked there, everything else is delegated to the managed instance.
        /// </summary>
        /// <param name="instance">The JS object</param>
        /// <param name="baseAlgorithm">The managed QCAlgorithm created for the JS object</param>
        public AlgorithmJsWrapper(JSObject instance, QCAlgorithm baseAlgorithm)
        {
            Instance = instance ?? throw new ArgumentNullException(nameof(instance));
            _baseAlgorithm = baseAlgorithm ?? throw new ArgumentNullException(nameof(baseAlgorithm));

            _hasInitialize = Host.HasMember(instance, "initialize");
            _hasOnData = Host.HasMember(instance, "onData");
            _hasOnFrameworkData = Host.HasMember(instance, "onFrameworkData");
            _hasOnBrokerageDisconnect = Host.HasMember(instance, "onBrokerageDisconnect");
            _hasOnBrokerageMessage = Host.HasMember(instance, "onBrokerageMessage");
            _hasOnBrokerageReconnect = Host.HasMember(instance, "onBrokerageReconnect");
            _hasOnSplits = Host.HasMember(instance, "onSplits");
            _hasOnDividends = Host.HasMember(instance, "onDividends");
            _hasOnDelistings = Host.HasMember(instance, "onDelistings");
            _hasOnSymbolChangedEvents = Host.HasMember(instance, "onSymbolChangedEvents");
            _hasOnEndOfAlgorithm = Host.HasMember(instance, "onEndOfAlgorithm");
            _hasOnMarginCall = Host.HasMember(instance, "onMarginCall");
            _hasOnMarginCallWarning = Host.HasMember(instance, "onMarginCallWarning");
            _hasOnOrderEvent = Host.HasMember(instance, "onOrderEvent");
            _hasOnCommand = Host.HasMember(instance, "onCommand");
            _hasOnAssignmentOrderEvent = Host.HasMember(instance, "onAssignmentOrderEvent");
            _hasOnSecuritiesChanged = Host.HasMember(instance, "onSecuritiesChanged");
            _hasOnFrameworkSecuritiesChanged = Host.HasMember(instance, "onFrameworkSecuritiesChanged");
            _hasOnWarmupFinished = Host.HasMember(instance, "onWarmupFinished");

            if (Host.HasMember(instance, "onEndOfDay"))
            {
                // like Python, JS cannot overload: the declared parameter count selects which end-of-day hook is implemented
                var arity = Host.MemberArity(instance, "onEndOfDay");
                if (arity == 0) IsOnEndOfDayImplemented = true;
                else IsOnEndOfDaySymbolImplemented = true;
            }
        }

        /// <summary>
        /// Invokes a hook on the JS instance; managed arguments are encoded for the proxies
        /// </summary>
        private object InvokeJs(string name, params object[] args)
        {
            var encoded = new object[args.Length];
            for (var i = 0; i < args.Length; i++) encoded[i] = Bridge.Marshal.Encode(args[i]);
            return Bridge.Marshal.DecodeJsResult(Bridge.Marshal.GuardJsCall(() => Host.InvokeMember(Instance, name, encoded)));
        }
'''
text = text.replace('        //// CONSTRUCTOR ////', ctor)

text = text.replace('        //// OnEndOfDay ////\n\n        //// OnEndOfDay ////', '''        /// <summary>
        /// End of a trading day event handler (deprecated form without symbol)
        /// </summary>
        [Obsolete("This method is deprecated. Please use this overload: OnEndOfDay(Symbol symbol)")]
        public void OnEndOfDay()
        {
            if (IsOnEndOfDayImplemented) InvokeJs("onEndOfDay");
        }

        /// <summary>
        /// End of a trading day event handler. This method is called at the end of the algorithm day (or multiple times if trading multiple assets).
        /// </summary>
        /// <param name="symbol">Asset symbol for this end of day event. Forex and equities have different closing hours.</param>
        public void OnEndOfDay(Symbol symbol)
        {
            if (IsOnEndOfDaySymbolImplemented) InvokeJs("onEndOfDay", symbol);
        }''')

text = text.replace('        //// OnMarginCall ////', '''        /// <summary>
        /// Margin call event handler. This method is called right before the margin call orders are placed in the market.
        /// The JS hook may return a (non-empty) array of SubmitOrderRequest replacing the proposed requests.
        /// </summary>
        /// <param name="requests">The orders to be executed to bring this algorithm within margin limits</param>
        public void OnMarginCall(List<SubmitOrderRequest> requests)
        {
            if (!_hasOnMarginCall)
            {
                _baseAlgorithm.OnMarginCall(requests);
                return;
            }
            var result = InvokeJs("onMarginCall", requests);
            if (result is Bridge.Marshal.HandleArray handles)
            {
                var converted = handles.Items.OfType<SubmitOrderRequest>().ToList();
                if (converted.Count == 0)
                {
                    throw new Exception("OnMarginCall must return a non-empty list of SubmitOrderRequest");
                }
                requests.Clear();
                requests.AddRange(converted);
            }
            else if (result is List<SubmitOrderRequest> list && !ReferenceEquals(list, requests))
            {
                requests.Clear();
                requests.AddRange(list);
            }
            else if (result != null && !ReferenceEquals(result, requests))
            {
                throw new Exception("OnMarginCall must return a non-empty list of SubmitOrderRequest");
            }
        }''')

text = text.replace('        //// OnCommand ////', '''        /// <summary>
        /// Generic untyped command call handler
        /// </summary>
        /// <param name="data">The associated data</param>
        /// <returns>True if success, false otherwise. Returning null will disable command feedback</returns>
        public bool? OnCommand(dynamic data)
        {
            if (!_hasOnCommand) return _baseAlgorithm.OnCommand(data);
            var result = InvokeJs("onCommand", (object)data);
            return result switch
            {
                null => null,
                bool b => b,
                _ => true
            };
        }''')

text = text.replace('        //// ToString ////', '''        /// <summary>
        /// Returns a <see cref="string"/> that represents the current object
        /// </summary>
        public override string ToString() => _baseAlgorithm.ToString();''')

text = text.replace('        //// Dispose ////', '''        /// <summary>
        /// Dispose of this instance
        /// </summary>
        public void Dispose()
        {
            Instance.Dispose();
        }''')

text = text.replace('        //// SetObjectStore ////', '''        /// <summary>
        /// Sets the object store
        /// </summary>
        /// <param name="objectStore">The object store</param>
        public void SetObjectStore(IObjectStore objectStore) => _baseAlgorithm.SetObjectStore(objectStore);''')

text = text.replace('        //// TryConvert<T> ////\n', '')
text = re.sub(r'\n(\s*//// \w+ ////)\n', '\n', text)

# python-only bits that may remain
text = text.replace('using (Py.GIL())\n', '')
for m in re.finditer(r'.*(Py\.|PyObject).*', text): print('LEFTOVER:', m.group(0).strip())


header = '''// Generated by scripts/gen-algorithm-js-wrapper.py from AlgorithmFactory/Python/Wrappers/AlgorithmPythonWrapper.cs — do not edit by hand.
'''
dst.parent.mkdir(parents=True, exist_ok=True)
dst.write_text(header + text)
print(f'wrote {dst.relative_to(root)} ({len(text.splitlines())} lines)')
