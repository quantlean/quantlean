using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Runtime.ExceptionServices;
using QuantConnect;
using QuantConnect.Data;

namespace QuantConnect.Node.Bridge
{
    /// <summary>
    /// Resolves camelCase member names coming from JavaScript to managed members and picks overloads by the runtime
    /// argument types (the role pythonnet's MethodBinder plays for Python algorithms).
    /// </summary>
    public static class MemberResolver
    {
        /// <summary>Kinds reported to JS so it can define the right proxy member</summary>
        public static class Kind
        {
            public const string None = "none";
            public const string Method = "method";
            public const string Property = "property";
            public const string ReadOnlyProperty = "readonly";
            public const string Field = "field";
            public const string Event = "event";
            public const string Type = "type";
        }

        private sealed class MemberGroup
        {
            public string Name;
            public MethodInfo[] Methods = Array.Empty<MethodInfo>();
            public PropertyInfo Property;
            public FieldInfo Field;
            public EventInfo Event;
            public PropertyInfo[] Indexers = Array.Empty<PropertyInfo>();
            public bool IsEmpty => Methods.Length == 0 && Property == null && Field == null && Event == null && Indexers.Length == 0;
        }

        // Type and MethodBase keys compare by reference: runtime Type objects are canonical, and Mono's Type.Equals/GetHashCode go
        // through metadata comparisons (mono_metadata_type_equal) that showed up in the profile of every bridge call
        private static readonly Dictionary<Type, Dictionary<string, MemberGroup>> InstanceCache = new(ReferenceEqualityComparer.Instance);
        private static readonly Dictionary<Type, Dictionary<string, MemberGroup>> StaticCache = new(ReferenceEqualityComparer.Instance);

        private static Dictionary<string, MemberGroup> CacheFor(Type type, bool isStatic)
        {
            var cache = isStatic ? StaticCache : InstanceCache;
            if (!cache.TryGetValue(type, out var byName)) cache[type] = byName = new Dictionary<string, MemberGroup>(StringComparer.Ordinal);
            return byName;
        }

        /// <summary>When true every rejected overload candidate is logged (debug level) with the reason, and the overload bound</summary>
        public static bool Trace { get; set; }

        /// <summary>
        /// When true a call that two overloads with different parameter lists fit equally well throws instead of taking the
        /// first one declared (QC_BRIDGE_STRICT=1, and the overload matrix test). Off by default: the first declared overload
        /// is the documented behaviour for the ties the scoring rules cannot separate.
        /// </summary>
        public static bool Strict { get; set; }

        /// <summary>The overload a call binds, as the trace and the matrix test report it: Name(Type name, ...) with full type names</summary>
        public static string Signature(MethodBase method)
        {
            var name = method is ConstructorInfo ? method.DeclaringType?.Name + ".ctor" : method.Name;
            return $"{name}({string.Join(", ", method.GetParameters().Select(p => TypeName(p.ParameterType) + " " + p.Name))})";
        }

        internal static string TypeName(Type type)
        {
            if (type.IsByRef) return TypeName(type.GetElementType()) + "&";
            if (type.IsArray) return TypeName(type.GetElementType()) + "[]";
            if (type.IsGenericParameter) return type.Name;
            if (!type.IsGenericType) return type.FullName ?? type.Name;
            var definition = type.GetGenericTypeDefinition().FullName ?? type.Name;
            var tick = definition.IndexOf('`');
            return $"{(tick < 0 ? definition : definition.Substring(0, tick))}<{string.Join(", ", type.GetGenericArguments().Select(TypeName))}>";
        }

        /// <summary>
        /// Dry run of the overload resolution: the signature of the overload a call with these arguments would bind, without
        /// invoking it. "#ctor" names the constructors. Throws MissingMethodException when nothing binds and, when strict,
        /// AmbiguousMatchException when two overloads tie.
        /// </summary>
        public static string Bind(object target, Type type, string jsName, object[] args, bool isStatic, bool strict)
        {
            IEnumerable<MethodBase> candidates;
            if (jsName == "#ctor")
            {
                candidates = type.GetConstructors(BindingFlags.Public | BindingFlags.Instance);
            }
            else
            {
                var group = Resolve(type, jsName, isStatic);
                if (group.Methods.Length == 0) throw new MissingMemberException(type.FullName, jsName);
                candidates = group.Methods;
            }
            var previous = Strict;
            Strict = strict;
            try
            {
                if (!TryBind(candidates, args, out var method, out _, target)) throw new MissingMethodException(Describe(type, jsName, args, candidates));
                return Signature(method);
            }
            finally
            {
                Strict = previous;
            }
        }

        private static void Reject(MethodBase method, string reason)
        {
            if (Trace) Host.Log("debug", $"MemberResolver: rejected {method.DeclaringType?.Name}.{method.Name}({string.Join(", ", method.GetParameters().Select(p => p.ParameterType.Name))}): {reason}");
        }

        private static readonly Dictionary<string, string[]> Aliases = new(StringComparer.Ordinal)
        {
            ["has"] = new[] { "ContainsKey", "Contains" },
            ["containsKey"] = new[] { "ContainsKey" },
            ["length"] = new[] { "Count", "Length" },
            ["size"] = new[] { "Count", "Length" },
            ["toString"] = new[] { "ToString" },
            ["equals"] = new[] { "Equals" },
        };

        /// <summary>camelCase → PascalCase</summary>
        /// <summary>
        /// `total_portfolio_value` → TotalPortfolioValue and `GOOD_TIL_CANCELED` → GoodTilCanceled (a Python member or a Python
        /// enum-like constant); null when the name is not spelled like one
        /// </summary>
        public static string SnakeToPascal(string name)
        {
            if (string.IsNullOrEmpty(name) || name.IndexOf('_') <= 0 || name[^1] == '_') return null;
            var upper = char.IsUpper(name[0]);
            var parts = name.Split('_');
            var builder = new System.Text.StringBuilder(name.Length);
            foreach (var part in parts)
            {
                if (part.Length == 0) return null;
                foreach (var c in part) if (!(upper ? char.IsUpper(c) : char.IsLower(c)) && !char.IsDigit(c)) return null;
                builder.Append(char.ToUpperInvariant(part[0])).Append(upper ? part.Substring(1).ToLowerInvariant() : part.Substring(1));
            }
            return builder.ToString();
        }

