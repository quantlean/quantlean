using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace QuantConnect.Node.Bridge
{
    /// <summary>
    /// Reflection dump of the public LEAN API (types, members, signatures) consumed by scripts/gen-api.mjs to produce
    /// api-manifest.json and types/globals.d.ts. Doc ids follow the C# XML documentation format so JSDoc can be attached.
    /// </summary>
    public static class ApiManifest
    {
        private static readonly HashSet<string> SkippedTypeNames = new() { "Python.Runtime.PyObject", "Python.Runtime.PyList", "Python.Runtime.PyDict", "Python.Runtime.PyTuple" };

        public static string Build()
        {
            var types = new JArray();
            foreach (var assembly in TypeRegistry.ApiAssemblies)
            {
                Type[] exported;
                try { exported = assembly.GetExportedTypes(); }
                catch (ReflectionTypeLoadException e) { exported = e.Types.Where(t => t != null && t.IsPublic).ToArray(); }
                catch (Exception e) { Host.Log("warn", $"ApiManifest: {assembly.GetName().Name}: {e.Message}"); continue; }
                foreach (var type in exported.OrderBy(t => t.FullName, StringComparer.Ordinal))
                {
                    if (type.Namespace == null) continue;
                    if (type.IsNested && !(type.IsNestedPublic && !type.IsGenericParameter)) continue;
                    if (type.Namespace.StartsWith("Python", StringComparison.Ordinal)) continue;
                    types.Add(DescribeType(type));
                }
            }
            foreach (var type in TypeRegistry.ExtraApiTypes) types.Add(DescribeType(type));
            var root = new JObject
            {
                ["lean"] = Globals.Version,
                ["generated"] = DateTime.UtcNow.ToString("O"),
                ["types"] = types,
            };
            return root.ToString(Formatting.None);
        }

        private static bool IsStubsIgnored(MemberInfo member) =>
            member.GetCustomAttributes(false).Any(a => a.GetType().Name == "StubsIgnoreAttribute");

        private static bool UsesPython(Type type)
        {
            if (type.IsByRef || type.IsArray) type = type.GetElementType();
            if (type.FullName != null && SkippedTypeNames.Contains(type.FullName)) return true;
            if (type.Namespace != null && type.Namespace.StartsWith("Python.Runtime", StringComparison.Ordinal)) return true;
            if (type.IsGenericType) return type.GetGenericArguments().Any(UsesPython);
            return false;
        }

        private static JObject DescribeType(Type type)
        {
            var kind = type.IsEnum ? "enum" : type.IsInterface ? "interface" : typeof(Delegate).IsAssignableFrom(type) ? "delegate" : type.IsValueType ? "struct" : "class";
            var obj = new JObject
            {
                ["fullName"] = type.FullName,
                ["name"] = StripArity(type.Name),
                ["ns"] = type.Namespace,
                ["kind"] = kind,
                ["id"] = TypeRegistry.IdOf(type),
                ["doc"] = XmlDocId.For(type),
            };
            // nested public types (Futures.Indices, OptionPriceModels.QuantLib) are reachable as static members of the declaring type
            if (type.IsNested) obj["declaringType"] = type.DeclaringType.FullName;
            var nested = type.GetNestedTypes(BindingFlags.Public).Where(n => !UsesPython(n)).ToArray();
            if (nested.Length > 0) obj["nested"] = new JArray(nested.Select(n => new JObject { ["name"] = StripArity(n.Name), ["n"] = n.FullName }));
            if (type.IsAbstract && !type.IsInterface && !(type.IsAbstract && type.IsSealed)) obj["abstract"] = true;
            if (type.IsAbstract && type.IsSealed) obj["static"] = true;
            // DynamicObject (Security): custom properties by name, `security.feeFactor = 0.00002` (index signature in the d.ts)
            if (typeof(System.Dynamic.DynamicObject).IsAssignableFrom(type)) obj["dynamic"] = true;
            if (type.IsGenericTypeDefinition) obj["typeParams"] = new JArray(type.GetGenericArguments().Select(DescribeTypeParameter));
            if (type.BaseType != null && type.BaseType != typeof(object) && type.BaseType != typeof(ValueType) && type.BaseType != typeof(Enum) && type.BaseType != typeof(MulticastDelegate))
            {
                obj["base"] = Ref(type.BaseType);
            }
            var interfaces = type.GetInterfaces().Where(i => i.IsPublic && !UsesPython(i)).ToArray();
            if (type.IsInterface) interfaces = interfaces.Where(i => !type.GetInterfaces().Any(o => o != i && i.IsAssignableFrom(o))).ToArray();
            if (interfaces.Length > 0) obj["interfaces"] = new JArray(interfaces.Select(Ref));
            var obsolete = type.GetCustomAttribute<ObsoleteAttribute>();
            if (obsolete != null) obj["obsolete"] = obsolete.Message ?? "";

            if (type.IsEnum)
            {
                var values = new JObject();
                foreach (var name in Enum.GetNames(type)) values[name] = Convert.ToDouble(Enum.Parse(type, name));
                obj["values"] = values;
                if (type.IsDefined(typeof(FlagsAttribute), false)) obj["flags"] = true;
                return obj;
            }
            if (kind == "delegate")
            {
                var invoke = type.GetMethod("Invoke");
                obj["params"] = Params(invoke.GetParameters());
                obj["returns"] = Ref(invoke.ReturnType);
                return obj;
            }

            var flags = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly;
            // protected members are part of the API for subclasses (ConstantAlphaModel.ShouldEmitInsight, QCAlgorithm.MarketHoursDatabase:
            // pythonnet exposes them to derived Python classes too); private/internal members are not
            static bool Visible(MethodBase m) => m != null && (m.IsPublic || m.IsFamily || m.IsFamilyOrAssembly);
            // public constructors, and the protected ones a JS subclass calls through super(...) (an abstract base has only those)
            var ctors = new JArray();
            if (!type.IsInterface)
            {
                foreach (var ctor in type.GetConstructors(BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance))
                {
                    if (!Visible(ctor)) continue;
                    if (ctor.GetParameters().Any(p => UsesPython(p.ParameterType)) || IsStubsIgnored(ctor)) continue;
                    var c = new JObject { ["params"] = Params(ctor.GetParameters()), ["doc"] = XmlDocId.For(ctor) };
                    if (!ctor.IsPublic || type.IsAbstract) c["protected"] = true;
                    ctors.Add(c);
                }
            }
            obj["ctors"] = ctors;

            // implicit conversions declared on this type (either direction), for the typings: a string is accepted where a Symbol is
            var conversions = new JArray();
            foreach (var op in type.GetMethods(BindingFlags.Public | BindingFlags.Static).Where(m => m.Name == "op_Implicit"))
            {
                var from = op.GetParameters()[0].ParameterType;
                if (UsesPython(from) || UsesPython(op.ReturnType)) continue;
                conversions.Add(new JObject { ["from"] = Ref(from), ["to"] = Ref(op.ReturnType) });
            }
            if (conversions.Count > 0) obj["conversions"] = conversions;

            var methods = new JArray();
            foreach (var method in type.GetMethods(flags).OrderBy(m => m.Name, StringComparer.Ordinal))
            {
                if (method.IsSpecialName || IsStubsIgnored(method)) continue;
                if (method.DeclaringType == typeof(object)) continue;
                if (!Visible(method)) continue;
                if (method.GetParameters().Any(p => UsesPython(p.ParameterType) || p.ParameterType.IsPointer) || UsesPython(method.ReturnType)) continue;
                var m = new JObject
                {
                    ["name"] = method.Name,
                    ["params"] = Params(method.GetParameters()),
                    ["returns"] = Ref(method.ReturnType),
                    ["doc"] = XmlDocId.For(method),
                };
                if (method.IsStatic) m["static"] = true;
                if (!method.IsPublic) m["protected"] = true;
                if (method.IsVirtual && !method.IsFinal || type.IsInterface) m["virtual"] = true;
                if (method.IsGenericMethodDefinition) m["typeParams"] = new JArray(method.GetGenericArguments().Select(DescribeTypeParameter));
                var mo = method.GetCustomAttribute<ObsoleteAttribute>();
                if (mo != null) m["obsolete"] = mo.Message ?? "";
                methods.Add(m);
            }
            // explicit interface implementations are reachable through the bridge (interface members are flattened)
            if (!type.IsInterface)
            {
                foreach (var iface in type.GetInterfaces().Where(i => i.IsPublic && !UsesPython(i)))
                {
                    InterfaceMapping map;
                    try { map = type.GetInterfaceMap(iface); } catch { continue; }
                    for (var i = 0; i < map.TargetMethods.Length; i++)
                    {
                        var target = map.TargetMethods[i];
                        var source = map.InterfaceMethods[i];
                        if (target == null || target.IsPublic || target.DeclaringType != type) continue;
                        if (source.IsSpecialName) continue; // property/event accessors are covered by the interface's own declaration
                        if (source.GetParameters().Any(p => UsesPython(p.ParameterType) || p.ParameterType.IsByRef) || UsesPython(source.ReturnType)) continue;
                        var m = new JObject
                        {
                            ["name"] = source.Name,
                            ["params"] = Params(source.GetParameters()),
                            ["returns"] = Ref(source.ReturnType),
                            ["doc"] = XmlDocId.For(source),
                            ["explicit"] = iface.FullName,
                        };
                        if (source.IsGenericMethodDefinition) m["typeParams"] = new JArray(source.GetGenericArguments().Select(DescribeTypeParameter));
                        methods.Add(m);
                    }
                }
            }
            obj["methods"] = methods;

            var props = new JArray();
            foreach (var prop in type.GetProperties(flags).OrderBy(p => p.Name, StringComparer.Ordinal))
            {
                if (IsStubsIgnored(prop) || UsesPython(prop.PropertyType)) continue;
                var indexParams = prop.GetIndexParameters();
                if (indexParams.Any(p => UsesPython(p.ParameterType))) continue;
                var getter = prop.GetGetMethod(true);
                var setter = prop.GetSetMethod(true);
                if (!Visible(getter)) getter = null;
                if (!Visible(setter)) setter = null;
                if (getter == null && setter == null) continue;
                var p = new JObject
                {
                    ["name"] = prop.Name,
                    ["type"] = Ref(prop.PropertyType),
                    ["doc"] = XmlDocId.For(prop),
                };
                if ((getter ?? setter).IsStatic) p["static"] = true;
                if (!(getter ?? setter).IsPublic) p["protected"] = true;
                if (getter != null) p["get"] = true;
                if (setter != null) p["set"] = true;
                // the typings declare an abstract property (and every override of it) as an accessor, so that a JS subclass
                // implements it with get/set; a virtual one stays a property, which a subclass overrides with a field or an accessor
                if ((getter ?? setter).IsAbstract) p["abstract"] = true;
                if ((getter ?? setter).IsVirtual && !(getter ?? setter).IsFinal) p["virtual"] = true;
                if (indexParams.Length > 0) p["indexParams"] = Params(indexParams);
                var po = prop.GetCustomAttribute<ObsoleteAttribute>();
                if (po != null) p["obsolete"] = po.Message ?? "";
                props.Add(p);
            }
            obj["props"] = props;

            var fields = new JArray();
            foreach (var field in type.GetFields(flags).Where(f => f.IsPublic || f.IsFamily || f.IsFamilyOrAssembly).OrderBy(f => f.Name, StringComparer.Ordinal))
            {
                if (field.IsSpecialName || IsStubsIgnored(field) || UsesPython(field.FieldType)) continue;
                var f = new JObject
                {
                    ["name"] = field.Name,
                    ["type"] = Ref(field.FieldType),
                    ["doc"] = XmlDocId.For(field),
                };
                if (field.IsStatic) f["static"] = true;
                if (!field.IsPublic) f["protected"] = true;
                if (field.IsInitOnly || field.IsLiteral) f["readonly"] = true;
                if (field.IsLiteral)
                {
                    var value = field.GetRawConstantValue();
                    if (value is string || value is bool || value == null) f["value"] = value == null ? JValue.CreateNull() : JToken.FromObject(value);
                    else if (value is char ch) f["value"] = ch.ToString();
                    else if (value is IConvertible) f["value"] = Convert.ToDouble(value, System.Globalization.CultureInfo.InvariantCulture);
                }
                var fo = field.GetCustomAttribute<ObsoleteAttribute>();
                if (fo != null) f["obsolete"] = fo.Message ?? "";
                fields.Add(f);
            }
            obj["fields"] = fields;

            var events = new JArray();
            foreach (var evt in type.GetEvents(flags).Where(e => e.GetAddMethod(true)?.IsPublic == true).OrderBy(e => e.Name, StringComparer.Ordinal))
            {
                if (IsStubsIgnored(evt) || UsesPython(evt.EventHandlerType)) continue;
                var e = new JObject { ["name"] = evt.Name, ["type"] = Ref(evt.EventHandlerType), ["doc"] = XmlDocId.For(evt) };
                if ((evt.GetAddMethod() ?? evt.GetRemoveMethod())?.IsStatic == true) e["static"] = true;
                events.Add(e);
            }
            obj["events"] = events;
            return obj;
        }

        private static JObject DescribeTypeParameter(Type parameter)
        {
            var tp = new JObject { ["name"] = parameter.Name };
            var constraints = parameter.GetGenericParameterConstraints().Where(c => c != typeof(ValueType)).ToArray();
            if (constraints.Length > 0) tp["constraints"] = new JArray(constraints.Select(Ref));
            return tp;
        }

        private static JArray Params(ParameterInfo[] parameters)
        {
            var array = new JArray();
            foreach (var p in parameters)
            {
                var o = new JObject { ["name"] = p.Name, ["type"] = Ref(p.ParameterType) };
                if (p.IsOut) o["out"] = true; // the call returns [result, out...]; an override takes a null placeholder and returns the tuple
                else if (p.ParameterType.IsByRef) o["ref"] = true; // the call takes the value and returns it (possibly replaced) in the tuple
                if (p.IsOptional || p.HasDefaultValue) o["optional"] = true;
                if (p.HasDefaultValue && p.DefaultValue != null)
                {
                    var d = p.DefaultValue;
                    if (d is string s) o["default"] = s;
                    else if (d is bool b) o["default"] = b;
                    else if (d is Enum en) o["default"] = en.ToString();
                    else if (d is char ch) o["default"] = ch.ToString();
                    else if (d is DateTime || d is TimeSpan || d is Guid) o["default"] = d.ToString();
                    else if (d is IConvertible) o["default"] = Convert.ToDouble(d, System.Globalization.CultureInfo.InvariantCulture);
                }
                if (p.IsDefined(typeof(ParamArrayAttribute), false)) o["params"] = true;
                array.Add(o);
            }
            return array;
        }

        /// <summary>Structured type reference: {n: definition full name, a: [args]} | {gp: name} | {arr: ref}</summary>
        private static JToken Ref(Type type)
        {
            if (type.IsByRef) type = type.GetElementType();
            if (type.IsGenericParameter) return new JObject { ["gp"] = type.Name };
            if (type.IsArray) return new JObject { ["arr"] = Ref(type.GetElementType()) };
            if (type.IsPointer) return new JObject { ["n"] = "System.IntPtr" };
            if (type.IsGenericType)
            {
                var definition = type.GetGenericTypeDefinition();
                return new JObject
                {
                    ["n"] = definition.FullName,
                    ["a"] = new JArray(type.GetGenericArguments().Select(Ref)),
                };
            }
            return new JObject { ["n"] = type.FullName ?? type.Name };
        }

        private static string StripArity(string name)
        {
            var tick = name.IndexOf('`');
            return tick < 0 ? name : name.Substring(0, tick);
        }
    }

    /// <summary>
    /// C# XML documentation comment ids (T:, M:, P:, F:, E:) for matching reflection members with the compiler's XML output
    /// </summary>
    public static class XmlDocId
    {
        public static string For(MemberInfo member)
        {
            switch (member)
            {
                case Type t: return "T:" + TypeName(t);
                case MethodInfo m: return "M:" + TypeName(m.DeclaringType) + "." + (m.IsGenericMethodDefinition ? m.Name + "``" + m.GetGenericArguments().Length : m.Name) + ParamList(m.GetParameters()) + ConversionSuffix(m);
                case ConstructorInfo c: return "M:" + TypeName(c.DeclaringType) + ".#ctor" + ParamList(c.GetParameters());
                case PropertyInfo p: return "P:" + TypeName(p.DeclaringType) + "." + p.Name + (p.GetIndexParameters().Length > 0 ? ParamList(p.GetIndexParameters()) : "");
                case FieldInfo f: return "F:" + TypeName(f.DeclaringType) + "." + f.Name;
                case EventInfo e: return "E:" + TypeName(e.DeclaringType) + "." + e.Name;
            }
            return null;
        }

        private static string ConversionSuffix(MethodInfo m) =>
            (m.Name == "op_Implicit" || m.Name == "op_Explicit") ? "~" + ParamType(m.ReturnType) : "";

        private static string TypeName(Type type)
        {
            if (type.IsNested) return TypeName(type.DeclaringType) + "." + type.Name;
            return (type.Namespace != null ? type.Namespace + "." : "") + type.Name;
        }

        private static string ParamList(ParameterInfo[] parameters)
        {
            if (parameters.Length == 0) return "";
            return "(" + string.Join(",", parameters.Select(p => ParamType(p.ParameterType))) + ")";
        }

        private static string ParamType(Type type)
        {
            if (type.IsByRef) return ParamType(type.GetElementType()) + "@";
            if (type.IsArray)
            {
                var rank = type.GetArrayRank();
                return ParamType(type.GetElementType()) + (rank == 1 ? "[]" : "[" + string.Join(",", Enumerable.Repeat("0:", rank)) + "]");
            }
            if (type.IsPointer) return ParamType(type.GetElementType()) + "*";
            if (type.IsGenericParameter) return (type.DeclaringMethod != null ? "``" : "`") + type.GenericParameterPosition;
            if (type.IsGenericType)
            {
                var definition = type.GetGenericTypeDefinition();
                var name = TypeName(definition);
                var tick = name.IndexOf('`');
                if (tick >= 0) name = name.Substring(0, tick);
                return name + "{" + string.Join(",", type.GetGenericArguments().Select(ParamType)) + "}";
            }
            return TypeName(type);
        }
    }
}
