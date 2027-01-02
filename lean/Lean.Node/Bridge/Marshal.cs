using System;
using System.Collections;
using System.Collections.Generic;
using System.Runtime.CompilerServices;
using System.Globalization;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices.JavaScript;

namespace QuantConnect.Node.Bridge
{
    /// <summary>
    /// Value conversion on the JS boundary.
    ///
    /// JS → C#: every argument comes as a JS value marshaled with JSType.Any (number → double, string, bool, Date → DateTime,
    /// typed arrays → arrays, functions/objects → JSObject) plus a parallel "kind" code (<see cref="ArgKind"/>) telling
    /// how to interpret it (plain value, object handle, type id, array of handles).
    ///
    /// C# → JS: primitives go as themselves (numbers as double, DateTime with the LEAN wall clock as UTC instant),
    /// everything else is registered in <see cref="ObjectRegistry"/> and returned as an int[] tagged with <see cref="Tag"/>.
    /// </summary>
    public static class Marshal
    {
        /// <summary>Argument kinds sent from JS alongside the values</summary>
        public static class ArgKind
        {
            public const int Plain = 0;
            public const int Handle = 1;
            public const int Type = 2;
            public const int HandleArray = 3;
            public const int StringArrayJson = 4;
            public const int Undefined = 5;
            public const int Function = 6;
            /// <summary>JSON array of [key, value] pairs: a JS Map or plain object, converted to a managed dictionary by the parameter type</summary>
            public const int EntriesJson = 7;
            /// <summary>An instance of a plain JS class (no managed base): implements the interface the parameter asks for</summary>
            public const int Duck = 8;
            /// <summary>Float64Array of epoch milliseconds: a JS Date[] → DateTime[] (UTC fields = wall clock, as for a single Date)</summary>
            public const int DateArray = 9;
            /// <summary>A JS Date that came from a UTC DateTime (the bridge marks it): goes back with DateTimeKind.Utc</summary>
            public const int DateUtc = 10;
        }

        /// <summary>Tags of int[] results sent to JS</summary>
        public static class Tag
        {
            public const int Ref = 1;
            public const int RefArray = 2;
            public const int Type = 3;
            /// <summary>[ [Json], "json" ]: a dynamic/JSON object (LEAN's Command payload of OnCommand) parsed into a plain JS object</summary>
            public const int Json = 4;
            /// <summary>[DateUtc, high, low]: a DateTime with DateTimeKind.Utc as epoch milliseconds split in two ints (JS marks the Date it builds)</summary>
            public const int DateUtc = 5;
        }

        /// <summary>Marker for a missing (undefined) JS argument, used to apply default parameter values</summary>
        public sealed class Missing
        {
            public static readonly Missing Value = new();
            private Missing() { }
        }

        /// <summary>Managed exception thrown by JS code (set through Interop.SetPendingException) waiting to be rethrown</summary>
        public static Exception PendingException;

        /// <summary>
        /// Runs a call into JS; a managed exception rethrown by JS comes back as the original exception,
        /// a JS error as a <see cref="JSException"/>
        /// </summary>
        public static object GuardJsCall(Func<object> call)
        {
            PendingException = null;
            try
            {
                return call();
            }
            catch (JSException) when (PendingException != null)
            {
                var pending = PendingException;
                PendingException = null;
                System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(pending).Throw();
                throw;
            }
        }

        /// <summary>Decodes the (values, kinds) pair sent by JS into managed argument values (handles resolved, type ids → Type)</summary>
        public static object[] DecodeArgs(object[] values, int[] kinds)
        {
            if (values == null || values.Length == 0) return Array.Empty<object>();
            var result = new object[values.Length];
            for (var i = 0; i < values.Length; i++)
            {
                result[i] = DecodeArg(values[i], kinds != null && i < kinds.Length ? kinds[i] : ArgKind.Plain);
            }
            return result;
        }

