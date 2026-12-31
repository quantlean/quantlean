using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Reflection.Emit;
using QuantConnect.Indicators;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices.JavaScript;

namespace QuantConnect.Node.Bridge
{
    /// <summary>
    /// JavaScript subclasses of managed types (`class MyAlpha extends AlphaModel`, `class MyData extends JsData`, …).
    /// For every JS class a managed type is emitted at runtime: a subclass of the proxied base (or an implementation of the
    /// interface) whose virtual members dispatch to the JS instance when the JS class defines them, and to the base otherwise.
    /// The Python port does the same with hand written *PythonWrapper classes; here Reflection.Emit covers every type at once.
    /// </summary>
    public static class JsSubclass
    {
        /// <summary>Per-instance link between a managed object and the JS object that extends it</summary>
        public sealed class Binding
        {
            public JSObject Js;
            public int ClassId;
            public readonly Dictionary<string, bool> Members = new(StringComparer.Ordinal);
            public bool Has(string name)
            {
                if (Members.TryGetValue(name, out var has) && has) return true;
                has = Host.HasMember(Js, name);
                if (has) Members[name] = true; // a false answer is not cached: fields appear after construction
                return has;
            }
        }

        private static readonly ConditionalWeakTable<object, Binding> Bindings = new();
        private static readonly Dictionary<int, Type> ByClassId = new();
        private static readonly Dictionary<Type, int> ClassIdByType = new(ReferenceEqualityComparer.Instance);
        private static readonly ModuleBuilder Module = AssemblyBuilder
            .DefineDynamicAssembly(new AssemblyName("QuantConnect.Node.JsSubclasses"), AssemblyBuilderAccess.Run)
            .DefineDynamicModule("JsSubclasses");

        // (js object, class id) consumed by the constructor of the next emitted instance created from JS
        private static JSObject _pendingJs;
        private static int _pendingClassId;
        // (instance, js member) whose managed implementation JS explicitly asked for (super.update(...))
        private static readonly Stack<(object Target, string Member)> BaseCalls = new();

        public static int ClassIdOf(Type type) => ClassIdByType.TryGetValue(type, out var id) ? id : -1;
        public static bool IsEmitted(Type type) => ClassIdByType.ContainsKey(type);

        private static readonly Dictionary<ConstructorInfo, ParameterInfo[]> BaseParameters = new(ReferenceEqualityComparer.Instance);

        /// <summary>
        /// The parameters of the base constructor an emitted constructor forwards to; null for anything but a constructor of an
        /// emitted type. The emitted constructor copies the base's parameters, but a default TypeBuilder cannot store as a
        /// constant (a decimal: ArnaudLegouxMovingAverage.offset = 0.85m, MaximumDrawdownPercentPerSecurity's 0.05m; a
        /// Nullable&lt;T&gt; with a value) is dropped and leaves a bare [Optional]: the binder reads the default from here.
        /// </summary>
        public static ParameterInfo[] BaseConstructorParameters(MethodBase method)
        {
            if (method is not ConstructorInfo ctor || ctor.DeclaringType == null || !IsEmitted(ctor.DeclaringType)) return null;
            if (BaseParameters.TryGetValue(ctor, out var cached)) return cached;
            var types = ctor.GetParameters().Select(p => p.ParameterType).ToArray();
            var baseCtor = ctor.DeclaringType.BaseType?.GetConstructor(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic, null, types, null);
            return BaseParameters[ctor] = baseCtor?.GetParameters();
        }
        public static Binding BindingOf(object instance) => instance != null && Bindings.TryGetValue(instance, out var b) ? b : null;

        /// <summary>Returns the emitted type for a JS class, creating it on first use</summary>
        public static Type TypeFor(int classId, Type baseType, string name)
        {
            if (ByClassId.TryGetValue(classId, out var existing)) return existing;
            var type = Emit(baseType, classId, name);
            ByClassId[classId] = type;
            ClassIdByType[type] = classId;
            return type;
        }

