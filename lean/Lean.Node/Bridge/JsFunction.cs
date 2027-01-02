using System;
using System.Collections.Generic;
using QuantConnect;
using QuantConnect.Data;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices.JavaScript;

namespace QuantConnect.Node.Bridge
{
    /// <summary>
    /// Wraps a JavaScript function as a managed delegate of any signature (up to 6 parameters).
    /// Arguments are encoded with <see cref="Marshal.Encode"/> and the call goes through <see cref="Host.InvokeCallback"/>.
    /// </summary>
    public sealed class JsFunction
    {
        private readonly int _function;

        /// <summary>Id of the JS function in the host's callback registry</summary>
        public int FunctionId => _function;

        private JsFunction(Marshal.JsFunctionRef function)
        {
            _function = function.Id;
        }

        /// <summary>Creates a delegate of the given type that invokes the JS function</summary>
        public static Delegate CreateDelegate(Marshal.JsFunctionRef function, Type delegateType)
        {
            var invoke = delegateType.GetMethod("Invoke") ?? throw new ArgumentException($"{delegateType} is not a delegate type");
            var parameters = invoke.GetParameters().Select(p => p.ParameterType).ToArray();
            if (parameters.Length > 6)
            {
                throw new NotSupportedException($"Delegates with {parameters.Length} parameters are not supported ({delegateType})");
            }

            var wrapper = new JsFunction(function);
            var isAction = invoke.ReturnType == typeof(void);
            var name = (isAction ? "Action" : "Func") + parameters.Length;
            var generic = typeof(JsFunction).GetMethod(name, BindingFlags.Instance | BindingFlags.NonPublic)
                          ?? throw new InvalidOperationException($"missing adapter {name}");
            var typeArguments = isAction ? parameters : parameters.Concat(new[] { invoke.ReturnType }).ToArray();
            var method = typeArguments.Length == 0 ? generic : generic.MakeGenericMethod(typeArguments);
            return Delegate.CreateDelegate(delegateType, wrapper, method);
        }

        private object Invoke(params object[] args)
        {
            var encoded = new object[args.Length];
            for (var i = 0; i < args.Length; i++) encoded[i] = Marshal.Encode(args[i]);
            return Marshal.GuardJsCall(() => Host.InvokeCallback(_function, encoded));
        }

        private R Result<R>(object raw, object firstArgument = null)
        {
            var decoded = Marshal.DecodeJsResult(raw);
            // Like LEAN's Python SetFilter(PyObject): a contract filter function may return nothing (the universe is filtered in
            // place) or a list of symbols (universe.WhereContains(list)) instead of the universe itself
            if (firstArgument is R universe && FindWhereContains(typeof(R)) is { } whereContains)
            {
                if (decoded == null) return universe;
                if (decoded is Marshal.HandleArray handles)
                {
                    // the function may return the universe entries themselves (OptionUniverse → Symbol through op_Implicit)
                    var symbols = new List<Symbol>();
                    foreach (var item in handles.Items)
                    {
                        if (item is Symbol symbol) symbols.Add(symbol);
                        else if (item is BaseData row) symbols.Add(row.Symbol); // OptionUniverse/FutureUniverse rows: `[x for x in universe if …]`
                        else if (Marshal.TryConvert(item, typeof(Symbol), out var asSymbol, out _)) symbols.Add((Symbol)asSymbol);
                        else { symbols = null; break; }
                    }
                    if (symbols != null) return InvokeWhereContains<R>(whereContains, universe, symbols);
                }
                if (decoded is object[] empty && empty.Length == 0)
                {
                    return InvokeWhereContains<R>(whereContains, universe, new List<Symbol>());
                }
            }
            if (decoded == null) return default;
            // a universe selector answering with tickers: the subscribed symbol of that name, else a US equity, which is LEAN's own
            // rule for its string selector overloads (AddUniverse(Func<IEnumerable<Fundamental>, IEnumerable<string>>) does
            // Symbol.Create(x, Equity, USA)); elsewhere a ticker nobody subscribed does not pass as a Symbol (round 115)
            if (decoded is object[] items && typeof(R).IsAssignableFrom(typeof(List<Symbol>)) && items.Length > 0 && items.Any(x => x is string))
            {
                var selected = new List<Symbol>(items.Length);
                foreach (var item in items)
                {
                    if (item is string s) selected.Add(Marshal.TryResolveSymbol(s, out var known) ? known : Symbol.Create(s, SecurityType.Equity, Market.USA));
                    else if (item is Symbol symbol) selected.Add(symbol);
                    else if (item is BaseData row) selected.Add(row.Symbol);
                    else if (Marshal.TryConvert(item, typeof(Symbol), out var asSymbol, out _)) selected.Add((Symbol)asSymbol);
                    else throw new InvalidCastException($"Cannot convert callback result item {item?.GetType().ToString() ?? "null"} to {typeof(Symbol)}");
                }
                return (R)(object)selected;
            }
            if (Marshal.TryConvert(decoded, typeof(R), out var converted, out _)) return (R)converted;
            throw new InvalidCastException($"Cannot convert callback result {decoded.GetType()} to {typeof(R)}");
        }

