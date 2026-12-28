using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;

namespace QuantConnect.Node.Bridge
{
    /// <summary>
    /// Integer ids for managed types shared with JavaScript (the JS side builds one proxy class per type id)
    /// </summary>
    public static class TypeRegistry
    {
        private static readonly List<Type> Types = new() { null };
        private static readonly Dictionary<Type, int> Ids = new(ReferenceEqualityComparer.Instance); // runtime Type objects are canonical
        private static Dictionary<string, Type> _byFullName;

        /// <summary>Gets (or assigns) the id of a type</summary>
        public static int IdOf(Type type)
        {
            if (type == null) return 0;
            if (!Ids.TryGetValue(type, out var id))
            {
                id = Types.Count;
                Types.Add(type);
                Ids[type] = id;
            }
            return id;
        }

        /// <summary>Resolves an id to its type</summary>
        public static Type Get(int id)
        {
            if (id <= 0 || id >= Types.Count) throw new ArgumentException($"Unknown type id {id}");
            return Types[id];
        }

        /// <summary>
        /// Assemblies whose public types are exposed to JavaScript
        /// </summary>
        public static IEnumerable<Assembly> ApiAssemblies => LoadedApiAssemblies();

        /// <summary>
        /// BCL types outside the API assemblies that algorithms use as values of LEAN members and that the manifest describes like
        /// LEAN's own types (System.Drawing.Color: Series.Color, Chart series of the Python API use Color.Red and the like)
        /// </summary>
        public static readonly Type[] ExtraApiTypes = { typeof(System.Drawing.Color) };

        private static IEnumerable<Assembly> LoadedApiAssemblies()
        {
            Runtime.EnsureAssembliesLoaded();
            // Configuration and Logging are engine plumbing (argument parsers, log handlers): they are excluded by name
            // so that the API does not depend on whether those assemblies happen to be loaded yet (the AOT build loads
            // them eagerly, the interpreter lazily) and api-manifest.json matches the runtime in both builds
            return AppDomain.CurrentDomain.GetAssemblies()
                .Where(a => !a.IsDynamic && (a.GetName().Name.StartsWith("QuantConnect", StringComparison.Ordinal) || a.GetName().Name == "Lean.Node"))
                .Where(a => a.GetName().Name != "QuantConnect.Configuration" && a.GetName().Name != "QuantConnect.Logging")
                // by name, not by load order: ApiGen's manifest and the globals must not change between the AOT and interpreter builds
                .OrderBy(a => a.GetName().Name, StringComparer.Ordinal);
        }

        /// <summary>
        /// Finds a type by full name (namespace qualified), searching the API assemblies and then mscorlib
        /// </summary>
        public static Type Find(string fullName)
        {
            if (_byFullName == null)
            {
                _byFullName = new Dictionary<string, Type>(StringComparer.Ordinal);
                foreach (var assembly in ApiAssemblies)
                {
                    Type[] types;
                    try { types = assembly.GetExportedTypes(); } catch { continue; }
                    foreach (var type in types)
                    {
                        _byFullName.TryAdd(type.FullName, type);
                    }
                }
            }
            if (_byFullName.TryGetValue(fullName, out var found)) return found;
            foreach (var extra in ExtraApiTypes) if (extra.FullName == fullName) return extra;
            return Type.GetType(fullName, false) ?? typeof(object).Assembly.GetType(fullName, false);
        }
    }
}