        /// <summary>Constructs the emitted type for a JS instance that is being created on the JS side</summary>
        public static object Construct(int classId, Type baseType, string name, JSObject js, object[] args)
        {
            var type = TypeFor(classId, baseType, name);
            _pendingJs = js;
            _pendingClassId = classId;
            try
            {
                var instance = MemberResolver.Construct(type, args);
                if (_pendingJs != null) Attach(instance, js, classId); // base without emitted constructor hook (should not happen)
                return instance;
            }
            finally
            {
                _pendingJs = null;
            }
        }

        private static readonly Dictionary<(int ClassId, Type Target), Type> DuckTypes = new();
        private static readonly HashSet<Type> DuckTypeSet = new();

        /// <summary>The JS object behind a duck typed implementation (see <see cref="Implement"/>)</summary>
        public static bool TryGetDuckJs(object instance, out JSObject js)
        {
            js = null;
            if (!DuckTypeSet.Contains(instance.GetType())) return false;
            var binding = BindingOf(instance);
            if (binding == null) return false;
            js = binding.Js;
            return true;
        }
        private static readonly ConditionalWeakTable<JSObject, Dictionary<Type, object>> DuckInstances = new();

        /// <summary>
        /// Wraps a duck typed JS object (instance of a class without managed base) into an emitted implementation of
        /// <paramref name="target"/> (an interface, or an abstract class with a parameterless constructor); the same JS
        /// object gets the same managed wrapper for the same target
        /// </summary>
        public static object Implement(Type target, JSObject js)
        {
            var perTarget = DuckInstances.GetOrCreateValue(js);
            if (perTarget.TryGetValue(target, out var existing)) return existing;
            var info = Host.DuckClass(js);
            var sep = info.IndexOf('|');
            var classId = int.Parse(info.Substring(0, sep));
            var name = info.Substring(sep + 1);
            if (!DuckTypes.TryGetValue((classId, target), out var type))
            {
                type = Emit(target, classId, name);
                DuckTypes[(classId, target)] = type;
                DuckTypeSet.Add(type);
                ClassIdByType[type] = classId;
            }
            _pendingJs = js;
            _pendingClassId = classId;
            try
            {
                var instance = MemberResolver.Construct(type, Array.Empty<object>());
                if (_pendingJs != null) Attach(instance, js, classId);
                perTarget[target] = instance;
                if (MemberResolver.Trace) Host.Log("debug", $"JsSubclass: {name} implements {target.Name} (duck typed)");
                return instance;
            }
            finally
            {
                _pendingJs = null;
            }
        }

        private static void Attach(object instance, JSObject js, int classId)
        {
            Bindings.AddOrUpdate(instance, new Binding { Js = js, ClassId = classId });
        }

        /// <summary>Called by every emitted constructor: links the new managed object with its JS twin (existing or created now)</summary>
        public static void OnConstructed(object instance)
        {
            if (_pendingJs != null)
            {
                Attach(instance, _pendingJs, _pendingClassId);
                _pendingJs = null;
                return;
            }
            // created from managed code (Clone, Reader, Activator): make the JS object around the new handle
            var classId = ClassIdOf(instance.GetType());
            if (classId < 0) return;
            var handle = ObjectRegistry.Add(instance);
            try
            {
                var js = Host.CreateInstance(classId, handle);
                Attach(instance, js, classId);
                if (MemberResolver.Trace) Host.Log("debug", $"JsSubclass: created JS twin for {instance.GetType().Name} (handle {handle})");
            }
            catch (Exception e)
            {
                Host.Log("error", $"JsSubclass: could not create the JS instance for {instance.GetType().Name}: {e.Message}");
                throw;
            }
        }

        /// <summary>Marks a call that JS makes into the managed implementation of its own override (super.member(...))</summary>
        public static IDisposable EnterBaseCall(object target, string member)
        {
            if (BindingOf(target) == null) return null;
            BaseCalls.Push((target, MemberResolver.ToPascal(member)));
            return new Popper();
        }

        private sealed class Popper : IDisposable
        {
            public void Dispose() => BaseCalls.Pop();
        }