        private void Action0() => Invoke();
        private void Action1<T1>(T1 a) => Invoke(a);
        private void Action2<T1, T2>(T1 a, T2 b) => Invoke(a, b);
        private void Action3<T1, T2, T3>(T1 a, T2 b, T3 c) => Invoke(a, b, c);
        private void Action4<T1, T2, T3, T4>(T1 a, T2 b, T3 c, T4 d) => Invoke(a, b, c, d);
        private void Action5<T1, T2, T3, T4, T5>(T1 a, T2 b, T3 c, T4 d, T5 e) => Invoke(a, b, c, d, e);
        private void Action6<T1, T2, T3, T4, T5, T6>(T1 a, T2 b, T3 c, T4 d, T5 e, T6 f) => Invoke(a, b, c, d, e, f);

        private static readonly Dictionary<Type, MethodInfo> WhereContainsCache = new(ReferenceEqualityComparer.Instance);

        /// <summary>
        /// `WhereContains(List&lt;Symbol&gt;)` of a filter universe: an instance method, or an extension method in a static class of the
        /// same assembly (OptionFilterUniverseEx.WhereContains(this OptionFilterUniverse, List&lt;Symbol&gt;)). Null when the type has none.
        /// </summary>
        private static MethodInfo FindWhereContains(Type universeType)
        {
            if (WhereContainsCache.TryGetValue(universeType, out var cached)) return cached;
            var method = universeType.GetMethods(BindingFlags.Public | BindingFlags.Instance)
                .FirstOrDefault(m => m.Name == "WhereContains" && m.GetParameters().Length == 1 && m.GetParameters()[0].ParameterType == typeof(List<Symbol>));
            method ??= universeType.Assembly.GetTypes()
                .Where(t => t.IsAbstract && t.IsSealed) // static classes
                .SelectMany(t => t.GetMethods(BindingFlags.Public | BindingFlags.Static))
                .FirstOrDefault(m => m.Name == "WhereContains" && m.GetParameters().Length == 2
                                     && m.GetParameters()[0].ParameterType.IsAssignableFrom(universeType) && m.GetParameters()[1].ParameterType == typeof(List<Symbol>));
            WhereContainsCache[universeType] = method;
            return method;
        }

        private static R InvokeWhereContains<R>(MethodInfo method, R universe, List<Symbol> symbols)
        {
            return method.IsStatic ? (R)method.Invoke(null, new object[] { universe, symbols }) : (R)method.Invoke(universe, new object[] { symbols });
        }

        private R Func0<R>() => Result<R>(Invoke());
        private R Func1<T1, R>(T1 a) => Result<R>(Invoke(a), a);
        private R Func2<T1, T2, R>(T1 a, T2 b) => Result<R>(Invoke(a, b));
        private R Func3<T1, T2, T3, R>(T1 a, T2 b, T3 c) => Result<R>(Invoke(a, b, c));
        private R Func4<T1, T2, T3, T4, R>(T1 a, T2 b, T3 c, T4 d) => Result<R>(Invoke(a, b, c, d));
        private R Func5<T1, T2, T3, T4, T5, R>(T1 a, T2 b, T3 c, T4 d, T5 e) => Result<R>(Invoke(a, b, c, d, e));
        private R Func6<T1, T2, T3, T4, T5, T6, R>(T1 a, T2 b, T3 c, T4 d, T5 e, T6 f) => Result<R>(Invoke(a, b, c, d, e, f));
    }
}
