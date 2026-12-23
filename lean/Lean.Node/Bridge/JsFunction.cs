using System;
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

        private R Result<R>(object raw)
        {
            var decoded = Marshal.DecodeJsResult(raw);
            if (decoded == null) return default;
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

        private R Func0<R>() => Result<R>(Invoke());
        private R Func1<T1, R>(T1 a) => Result<R>(Invoke(a));
        private R Func2<T1, T2, R>(T1 a, T2 b) => Result<R>(Invoke(a, b));
        private R Func3<T1, T2, T3, R>(T1 a, T2 b, T3 c) => Result<R>(Invoke(a, b, c));
        private R Func4<T1, T2, T3, T4, R>(T1 a, T2 b, T3 c, T4 d) => Result<R>(Invoke(a, b, c, d));
        private R Func5<T1, T2, T3, T4, T5, R>(T1 a, T2 b, T3 c, T4 d, T5 e) => Result<R>(Invoke(a, b, c, d, e));
        private R Func6<T1, T2, T3, T4, T5, T6, R>(T1 a, T2 b, T3 c, T4 d, T5 e, T6 f) => Result<R>(Invoke(a, b, c, d, e, f));
    }
}