        // ------------------------------------------------------------------ dispatch (called from emitted IL)

        /// <summary>True when the JS class implements the member (and this is not a super call into the base)</summary>
        public static bool ShouldCallJs(object self, string jsName, int arity)
        {
            var binding = BindingOf(self);
            if (binding == null)
            {
                if (MemberResolver.Trace) Host.Log("debug", $"JsSubclass: {self.GetType().Name}.{jsName}: no JS binding, calling the managed implementation");
                return false;
            }
            if (BaseCalls.Count > 0)
            {
                var top = BaseCalls.Peek();
                if (ReferenceEquals(top.Target, self) && string.Equals(top.Member, MemberResolver.ToPascal(jsName), StringComparison.OrdinalIgnoreCase)) return false;
            }
            if (!binding.Has(jsName)) return false;
            if (arity >= 0)
            {
                // overloaded virtual (OnEndOfDay() / OnEndOfDay(Symbol)): the JS function's declared parameter count picks the overload
                var declared = Host.MemberArity(binding.Js, jsName);
                if (declared >= 0 && declared != arity) return false;
            }
            return true;
        }

        public static void InvokeVoid(object self, string jsName, object[] args)
        {
            Invoke(self, jsName, args);
        }

        public static R Invoke<R>(object self, string jsName, object[] args)
        {
            var result = Invoke(self, jsName, args);
            return Convert<R>(result, jsName);
        }

        private static object Invoke(object self, string jsName, object[] args)
        {
            var binding = BindingOf(self);
            var encoded = new object[args.Length];
            for (var i = 0; i < args.Length; i++) encoded[i] = Marshal.Encode(args[i]);
            if (MemberResolver.Trace) Host.Log("debug", $"JsSubclass: -> JS {self.GetType().Name}.{jsName}({args.Length} args)");
            try
            {
                var result = Marshal.DecodeJsResult(Marshal.GuardJsCall(() => Host.InvokeMember(binding.Js, jsName, encoded)));
                if (MemberResolver.Trace) Host.Log("debug", $"JsSubclass: <- JS {self.GetType().Name}.{jsName} = {(result == null ? "null" : result.GetType().Name)}");
                return result;
            }
            catch (Exception e)
            {
                if (MemberResolver.Trace) Host.Log("debug", $"JsSubclass: JS {self.GetType().Name}.{jsName} threw {e.GetType().Name}: {e.Message}");
                throw;
            }
        }

        /// <summary>Invokes a JS override of a method with out parameters: the result must be an array of <paramref name="expected"/> values</summary>
        public static object[] InvokeTuple(object self, string jsName, object[] args, int expected)
        {
            var result = Invoke(self, jsName, args);
            object[] items = result switch
            {
                null => null,
                Marshal.HandleArray handles => handles.Items,
                double[] doubles => doubles.Cast<object>().ToArray(),
                object[] array => array,
                _ => expected == 1 ? new[] { result } : null,
            };
            if (items == null || items.Length != expected)
            {
                throw new InvalidCastException($"{jsName}() must return an array of {expected} values [result, out parameters...], got {(result == null ? "null" : result.GetType().Name)}");
            }
            return items;
        }

        public static T ConvertOut<T>(object value, string jsName) => Convert<T>(value, jsName);

        public static R GetProperty<R>(object self, string jsName)
        {
            var binding = BindingOf(self);
            var result = Marshal.DecodeJsResult(Marshal.GuardJsCall(() => Host.GetMember(binding.Js, jsName)));
            if (result == null) return default;
            if (Marshal.TryConvert(result, typeof(R), out var converted, out _)) return (R)converted;
            // a JS field named like a virtual property of the managed base (`private window = new RollingWindow(...)` in a class
            // extending Indicator, whose WindowBase.Window is virtual) is taken as the override of that property; say so
            var baseName = self.GetType().BaseType?.Name ?? self.GetType().Name;
            throw new InvalidCastException($"the member '{jsName}' of the JS class {self.GetType().Name} overrides the managed property {baseName}.{MemberResolver.ToPascal(jsName)} ({MemberResolver.TypeName(typeof(R))}) but holds a {result.GetType().Name}: rename the field (for example _{jsName}) or return a {MemberResolver.TypeName(typeof(R))}");
        }