        /// <summary>Decodes a single argument</summary>
        public static object DecodeArg(object value, int kind)
        {
            switch (kind)
            {
                case ArgKind.Handle:
                    return ObjectRegistry.Get(ToInt(value));
                case ArgKind.Type:
                    return TypeRegistry.Get(ToInt(value));
                case ArgKind.HandleArray:
                {
                    var handles = value as int[] ?? (value as double[])?.Select(d => (int)d).ToArray() ?? Array.Empty<int>();
                    var items = new object[handles.Length];
                    for (var i = 0; i < handles.Length; i++) items[i] = ObjectRegistry.Get(handles[i]);
                    return new HandleArray(items);
                }
                case ArgKind.StringArrayJson:
                    return Newtonsoft.Json.JsonConvert.DeserializeObject<string[]>((string)value);
                case ArgKind.Undefined:
                    return Missing.Value;
                case ArgKind.Function:
                    return new JsFunctionRef(ToInt(value));
                case ArgKind.EntriesJson:
                    return JsEntries.Parse((string)value);
                case ArgKind.Duck:
                    return new JsDuck((JSObject)value);
                case ArgKind.DateArray:
                {
                    var ms = value as double[] ?? Array.Empty<double>();
                    return ms.Select(m => DateTime.SpecifyKind(DateTimeOffset.FromUnixTimeMilliseconds((long)m).UtcDateTime, DateTimeKind.Unspecified)).ToArray();
                }
                case ArgKind.DateUtc:
                    return value is DateTime utc ? DateTime.SpecifyKind(utc.ToUniversalTime(), DateTimeKind.Utc) : value;
                default:
                    if (value is DateTime dateTime)
                    {
                        // JS Date → LEAN wall clock: the instant's UTC fields are the clock values (a Date made in JS is Unspecified,
                        // like a `new DateTime(y, m, d)`; one that came from a UTC DateTime arrives as ArgKind.DateUtc)
                        return DateTime.SpecifyKind(dateTime.ToUniversalTime(), DateTimeKind.Unspecified);
                    }
                    return value;
            }
        }

        /// <summary>
        /// Decodes a value returned by JS (hook result / callback result): tagged int[] → managed object(s), Date → wall clock
        /// </summary>
        public static object DecodeJsResult(object raw)
        {
            if (raw is int[] tagged && tagged.Length > 0)
            {
                switch (tagged[0])
                {
                    case Tag.Ref:
                        return ObjectRegistry.Get(tagged[1]);
                    case Tag.RefArray:
                    {
                        var items = new object[(tagged.Length - 1) / 2];
                        for (var i = 0; i < items.Length; i++) items[i] = ObjectRegistry.Get(tagged[1 + i * 2]);
                        return new HandleArray(items);
                    }
                    case Tag.Type:
                        return TypeRegistry.Get(tagged[1]);
                }
            }
            if (raw is JSObject js)
            {
                // a JS Map / plain object, or an instance of a plain JS class, returned from JS (see encode() in index.mjs)
                if (js.HasProperty("$entries")) return JsEntries.Parse(js.GetPropertyAsString("$entries"));
                if (js.HasProperty("$duck")) return new JsDuck(js.GetPropertyAsJSObject("$duck"));
                if (js.HasProperty("$tuple")) return Newtonsoft.Json.Linq.JArray.Parse(js.GetPropertyAsString("$tuple")).Select(JsEntries.Scalar).ToArray();
                // a Date that came from a UTC DateTime, returned as it is (a rebalancing function returning the time it received)
                if (js.HasProperty("$d")) return DateTime.SpecifyKind(DateTimeOffset.FromUnixTimeMilliseconds((long)js.GetPropertyAsDouble("$d")).UtcDateTime, js.HasProperty("$utc") ? DateTimeKind.Utc : DateTimeKind.Unspecified);
            }
            return DecodeArg(raw, ArgKind.Plain);
        }

        /// <summary>
        /// An instance of a JS class without a managed base (`class MySettlementModel { applyFunds(p) {…} scan(p) {…} }`):
        /// like a Python duck typed model, it becomes an implementation of whatever interface the parameter asks for
        /// </summary>
        public sealed class JsDuck
        {
            public readonly JSObject Js;
            public JsDuck(JSObject js) { Js = js; }
        }

        /// <summary>The fields of a duck typed object as entries (its own enumerable properties, read once per conversion)</summary>
        private static JsEntries Entries(JsDuck duck) => JsEntries.Parse(Host.DuckEntries(duck.Js));

        /// <summary>Key/value pairs of a JS Map or plain object; converted to Dictionary&lt;K,V&gt; by <see cref="TryConvert"/></summary>
        public sealed class JsEntries
        {
            public readonly List<KeyValuePair<object, object>> Items = new();

            public static JsEntries Parse(string json)
            {
                var entries = new JsEntries();
                foreach (var pair in Newtonsoft.Json.Linq.JArray.Parse(json))
                {
                    entries.Items.Add(new KeyValuePair<object, object>(Scalar(pair[0]), Scalar(pair[1])));
                }
                return entries;
            }

