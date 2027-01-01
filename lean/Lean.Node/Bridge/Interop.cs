using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices.JavaScript;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace QuantConnect.Node.Bridge
{
    /// <summary>
    /// Generic object access entry points used by the JavaScript proxies (lib/bridge).
    /// Arguments: values marshaled as JSType.Any + parallel kind codes (<see cref="Marshal.ArgKind"/>).
    /// Results: encoded with <see cref="Marshal.Encode"/>.
    /// </summary>
    public static partial class Interop
    {
        [JSExport]
        [return: JSMarshalAs<JSType.Any>]
        public static object Construct(int typeId, [JSMarshalAs<JSType.Array<JSType.Any>>] object[] args, int[] kinds)
        {
            var type = TypeRegistry.Get(typeId);
            return Marshal.Encode(MemberResolver.Construct(type, Marshal.DecodeArgs(args, kinds)));
        }

        [JSExport]
        [return: JSMarshalAs<JSType.Any>]
        public static object Call(int handle, string member, [JSMarshalAs<JSType.Array<JSType.Any>>] object[] args, int[] kinds)
        {
            var target = ObjectRegistry.Get(handle);
            // a JS subclass calling super.member(...) must reach the managed implementation, not its own override
            using (JsSubclass.EnterBaseCall(target, member))
            {
                return Marshal.Encode(MemberResolver.Invoke(target, target.GetType(), member, Marshal.DecodeArgs(args, kinds), false));
            }
        }

        /// <summary>Calls a member with managed virtual dispatch (as the engine would), bypassing the super-call guard; for tests</summary>
        [JSExport]
        [return: JSMarshalAs<JSType.Any>]
        public static object CallVirtual(int handle, string member, [JSMarshalAs<JSType.Array<JSType.Any>>] object[] args, int[] kinds)
        {
            var target = ObjectRegistry.Get(handle);
            return Marshal.Encode(MemberResolver.Invoke(target, target.GetType(), member, Marshal.DecodeArgs(args, kinds), false));
        }

        /// <summary>Diagnostics for JS subclasses: emitted type name, binding presence and the JS-implemented members asked so far</summary>
        [JSExport]
        public static string DescribeSubclass(int handle)
        {
            var target = ObjectRegistry.Get(handle);
            var binding = JsSubclass.BindingOf(target);
            var type = target.GetType();
            var overrides = type.GetMethods(System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.DeclaredOnly).Select(m => m.Name).Distinct().OrderBy(n => n);
            return $"{type.FullName} : {type.BaseType?.FullName}; emitted={JsSubclass.IsEmitted(type)}; binding={(binding == null ? "none" : $"class {binding.ClassId}, members [{string.Join(",", binding.Members.Keys)}]")}; overrides [{string.Join(",", overrides)}]";
        }

        /// <summary>Creates the managed twin of a JS object whose class extends a managed type (see <see cref="JsSubclass"/>)</summary>
        [JSExport]
        [return: JSMarshalAs<JSType.Any>]
        public static object ConstructSubclass(int classId, int baseTypeId, string name, JSObject instance, [JSMarshalAs<JSType.Array<JSType.Any>>] object[] args, int[] kinds)
        {
            var baseType = TypeRegistry.Get(baseTypeId);
            return Marshal.Encode(JsSubclass.Construct(classId, baseType, name, instance, Marshal.DecodeArgs(args, kinds)));
        }

        /// <summary>The type id of the managed type emitted for a JS class (used when the class itself is passed as a value: addData(MyData, ...))</summary>
        [JSExport]
        public static int SubclassType(int classId, int baseTypeId, string name)
        {
            return TypeRegistry.IdOf(JsSubclass.TypeFor(classId, TypeRegistry.Get(baseTypeId), name));
        }

        [JSExport]
        [return: JSMarshalAs<JSType.Any>]
        public static object CallStatic(int typeId, string member, [JSMarshalAs<JSType.Array<JSType.Any>>] object[] args, int[] kinds)
        {
            var type = TypeRegistry.Get(typeId);
            return Marshal.Encode(MemberResolver.Invoke(null, type, member, Marshal.DecodeArgs(args, kinds), true));
        }

        [JSExport]
        [return: JSMarshalAs<JSType.Any>]
        public static object Get(int handle, string member)
        {
            var target = ObjectRegistry.Get(handle);
            using (JsSubclass.EnterBaseCall(target, member))
            {
                return Marshal.Encode(MemberResolver.GetMember(target, target.GetType(), member, false));
            }
        }

        [JSExport]
        public static void Set(int handle, string member, [JSMarshalAs<JSType.Any>] object value, int kind)
        {
            var target = ObjectRegistry.Get(handle);
            using (JsSubclass.EnterBaseCall(target, member))
            {
                MemberResolver.SetMember(target, target.GetType(), member, Marshal.DecodeArg(value, kind), false);
            }
        }

        [JSExport]
        [return: JSMarshalAs<JSType.Any>]
        public static object GetStatic(int typeId, string member)
        {
            var type = TypeRegistry.Get(typeId);
            return Marshal.Encode(MemberResolver.GetMember(null, type, member, true));
        }

        [JSExport]
        public static void SetStatic(int typeId, string member, [JSMarshalAs<JSType.Any>] object value, int kind)
        {
            var type = TypeRegistry.Get(typeId);
            MemberResolver.SetMember(null, type, member, Marshal.DecodeArg(value, kind), true);
        }

        [JSExport]
        public static void AddEventHandler(int handle, string member, int functionId)
        {
            var target = ObjectRegistry.Get(handle);
            MemberResolver.AddEventHandler(target, target.GetType(), member, functionId, false);
        }

        /// <summary>Unsubscribes the handler subscribed with the same JS function (see MemberResolver.RemoveEventHandler)</summary>
        [JSExport]
        public static bool RemoveEventHandler(int handle, string member, int functionId)
        {
            var target = ObjectRegistry.Get(handle);
            return MemberResolver.RemoveEventHandler(target, target.GetType(), member, functionId, false);
        }

        /// <summary>Kind of the member on the object's runtime type (see <see cref="MemberResolver.Kind"/>)</summary>
        [JSExport]
        public static string MemberKind(int typeId, string member, bool isStatic)
        {
            return MemberResolver.MemberKind(TypeRegistry.Get(typeId), member, isStatic);
        }

        /// <summary>Whether an instance member is virtual (or abstract) and not sealed: a JS subclass can override it</summary>
        [JSExport]
        public static bool IsOverridable(int typeId, string member)
        {
            return MemberResolver.IsOverridable(TypeRegistry.Get(typeId), member);
        }

        /// <summary>Type id of a nested public type reached as a static member (Futures.Indices); 0 when there is none</summary>
        [JSExport]
        public static int NestedType(int typeId, string member)
        {
            var nested = MemberResolver.NestedType(TypeRegistry.Get(typeId), member);
            return nested == null ? 0 : TypeRegistry.IdOf(nested);
        }

        [JSExport]
        public static void Release(int handle) => ObjectRegistry.Release(handle);

        /// <summary>Enables/disables overload resolution tracing (debug log lines)</summary>
        [JSExport]
        public static void SetTrace(bool enabled) => MemberResolver.Trace = enabled;

        /// <summary>Enables/disables strict overload resolution (a tie between overloads throws)</summary>
        [JSExport]
        public static void SetStrict(bool enabled) => MemberResolver.Strict = enabled;

        /// <summary>
        /// Dry run of the overload resolution for the matrix test: the signature of the overload a call would bind, without
        /// invoking it. handle 0 resolves against the type alone (a static call, or an instance call whose scoring needs no target).
        /// </summary>
        [JSExport]
        public static string Bind(int typeId, int handle, string member, [JSMarshalAs<JSType.Array<JSType.Any>>] object[] args, int[] kinds, bool isStatic, bool strict)
        {
            var target = handle == 0 ? null : ObjectRegistry.Get(handle);
            var type = handle == 0 ? TypeRegistry.Get(typeId) : target.GetType();
            return MemberResolver.Bind(target, type, member, Marshal.DecodeArgs(args, kinds), isStatic, strict);
        }

        [JSExport]
        public static int LiveHandles() => ObjectRegistry.Count;

        /// <summary>Type id of a type by full name (0 if not found)</summary>
        [JSExport]
        public static int ResolveType(string fullName)
        {
            var type = TypeRegistry.Find(fullName);
            return type == null ? 0 : TypeRegistry.IdOf(type);
        }

        /// <summary>Closes a generic type definition with the given type arguments</summary>
        [JSExport]
        public static int MakeGenericType(int typeId, int[] argumentIds)
        {
            var type = TypeRegistry.Get(typeId).MakeGenericType(argumentIds.Select(TypeRegistry.Get).ToArray());
            return TypeRegistry.IdOf(type);
        }

        /// <summary>
        /// JSON description of a type: {id, name, fullName, baseType, isEnum, isInterface, isAbstract, isValueType, isEnumerable, isDictionary, enumValues}
        /// </summary>
        [JSExport]
        public static string TypeInfo(int typeId)
        {
            var type = TypeRegistry.Get(typeId);
            var info = new JObject
            {
                ["id"] = typeId,
                ["name"] = type.Name,
                ["fullName"] = type.FullName,
                ["baseType"] = type.BaseType == null || type.BaseType == typeof(object) || type.BaseType == typeof(ValueType) || type.BaseType == typeof(Enum) ? 0 : TypeRegistry.IdOf(type.BaseType),
                ["isEnum"] = type.IsEnum,
                ["isInterface"] = type.IsInterface,
                ["isAbstract"] = type.IsAbstract,
                ["isValueType"] = type.IsValueType,
                ["isDelegate"] = typeof(Delegate).IsAssignableFrom(type),
                ["isEnumerable"] = type != typeof(string) && typeof(IEnumerable).IsAssignableFrom(type),
                ["isDynamicObject"] = typeof(System.Dynamic.DynamicObject).IsAssignableFrom(type),
                ["isDictionary"] = typeof(IDictionary).IsAssignableFrom(type) || type.GetInterfaces().Any(i => i.IsGenericType && (i.GetGenericTypeDefinition() == typeof(IDictionary<,>) || i.GetGenericTypeDefinition() == typeof(IReadOnlyDictionary<,>))),
                ["isDisposable"] = typeof(IDisposable).IsAssignableFrom(type),
            };
            if (type.IsEnum)
            {
                var values = new JObject();
                foreach (var name in Enum.GetNames(type))
                {
                    values[name] = Convert.ToDouble(Enum.Parse(type, name));
                }
                info["enumValues"] = values;
                info["isFlags"] = type.IsDefined(typeof(FlagsAttribute), false);
            }
            return info.ToString(Formatting.None);
        }

        /// <summary>
        /// All public types of the API assemblies: JSON array of [fullName, typeId]. Used to populate globalThis.
        /// </summary>
        [JSExport]
        public static string TypeCatalog()
        {
            var array = new JArray();
            foreach (var assembly in TypeRegistry.ApiAssemblies)
            {
                Type[] types;
                try { types = assembly.GetExportedTypes(); } catch { continue; }
                foreach (var type in types)
                {
                    if (type.IsNested || type.Namespace == null) continue;
                    array.Add(new JArray(type.FullName, TypeRegistry.IdOf(type), type.IsGenericTypeDefinition));
                }
            }
            return array.ToString(Formatting.None);
        }

        /// <summary>Reflection dump of the public API for the type generator (see ApiManifest.cs)</summary>
        [JSExport]
        public static string ApiManifest() => Bridge.ApiManifest.Build();

        /// <summary>Diagnostic: checks that System.Reflection.Emit can define a runtime subclass (needed for JS custom data types)</summary>
        [JSExport]
        public static string TestReflectionEmit()
        {
            try
            {
                var builder = System.Reflection.Emit.AssemblyBuilder
                    .DefineDynamicAssembly(new System.Reflection.AssemblyName("QcLeanEmitProbe"), System.Reflection.Emit.AssemblyBuilderAccess.Run)
                    .DefineDynamicModule("MainModule")
                    .DefineType("Probe", System.Reflection.TypeAttributes.Class | System.Reflection.TypeAttributes.Public, typeof(QuantConnect.Data.BaseData));
                var type = builder.CreateType();
                var instance = Activator.CreateInstance(type);
                return $"ok: {type.FullName} : {type.BaseType.Name}, instance {instance.GetType().Name}";
            }
            catch (Exception e)
            {
                return "error: " + e;
            }
        }

        /// <summary>Diagnostic: emits a subclass with an IL method body (needed for JS subclasses of managed types)</summary>
        [JSExport]
        public static string TestEmitOverride()
        {
            try
            {
                var builder = System.Reflection.Emit.AssemblyBuilder
                    .DefineDynamicAssembly(new System.Reflection.AssemblyName("QcLeanEmitProbe2"), System.Reflection.Emit.AssemblyBuilderAccess.Run)
                    .DefineDynamicModule("MainModule")
                    .DefineType("Probe2", System.Reflection.TypeAttributes.Class | System.Reflection.TypeAttributes.Public, typeof(QuantConnect.Data.BaseData));
                var baseMethod = typeof(QuantConnect.Data.BaseData).GetMethod("Clone", Type.EmptyTypes);
                var method = builder.DefineMethod("Clone", System.Reflection.MethodAttributes.Public | System.Reflection.MethodAttributes.Virtual | System.Reflection.MethodAttributes.HideBySig, typeof(QuantConnect.Data.BaseData), Type.EmptyTypes);
                var il = method.GetILGenerator();
                var helper = typeof(Interop).GetMethod(nameof(ProbeHelper), System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.Public);
                il.Emit(System.Reflection.Emit.OpCodes.Ldarg_0);
                il.Emit(System.Reflection.Emit.OpCodes.Call, helper);
                il.Emit(System.Reflection.Emit.OpCodes.Ret);
                builder.DefineMethodOverride(method, baseMethod);
                var type = builder.CreateType();
                var instance = (QuantConnect.Data.BaseData)Activator.CreateInstance(type);
                var clone = instance.Clone();
                return $"ok: clone is {clone.GetType().Name}, value {clone.Value}";
            }
            catch (Exception e)
            {
                return "error: " + e;
            }
        }

        public static QuantConnect.Data.BaseData ProbeHelper(QuantConnect.Data.BaseData self) => new QuantConnect.Data.Market.TradeBar { Value = 42 };

        /// <summary>Materializes an enumerable: primitives → typed arrays / string[], objects → tagged handle array</summary>
        [JSExport]
        [return: JSMarshalAs<JSType.Any>]
        public static object ToArray(int handle)
        {
            var target = ObjectRegistry.Get(handle);
            if (target is string) return new[] { target };
            if (target is not IEnumerable enumerable) throw new InvalidOperationException($"{target.GetType().Name} is not enumerable");
            var items = enumerable.Cast<object>().ToList();
            return items.Count == 0 ? Marshal.EncodeRefArray(items) : EncodeItems(items);
        }

        /// <summary>
        /// The items of a collection for JS: all strings or all numbers as typed arrays, a compact handle array when every item is an
        /// object, and element by element when a value type the bridge turns into a JS value is among them (a DateTime becomes a Date,
        /// a bool a boolean, an enum member a number), so that iterating HashSet&lt;DateTime&gt; or List&lt;bool&gt; reads like a property of that type
        /// </summary>
        private static object EncodeItems(List<object> items)
        {
            if (items.All(i => i is string)) return items.Cast<string>().ToArray();
            if (items.All(i => i != null && IsNumeric(i)))
            {
                return items.Select(i => Convert.ToDouble(i, System.Globalization.CultureInfo.InvariantCulture)).ToArray();
            }
            // a chunk mixing objects with values the bridge turns into JS values (a List<object> of numbers and strings, a DateTime among
            // nulls) goes element by element too; only a chunk of objects takes the compact handle array
            if (items.Any(i => i is DateTime || i is bool || i is Enum || i is char || i is string || (i != null && IsNumeric(i)))) return items.Select(Marshal.Encode).ToArray();
            return Marshal.EncodeRefArray(items);
        }

        /// <summary>
        /// The enumerator of a lazy enumeration, registered behind an object of its own. A LINQ iterator (Select, Where, OfType, ...)
        /// and a compiler generated `yield` iterator return themselves from GetEnumerator() on the first call of their thread: registered
        /// as they are, the enumerator took the handle of the enumerable (ObjectRegistry deduplicates by reference), and the release
        /// of the enumerator at the end of the iteration freed the enumerable's handle under its live JS proxy (the handle then went
        /// to the next registered object). `MapFile.ToCsvLines()` iterated twice showed it.
        /// </summary>
        private sealed class EnumeratorHolder : IDisposable
        {
            public readonly IEnumerator Enumerator;
            public EnumeratorHolder(IEnumerator enumerator) { Enumerator = enumerator; }
            public void Dispose() => (Enumerator as IDisposable)?.Dispose();
        }

        /// <summary>Starts a lazy enumeration: a handle to the IEnumerator, released by the JS iterator when it finishes or is closed, and by the sweep when an iterator taken by hand is dropped (round 110)</summary>
        [JSExport]
        public static int GetEnumerator(int handle)
        {
            var target = ObjectRegistry.Get(handle);
            if (target is string s) return ObjectRegistry.Add(new EnumeratorHolder(new[] { s }.GetEnumerator()));
            if (target is not IEnumerable enumerable) throw new InvalidOperationException($"{target.GetType().Name} is not enumerable");
            return ObjectRegistry.Add(new EnumeratorHolder(enumerable.GetEnumerator()));
        }

        /// <summary>The enumerator behind an enumerator handle (a holder since the fix above; a bare enumerator is accepted too)</summary>
        private static IEnumerator EnumeratorOf(int enumeratorHandle)
        {
            var target = ObjectRegistry.Get(enumeratorHandle);
            return target is EnumeratorHolder holder ? holder.Enumerator : (IEnumerator)target;
        }

        /// <summary>
        /// Pulls up to <paramref name="count"/> items from an enumerator started by <see cref="GetEnumerator"/>; null once it is exhausted.
        /// The JS iterator asks for one item at a time for its first 64 items and for growing chunks after that, so a consumer that
        /// stops early (break) has read at most the current chunk ahead of a C# foreach over the same lazy pipeline (history
        /// requests count the data points they served: a break after 100 of 1000 minute bars leaves some 250 served, not 100).
        /// </summary>
        [JSExport]
        [return: JSMarshalAs<JSType.Any>]
        public static object EnumeratorNext(int enumeratorHandle, int count)
        {
            var enumerator = EnumeratorOf(enumeratorHandle);
            var items = new List<object>(count);
            while (items.Count < count && enumerator.MoveNext()) items.Add(enumerator.Current);
            if (items.Count == 0)
            {
                (enumerator as IDisposable)?.Dispose();
                return null;
            }
            return EncodeItems(items);
        }

        /// <summary>Disposes an enumerator abandoned before its end (break out of for..of) and releases its handle</summary>
        [JSExport]
        public static void EnumeratorDispose(int enumeratorHandle)
        {
            try { (EnumeratorOf(enumeratorHandle) as IDisposable)?.Dispose(); }
            catch (InvalidOperationException) { /* already released */ }
            ObjectRegistry.Release(enumeratorHandle);
        }

        private static bool IsNumeric(object value) => value is double or int or long or decimal or float or short or byte or uint or ulong or ushort or sbyte || value is Enum;

        /// <summary>Managed ToString of an object</summary>
        [JSExport]
        public static string Stringify(int handle) => ObjectRegistry.Get(handle)?.ToString();

        /// <summary>The object as a number through its implicit conversion operator (IndicatorBase → decimal), NaN when it has none</summary>
        [JSExport]
        public static double ToNumber(int handle)
        {
            var instance = ObjectRegistry.Get(handle);
            if (instance == null) return double.NaN;
            if (instance is IConvertible convertible && instance is not string && instance is not Enum)
            {
                try { return convertible.ToDouble(System.Globalization.CultureInfo.InvariantCulture); } catch (InvalidCastException) { }
            }
            var converted = MemberResolver.ImplicitToNumber(instance);
            return converted ?? double.NaN;
        }

        /// <summary>
        /// Equals of two handles. Like pythonnet's `==`, falls back to the types' `operator ==` with implicit conversions
        /// (Symbol == OptionContract, Indicator == decimal), so `py.eq(symbol, contract)` means what the Python port meant
        /// </summary>
        [JSExport]
        public static bool Equals(int left, int right)
        {
            var a = ObjectRegistry.Get(left);
            var b = ObjectRegistry.Get(right);
            if (Equals(a, b)) return true;
            if (a == null || b == null || a.GetType() == b.GetType()) return false;
            return MemberResolver.OperatorEquals(a, b);
        }

        /// <summary>Invokes a managed delegate held by JS (TimeInForce.GoodTilDate is a Func&lt;DateTime, TimeInForce&gt; property)</summary>
        [JSExport]
        [return: JSMarshalAs<JSType.Any>]
        public static object InvokeDelegate(int handle, [JSMarshalAs<JSType.Array<JSType.Any>>] object[] args, int[] kinds)
        {
            var target = (Delegate)ObjectRegistry.Get(handle);
            var parameters = target.GetType().GetMethod("Invoke").GetParameters();
            var decoded = Marshal.DecodeArgs(args, kinds);
            var converted = new object[parameters.Length];
            for (var i = 0; i < parameters.Length; i++)
            {
                var value = i < decoded.Length ? decoded[i] : null;
                converted[i] = Marshal.TryConvert(value, parameters[i].ParameterType, out var result, out _) ? result : value;
            }
            try
            {
                return Marshal.Encode(target.DynamicInvoke(converted));
            }
            catch (System.Reflection.TargetInvocationException e) when (e.InnerException != null)
            {
                System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(e.InnerException).Throw();
                throw;
            }
        }

        /// <summary>Newtonsoft JSON of a managed object (the proxy's toJSON, so JSON.stringify works on managed values)</summary>
        [JSExport]
        public static string ToJson(int handle) => JsonConvert.SerializeObject(ObjectRegistry.Get(handle));

        /// <summary>Equality of a managed object and a JS primitive (`symbol == "?AAPL"`, `orderStatus == 3`): Equals, then op_Equality with implicit conversions</summary>
        [JSExport]
        public static bool EqualsPlain(int handle, [JSMarshalAs<JSType.Any>] object value)
        {
            var a = ObjectRegistry.Get(handle);
            var b = Marshal.DecodeArg(value, 0);
            if (a == null || b == null) return a == null && b == null;
            if (a.Equals(b)) return true;
            if (a is IConvertible && b is double d)
            {
                try { return Convert.ToDouble(a, System.Globalization.CultureInfo.InvariantCulture) == d; } catch (Exception) { return false; }
            }
            return MemberResolver.OperatorEquals(a, b);
        }

        /// <summary>
        /// A binary operator of managed operands (`py.add(securityChanges, other)`): op_Addition, op_Subtraction, op_Multiply, op_Division.
        /// <paramref name="reversed"/> puts the handle's object on the right (`2 * span`)
        /// </summary>
        [JSExport]
        [return: JSMarshalAs<JSType.Any>]
        public static object Operator(int handle, string name, [JSMarshalAs<JSType.Any>] object other, int kind, bool reversed)
        {
            var self = ObjectRegistry.Get(handle);
            var value = Marshal.DecodeArg(other, kind);
            return Marshal.Encode(reversed ? MemberResolver.BinaryOperator(name, value, self) : MemberResolver.BinaryOperator(name, self, value));
        }

        /// <summary>
        /// The names a dynamic property may have been stored under: the JS name itself, then snake_case (Python ports: `security.add("fast_ema", …)`
        /// read as `security.fastEma`) and PascalCase
        /// </summary>
        private static IEnumerable<string> DynamicNames(string name)
        {
            yield return name;
            // `security[""]`: no other spelling of an empty name (and name[0] below has nothing to read)
            if (string.IsNullOrEmpty(name)) yield break;
            var snake = System.Text.RegularExpressions.Regex.Replace(name, "(?<!^)([A-Z])", "_$1").ToLowerInvariant();
            if (snake != name) yield return snake;
            var camel = System.Text.RegularExpressions.Regex.Replace(name, "_+([a-z0-9])", m => m.Groups[1].Value.ToUpperInvariant());
            if (camel != name) yield return camel;
            var pascal = char.ToUpperInvariant(name[0]) + name.Substring(1);
            if (pascal != name) yield return pascal;
        }

        /// <summary>DynamicObject custom property by name (Security.TryGetMember): true when it exists</summary>
        [JSExport]
        public static bool DynamicHas(int handle, string name)
        {
            return ObjectRegistry.Get(handle) is System.Dynamic.DynamicObject dynamic && DynamicNames(name).Any(n => dynamic.TryGetMember(new NamedGetBinder(n), out _));
        }

        /// <summary>DynamicObject custom property by name; null when it does not exist</summary>
        [JSExport]
        [return: JSMarshalAs<JSType.Any>]
        public static object DynamicGet(int handle, string name)
        {
            var dynamic = (System.Dynamic.DynamicObject)ObjectRegistry.Get(handle);
            foreach (var n in DynamicNames(name))
            {
                if (dynamic.TryGetMember(new NamedGetBinder(n), out var result)) return Marshal.Encode(result);
            }
            return null;
        }

        /// <summary>Sets a DynamicObject custom property (Security.TrySetMember); an existing property under another spelling of the name is updated</summary>
        [JSExport]
        public static bool DynamicSet(int handle, string name, [JSMarshalAs<JSType.Any>] object value, int kind)
        {
            var dynamic = (System.Dynamic.DynamicObject)ObjectRegistry.Get(handle);
            // new properties are stored snake_case, as a Python algorithm would (`security.slow_ema = …`), so `security.get(T, "slow_ema")` finds them
            var key = DynamicNames(name).FirstOrDefault(n => dynamic.TryGetMember(new NamedGetBinder(n), out _)) ?? DynamicNames(name).Skip(1).FirstOrDefault(n => n.ToLowerInvariant() == n) ?? name;
            return dynamic.TrySetMember(new NamedSetBinder(key), Marshal.DecodeArg(value, kind));
        }

        private sealed class NamedGetBinder : System.Dynamic.GetMemberBinder
        {
            public NamedGetBinder(string name) : base(name, false) { }
            public override System.Dynamic.DynamicMetaObject FallbackGetMember(System.Dynamic.DynamicMetaObject target, System.Dynamic.DynamicMetaObject errorSuggestion) => throw new NotSupportedException();
        }

        private sealed class NamedSetBinder : System.Dynamic.SetMemberBinder
        {
            public NamedSetBinder(string name) : base(name, false) { }
            public override System.Dynamic.DynamicMetaObject FallbackSetMember(System.Dynamic.DynamicMetaObject target, System.Dynamic.DynamicMetaObject value, System.Dynamic.DynamicMetaObject errorSuggestion) => throw new NotSupportedException();
        }

        /// <summary>Hash code of an object (for JS maps keyed by managed objects)</summary>
        [JSExport]
        public static int HashCode(int handle) => ObjectRegistry.Get(handle)?.GetHashCode() ?? 0;

        /// <summary>
        /// Called by the JS host right before it rethrows a managed exception proxy out of a hook/callback, so the managed
        /// side can surface the original exception instead of a JSException wrapping its string form
        /// </summary>
        [JSExport]
        public static void SetPendingException(int handle)
        {
            Marshal.PendingException = ObjectRegistry.Get(handle) as Exception;
        }

        /// <summary>Registers the JS algorithm instance; the next backtest uses an <see cref="Wrappers.AlgorithmJsWrapper"/> around it</summary>
        [JSExport]
        public static int CreateAlgorithm(JSObject instance, int baseHandle)
        {
            var baseAlgorithm = (QuantConnect.Algorithm.QCAlgorithm)ObjectRegistry.Get(baseHandle);
            var wrapper = new Wrappers.AlgorithmJsWrapper(instance, baseAlgorithm);
            Providers.NodeSetupHandler.AlgorithmFactory = _ => wrapper;
            return ObjectRegistry.Add(wrapper);
        }
    }
}