        /// <summary>
        /// IIndicatorWarmUpPeriodProvider.WarmUpPeriod of an emitted indicator: the JS member `warmUpPeriod` when the class has
        /// one, else 0 (LEAN then warns that the indicator cannot be warmed up, as it does for any indicator without a period).
        /// </summary>
        public static int WarmUpPeriodOf(object self)
        {
            var binding = BindingOf(self);
            if (binding == null || !binding.Has("warmUpPeriod")) return 0;
            return GetProperty<int>(self, "warmUpPeriod");
        }

        public static void SetProperty(object self, string jsName, object value)
        {
            var binding = BindingOf(self);
            var encoded = Marshal.Encode(value);
            Marshal.GuardJsCall(() => { Host.SetMember(binding.Js, jsName, encoded); return null; });
        }

        public static void ThrowNotImplemented(object self, string jsName)
        {
            var binding = BindingOf(self);
            throw new NotImplementedException($"{self.GetType().BaseType?.Name ?? self.GetType().Name}.{MemberResolver.ToPascal(jsName)} is abstract: implement {jsName}() in the JS class");
        }

        private static R Convert<R>(object value, string jsName)
        {
            if (value == null) return default;
            if (Marshal.TryConvert(value, typeof(R), out var converted, out _)) return (R)converted;
            throw new InvalidCastException($"{jsName}() returned {value.GetType().Name}, expected {typeof(R).Name}");
        }

        // ------------------------------------------------------------------ emission

        private static readonly HashSet<string> UsedNames = new();

        private static Type Emit(Type baseType, int classId, string name)
        {
            if (baseType.IsSealed && !baseType.IsInterface) throw new InvalidOperationException($"{baseType.FullName} is sealed and cannot be extended from JavaScript");
            var parent = baseType.IsInterface ? typeof(object) : baseType;
            // the emitted type keeps the JS class name: LEAN puts Type.Name into custom data symbols ("BTC.Bitcoin") and
            // SecurityIdentifier.TypeMapping; only a second, different JS class with the same name gets a suffix
            var typeName = $"QuantConnect.Node.Js.{Sanitize(name)}";
            for (var i = 2; !UsedNames.Add(typeName); i++) typeName = $"QuantConnect.Node.Js.{Sanitize(name)}_{i}";
            var builder = Module.DefineType(typeName, TypeAttributes.Public | TypeAttributes.Class, parent);
            if (baseType.IsInterface) builder.AddInterfaceImplementation(baseType);

            EmitConstructors(builder, parent);
            EmitWarmUpPeriod(builder, parent);

            var overloadCounts = new Dictionary<string, HashSet<int>>();
            var methods = OverridableMethods(baseType).ToList();
            foreach (var m in methods)
            {
                var js = JsName(m.Name);
                if (!overloadCounts.TryGetValue(js, out var set)) overloadCounts[js] = set = new HashSet<int>();
                set.Add(m.GetParameters().Length);
            }
            var accessors = new HashSet<MethodInfo>();
            foreach (var property in OverridableProperties(baseType))
            {
                EmitProperty(builder, property, accessors);
            }
            foreach (var method in methods)
            {
                if (accessors.Contains(method) || method.IsSpecialName) continue;
                var js = JsName(method.Name);
                var arity = overloadCounts[js].Count > 1 ? method.GetParameters().Length : -1;
                EmitMethod(builder, method, js, arity);
            }
            return builder.CreateType();
        }