            public static object Scalar(Newtonsoft.Json.Linq.JToken token)
            {
                switch (token.Type)
                {
                    case Newtonsoft.Json.Linq.JTokenType.Null: return null;
                    case Newtonsoft.Json.Linq.JTokenType.Integer:
                    case Newtonsoft.Json.Linq.JTokenType.Float: return token.ToObject<double>();
                    case Newtonsoft.Json.Linq.JTokenType.String: return token.ToObject<string>();
                    case Newtonsoft.Json.Linq.JTokenType.Boolean: return token.ToObject<bool>();
                    case Newtonsoft.Json.Linq.JTokenType.Array:
                        return ((Newtonsoft.Json.Linq.JArray)token).Select(Scalar).ToArray() is var items && items.All(i => i is double) ? items.Cast<double>().ToArray() : items.All(i => i is string) ? items.Cast<string>().ToArray() : items;
                    case Newtonsoft.Json.Linq.JTokenType.Object:
                    {
                        var obj = (Newtonsoft.Json.Linq.JObject)token;
                        if (obj.TryGetValue("$h", out var handle)) return ObjectRegistry.Get(handle.ToObject<int>());
                        if (obj.TryGetValue("$t", out var type)) return TypeRegistry.Get(type.ToObject<int>());
                        if (obj.TryGetValue("$d", out var ms)) return DateTime.SpecifyKind(DateTimeOffset.FromUnixTimeMilliseconds(ms.ToObject<long>()).UtcDateTime, obj.ContainsKey("$utc") ? DateTimeKind.Utc : DateTimeKind.Unspecified);
                        if (obj.TryGetValue("$entries", out var nested)) return Parse(nested.ToString());
                        return null;
                    }
                    default: return token.ToString();
                }
            }
        }

        /// <summary>A JS function registered on the JS side under an id (functions cannot cross the boundary as JSObject)</summary>
        public sealed class JsFunctionRef
        {
            public readonly int Id;
            public JsFunctionRef(int id) { Id = id; }
        }

        /// <summary>Array of managed objects coming from a JS array of proxies</summary>
        public sealed class HandleArray
        {
            public readonly object[] Items;
            public HandleArray(object[] items) { Items = items; }
        }

        private static int ToInt(object value) => value switch
        {
            int i => i,
            double d => (int)d,
            long l => (int)l,
            _ => Convert.ToInt32(value, CultureInfo.InvariantCulture)
        };

        /// <summary>Encodes a managed value for JS</summary>
        /// <summary>
        /// A result that goes to JS as a handle whatever its runtime type: an array returned by a member declared IEnumerable&lt;T&gt;
        /// (Insight.Group, many LEAN members returning a T[] behind an interface) is an Enumerable proxy there, as the typings say,
        /// not a JS array; a member declared T[] still gives a JS array.
        /// </summary>
        public sealed class Handled
        {
            public readonly object Value;
            public Handled(object value) { Value = value; }
        }

        /// <summary>Wraps an array result whose declared type is not an array (nor object), see <see cref="Handled"/></summary>
        public static object ByDeclaredType(object result, Type declared)
        {
            if (result is Array && declared != null && !declared.IsArray && declared != typeof(object)) return new Handled(result);
            return result;
        }

        public static object Encode(object value)
        {
            // a duck typed model goes back to JS as the JS object it came from (its managed wrapper is an implementation detail)
            if (value != null && JsSubclass.TryGetDuckJs(value, out var duckJs)) return duckJs;
            if (value is Handled handled) return new[] { Tag.Ref, ObjectRegistry.Add(handled.Value), TypeRegistry.IdOf(handled.Value.GetType()) };
            switch (value)
            {
                case null: return null;

                case string s: return s;
                case bool b: return b;
                case double d: return d;
                case int i: return (double)i;
                case long l: return (double)l;
                case decimal m: return (double)m;
                case float f: return (double)f;
                case short sh: return (double)sh;
                case byte by: return (double)by;
                case uint ui: return (double)ui;
                case ulong ul: return (double)ul;
                case ushort us: return (double)us;
                case sbyte sb: return (double)sb;
                case char c: return c.ToString();
                case Enum e: return Convert.ToDouble(e, CultureInfo.InvariantCulture);
                case DateTime dt:
                    // LEAN wall clock → JS Date whose UTC fields equal the clock values; a UTC-kind value (UtcTime, the utcTime of a
                    // model callback) goes tagged so that the Date keeps the kind when it comes back (order times, trade statistics)
                    if (dt.Kind == DateTimeKind.Utc)
                    {
                        var ms = new DateTimeOffset(dt).ToUnixTimeMilliseconds();
                        return new[] { Tag.DateUtc, (int)(ms >> 32), unchecked((int)(ms & 0xFFFFFFFF)) };
                    }
                    return DateTime.SpecifyKind(dt, DateTimeKind.Utc);
                case byte[] bytes: return bytes;
                case double[] doubles: return doubles;
                case int[] ints: return ints.Select(x => (double)x).ToArray();
                case decimal[] decimals: return decimals.Select(x => (double)x).ToArray();
                case long[] longs: return longs.Select(x => (double)x).ToArray();
                case float[] floats: return floats.Select(x => (double)x).ToArray();
                case string[] strings: return strings;
                case DateTime[] dates: return dates.Select(d => Encode(d)).ToArray();
                case object[] tuple: return tuple.Select(Encode).ToArray(); // [result, out1, ...] of a method with out parameters
                case Type type: return new[] { Tag.Type, TypeRegistry.IdOf(type) };
                case JSObject js: return js;
                case Newtonsoft.Json.Linq.JToken token: return new object[] { new[] { Tag.Json }, token.ToString(Newtonsoft.Json.Formatting.None) };
                case QuantConnect.Commands.Command command:
                    // the payload handed to OnCommand: a DynamicObject whose members only exist dynamically, so a proxy could not read them
                    // (Security and PythonData are DynamicObjects too but have real members: they stay handles)
                    try { return new object[] { new[] { Tag.Json }, Newtonsoft.Json.JsonConvert.SerializeObject(CommandMembers(command)) }; }
                    catch { return new[] { Tag.Ref, ObjectRegistry.Add(value), TypeRegistry.IdOf(value.GetType()) }; }
                default:
                    return new[] { Tag.Ref, ObjectRegistry.Add(value), TypeRegistry.IdOf(value.GetType()) };
            }
        }

