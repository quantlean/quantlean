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
        // Symbols are interned by value (security identifier and ticker): LEAN builds equal Symbol instances in many places
        // (Symbol.Create, the rows of a universe file, a history request, a mapped subscription) and a strategy compares them
        // with ===, keys a Map or a Set by them and stores them in fields. Without this, two equal symbols were two proxies,
        // `symbol === this.spy` read false for a symbol of the same security and a Map lookup missed, which no log line said.
        // The Symbol is immutable, so handing the first instance back for an equal one changes nothing the strategy can see;
        // a rename keeps its own proxy (the Value differs), so `bar.symbol.value` reads the new ticker from the day it applies.
        private static readonly Dictionary<Symbol, int> Symbols = new(SymbolIdentityComparer.Instance);

        private sealed class SymbolIdentityComparer : IEqualityComparer<Symbol>
        {
            public static readonly SymbolIdentityComparer Instance = new();
            public bool Equals(Symbol a, Symbol b)
            {
                if (ReferenceEquals(a, b)) return true;
                if (a is null || b is null) return false;
                return a.ID.Equals(b.ID) && string.Equals(a.Value, b.Value, StringComparison.Ordinal);
            }
            public int GetHashCode(Symbol symbol) => HashCode.Combine(symbol.ID.GetHashCode(), symbol.Value);
        }

        /// <summary>Number of live handles</summary>
        public static int Count => Objects.Count - 1 - Free.Count;

        /// <summary>
        /// Registers (or finds) the handle of an object. Reference types are deduplicated so the same object keeps one handle;
        /// a <see cref="Symbol"/> equal by identifier and ticker to one already registered takes that one's handle.
        /// </summary>
        public static int Add(object instance)
        {
            if (instance == null) return 0;
            if (Handles.TryGetValue(instance, out var existing)) return existing;
            if (instance is Symbol symbol && Symbols.TryGetValue(symbol, out var interned)) return interned;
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
            if (instance is Symbol added) Symbols[added] = handle;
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
            if (instance is Symbol symbol) Symbols.Remove(symbol);
            Objects[handle] = null;
            Free.Push(handle);
        }
    }
}