        /// <summary>
        /// A JS indicator gets IIndicatorWarmUpPeriodProvider like LEAN's PythonIndicator, so WarmUpIndicator() and the warm-up of
        /// RegisterIndicator() work for it when the class declares `warmUpPeriod`
        /// </summary>
        private static void EmitWarmUpPeriod(TypeBuilder builder, Type parent)
        {
            if (!typeof(IndicatorBase).IsAssignableFrom(parent) || typeof(IIndicatorWarmUpPeriodProvider).IsAssignableFrom(parent)) return;
            builder.AddInterfaceImplementation(typeof(IIndicatorWarmUpPeriodProvider));
            var interfaceGetter = typeof(IIndicatorWarmUpPeriodProvider).GetProperty(nameof(IIndicatorWarmUpPeriodProvider.WarmUpPeriod)).GetGetMethod();
            var property = builder.DefineProperty(nameof(IIndicatorWarmUpPeriodProvider.WarmUpPeriod), PropertyAttributes.None, typeof(int), Type.EmptyTypes);
            var getter = builder.DefineMethod("get_" + nameof(IIndicatorWarmUpPeriodProvider.WarmUpPeriod),
                MethodAttributes.Public | MethodAttributes.Virtual | MethodAttributes.HideBySig | MethodAttributes.SpecialName | MethodAttributes.NewSlot | MethodAttributes.Final,
                typeof(int), Type.EmptyTypes);
            var il = getter.GetILGenerator();
            il.Emit(OpCodes.Ldarg_0);
            il.Emit(OpCodes.Call, typeof(JsSubclass).GetMethod(nameof(WarmUpPeriodOf)));
            il.Emit(OpCodes.Ret);
            property.SetGetMethod(getter);
            builder.DefineMethodOverride(getter, interfaceGetter);
        }

        private static string Sanitize(string name) => new string((name ?? "JsClass").Where(char.IsLetterOrDigit).ToArray()) is { Length: > 0 } s ? s : "JsClass";

        private static string JsName(string name)
        {
            if (string.IsNullOrEmpty(name) || char.IsLower(name[0])) return name;
            return char.ToLowerInvariant(name[0]) + name.Substring(1);
        }

        private static void EmitConstructors(TypeBuilder builder, Type parent)
        {
            var onConstructed = typeof(JsSubclass).GetMethod(nameof(OnConstructed));
            var ctors = parent.GetConstructors(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic)
                .Where(c => !c.IsPrivate && !c.IsAssembly && !c.GetParameters().Any(p => p.ParameterType.IsByRef || p.ParameterType.IsPointer))
                .ToList();
            foreach (var ctor in ctors)
            {
                var parameters = ctor.GetParameters();
                var defined = builder.DefineConstructor(MethodAttributes.Public | MethodAttributes.HideBySig | MethodAttributes.SpecialName | MethodAttributes.RTSpecialName,
                    CallingConventions.Standard, parameters.Select(p => p.ParameterType).ToArray());
                for (var i = 0; i < parameters.Length; i++)
                {
                    var p = defined.DefineParameter(i + 1, parameters[i].Attributes & ~ParameterAttributes.HasDefault, parameters[i].Name);
                    if (parameters[i].HasDefaultValue && parameters[i].DefaultValue != null && !(parameters[i].DefaultValue is DBNull))
                    {
                        // a decimal or a Nullable<T> with a value is no CLI constant: the parameter stays [Optional] without a default,
                        // and the binder takes the default from the base constructor (BaseConstructorParameters)
                        try { p.SetConstant(parameters[i].DefaultValue); } catch (ArgumentException) { }
                    }
                }
                var il = defined.GetILGenerator();
                il.Emit(OpCodes.Ldarg_0);
                for (var i = 0; i < parameters.Length; i++) EmitLdarg(il, i + 1);
                il.Emit(OpCodes.Call, ctor);
                il.Emit(OpCodes.Ldarg_0);
                il.Emit(OpCodes.Call, onConstructed);
                il.Emit(OpCodes.Ret);
            }
        }