        private static readonly FieldInfo CommandStorage = typeof(QuantConnect.Commands.Command).GetField("_storage", BindingFlags.Instance | BindingFlags.NonPublic);

        /// <summary>The dynamic members of a LEAN Command (its private storage; the class has no GetDynamicMemberNames) plus the public properties of a subclass</summary>
        private static Dictionary<string, object> CommandMembers(QuantConnect.Commands.Command command)
        {
            var members = new Dictionary<string, object>(StringComparer.Ordinal);
            if (CommandStorage?.GetValue(command) is Dictionary<string, object> storage)
            {
                foreach (var pair in storage) members[pair.Key] = pair.Value;
            }
            if (command.GetType() != typeof(QuantConnect.Commands.Command))
            {
                foreach (var property in command.GetType().GetProperties(BindingFlags.Public | BindingFlags.Instance))
                {
                    if (property.GetIndexParameters().Length == 0 && !members.ContainsKey(property.Name)) members[property.Name] = property.GetValue(command);
                }
            }
            return members;
        }

        /// <summary>Encodes a sequence of managed objects as a tagged handle array (every item gets a handle)</summary>
        public static int[] EncodeRefArray(IEnumerable items)
        {
            var list = new List<int> { Tag.RefArray };
            foreach (var item in items)
            {
                if (item == null)
                {
                    list.Add(0);
                    list.Add(0);
                }
                else
                {
                    list.Add(ObjectRegistry.Add(item));
                    list.Add(TypeRegistry.IdOf(item.GetType()));
                }
            }
            return list.ToArray();
        }

