using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using QuantConnect.Algorithm;
using QuantConnect.Data;

namespace QuantConnect.Node.Bridge
{
    /// <summary>
    /// Infers the type arguments of a generic method from the runtime argument types when JavaScript does not pass them
    /// explicitly (JS functions carry no parameter types, so <c>Action&lt;T&gt;</c> handlers cannot tell what T is).
    /// Mirrors what LEAN's PyObject overloads do for Python: data-typed parameters are resolved from the symbol's subscription.
    /// </summary>
    public static class GenericInference
    {
        private static readonly MethodInfo GetSubscription = typeof(QCAlgorithm).GetMethod("GetSubscription", BindingFlags.Instance | BindingFlags.NonPublic);

        /// <summary>
        /// Tries to close a generic method definition for the given arguments. Returns null when a type argument cannot be inferred.
        /// </summary>
        public static MethodInfo TryClose(MethodInfo definition, object target, object[] args)
        {
            var typeParameters = definition.GetGenericArguments();
            var inferred = new Type[typeParameters.Length];
            var parameters = definition.GetParameters();

            for (var i = 0; i < parameters.Length && i < args.Length; i++)
            {
                var argumentType = RuntimeType(args[i]);
                if (argumentType != null) Unify(parameters[i].ParameterType, argumentType, typeParameters, inferred);
            }

            for (var i = 0; i < inferred.Length; i++)
            {
                if (inferred[i] != null) continue;
                inferred[i] = InferFromConstraints(typeParameters[i], target, parameters, args);
                if (inferred[i] == null) return null;
            }

            try
            {
                return definition.MakeGenericMethod(inferred);
            }
            catch (ArgumentException)
            {
                return null;
            }
        }

        private static Type RuntimeType(object value) => value switch
        {
            null => null,
            Marshal.Missing => null,
            Marshal.JsFunctionRef => null,
            Marshal.HandleArray array => array.Items.Length > 0 && array.Items.All(i => i != null) ? CommonBase(array.Items.Select(i => i.GetType())).MakeArrayType() : null,
            // a JS object or Map is a dictionary to a generic method (objectStore.saveJson(key, { a: 1 }) serializes the pairs, not the wrapper),
            // and so is an instance of a plain JS class (saveJson(key, new State()) stores its fields; the wrapper itself, Marshal.JsDuck,
            // made T the wrapper's type and Newtonsoft failed on its JSObject)
            Marshal.JsEntries or Marshal.JsDuck => typeof(Dictionary<string, object>),
            Type => null,
            _ => value.GetType()
        };

        private static Type CommonBase(IEnumerable<Type> types)
        {
            Type result = null;
            foreach (var type in types)
            {
                if (result == null) { result = type; continue; }
                while (result != null && !result.IsAssignableFrom(type)) result = result.BaseType;
            }
            return result ?? typeof(object);
        }

        private static void Unify(Type parameterType, Type argumentType, Type[] typeParameters, Type[] inferred)
        {
            if (parameterType.IsGenericParameter)
            {
                var index = Array.IndexOf(typeParameters, parameterType);
                if (index >= 0 && inferred[index] == null) inferred[index] = argumentType;
                return;
            }
            if (parameterType.IsArray && argumentType.IsArray)
            {
                Unify(parameterType.GetElementType(), argumentType.GetElementType(), typeParameters, inferred);
                return;
            }
            if (!parameterType.IsGenericType) return;

            var definition = parameterType.GetGenericTypeDefinition();
            var match = Hierarchy(argumentType).FirstOrDefault(t => t.IsGenericType && t.GetGenericTypeDefinition() == definition);
            if (match == null) return;
            var parameterArguments = parameterType.GetGenericArguments();
            var matchArguments = match.GetGenericArguments();
            for (var i = 0; i < parameterArguments.Length && i < matchArguments.Length; i++)
            {
                Unify(parameterArguments[i], matchArguments[i], typeParameters, inferred);
            }
        }

        /// <summary>
        /// The bar type (TradeBar or QuoteBar) of the subscription of the Symbol argument of a QCAlgorithm call, or null: the
        /// same rule QCAlgorithm.Consolidate(..., PyObject handler) applies for Python. Used to infer a handler's data type and
        /// to pick between the Action&lt;TradeBar&gt; and Action&lt;QuoteBar&gt; overloads, which a JS function fits equally.
        /// </summary>
        public static Type SubscriptionBarType(object target, ParameterInfo[] parameters, object[] args)
        {
            if (target is not QCAlgorithm algorithm || GetSubscription == null) return null;
            // the symbol argument as decoded (a Symbol) or as the caller wrote it (a ticker: consolidate("EURUSD", ...))
            var symbol = args.OfType<Symbol>().FirstOrDefault()
                ?? args.OfType<string>().Select(ticker => SymbolCache.TryGetSymbol(ticker, out var cached) ? cached : null).FirstOrDefault(s => s != null);
            if (symbol == null) return null;
            TickType? tickType = null;
            for (var i = 0; i < parameters.Length && i < args.Length; i++)
            {
                if (parameters[i].ParameterType != typeof(TickType?)) continue;
                if (args[i] is double d) tickType = (TickType)(int)d;
                else if (args[i] is TickType t) tickType = t;
            }
            try
            {
                var config = (SubscriptionDataConfig)GetSubscription.Invoke(algorithm, new object[] { symbol, tickType });
                if (config?.Type == typeof(Data.Market.TradeBar) || config?.Type == typeof(Data.Market.QuoteBar)) return config.Type;
            }
            catch (TargetInvocationException)
            {
                // no subscription
            }
            return null;
        }

        private static IEnumerable<Type> Hierarchy(Type type)
        {
            for (var t = type; t != null; t = t.BaseType) yield return t;
            foreach (var i in type.GetInterfaces()) yield return i;
        }

        /// <summary>
        /// A type parameter constrained to market data (IBaseData) on a QCAlgorithm method is the data type of the symbol's
        /// subscription, as the PyObject overloads of Consolidate do; otherwise the class constraint or object.
        /// </summary>
        private static Type InferFromConstraints(Type typeParameter, object target, ParameterInfo[] parameters, object[] args)
        {
            var constraints = typeParameter.GetGenericParameterConstraints();
            if (constraints.Any(c => c == typeof(IBaseData) || typeof(IBaseData).IsAssignableFrom(c)))
            {
                return SubscriptionBarType(target, parameters, args) ?? typeof(BaseData);
            }
            var classConstraint = constraints.FirstOrDefault(c => c.IsClass);
            if (classConstraint != null) return classConstraint;
            if (constraints.Length == 1 && constraints[0].IsInterface) return constraints[0];
            return typeof(object);
        }
    }
}