        private static IEnumerable<MethodInfo> OverridableMethods(Type baseType)
        {
            var flags = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
            IEnumerable<MethodInfo> candidates = baseType.IsInterface
                ? new[] { baseType }.Concat(baseType.GetInterfaces()).SelectMany(i => i.GetMethods())
                : baseType.GetMethods(flags);
            var seen = new HashSet<MethodInfo>();
            foreach (var m in candidates)
            {
                if (!baseType.IsInterface)
                {
                    if (!m.IsVirtual || m.IsFinal || m.IsPrivate || m.IsAssembly) continue;
                    if (m.DeclaringType == typeof(object) && m.Name != "ToString") continue;
                    if (m.Name == "Finalize" || m.Name == "Equals" || m.Name == "GetHashCode" || m.Name == "MemberwiseClone") continue;
                }
                if (m.IsGenericMethodDefinition) continue;
                // `out` parameters are supported (the JS override returns [result, out1, ...] like a Python tuple); `ref` ones are not
                if (m.GetParameters().Any(p => (p.ParameterType.IsByRef && !p.IsOut) || p.ParameterType.IsPointer) || m.ReturnType.IsByRef || m.ReturnType.IsPointer) continue;
                // obsolete overloads (BaseData.Reader(..., DataFeedEndpoint)) are never called by the engine
                if (m.IsDefined(typeof(ObsoleteAttribute), true)) continue;
                // stream based overloads (BaseData.Reader(config, StreamReader, ...)) stay managed: declaring them would make
                // the engine pick the stream path (Type.ImplementsStreamReader) and hand JS a reader it cannot use
                if (m.GetParameters().Any(p => typeof(System.IO.TextReader).IsAssignableFrom(p.ParameterType) || typeof(System.IO.Stream).IsAssignableFrom(p.ParameterType))) continue;
                // the most derived declaration wins (GetMethods already collapses overrides, but interface lists may repeat)
                if (!seen.Add(m)) continue;
                yield return m;
            }
        }

        private static IEnumerable<PropertyInfo> OverridableProperties(Type baseType)
        {
            var flags = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic;
            IEnumerable<PropertyInfo> candidates = baseType.IsInterface
                ? new[] { baseType }.Concat(baseType.GetInterfaces()).SelectMany(i => i.GetProperties())
                : baseType.GetProperties(flags);
            foreach (var p in candidates)
            {
                if (p.GetIndexParameters().Length > 0) continue;
                var getter = p.GetGetMethod(true);
                var setter = p.GetSetMethod(true);
                var accessor = getter ?? setter;
                if (accessor == null) continue;
                if (!baseType.IsInterface && (!accessor.IsVirtual || accessor.IsFinal || accessor.IsPrivate || accessor.IsAssembly)) continue;
                if (p.PropertyType.IsByRef || p.PropertyType.IsPointer) continue;
                yield return p;
            }
        }

        private static void EmitProperty(TypeBuilder builder, PropertyInfo property, HashSet<MethodInfo> accessors)
        {
            var js = JsName(property.Name);
            var defined = builder.DefineProperty(property.Name, PropertyAttributes.None, property.PropertyType, Type.EmptyTypes);
            var getter = property.GetGetMethod(true);
            var setter = property.GetSetMethod(true);
            if (getter != null && getter.IsVirtual && !getter.IsFinal && !getter.IsPrivate && !getter.IsAssembly || getter != null && property.DeclaringType.IsInterface)
            {
                accessors.Add(getter);
                var m = DefineOverride(builder, getter);
                var il = m.GetILGenerator();
                var toBase = il.DefineLabel();
                EmitShouldCallJs(il, js, -1, toBase);
                il.Emit(OpCodes.Ldarg_0);
                il.Emit(OpCodes.Ldstr, js);
                il.Emit(OpCodes.Call, typeof(JsSubclass).GetMethod(nameof(GetProperty)).MakeGenericMethod(property.PropertyType));
                il.Emit(OpCodes.Ret);
                il.MarkLabel(toBase);
                EmitBaseCallOrThrow(il, getter, js);
                defined.SetGetMethod(m);
            }
            if (setter != null && (setter.IsVirtual && !setter.IsFinal && !setter.IsPrivate && !setter.IsAssembly || property.DeclaringType.IsInterface))
            {
                accessors.Add(setter);
                var m = DefineOverride(builder, setter);
                var il = m.GetILGenerator();
                var toBase = il.DefineLabel();
                EmitShouldCallJs(il, js, -1, toBase);
                il.Emit(OpCodes.Ldarg_0);
                il.Emit(OpCodes.Ldstr, js);
                il.Emit(OpCodes.Ldarg_1);
                if (property.PropertyType.IsValueType) il.Emit(OpCodes.Box, property.PropertyType);
                il.Emit(OpCodes.Call, typeof(JsSubclass).GetMethod(nameof(SetProperty)));
                il.Emit(OpCodes.Ret);
                il.MarkLabel(toBase);
                EmitBaseCallOrThrow(il, setter, js);
                defined.SetSetMethod(m);
            }
        }