        /// <summary>
        /// Tries to convert a decoded JS argument to the given parameter type. Higher score = better match.
        /// </summary>
        public static bool TryConvert(object value, Type target, out object result, out int score)
        {
            result = null;
            score = 0;

            if (value is Missing)
            {
                return false;
            }

            var underlying = Nullable.GetUnderlyingType(target);
            if (value == null)
            {
                if (!target.IsValueType || underlying != null)
                {
                    score = 1;
                    return true;
                }
                return false;
            }
            if (underlying != null) target = underlying;

            if (target == typeof(object))
            {
                // a JS object/Map bound to `object` (a nested value of a dictionary, a generic T): a dictionary, not the bridge's wrapper
                if (value is JsEntries nested) return TryConvertEntries(nested, target, out result, out score);
                // an instance of a plain JS class is data here too (objectStore.saveJson(key, new State()) stores its fields, as
                // JSON.stringify would); it is an implementation only where an interface asks for one (below)
                if (value is JsDuck asData) return TryConvertEntries(Entries(asData), target, out result, out score);
                result = value is HandleArray ha ? ha.Items : value;
                score = 2;
                return true;
            }

            var valueType = value.GetType();
            if (target.IsAssignableFrom(valueType))
            {
                result = value;
                score = 10;
                return true;
            }

            switch (value)
            {
                case double d:
                    if (TryConvertNumber(d, target, out result, out score)) return true;
                    return TryStringify(value, target, out result, out score);
                case string s:
                    if (target.IsEnum)
                    {
                        if (Enum.TryParse(target, s, true, out var parsed)) { result = parsed; score = 4; return true; }
                        return false;
                    }
                    if (target == typeof(char) && s.Length == 1) { result = s[0]; score = 8; return true; }
                    if (target == typeof(decimal) && decimal.TryParse(s, NumberStyles.Any, CultureInfo.InvariantCulture, out var dec)) { result = dec; score = 2; return true; }
                    if (target == typeof(Symbol))
                    {
                        // a ticker names the subscribed symbol of that name (the SymbolCache), a US equity the map files know, or, in
                        // the form Symbol.toString() gives a symbol outside the cache ("XYZ R735QTJ8XC9X", a SecurityIdentifier), that
                        // symbol. Any other ticker is what LEAN's own implicit conversion makes of it, an unknown symbol (SecurityType
                        // Base, no market: orders on it are invalid, as StringToSymbolImplicitConversionRegressionAlgorithm expects),
                        // with one error line naming it (round 115: it used to become a US equity, and history('BTCUSD', 10) before
                        // addCrypto answered with nothing in silence)
                        result = TryResolveSymbol(s, out var symbol) ? symbol : UnknownTicker(s);
                        score = 3;
                        return true;
                    }
                    return TryImplicit(value, valueType, target, out result, out score);
                case bool:
                    return TryStringify(value, target, out result, out score);
                case DateTime:
                    if (TryImplicit(value, valueType, target, out result, out score)) return true;
                    return TryStringify(value, target, out result, out score);
                case Type t:
                    if (target == typeof(Type)) { result = t; score = 10; return true; }
                    return false;
                case JsFunctionRef fn:
                    if (typeof(Delegate).IsAssignableFrom(target))
                    {
                        result = JsFunction.CreateDelegate(fn, target);
                        // a JS function fits every delegate; when overloads tie, prefer the one whose result type accepts more
                        // (IEnumerable<T> over T: a function returning an array must not bind to the scalar overload; Nullable<T> over T:
                        // a rebalancing function may return null) and, among sequences, one of anything over one of strings
                        // (IEnumerable<Symbol> over IEnumerable<string>: strings convert to Symbol, not the other way round)
                        var invoke = target.GetMethod("Invoke");
                        var returns = invoke?.ReturnType;
                        var sequence = returns != null && returns != typeof(string) && typeof(System.Collections.IEnumerable).IsAssignableFrom(returns);
                        var ofStrings = sequence && returns.IsGenericType && returns.GetGenericArguments().Length == 1 && returns.GetGenericArguments()[0] == typeof(string);
                        var general = returns != null && (returns == typeof(object) || sequence && !ofStrings || Nullable.GetUnderlyingType(returns) != null);
                        score = general ? 7 : 6;
                        return true;
                    }
                    return false;
                case JSObject:
                    return false;
                case JsEntries entries:
                    if (TryConvertEntries(entries, target, out result, out score)) return true;
                    return TryStringify(value, target, out result, out score);
                case JsDuck duck:
                    if (target.IsInterface || (target.IsAbstract && !target.IsSealed && target.GetConstructor(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic, null, Type.EmptyTypes, null) != null))
                    {
                        result = JsSubclass.Implement(target, duck.Js);
                        score = 4;
                        return true;
                    }
                    // a dictionary or a string parameter takes the instance's fields, like a plain object
                    if (TryConvertEntries(Entries(duck), target, out result, out score)) return true;
                    return TryStringify(duck, target, out result, out score);
                case HandleArray handles:
                    if (TryConvertSequence(handles.Items, target, out result, out score)) return true;
                    return TryStringify(value, target, out result, out score);
                case double[] doubles:
                    if (TryConvertSequence(doubles.Cast<object>().ToArray(), target, out result, out score)) return true;
                    return TryStringify(value, target, out result, out score);
                case DateTime[] dates:
                    if (TryConvertSequence(dates.Cast<object>().ToArray(), target, out result, out score)) return true;
                    return TryStringify(value, target, out result, out score);
                case string[] strings:
                    if (TryConvertSequence(strings, target, out result, out score)) return true;
                    return TryStringify(value, target, out result, out score);
                case byte[] bytes:
                    return TryConvertSequence(bytes.Cast<object>().ToArray(), target, out result, out score);
                case object[] mixed:
                    if (TryConvertSequence(mixed, target, out result, out score)) return true;
                    return TryStringify(value, target, out result, out score);
                default:
                    if (TryImplicit(value, valueType, target, out result, out score)) return true;
                    return TryStringify(value, target, out result, out score);
            }
        }

