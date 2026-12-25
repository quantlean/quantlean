using System;
using System.Runtime.CompilerServices;

namespace QuantConnect.Node.Bridge
{
    /// <summary>
    /// Never called. Its only purpose is to be AOT-compiled: in the LLVM-only mixed mode (ADR-26) a delegate over an
    /// interpreted method can only be created if a "gsharedvt_in" wrapper for the method's signature exists in some
    /// AOT image, and the Mono AOT compiler emits one for every signature of a generic method instance that a compiled
    /// method calls (method-to-ir.c, cfg->signatures; a plain calli does not count). The C# <c>dynamic</c> binder compiles
    /// each call site into a <see cref="System.Reflection.Emit.DynamicMethod"/> (always interpreted) with the static
    /// signature (Closure, CallSite, operands...) and wraps it in a delegate; a call site whose operands are all reference
    /// types finds a wrapper that the framework already needed, but one with a value-type operand
    /// (<c>slice["SPY"].Price - 1m</c>, <c>(decimal)data.Value</c>, <c>bar.Time &gt; date</c>) aborted the runtime with
    /// "couldn't compile wrapper" (interp.c, interp_create_method_pointer_llvmonly). Every call below is an instance of a
    /// generic helper whose instantiated signature equals one such call-site shape, so the compiler emits its wrapper.
    /// Reference types all normalize to the same wrapper type, so object/object stands for Closure/CallSite.
    /// Shapes not seeded here still abort: cast the dynamic operand to a static type, or build the interpreter runtime
    /// (quantlean build --interpreter).
    /// </summary>
    internal static class AotWrapperSeeds
    {
        [MethodImpl(MethodImplOptions.NoInlining)] static TR F3<T0, T1, T2, TR>(T0 a, T1 b, T2 c) => default;
        [MethodImpl(MethodImplOptions.NoInlining)] static TR F4<T0, T1, T2, T3, TR>(T0 a, T1 b, T2 c, T3 d) => default;
        [MethodImpl(MethodImplOptions.NoInlining)] static TR F5<T0, T1, T2, T3, T4, TR>(T0 a, T1 b, T2 c, T3 d, T4 e) => default;
        [MethodImpl(MethodImplOptions.NoInlining)] static void A4<T0, T1, T2, T3>(T0 a, T1 b, T2 c, T3 d) { }
        [MethodImpl(MethodImplOptions.NoInlining)] static void A5<T0, T1, T2, T3, T4>(T0 a, T1 b, T2 c, T3 d, T4 e) { }

        public static object Seed()
        {
            object o = null, r = null;
            decimal m = 0m; int i = 0; long l = 0; bool b = false; double d = 0; float f = 0; DateTime t = default; TimeSpan s = default;
            // binary operator / method call / indexer with one value-type operand (dynamic op value, value op dynamic)
            r = F4<object, object, object, decimal, object>(o, o, o, m); r = F4<object, object, decimal, object, object>(o, o, m, o);
            r = F4<object, object, object, int, object>(o, o, o, i); r = F4<object, object, int, object, object>(o, o, i, o);
            r = F4<object, object, object, long, object>(o, o, o, l); r = F4<object, object, long, object, object>(o, o, l, o);
            r = F4<object, object, object, bool, object>(o, o, o, b); r = F4<object, object, bool, object, object>(o, o, b, o);
            r = F4<object, object, object, double, object>(o, o, o, d); r = F4<object, object, double, object, object>(o, o, d, o);
            r = F4<object, object, object, float, object>(o, o, o, f); r = F4<object, object, float, object, object>(o, o, f, o);
            r = F4<object, object, object, DateTime, object>(o, o, o, t); r = F4<object, object, DateTime, object, object>(o, o, t, o);
            r = F4<object, object, object, TimeSpan, object>(o, o, o, s); r = F4<object, object, TimeSpan, object, object>(o, o, s, o);
            // two value-type operands of the same kind
            r = F4<object, object, decimal, decimal, object>(o, o, m, m); r = F4<object, object, int, int, object>(o, o, i, i);
            r = F4<object, object, double, double, object>(o, o, d, d); r = F4<object, object, DateTime, DateTime, object>(o, o, t, t);
            // method call with two arguments, at least one of them a value type
            r = F5<object, object, object, object, decimal, object>(o, o, o, o, m); r = F5<object, object, object, decimal, object, object>(o, o, o, m, o);
            r = F5<object, object, object, decimal, decimal, object>(o, o, o, m, m); r = F5<object, object, object, object, int, object>(o, o, o, o, i);
            r = F5<object, object, object, int, object, object>(o, o, o, i, o); r = F5<object, object, object, int, int, object>(o, o, o, i, i);
            r = F5<object, object, object, object, double, object>(o, o, o, o, d); r = F5<object, object, object, double, object, object>(o, o, o, d, o);
            r = F5<object, object, object, object, DateTime, object>(o, o, o, o, t); r = F5<object, object, object, object, bool, object>(o, o, o, o, b);
            // conversion of a dynamic value to a value type ((decimal)x, if (x), (int)x, (DateTime)x)
            m = F3<object, object, object, decimal>(o, o, o); i = F3<object, object, object, int>(o, o, o); l = F3<object, object, object, long>(o, o, o);
            b = F3<object, object, object, bool>(o, o, o); d = F3<object, object, object, double>(o, o, o); f = F3<object, object, object, float>(o, o, o);
            t = F3<object, object, object, DateTime>(o, o, o); s = F3<object, object, object, TimeSpan>(o, o, o);
            // statement call / property set with a value-type argument (void result)
            A4<object, object, object, decimal>(o, o, o, m); A4<object, object, object, int>(o, o, o, i); A4<object, object, object, long>(o, o, o, l);
            A4<object, object, object, bool>(o, o, o, b); A4<object, object, object, double>(o, o, o, d); A4<object, object, object, DateTime>(o, o, o, t);
            A5<object, object, object, object, decimal>(o, o, o, o, m); A5<object, object, object, object, int>(o, o, o, o, i);
            A5<object, object, object, object, double>(o, o, o, o, d); A5<object, object, object, decimal, decimal>(o, o, o, m, m);
            return r ?? (object)(m + i + l + (b ? 1 : 0) + (decimal)d + (decimal)f + t.Ticks + s.Ticks);
        }
    }
}