        private static void EmitMethod(TypeBuilder builder, MethodInfo method, string js, int arity)
        {
            var m = DefineOverride(builder, method);
            var il = m.GetILGenerator();
            var parameters = method.GetParameters();
            var toBase = il.DefineLabel();
            EmitShouldCallJs(il, js, arity, toBase);

            var array = il.DeclareLocal(typeof(object[]));
            EmitLdcI4(il, parameters.Length);
            il.Emit(OpCodes.Newarr, typeof(object));
            il.Emit(OpCodes.Stloc, array);
            var outs = parameters.Select((p, i) => (Parameter: p, Index: i)).Where(x => x.Parameter.IsOut).ToArray();
            for (var i = 0; i < parameters.Length; i++)
            {
                il.Emit(OpCodes.Ldloc, array);
                EmitLdcI4(il, i);
                if (parameters[i].IsOut)
                {
                    il.Emit(OpCodes.Ldnull); // the JS override sees the out parameter as a null placeholder (Python passes None)
                }
                else
                {
                    EmitLdarg(il, i + 1);
                    if (parameters[i].ParameterType.IsValueType) il.Emit(OpCodes.Box, parameters[i].ParameterType);
                }
                il.Emit(OpCodes.Stelem_Ref);
            }
            if (outs.Length == 0)
            {
                il.Emit(OpCodes.Ldarg_0);
                il.Emit(OpCodes.Ldstr, js);
                il.Emit(OpCodes.Ldloc, array);
                if (method.ReturnType == typeof(void))
                {
                    il.Emit(OpCodes.Call, typeof(JsSubclass).GetMethod(nameof(InvokeVoid)));
                }
                else
                {
                    il.Emit(OpCodes.Call, typeof(JsSubclass).GetMethods().First(x => x.Name == nameof(Invoke) && x.IsGenericMethodDefinition && x.IsPublic).MakeGenericMethod(method.ReturnType));
                }
                il.Emit(OpCodes.Ret);
            }
            else
            {
                // JS returns [result, out1, out2, ...] (outs only for a void method), like the Python tuple `return False, message`
                var hasResult = method.ReturnType != typeof(void);
                var tuple = il.DeclareLocal(typeof(object[]));
                il.Emit(OpCodes.Ldarg_0);
                il.Emit(OpCodes.Ldstr, js);
                il.Emit(OpCodes.Ldloc, array);
                EmitLdcI4(il, outs.Length + (hasResult ? 1 : 0));
                il.Emit(OpCodes.Call, typeof(JsSubclass).GetMethod(nameof(InvokeTuple)));
                il.Emit(OpCodes.Stloc, tuple);
                var convert = typeof(JsSubclass).GetMethod(nameof(ConvertOut));
                for (var k = 0; k < outs.Length; k++)
                {
                    var elementType = outs[k].Parameter.ParameterType.GetElementType();
                    EmitLdarg(il, outs[k].Index + 1);
                    il.Emit(OpCodes.Ldloc, tuple);
                    EmitLdcI4(il, k + (hasResult ? 1 : 0));
                    il.Emit(OpCodes.Ldelem_Ref);
                    il.Emit(OpCodes.Ldstr, js);
                    il.Emit(OpCodes.Call, convert.MakeGenericMethod(elementType));
                    il.Emit(OpCodes.Stobj, elementType);
                }
                if (hasResult)
                {
                    il.Emit(OpCodes.Ldloc, tuple);
                    EmitLdcI4(il, 0);
                    il.Emit(OpCodes.Ldelem_Ref);
                    il.Emit(OpCodes.Ldstr, js);
                    il.Emit(OpCodes.Call, convert.MakeGenericMethod(method.ReturnType));
                }
                il.Emit(OpCodes.Ret);
            }

            il.MarkLabel(toBase);
            EmitBaseCallOrThrow(il, method, js);
        }