        /// <summary>
        /// The last resort for a string parameter: the text of the value, as Python's str() gives LEAN's Debug(PyObject) overloads.
        /// `debug(true)`, `debug(3.5)`, `debug([1, 2])`, `debug({ a: 1 })` (JSON), `debug(bar)` (the managed ToString). The lowest
        /// score, so that every other overload wins when one accepts the value.
        /// </summary>
        /// <summary>
        /// The Symbol a string names: the subscribed symbol of that ticker (case-insensitive, the SymbolCache), or the symbol whose
        /// SecurityIdentifier the string is (the form Symbol.toString() gives a symbol outside the cache). False for anything else.
        /// </summary>
        public static bool TryResolveSymbol(string text, out Symbol symbol)
        {
            if (SymbolCache.TryGetSymbol(text, out symbol)) return true;
            if (text.IndexOf(' ') > 0)
            {
                if (SecurityIdentifier.TryParse(text, out var sid))
                {
                    symbol = new Symbol(sid, sid.Symbol);
                    return true;
                }
            }
            else if (text.Length > 0 && text.Length <= 10 && text.All(c => char.IsLetterOrDigit(c) || c == '.' || c == '-'))
            {
                // a US equity the map files know (FOXA, NWSA, AAPL: the identifier resolves through its map file to a listing date);
                // a ticker they do not know gets the default date and is not a symbol here (BTCUSD, MSFT on a data folder without it)
                var equity = SecurityIdentifier.GenerateEquity(text, Market.USA, mapSymbol: true);
                if (equity.Date != SecurityIdentifier.DefaultDate)
                {
                    symbol = new Symbol(equity, text.ToUpperInvariant());
                    return true;
                }
            }
            symbol = null;
            return false;
        }

        private static readonly HashSet<string> ReportedTickers = new(StringComparer.OrdinalIgnoreCase);

        /// <summary>LEAN's placeholder for a ticker that names nothing (the implicit string conversion), reported once per ticker</summary>
        private static Symbol UnknownTicker(string ticker)
        {
            if (ReportedTickers.Add(ticker))
            {
                Logging.Log.Error($"'{ticker}' is the ticker of no subscribed security and of no US equity the map files know: it is passed as an unknown symbol, as LEAN's string conversion does (an order on it is invalid, its history is empty). Pass the Symbol that addEquity/addCrypto/addForex/addFuture/addOption(...) returned, or QCSymbol.create('{ticker}', SecurityType.X, Market.X) for a security outside the algorithm.");
            }
            return new Symbol(new SecurityIdentifier(ticker, 0), ticker);
        }

        private static bool TryStringify(object value, Type target, out object result, out int score)
        {
            result = null;
            score = 0;
            if (target != typeof(string)) return false;
            result = Stringify(value);
            score = 1;
            return true;
        }

        /// <summary>JS numbers arrive as doubles: an integral one is written as an integer in the JSON text (1, not 1.0)</summary>
        private static object IntegralNumbers(object value)
        {
            switch (value)
            {
                case double d when Math.Abs(d % 1) < double.Epsilon && Math.Abs(d) < 9e15: return (long)d;
                case string: return value;
                case System.Collections.IDictionary dictionary:
                {
                    // the entries of a plain object or Map arrive as Dictionary<object, object>
                    var copy = new Dictionary<string, object>();
                    foreach (System.Collections.DictionaryEntry entry in dictionary) copy[entry.Key?.ToString() ?? "null"] = IntegralNumbers(entry.Value);
                    return copy;
                }
                case System.Collections.IEnumerable sequence: return sequence.Cast<object>().Select(IntegralNumbers).ToList();
                default: return value;
            }
        }

        private static string Stringify(object value)
        {
            switch (value)
            {
                case null: return "null";
                case string s: return s;
                case bool b: return b ? "true" : "false";
                case double d: return d.ToString("R", CultureInfo.InvariantCulture);
                case DateTime dt: return dt.ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture);
                case JsEntries entries:
                    return TryConvertEntries(entries, typeof(object), out var dictionary, out _)
                        ? Newtonsoft.Json.JsonConvert.SerializeObject(IntegralNumbers(dictionary))
                        : "{...}";
                case JsDuck duck: return Stringify(Entries(duck)); // debug(new State()): its fields as JSON, not the wrapper's type name
                case HandleArray handles: return "[" + string.Join(", ", handles.Items.Select(Stringify)) + "]";
                case double[] doubles: return "[" + string.Join(", ", doubles.Select(x => Stringify(x))) + "]";
                case string[] strings: return "[" + string.Join(", ", strings) + "]";
                case DateTime[] dates: return "[" + string.Join(", ", dates.Select(x => Stringify(x))) + "]";
                case object[] mixed: return "[" + string.Join(", ", mixed.Select(Stringify)) + "]";
                default: return value.ToString();
            }
        }

        /// <summary>The largest magnitude a double converts to decimal without OverflowException (just under decimal.MaxValue, 7.92e28)</summary>
        private const double DecimalLimit = 7.9228162514e28;

