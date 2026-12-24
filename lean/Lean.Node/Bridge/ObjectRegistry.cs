using System;
using System.Collections.Generic;

namespace QuantConnect.Node.Bridge
{
    /// <summary>
    /// Table of managed objects referenced from JavaScript. JS only holds the integer handle;
    /// handles are valid in the thread (wasm instance) that created them.
    /// </summary>
    public static class ObjectRegistry
    {
        private static readonly List<object> Objects = new() { null }; // handle 0 is reserved for null
        private static readonly Stack<int> Free = new();
        private static readonly Dictionary<object, int> Handles = new(ReferenceEqualityComparer.Instance);

        /// <summary>Number of live handles</summary>
        public static int Count => Objects.Count - 1 - Free.Count;

        /// <summary>Registers (or finds) the handle of an object. Reference types are deduplicated so the same object keeps one handle.</summary>
        public static int Add(object instance)
        {
            if (instance == null) return 0;
            if (Handles.TryGetValue(instance, out var existing)) return existing;
            int handle;
            if (Free.Count > 0)
            {
                handle = Free.Pop();
                Objects[handle] = instance;
            }
            else
            {
                handle = Objects.Count;
                Objects.Add(instance);
            }
            Handles[instance] = handle;
            return handle;
        }

        /// <summary>Resolves a handle; throws for stale or unknown handles</summary>
        public static object Get(int handle)
        {
            if (handle == 0) return null;
            if (handle < 0 || handle >= Objects.Count || Objects[handle] == null)
            {
                throw new InvalidOperationException($"Invalid or released object handle {handle}");
            }
            return Objects[handle];
        }

        /// <summary>Releases a handle so the object can be collected</summary>
        public static void Release(int handle)
        {
            if (handle <= 0 || handle >= Objects.Count) return;
            var instance = Objects[handle];
            if (instance == null) return;
            Handles.Remove(instance);
            Objects[handle] = null;
            Free.Push(handle);
        }
    }
}