        public static string ToPascal(string name)
        {
            if (string.IsNullOrEmpty(name) || char.IsUpper(name[0])) return name;
            return char.ToUpperInvariant(name[0]) + name.Substring(1);
        }

        /// <summary>Reports the kind of member a JS name resolves to on a type</summary>
        public static string MemberKind(Type type, string jsName, bool isStatic)
        {
            var group = Resolve(type, jsName, isStatic);
            if (group.IsEmpty)
            {
                if (isStatic && NestedType(type, jsName) != null) return Kind.Type;
                return jsName == "get" || jsName == "set" ? (Indexers(type).Length > 0 ? Kind.Method : Kind.None) : Kind.None;
            }
            if (group.Property != null) return VisibleSetter(group.Property) != null ? Kind.Property : Kind.ReadOnlyProperty;
            if (group.Field != null) return group.Field.IsInitOnly || group.Field.IsLiteral ? Kind.ReadOnlyProperty : Kind.Field;
            if (group.Event != null) return Kind.Event;
            return Kind.Method;
        }

        /// <summary>Whether the instance member is virtual (or abstract) and not sealed, so that an emitted JS subclass overrides it</summary>
        public static bool IsOverridable(Type type, string jsName)
        {
            var group = Resolve(type, jsName, false);
            if (group.IsEmpty) return false;
            static bool Virt(MethodInfo m) => m != null && m.IsVirtual && !m.IsFinal;
            if (group.Property != null) return Virt(group.Property.GetGetMethod(true)) || Virt(group.Property.GetSetMethod(true));
            if (group.Field != null || group.Event != null) return false;
            return group.Methods != null && group.Methods.Any(Virt);
        }

        private static MemberGroup Resolve(Type type, string jsName, bool isStatic)
        {
            var byName = CacheFor(type, isStatic);
            if (byName.TryGetValue(jsName, out var cached)) return cached;

            var flags = BindingFlags.Public | BindingFlags.FlattenHierarchy | (isStatic ? BindingFlags.Static : BindingFlags.Instance);
            var candidates = new List<string> { ToPascal(jsName) };
            if (jsName != candidates[0]) candidates.Add(jsName);
            if (Aliases.TryGetValue(jsName, out var aliases)) candidates.AddRange(aliases);
            // the Python spelling of a member (total_portfolio_value, set_start_date), as LEAN's Python wrapper accepts it
            var snakePascal = SnakeToPascal(jsName);
            if (snakePascal != null) candidates.Add(snakePascal);

            var group = new MemberGroup { Name = jsName };
            foreach (var name in candidates)
            {
                var members = GetMembers(type, name, flags);
                if (members.Length == 0) continue;
                group.Name = name;
                group.Methods = members.OfType<MethodInfo>().Where(m => !m.IsSpecialName).Distinct(MethodSignatureComparer.Instance).ToArray();
                group.Property = members.OfType<PropertyInfo>().FirstOrDefault(p => p.GetIndexParameters().Length == 0);
                group.Field = members.OfType<FieldInfo>().FirstOrDefault();
                group.Event = members.OfType<EventInfo>().FirstOrDefault();
                if (!group.IsEmpty) break;
            }
            if (group.IsEmpty)
            {
                // acronyms: `ema` → EMA, `rsi` → RSI, `ohlc` → OHLC (the generated typings use camelCase for every member); `add_cfd` → AddCfd
                var members = GetMembers(type, snakePascal ?? ToPascal(jsName), flags | BindingFlags.IgnoreCase);
                var exact = members.Select(m => m.Name).Distinct(StringComparer.Ordinal).ToArray();
                if (exact.Length == 1)
                {
                    group.Name = exact[0];
                    group.Methods = members.OfType<MethodInfo>().Where(m => !m.IsSpecialName).Distinct(MethodSignatureComparer.Instance).ToArray();
                    group.Property = members.OfType<PropertyInfo>().FirstOrDefault(p => p.GetIndexParameters().Length == 0);
                    group.Field = members.OfType<FieldInfo>().FirstOrDefault();
                    group.Event = members.OfType<EventInfo>().FirstOrDefault();
                }
            }
            if (!isStatic && (jsName == "get" || jsName == "set"))
            {
                group.Indexers = Indexers(type);
            }
            byName[jsName] = group;
            return group;
        }

        /// <summary>`a == b` through a user defined operator == of either type, converting the other operand implicitly</summary>
        private static readonly Dictionary<Type, MethodInfo> NumericConversions = new(ReferenceEqualityComparer.Instance);

        /// <summary>op_Implicit of the instance's type (or a base) to decimal/double/float/long/int, applied; null when there is none</summary>
        public static double? ImplicitToNumber(object instance)
        {
            var type = instance.GetType();
            if (!NumericConversions.TryGetValue(type, out var op))
            {
                op = null;
                for (var t = type; t != null && op == null; t = t.BaseType)
                {
                    op = t.GetMethods(BindingFlags.Public | BindingFlags.Static)
                        .FirstOrDefault(m => m.Name == "op_Implicit" && m.GetParameters().Length == 1 && m.GetParameters()[0].ParameterType.IsAssignableFrom(type)
                                             && (m.ReturnType == typeof(decimal) || m.ReturnType == typeof(double) || m.ReturnType == typeof(float) || m.ReturnType == typeof(long) || m.ReturnType == typeof(int)));
                }
                NumericConversions[type] = op;
            }
            if (op == null) return null;
            return Convert.ToDouble(op.Invoke(null, new[] { instance }), System.Globalization.CultureInfo.InvariantCulture);
        }

        public static bool OperatorEquals(object a, object b)
        {
            foreach (var type in new[] { a.GetType(), b.GetType() })
            {
                for (var t = type; t != null && t != typeof(object); t = t.BaseType)
                {
                    foreach (var op in t.GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly).Where(m => m.Name == "op_Equality" && m.GetParameters().Length == 2))
                    {
                        var p = op.GetParameters();
                        if (Marshal.TryConvert(a, p[0].ParameterType, out var left, out _) && Marshal.TryConvert(b, p[1].ParameterType, out var right, out _))
                        {
                            try { return (bool)op.Invoke(null, new[] { left, right }); } catch (TargetInvocationException) { }
                        }
                    }
                }
            }
            return false;
        }