        /// <summary>
        /// A JS number for a numeric (or TimeSpan, or implicitly convertible) parameter. Never throws: NaN, an infinity or a magnitude
        /// beyond the target's range makes the conversion fail, so that the binder goes on to an overload that takes the value
        /// (`debug(NaN)` binds Debug(double), `log(1e30)` the string overload as "1E+30"); the casts would have thrown OverflowException
        /// out of the binding, and the exception stopped the algorithm instead of the call reaching another overload.
        /// </summary>
        private static bool TryConvertNumber(double d, Type target, out object result, out int score)
        {
            result = null;
            score = 0;
            var finite = double.IsFinite(d);
            var integral = finite && Math.Abs(d % 1) < double.Epsilon && Math.Abs(d) < 9.2e18;
            if (target.IsEnum)
            {
                if (!integral) return false;
                result = Enum.ToObject(target, (long)d);
                // TS enums are numbers: a defined member outranks decimal/double overloads at the same position
                // (EMA(symbol, 30, Resolution.Daily) must not bind to EMA(symbol, period, decimal smoothingFactor))
                if (Enum.IsDefined(target, result)) { score = 9; return true; }
                // a number that names no member binds only a [Flags] enumeration (a combination of members). For any other
                // enum it is not a value at all: `consolidate(symbol, 15, handler)` used to bind (Resolution)15 and fail
                // inside LEAN with a bare ArgumentOutOfRangeException, while the overload the caller meant (a TimeSpan) or
                // the mistake itself (a bare number for a duration) went unnamed; the binder now says which argument it is
                if (!target.IsDefined(typeof(FlagsAttribute), false)) { result = null; return false; }
                score = 5;
                return true;
            }
            switch (Type.GetTypeCode(target))
            {
                case TypeCode.Double: result = d; score = 9; return true;
                case TypeCode.Decimal:
                    if (!finite || Math.Abs(d) > DecimalLimit) return false;
                    result = (decimal)d; score = 8; return true;
                case TypeCode.Single:
                    if (finite && Math.Abs(d) > float.MaxValue) return false;
                    result = (float)d; score = 6; return true;
                case TypeCode.Int32: if (!integral || d > int.MaxValue || d < int.MinValue) return false; result = (int)d; score = 7; return true;
                case TypeCode.Int64: if (!integral) return false; result = (long)d; score = 6; return true;
                case TypeCode.Int16: if (!integral || d > short.MaxValue || d < short.MinValue) return false; result = (short)d; score = 5; return true;
                case TypeCode.Byte: if (!integral || d > byte.MaxValue || d < byte.MinValue) return false; result = (byte)d; score = 5; return true;
                case TypeCode.UInt32: if (!integral || d > uint.MaxValue || d < uint.MinValue) return false; result = (uint)d; score = 5; return true;
                case TypeCode.UInt64: if (!integral || d < ulong.MinValue) return false; result = (ulong)d; score = 5; return true;
                case TypeCode.UInt16: if (!integral || d > ushort.MaxValue || d < ushort.MinValue) return false; result = (ushort)d; score = 5; return true;
                case TypeCode.SByte: if (!integral || d > sbyte.MaxValue || d < sbyte.MinValue) return false; result = (sbyte)d; score = 5; return true;
                case TypeCode.Boolean: return false;
                default:
                    // a bare number is never a duration: a TimeSpan parameter takes TimeSpan.fromMinutes(...) and its siblings
                    // (and a Resolution member where LEAN offers that overload). Until round 115 a number here was read as
                    // milliseconds, at the lowest score, so that `timeRules.every(5)` scheduled an event every 5 ms (12 000
                    // callbacks per minute bar: a backtest of 68 bars took 273 s), `history(symbol, 10.5)` asked for 10.5 ms
                    // of history and `history(symbol, 2.5, Resolution.Daily)` for 2.5 ms, both answering nothing, in silence.
                    // The call now fails to bind, and MemberResolver.Describe names the argument and the fix
                    return TryImplicit(d, typeof(double), target, out result, out score)
                        || (finite && Math.Abs(d) <= DecimalLimit && TryImplicit((decimal)d, typeof(decimal), target, out result, out score))
                        || (integral && d <= int.MaxValue && d >= int.MinValue && TryImplicit((int)d, typeof(int), target, out result, out score));
            }
        }