        private static MethodBuilder DefineOverride(TypeBuilder builder, MethodInfo method)
        {
            var attributes = MethodAttributes.Public | MethodAttributes.Virtual | MethodAttributes.HideBySig;
            if (method.IsSpecialName) attributes |= MethodAttributes.SpecialName;
            if (method.DeclaringType.IsInterface) attributes |= MethodAttributes.NewSlot | MethodAttributes.Final;
            var parameters = method.GetParameters();
            var defined = builder.DefineMethod(method.Name, attributes, method.ReturnType, parameters.Select(p => p.ParameterType).ToArray());
            for (var i = 0; i < parameters.Length; i++) defined.DefineParameter(i + 1, parameters[i].IsOut ? ParameterAttributes.Out : ParameterAttributes.None, parameters[i].Name);
            builder.DefineMethodOverride(defined, method);
            return defined;
        }

        private static void EmitShouldCallJs(ILGenerator il, string js, int arity, Label toBase)
        {
            il.Emit(OpCodes.Ldarg_0);
            il.Emit(OpCodes.Ldstr, js);
            EmitLdcI4(il, arity);
            il.Emit(OpCodes.Call, typeof(JsSubclass).GetMethod(nameof(ShouldCallJs)));
            il.Emit(OpCodes.Brfalse, toBase);
        }

        private static void EmitBaseCallOrThrow(ILGenerator il, MethodInfo method, string js)
        {
            if (method.IsAbstract)
            {
                il.Emit(OpCodes.Ldarg_0);
                il.Emit(OpCodes.Ldstr, js);
                il.Emit(OpCodes.Call, typeof(JsSubclass).GetMethod(nameof(ThrowNotImplemented)));
                if (method.ReturnType != typeof(void))
                {
                    // unreachable, keeps the verifier happy
                    var local = il.DeclareLocal(method.ReturnType);
                    il.Emit(OpCodes.Ldloc, local);
                }
                il.Emit(OpCodes.Ret);
                return;
            }
            il.Emit(OpCodes.Ldarg_0);
            var count = method.GetParameters().Length;
            for (var i = 0; i < count; i++) EmitLdarg(il, i + 1);
            il.Emit(OpCodes.Call, method); // non-virtual call: the base implementation
            il.Emit(OpCodes.Ret);
        }

        private static void EmitLdarg(ILGenerator il, int index)
        {
            switch (index)
            {
                case 0: il.Emit(OpCodes.Ldarg_0); break;
                case 1: il.Emit(OpCodes.Ldarg_1); break;
                case 2: il.Emit(OpCodes.Ldarg_2); break;
                case 3: il.Emit(OpCodes.Ldarg_3); break;
                default:
                    if (index < 256) il.Emit(OpCodes.Ldarg_S, (byte)index);
                    else il.Emit(OpCodes.Ldarg, (short)index);
                    break;
            }
        }

        private static void EmitLdcI4(ILGenerator il, int value)
        {
            if (value >= -1 && value <= 8) il.Emit(value switch { -1 => OpCodes.Ldc_I4_M1, 0 => OpCodes.Ldc_I4_0, 1 => OpCodes.Ldc_I4_1, 2 => OpCodes.Ldc_I4_2, 3 => OpCodes.Ldc_I4_3, 4 => OpCodes.Ldc_I4_4, 5 => OpCodes.Ldc_I4_5, 6 => OpCodes.Ldc_I4_6, 7 => OpCodes.Ldc_I4_7, _ => OpCodes.Ldc_I4_8 });
            else il.Emit(OpCodes.Ldc_I4, value);
        }
    }
}