        /// <summary>
        /// A user-defined binary operator (op_Addition, op_Subtraction, ...) of either operand's type, with implicit conversions of the operands:
        /// Python `self._changes + changes` on SecurityChanges, `span * 2`
        /// </summary>
        public static object BinaryOperator(string name, object left, object right)
        {
            foreach (var type in new[] { left?.GetType(), right?.GetType() }.Where(t => t != null).Distinct())
            {
                for (var t = type; t != null && t != typeof(object); t = t.BaseType)
                {
                    foreach (var op in t.GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.DeclaredOnly).Where(m => m.Name == name && m.GetParameters().Length == 2))
                    {
                        var p = op.GetParameters();
                        if (Marshal.TryConvert(left, p[0].ParameterType, out var a, out _) && Marshal.TryConvert(right, p[1].ParameterType, out var b, out _))
                        {
                            return op.Invoke(null, new[] { a, b });
                        }
                    }
                }
            }
            throw new InvalidOperationException($"No operator {name} for {left?.GetType().Name ?? "null"} and {right?.GetType().Name ?? "null"}");
        }

        /// <summary>Nested public type reachable as a static member (Futures.Indices, OptionPriceModels.QuantLib)</summary>
        public static Type NestedType(Type type, string jsName)
        {
            for (var t = type; t != null; t = t.BaseType)
            {
                var nested = t.GetNestedType(ToPascal(jsName), BindingFlags.Public) ?? t.GetNestedType(jsName, BindingFlags.Public);
                if (nested != null) return nested;
            }
            return null;
        }

        private static MemberInfo[] GetMembers(Type type, string name, BindingFlags flags)
        {
            // protected (family) members are visible to JS subclasses: `super.shouldEmitInsight(...)`; private/internal ones are not
            flags |= BindingFlags.NonPublic;
            var members = type.GetMember(name, flags).Where(IsVisible).ToArray();
            if (type.IsInterface)
            {
                // interface members are not flattened by reflection
                members = members.Concat(type.GetInterfaces().SelectMany(i => i.GetMember(name, flags).Where(IsVisible))).ToArray();
            }
            else if (members.Length == 0 && (flags & BindingFlags.Instance) != 0)
            {
                // an explicit interface implementation (FluentScheduledEventBuilder.Run is IFluentSchedulingRunnable.Run) is a private
                // method with a qualified name: the interface's member invokes it on the instance
                members = type.GetInterfaces().SelectMany(i => i.GetMember(name, BindingFlags.Public | BindingFlags.Instance)).ToArray();
            }
            return members;
        }

        private static bool IsVisible(MemberInfo member)
        {
            switch (member)
            {
                case MethodBase m: return m.IsPublic || m.IsFamily || m.IsFamilyOrAssembly;
                case PropertyInfo p:
                    var accessor = p.GetGetMethod(true) ?? p.GetSetMethod(true);
                    return accessor != null && (accessor.IsPublic || accessor.IsFamily || accessor.IsFamilyOrAssembly);
                case FieldInfo f: return f.IsPublic || f.IsFamily || f.IsFamilyOrAssembly;
                case EventInfo e:
                    var add = e.GetAddMethod(true);
                    return add != null && (add.IsPublic || add.IsFamily || add.IsFamilyOrAssembly);
                default: return false;
            }
        }

        private static readonly Dictionary<Type, PropertyInfo[]> IndexerCache = new(ReferenceEqualityComparer.Instance);

        private static PropertyInfo[] Indexers(Type type)
        {
            if (IndexerCache.TryGetValue(type, out var cached)) return cached;
            var indexers = type.GetProperties(BindingFlags.Public | BindingFlags.Instance | BindingFlags.FlattenHierarchy)
                .Where(p => p.GetIndexParameters().Length > 0)
                .Concat(type.GetInterfaces().SelectMany(i => i.GetProperties().Where(p => p.GetIndexParameters().Length > 0)))
                .ToArray();
            IndexerCache[type] = indexers;
            return indexers;
        }

        /// <summary>Invokes a method (or indexer / generic method) by JS name</summary>
        public static object Invoke(object target, Type type, string jsName, object[] args, bool isStatic)
        {
            var group = Resolve(type, jsName, isStatic);

            // dictionary style access: get(key) / set(key, value) → indexer, unless a type argument selects a generic Get<T>
            if (group.Indexers.Length > 0 && !(args.Length > 0 && args[0] is Type))
            {
                if (jsName == "get")
                {
                    // get(key) is Python's dict.get and JS Map.get: a missing key gives the default (undefined, or the second
                    // argument) instead of the indexer's KeyNotFoundException; getValue(key) and tryGetValue keep LEAN's behaviour
                    var keyArgs = args.Length == 2 ? new[] { args[0] } : args;
                    // a key in the form Symbol.toString() gives a symbol outside the SymbolCache ("XYZ R735QTJ8XC9X") is that symbol:
                    // the string indexer of a DataDictionary would look the text up in the cache and miss (round 115)
                    if (keyArgs.Length == 1 && keyArgs[0] is string text && text.IndexOf(' ') > 0 && !SymbolCache.TryGetSymbol(text, out _)
                        && Marshal.TryResolveSymbol(text, out var keySymbol) && group.Indexers.Any(i => i.GetIndexParameters()[0].ParameterType == typeof(Symbol)))
                    {
                        keyArgs = new object[] { keySymbol };
                    }
                    // a ticker that names no symbol on a dictionary keyed by Symbol (no string indexer): the default, as for a missing
                    // key; nothing unsubscribed can be in it (`data.bars['IBM']` before addEquity reads as null, as documented)
                    else if (keyArgs.Length == 1 && keyArgs[0] is string ticker && !Marshal.TryResolveSymbol(ticker, out _)
                        && group.Indexers.Length > 0 && group.Indexers.All(i => i.GetIndexParameters()[0].ParameterType == typeof(Symbol)))
                    {
                        return args.Length == 2 ? args[1] : null;
                    }
                    if (TryBind(group.Indexers.Select(i => i.GetGetMethod()).Where(m => m != null), keyArgs, out var getter, out var getterArgs))
                    {
                        try
                        {
                            return Call(getter, target, getterArgs);
                        }
                        catch (KeyNotFoundException)
                        {
                            return args.Length == 2 ? args[1] : null;
                        }
                    }
                }
                else if (jsName == "set")
                {
                    if (TryBind(group.Indexers.Select(i => i.GetSetMethod()).Where(m => m != null), args, out var setter, out var setterArgs))
                    {
                        return Call(setter, target, setterArgs);
                    }
                }
            }

            if (group.Methods.Length > 0)
            {
                if (TryBind(group.Methods, args, out var method, out var converted, target))
                {
                    return Call(method, target, converted);
                }
                // a membership test by a ticker that names no symbol is false, not a failure: `securities.containsKey('MSFT')` before
                // addEquity, as `"MSFT" in self.Securities` is in LEAN's Python (round 115)
                if (group.Name is "ContainsKey" or "Contains" && args.Length == 1 && args[0] is string membershipTicker && !Marshal.TryResolveSymbol(membershipTicker, out _)
                    && group.Methods.Any(m => m.GetParameters().Length == 1 && m.GetParameters()[0].ParameterType == typeof(Symbol)))
                {
                    return false;
                }
                throw new MissingMethodException(Describe(type, group.Name, args, group.Methods));
            }

            if (group.Property != null && args.Length == 0)
            {
                return ReadProperty(group.Property, target);
            }
            if (group.Field != null && args.Length == 0)
            {
                return group.Field.GetValue(target);
            }
            if (group.Property != null && args.Length == 1 && group.Property.CanWrite)
            {
                SetMember(target, type, jsName, args[0], isStatic);
                return null;
            }
            if (group.Event != null && args.Length == 1 && args[0] is Marshal.JsFunctionRef fn)
            {
                group.Event.AddEventHandler(target, JsFunction.CreateDelegate(fn, group.Event.EventHandlerType));
                return null;
            }

            throw new MissingMemberException(type.FullName, jsName);
        }

        /// <summary>Reads a property or field by JS name</summary>
        public static object GetMember(object target, Type type, string jsName, bool isStatic)
        {
            var group = Resolve(type, jsName, isStatic);
            if (group.Property != null) return ReadProperty(group.Property, target);
            if (group.Field != null) return group.Field.GetValue(target);
            if (group.Methods.Length > 0) throw new InvalidOperationException($"{type.Name}.{jsName} is a method, call it");
            throw new MissingMemberException(type.FullName, jsName);
        }

        /// <summary>
        /// A getter that throws (SecurityIdentifier.StrikePrice of an equity) surfaces its own exception, not reflection's
        /// "Exception has been thrown by the target of an invocation" wrapper, like a method call does
        /// </summary>
        private static object ReadProperty(PropertyInfo property, object target)
        {
            try
            {
                return Marshal.ByDeclaredType(property.GetValue(target), property.PropertyType);
            }
            catch (TargetInvocationException e) when (e.InnerException != null)
            {
                ExceptionDispatchInfo.Capture(e.InnerException).Throw();
                throw;
            }
        }

        /// <summary>Writes a property or field by JS name</summary>
        /// <summary>The public or protected setter of a property (a JS subclass sets `Name { get; protected set; }` like a Python one)</summary>
        private static MethodInfo VisibleSetter(PropertyInfo property)
        {
            var setter = property.GetSetMethod(true);
            return setter != null && (setter.IsPublic || setter.IsFamily || setter.IsFamilyOrAssembly) ? setter : null;
        }

        public static void SetMember(object target, Type type, string jsName, object value, bool isStatic)
        {
            var group = Resolve(type, jsName, isStatic);
            if (group.Property != null)
            {
                var setter = VisibleSetter(group.Property) ?? throw new InvalidOperationException($"{type.Name}.{group.Name} is read-only");
                if (!Marshal.TryConvert(value, group.Property.PropertyType, out var converted, out _))
                {
                    throw new ArgumentException($"Cannot assign {Describe(value)} to {type.Name}.{group.Name} ({group.Property.PropertyType.Name})");
                }
                Call(setter, target, new[] { converted });
                return;
            }
            if (group.Field != null)
            {
                if (!Marshal.TryConvert(value, group.Field.FieldType, out var converted, out _))
                {
                    throw new ArgumentException($"Cannot assign {Describe(value)} to {type.Name}.{group.Name} ({group.Field.FieldType.Name})");
                }
                group.Field.SetValue(target, converted);
                return;
            }
            throw new MissingMemberException(type.FullName, jsName);
        }

        /// <summary>Subscribes a JS function to an event</summary>
        /// <summary>the delegates subscribed from JS, per target, by "event#functionId": what RemoveEventHandler unsubscribes</summary>
        private static readonly System.Runtime.CompilerServices.ConditionalWeakTable<object, Dictionary<string, Delegate>> Subscriptions = new();
        private static readonly Dictionary<string, Delegate> StaticSubscriptions = new();

        public static void AddEventHandler(object target, Type type, string jsName, int functionId, bool isStatic)
        {
            var group = Resolve(type, jsName, isStatic);
            if (group.Event == null) throw new MissingMemberException(type.FullName, jsName);
            var handler = JsFunction.CreateDelegate(new Marshal.JsFunctionRef(functionId), group.Event.EventHandlerType);
            var subscriptions = isStatic || target == null ? StaticSubscriptions : Subscriptions.GetOrCreateValue(target);
            subscriptions[$"{jsName}#{functionId}"] = handler;
            group.Event.AddEventHandler(target, handler);
        }

        /// <summary>Unsubscribes the handler a JS function was subscribed with (`indicator.updated.remove(fn)`); no-op when it was not</summary>
        public static bool RemoveEventHandler(object target, Type type, string jsName, int functionId, bool isStatic)
        {
            var group = Resolve(type, jsName, isStatic);
            if (group.Event == null) throw new MissingMemberException(type.FullName, jsName);
            var subscriptions = isStatic || target == null ? StaticSubscriptions : (Subscriptions.TryGetValue(target, out var known) ? known : null);
            if (subscriptions == null || !subscriptions.Remove($"{jsName}#{functionId}", out var handler)) return false;
            group.Event.RemoveEventHandler(target, handler);
            return true;
        }

        /// <summary>Creates an instance picking the best constructor for the arguments</summary>
        public static object Construct(Type type, object[] args)
        {
            if (type.IsAbstract) throw new InvalidOperationException($"Cannot construct abstract type {type.FullName}");
            if (type.IsGenericTypeDefinition)
            {
                var typeArguments = args.TakeWhile(a => a is Type).Cast<Type>().ToArray();
                if (typeArguments.Length != type.GetGenericArguments().Length)
                {
                    throw new ArgumentException($"{type.Name} needs {type.GetGenericArguments().Length} type argument(s)");
                }
                type = type.MakeGenericType(typeArguments);
                args = args.Skip(typeArguments.Length).ToArray();
            }
            var constructors = type.GetConstructors(BindingFlags.Public | BindingFlags.Instance);
            if (TryBind(constructors, args, out var constructor, out var converted))
            {
                try
                {
                    var created = ((ConstructorInfo)constructor).Invoke(converted);
                    if (created is QuantConnect.Algorithm.QCAlgorithm algorithm) SeedParameters(algorithm);
                    return created;
                }
                catch (TargetInvocationException e) when (e.InnerException != null)
                {
                    ExceptionDispatchInfo.Capture(e.InnerException).Throw();
                    throw;
                }
            }
            if (type.IsValueType && args.Length == 0) return Activator.CreateInstance(type);
            throw new MissingMethodException(Describe(type, ".ctor", args, constructors));
        }

        /// <summary>
        /// The setup handler applies the job's parameters after the algorithm exists; a TypeScript class reads them earlier,
        /// in its field initializers (`private readonly period = this.getParameter('period', 10)`), which run inside `new`.
        /// The same values are applied here, as soon as the managed object is constructed.
        /// </summary>
        private static void SeedParameters(QuantConnect.Algorithm.QCAlgorithm algorithm)
        {
            try
            {
                // as JobQueue reads them for the job
                var json = QuantConnect.Configuration.Config.Get("parameters");
                var parameters = string.IsNullOrEmpty(json) ? null : Newtonsoft.Json.JsonConvert.DeserializeObject<Dictionary<string, string>>(json);
                if (parameters != null && parameters.Count > 0) algorithm.SetParameters(parameters);
            }
            catch (Exception e)
            {
                QuantConnect.Logging.Log.Trace($"MemberResolver.Construct(): parameters not applied at construction: {e.Message}");
            }
        }

        private static object Call(MethodBase method, object target, object[] args)
        {
            try
            {
                var result = method.Invoke(method.IsStatic ? null : target, args);
                var shape = ShapeOf(method);
                var parameters = shape.Parameters;
                if (shape.HasByRef)
                {
                    // like pythonnet: a method with out/ref parameters returns [result, out1, ...] (outs and refs only when void)
                    var tuple = new List<object>();
                    if (method is MethodInfo info && info.ReturnType != typeof(void)) tuple.Add(result);
                    for (var i = 0; i < parameters.Length; i++) if (parameters[i].ParameterType.IsByRef) tuple.Add(args[i]);
                    return tuple.ToArray();
                }
                // an array behind an IEnumerable<T> return stays a managed enumerable on the JS side (the typings' Enumerable<T>)
                return Marshal.ByDeclaredType(result, (method as MethodInfo)?.ReturnType);
            }
            catch (TargetInvocationException e) when (e.InnerException != null)
            {
                ExceptionDispatchInfo.Capture(e.InnerException).Throw();
                throw;
            }
        }

        /// <summary>
        /// Picks the overload with the best conversion score. Generic method definitions are closed with leading Type arguments.
        /// </summary>
        /// <summary>
        /// What binding needs to know about a method, read once: GetParameters, IsDefined and FullName are reflection calls that
        /// cost microseconds each in the AOT build, and binding ran them for every candidate on every call
        /// </summary>
        private sealed class Shape
        {
            public ParameterInfo[] Parameters;
            public bool PyObjectParameter;
            public bool PyObjectReturn;
            public bool IsParams;
            public bool HasByRef;
            public int TieBreak;
        }

        private static readonly Dictionary<MethodBase, Shape> Shapes = new(ReferenceEqualityComparer.Instance);

        private static Shape ShapeOf(MethodBase method)
        {
            if (Shapes.TryGetValue(method, out var shape)) return shape;
            var parameters = method.GetParameters();
            shape = new Shape
            {
                Parameters = parameters,
                PyObjectParameter = parameters.Any(p => InvolvesPyObject(p.ParameterType)),
                PyObjectReturn = method is MethodInfo info && info.ReturnType.FullName == "Python.Runtime.PyObject",
                IsParams = parameters.Length > 0 && parameters[^1].IsDefined(typeof(ParamArrayAttribute), false),
                HasByRef = parameters.Any(p => p.ParameterType.IsByRef),
                TieBreak = method.IsDefined(typeof(ObsoleteAttribute), false) ? -100 : 0,
            };
            // a closed generic method is made per call: do not keep those
            if (!(method is MethodInfo mi && mi.IsGenericMethod && !mi.IsGenericMethodDefinition)) Shapes[method] = shape;
            return shape;
        }

        private static bool TryBind(IEnumerable<MethodBase> candidates, object[] args, out MethodBase best, out object[] bestArgs, object target = null)
        {
            best = null;
            bestArgs = null;
            var bestScore = int.MinValue;
            // overloads that tie with the best one on a different parameter list: the first declared wins unless Strict
            List<MethodBase> tied = null;
            // among equal scores: delegates with more parameters (a JS function ignores extra arguments and sees more) and
            // overloads that are not obsolete win
            var bestTieBreak = int.MinValue;
            // trailing undefined arguments count as omitted
            var argCount = args.Length;
            while (argCount > 0 && args[argCount - 1] is Marshal.Missing) argCount--;

            foreach (var candidate in candidates)
            {
                var method = candidate;
                var callArgs = args;
                var callCount = argCount;
                var genericPenalty = 0;

                if (method is MethodInfo mi && mi.IsGenericMethodDefinition)
                {
                    var typeParameters = mi.GetGenericArguments().Length;
                    if (callCount >= typeParameters && args.Take(typeParameters).All(a => a is Type))
                    {
                        // explicit type arguments: history(TradeBar, symbol, 10)
                        try
                        {
                            method = mi.MakeGenericMethod(args.Take(typeParameters).Cast<Type>().ToArray());
                        }
                        catch (ArgumentException)
                        {
                            Reject(method, "type arguments violate the constraints");
                            continue;
                        }
                        callArgs = args.Skip(typeParameters).ToArray();
                        callCount -= typeParameters;
                        // the Type arguments count as exact matches (as they would for a `Type dataType` parameter), so that
                        // addData(Bitcoin, 'BTC', res) binds AddData<T>(string, Resolution?) rather than the AddData(Type, Symbol, ...)
                        // overload which only fits through the user defined string -> Symbol conversion
                        genericPenalty = 10 * typeParameters - 1;
                    }
                    else
                    {
                        // inferred type arguments: consolidate(symbol, period, handler)
                        var closed = GenericInference.TryClose(mi, target, args);
                        if (closed == null) { Reject(method, "type arguments could not be inferred"); continue; }
                        method = closed;
                        genericPenalty = -2;
                    }
                }
                else if (callCount > 0 && args[0] is Type && !(ShapeOf(method).Parameters.FirstOrDefault()?.ParameterType == typeof(Type)))
                {
                    Reject(method, "type argument given to a non generic method");
                    continue;
                }

                var shape = ShapeOf(method);
                var parameters = shape.Parameters;
                if (shape.PyObjectParameter) { Reject(method, "PyObject parameter"); continue; }
                if (shape.PyObjectReturn) { Reject(method, "PyObject return type (Python-only overload: DynamicSecurityData.Get(Type))"); continue; }

                var isParams = shape.IsParams;
                var fixedCount = isParams ? parameters.Length - 1 : parameters.Length;
                if (callCount > parameters.Length && !isParams) { Reject(method, $"too many arguments ({callCount})"); continue; }

                var converted = new object[parameters.Length];
                var score = genericPenalty;
                var tieBreak = shape.TieBreak;
                var ok = true;
                for (var i = 0; i < fixedCount && ok; i++)
                {
                    if (parameters[i].IsOut)
                    {
                        // out parameter: the caller passes a placeholder (or nothing); the value comes back in the result tuple
                        converted[i] = null;
                        score += 1;
                        continue;
                    }
                    if (i < callCount && !(callArgs[i] is Marshal.Missing))
                    {
                        // a ref parameter takes the caller's value and hands the (possibly replaced) value back in the result tuple
                        var parameterType = parameters[i].ParameterType.IsByRef ? parameters[i].ParameterType.GetElementType() : parameters[i].ParameterType;
                        if (Marshal.TryConvert(callArgs[i], parameterType, out var value, out var s))
                        {
                            converted[i] = value;
                            score += s;
                            if (callArgs[i] is Marshal.JsFunctionRef)
                            {
                                score += HandlerDataTypeScore(parameterType, target, parameters, callArgs);
                                // more arguments for the JS function first, then a typed result over `object` (the Python-friendly
                                // overloads take Func<..., object>; a JS array converts to the typed sequence)
                                tieBreak += 4 * DelegateArity(parameterType) + (DelegateReturnsObject(parameterType) ? 0 : 1);
                            }
                        }
                        else
                        {
                            Reject(method, $"argument {i} ({Describe(callArgs[i])}) does not convert to {parameters[i].ParameterType.Name}");
                            ok = false;
                        }
                    }
                    else if (TryDefault(method, parameters, i, out var fallback))
                    {
                        converted[i] = fallback;
                        score += 1;
                    }
                    else if (parameters[i].IsOptional)
                    {
                        // [Optional] without a default: MethodBase.Invoke does not substitute Type.Missing, so pass the type's default
                        var pt = parameters[i].ParameterType;
                        converted[i] = pt.IsValueType && Nullable.GetUnderlyingType(pt) == null ? Activator.CreateInstance(pt) : null;
                        score += 1;
                    }
                    else
                    {
                        Reject(method, $"missing argument {i} ({parameters[i].Name})");
                        ok = false;
                    }
                }
                if (!ok) continue;

                if (isParams)
                {
                    var elementType = parameters[^1].ParameterType.GetElementType();
                    var rest = callArgs.Skip(fixedCount).Take(Math.Max(0, callCount - fixedCount)).ToArray();
                    if (rest.Length == 1 && Marshal.TryConvert(rest[0], parameters[^1].ParameterType, out var whole, out var wholeScore))
                    {
                        converted[^1] = whole;
                        score += wholeScore;
                    }
                    else
                    {
                        var array = Array.CreateInstance(elementType, rest.Length);
                        for (var i = 0; i < rest.Length && ok; i++)
                        {
                            if (Marshal.TryConvert(rest[i], elementType, out var value, out var s))
                            {
                                array.SetValue(value, i);
                                score += s;
                            }
                            else ok = false;
                        }
                        if (!ok) continue;
                        converted[^1] = array;
                        score -= 1;
                    }
                }

                // exact arity wins among overloads that tie on the conversions. Note that a defaulted parameter scored +1 above,
                // so after the scaling an overload that fills two trailing defaults stands 6 above one of exact arity:
                // `new ArnaudLegouxMovingAverage('x', 9)` binds (string, int, int = 6, decimal = 0.85m), not (string, int), the
                // reverse of C# and pythonnet; harmless while LEAN's shorter overloads forward the same defaults, which the
                // overload matrix pins (tests/bridge/overload-bindings.json)
                score = score * 4 - (parameters.Length - callCount);
                if (score > bestScore || (score == bestScore && tieBreak > bestTieBreak))
                {
                    bestScore = score;
                    bestTieBreak = tieBreak;
                    best = method;
                    bestArgs = converted;
                    tied = null;
                }
                else if (score == bestScore && tieBreak == bestTieBreak && best != null && !EquivalentParameters(best, method))
                {
                    (tied ??= new List<MethodBase>()).Add(method);
                }
            }
            if (best != null && tied != null)
            {
                var message = $"{Signature(best)} and {string.Join(" and ", tied.Select(Signature))} fit ({string.Join(", ", args.Take(argCount).Select(Describe))}) equally (score {bestScore})";
                if (Strict) throw new AmbiguousMatchException($"Ambiguous call to {best.DeclaringType?.Name}.{best.Name}: {message}; the first declared would be taken");
                if (Trace) Host.Log("debug", $"MemberResolver: tie, {message}; taking the first declared");
            }
            if (best != null && Trace) Host.Log("debug", $"MemberResolver: bound {best.DeclaringType?.Name}.{Signature(best)} (score {bestScore})");
            return best != null;
        }

        /// <summary>
        /// The value of a parameter the call left out: its declared default. For a constructor of an emitted JS subclass the
        /// default is read from the base constructor it forwards to: the emitted parameter keeps [Optional] but not a default
        /// TypeBuilder cannot store (a decimal constant, a Nullable&lt;T&gt; with a value), and the type's zero in its place
        /// turned ArnaudLegouxMovingAverage's offset 0.85 into 0 and a risk model's 5% drawdown into 0% for every JS subclass
        /// that left the argument out.
        /// </summary>
        private static bool TryDefault(MethodBase method, ParameterInfo[] parameters, int i, out object value)
        {
            value = null;
            var parameter = parameters[i];
            var basics = JsSubclass.BaseConstructorParameters(method);
            var source = basics != null && i < basics.Length ? basics[i] : parameter;
            if (!source.HasDefaultValue) return false;
            value = source.DefaultValue;
            if (value is Missing || value is DBNull) return false;
            var parameterType = parameter.ParameterType;
            var underlying = Nullable.GetUnderlyingType(parameterType);
            if (value == null && parameterType.IsValueType && underlying == null)
            {
                value = Activator.CreateInstance(parameterType);
            }
            // reflection reports the default of an enum parameter (`Resolution? resolution = Resolution.Daily`) as the raw
            // integer constant, which Invoke refuses to pass into the enum (or nullable enum) slot
            var enumType = (underlying ?? parameterType).IsEnum ? underlying ?? parameterType : null;
            if (enumType != null && value != null && !value.GetType().IsEnum)
            {
                value = Enum.ToObject(enumType, value);
            }
            return true;
        }

        /// <summary>
        /// Two overloads a JS call cannot tell apart and that do the same thing: identical parameter lists, or lists that differ
        /// only between an array and a sequence interface of the same element type (Symbol[] and IEnumerable&lt;Symbol&gt;).
        /// </summary>
        private static bool EquivalentParameters(MethodBase a, MethodBase b)
        {
            var pa = a.GetParameters();
            var pb = b.GetParameters();
            return pa.Length == pb.Length && pa.Zip(pb, (x, y) => x.ParameterType == y.ParameterType || SequenceElement(x.ParameterType) is { } ex && ex == SequenceElement(y.ParameterType)).All(same => same);
        }

        private static readonly HashSet<Type> SequenceDefinitions = new()
        {
            typeof(IEnumerable<>), typeof(IList<>), typeof(List<>), typeof(ICollection<>), typeof(IReadOnlyList<>), typeof(IReadOnlyCollection<>), typeof(HashSet<>), typeof(ISet<>),
        };

        private static Type SequenceElement(Type type)
        {
            if (type.IsArray && type.GetArrayRank() == 1) return type.GetElementType();
            if (type.IsGenericType && SequenceDefinitions.Contains(type.GetGenericTypeDefinition())) return type.GetGenericArguments()[0];
            return null;
        }

        /// <summary>The parameter count of a delegate type (0 for anything else)</summary>
        private static int DelegateArity(Type type)
        {
            if (!typeof(Delegate).IsAssignableFrom(type)) return 0;
            return type.GetMethod("Invoke")?.GetParameters().Length ?? 0;
        }

        private static bool DelegateReturnsObject(Type type)
        {
            return typeof(Delegate).IsAssignableFrom(type) && type.GetMethod("Invoke")?.ReturnType == typeof(object);
        }

        /// <summary>A PyObject parameter in any shape: PyObject, PyObject[], Func&lt;PyObject&gt;, IEnumerable&lt;PyObject&gt;</summary>
        private static bool InvolvesPyObject(Type type)
        {
            if (type == null) return false;
            if (type.FullName == "Python.Runtime.PyObject") return true;
            if (type.IsArray || type.IsByRef) return InvolvesPyObject(type.GetElementType());
            return type.IsGenericType && type.GetGenericArguments().Any(InvolvesPyObject);
        }

        /// <summary>
        /// A JS function fits Action&lt;TradeBar&gt; and Action&lt;QuoteBar&gt; alike, so Consolidate("EURUSD", Resolution.Daily, handler)
        /// would bind the first overload and LEAN would reject the TradeBar handler for a quote subscription. Score the handler
        /// by the symbol's subscription type: exact bar type wins, a type that cannot take the bars loses.
        /// </summary>
        private static int HandlerDataTypeScore(Type delegateType, object target, ParameterInfo[] parameters, object[] args)
        {
            if (!typeof(Delegate).IsAssignableFrom(delegateType)) return 0;
            var handlerParameters = delegateType.GetMethod("Invoke")?.GetParameters();
            if (handlerParameters == null || handlerParameters.Length != 1) return 0;
            var dataType = handlerParameters[0].ParameterType;
            if (!typeof(IBaseData).IsAssignableFrom(dataType)) return 0;
            var barType = GenericInference.SubscriptionBarType(target, parameters, args);
            if (barType == null) return 0;
            return dataType == barType ? 2 : dataType.IsAssignableFrom(barType) ? 0 : -3;
        }

        private static string Describe(object value) => value == null ? "null" : value is Type t ? $"type {t.Name}" : value.GetType().Name;

        private static string Describe(Type type, string name, object[] args, IEnumerable<MethodBase> overloads)
        {
            var signature = string.Join(", ", args.Select(Describe));
            // the candidates can hold one overload several times (a method of the type and of a base, or the same one reached by two
            // spellings): the listing shows each signature once
            var available = string.Join("\n  ", overloads.Select(m => $"{m.Name}({string.Join(", ", m.GetParameters().Select(p => p.ParameterType.Name + " " + p.Name))})").Distinct());
            // NaN or Infinity never converts to a decimal or an integer: say which argument it is, the signature alone reads as a plain Double
            var nonFinite = args.Select((a, i) => a is double d && !double.IsFinite(d) ? $"argument {i + 1} is {(double.IsNaN(d) ? "NaN" : d > 0 ? "Infinity" : "-Infinity")}" : null).Where(x => x != null).ToList();
            var hints = new List<string>();
            if (nonFinite.Count > 0) hints.Add($"{string.Join(", ", nonFinite)}: not a decimal or an integer");
            hints.AddRange(NumberHints(args, overloads));
            hints.AddRange(TickerHints(args, overloads));
            var hint = hints.Count > 0 ? $" ({string.Join("; ", hints)})" : "";
            return $"No overload of {type.Name}.{name} accepts ({signature}){hint}. Available:\n  {available}";
        }

        /// <summary>
        /// Why a number did not bind where an overload wanted something else: a bare number for a <see cref="TimeSpan"/> (a duration is
        /// TimeSpan.fromMinutes(...), never a count of milliseconds) or a number that names no member of the enumeration an overload
        /// takes at that position (`consolidate(symbol, 15, handler)`: 15 is no Resolution). One line per argument, so that the
        /// failure says what was meant instead of listing the signatures alone.
        /// </summary>
        private static IEnumerable<string> NumberHints(object[] args, IEnumerable<MethodBase> overloads)
        {
            // only the overloads the call could mean by its count: History(Symbol, int, Resolution?) is in the running for three
            // arguments, Consolidate(Symbol, decimal, TickType?, Action) is not
            var parameterLists = overloads.Select(m => m.GetParameters()).Where(p => p.Length >= args.Length && p.Skip(args.Length).All(x => x.IsOptional || x.IsDefined(typeof(ParamArrayAttribute), false))).ToList();
            for (var i = 0; i < args.Length; i++)
            {
                if (args[i] is not double d || !double.IsFinite(d)) continue;
                var types = parameterLists.Where(p => i < p.Length).Select(p => Nullable.GetUnderlyingType(p[i].ParameterType) ?? p[i].ParameterType).Distinct().ToList();
                // a number that some overload takes as a number (or as a member of its enumeration) at this position is not the
                // argument that failed: history('BTCUSD', 3, Resolution.Minute) fails on the ticker, not on 3 or on the Resolution
                if (types.Any(t => NumberFits(d, t))) continue;
                if (types.Contains(typeof(TimeSpan)))
                {
                    yield return $"argument {i + 1} ({d.ToString("R", System.Globalization.CultureInfo.InvariantCulture)}) is a bare number where a TimeSpan is expected: pass a duration, TimeSpan.fromMinutes(...), TimeSpan.fromHours(...), TimeSpan.fromDays(...) (a number is not a count of milliseconds)";
                }
                var integral = Math.Abs(d % 1) < double.Epsilon && Math.Abs(d) < 9.2e18;
                foreach (var enumType in types.Where(t => t.IsEnum && !t.IsDefined(typeof(FlagsAttribute), false)))
                {
                    if (integral && Enum.IsDefined(enumType, Enum.ToObject(enumType, (long)d))) continue;
                    yield return $"argument {i + 1} ({d.ToString("R", System.Globalization.CultureInfo.InvariantCulture)}) is not a member of {enumType.Name} ({string.Join(", ", Enum.GetNames(enumType).Take(8))}{(Enum.GetNames(enumType).Length > 8 ? ", ..." : "")})";
                }
            }
        }

        /// <summary>
        /// Why a string did not bind where an overload wanted a <see cref="Symbol"/>: it is the ticker of no subscribed security
        /// (`history('BTCUSD', 10)` before `addCrypto`). LEAN's Python path refuses the same way (SymbolCache.GetSymbol); the bridge
        /// used to make a US equity of it and the call answered with nothing (round 115).
        /// </summary>
        private static IEnumerable<string> TickerHints(object[] args, IEnumerable<MethodBase> overloads)
        {
            var parameterLists = overloads.Select(m => m.GetParameters()).ToList();
            for (var i = 0; i < args.Length; i++)
            {
                if (args[i] is not string s) continue;
                var types = parameterLists.Where(p => i < p.Length).Select(p => p[i].ParameterType);
                if (!types.Contains(typeof(Symbol)) || Marshal.TryResolveSymbol(s, out _)) continue;
                yield return $"argument {i + 1} ('{s}') is the ticker of no subscribed security and of no US equity the map files know: pass the Symbol that addEquity/addCrypto/addForex/addFuture/addOption(...) returned, or QCSymbol.create('{s}', SecurityType.X, Market.X) for a security outside the algorithm";
            }
        }

        /// <summary>Whether a finite JS number is taken as it is by a parameter of this type: a numeric type it fits, an enumeration it names a member of, object</summary>
        private static bool NumberFits(double d, Type t)
        {
            var integral = Math.Abs(d % 1) < double.Epsilon && Math.Abs(d) < 9.2e18;
            if (t == typeof(object) || t == typeof(double) || t == typeof(float) || t == typeof(decimal)) return true;
            if (t == typeof(int) || t == typeof(long) || t == typeof(short) || t == typeof(byte) || t == typeof(uint) || t == typeof(ulong) || t == typeof(ushort) || t == typeof(sbyte)) return integral;
            if (t.IsEnum) return integral && (t.IsDefined(typeof(FlagsAttribute), false) || Enum.IsDefined(t, Enum.ToObject(t, (long)d)));
            return false;
        }

        private sealed class MethodSignatureComparer : IEqualityComparer<MethodInfo>
        {
            public static readonly MethodSignatureComparer Instance = new();
            public bool Equals(MethodInfo x, MethodInfo y)
            {
                if (ReferenceEquals(x, y)) return true;
                if (x == null || y == null || x.Name != y.Name) return false;
                var px = x.GetParameters();
                var py = y.GetParameters();
                return px.Length == py.Length && px.Zip(py).All(pair => pair.First.ParameterType == pair.Second.ParameterType) && x.IsGenericMethodDefinition == y.IsGenericMethodDefinition;
            }
            public int GetHashCode(MethodInfo obj) => HashCode.Combine(obj.Name, obj.GetParameters().Length);
        }
    }
}