        private static bool TryConvertEntries(JsEntries entries, Type target, out object result, out int score)
        {
            result = null;
            score = 0;
            Type keyType = null, valueType = null;
            if (target == typeof(object) || target == typeof(IDictionary) || target == typeof(IEnumerable))
            {
                keyType = valueType = typeof(object);
            }
            else if (target.IsGenericType)
            {
                var def = target.GetGenericTypeDefinition();
                var args = target.GetGenericArguments();
                if (def == typeof(Dictionary<,>) || def == typeof(IDictionary<,>) || def == typeof(IReadOnlyDictionary<,>))
                {
                    keyType = args[0]; valueType = args[1];
                }
                else if ((def == typeof(IEnumerable<>) || def == typeof(IReadOnlyCollection<>) || def == typeof(ICollection<>)) && args[0].IsGenericType && args[0].GetGenericTypeDefinition() == typeof(KeyValuePair<,>))
                {
                    keyType = args[0].GetGenericArguments()[0]; valueType = args[0].GetGenericArguments()[1];
                }
            }
            if (keyType == null) return false;
            var dictionary = (IDictionary)Activator.CreateInstance(typeof(Dictionary<,>).MakeGenericType(keyType, valueType));
            var minScore = 10;
            foreach (var pair in entries.Items)
            {
                if (!TryConvert(pair.Key, keyType, out var key, out var keyScore) || key == null) return false;
                object value = null;
                var valueScore = 10;
                if (pair.Value != null && !TryConvert(pair.Value, valueType, out value, out valueScore)) return false;
                if (pair.Value == null && valueType.IsValueType && Nullable.GetUnderlyingType(valueType) == null) return false;
                dictionary[key] = value;
                minScore = Math.Min(minScore, Math.Min(keyScore, valueScore));
            }
            result = dictionary;
            score = Math.Max(1, minScore - 1);
            return true;
        }

        private static bool TryConvertSequence(object[] items, Type target, out object result, out int score)
        {
            result = null;
            score = 0;
            Type elementType = null;
            var asSet = false;
            if (target.IsArray) elementType = target.GetElementType();
            else if (target.IsGenericType)
            {
                var def = target.GetGenericTypeDefinition();
                if (def == typeof(IEnumerable<>) || def == typeof(IList<>) || def == typeof(List<>) || def == typeof(ICollection<>) || def == typeof(IReadOnlyList<>) || def == typeof(IReadOnlyCollection<>))
                {
                    elementType = target.GetGenericArguments()[0];
                }
                else if (def == typeof(HashSet<>) || def == typeof(ISet<>) || def == typeof(IReadOnlySet<>))
                {
                    // BaseDataCollection(..., HashSet<Symbol> filteredContracts): a JS array makes the set
                    elementType = target.GetGenericArguments()[0];
                    asSet = true;
                }
            }
            else if (target == typeof(IEnumerable) || target == typeof(IList) || target == typeof(ICollection))
            {
                elementType = typeof(object);
            }
            if (elementType == null) return false;

            var array = Array.CreateInstance(elementType, items.Length);
            var minScore = 10;
            for (var i = 0; i < items.Length; i++)
            {
                if (!TryConvert(items[i], elementType, out var converted, out var itemScore)) return false;
                array.SetValue(converted, i);
                minScore = Math.Min(minScore, itemScore);
            }

            if (asSet)
            {
                result = Activator.CreateInstance(typeof(HashSet<>).MakeGenericType(elementType), array);
            }
            else if (target.IsArray || target.IsInterface)
            {
                result = array;
            }
            else
            {
                result = Activator.CreateInstance(target, array);
            }
            score = Math.Max(1, minScore - 1);
            return true;
        }

        private static bool TryImplicit(object value, Type from, Type target, out object result, out int score)
        {
            result = null;
            score = 0;
            var op = FindConversion(target, from, target) ?? FindConversion(from, from, target);
            if (op == null) return false;
            try { result = op.Invoke(null, new[] { value }); }
            catch (TargetInvocationException) { return false; } // the conversion itself rejected the value (string → Symbol with a non-ticker string): not convertible
            score = 3;
            return true;
        }

        private sealed class TypeTripleComparer : IEqualityComparer<(Type, Type, Type)>
        {
            public static readonly TypeTripleComparer Instance = new();
            public bool Equals((Type, Type, Type) a, (Type, Type, Type) b) => ReferenceEquals(a.Item1, b.Item1) && ReferenceEquals(a.Item2, b.Item2) && ReferenceEquals(a.Item3, b.Item3);
            public int GetHashCode((Type, Type, Type) k) => HashCode.Combine(RuntimeHelpers.GetHashCode(k.Item1), RuntimeHelpers.GetHashCode(k.Item2), RuntimeHelpers.GetHashCode(k.Item3));
        }

        // reference comparison of the Type keys (see MemberResolver)
        private static readonly Dictionary<(Type, Type, Type), MethodInfo> ConversionCache = new(TypeTripleComparer.Instance);

        private static MethodInfo FindConversion(Type declaring, Type from, Type to)
        {
            var key = (declaring, from, to);
            if (ConversionCache.TryGetValue(key, out var cached)) return cached;
            // FlattenHierarchy: the operator may be declared on a base (IndicatorBase<T> → decimal for every indicator)
            var method = declaring.GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.FlattenHierarchy)
                .FirstOrDefault(m => (m.Name == "op_Implicit" || m.Name == "op_Explicit")
                                     && m.ReturnType == to
                                     && m.GetParameters().Length == 1
                                     && m.GetParameters()[0].ParameterType.IsAssignableFrom(from));
            ConversionCache[key] = method;
            return method;
        }
    }
}
