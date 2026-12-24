using System;
using System.Linq;
using QuantConnect.Configuration;
using QuantConnect.Interfaces;
using QuantConnect.Lean.Engine.Setup;
using QuantConnect.Packets;
using QuantConnect.Util;

namespace QuantConnect.Node.Providers
{
    /// <summary>
    /// Backtesting setup handler which creates the algorithm instance from the loaded assemblies
    /// (C# algorithms) or from the JavaScript strategy registered by the host.
    /// </summary>
    public class NodeSetupHandler : BacktestingSetupHandler
    {
        /// <summary>
        /// Factory installed by the bridge when the strategy lives in JavaScript. When null the algorithm
        /// is resolved by name from the C# assemblies loaded in the app domain.
        /// </summary>
        public static Func<AlgorithmNodePacket, IAlgorithm> AlgorithmFactory { get; set; }

        public override IAlgorithm CreateAlgorithmInstance(AlgorithmNodePacket algorithmNodePacket, string assemblyPath)
        {
            if (AlgorithmFactory != null)
            {
                return AlgorithmFactory(algorithmNodePacket);
            }
            return CreateManagedAlgorithm(Config.Get("algorithm-type-name", algorithmNodePacket.AlgorithmId));
        }

        /// <summary>
        /// Instantiates a C# algorithm by type name from the assemblies loaded in the app domain
        /// </summary>
        public static IAlgorithm CreateManagedAlgorithm(string typeName)
        {
            // Composer only sees public types; LEAN's Loader enumerates Assembly.GetTypes(), so internal algorithm
            // classes (e.g. WarmupMinuteResolutionRegressionAlgorithm) are legal and must be found here as well
            var type = Composer.Instance.GetExportedTypes<IAlgorithm>().FirstOrDefault(t => t.MatchesTypeName(typeName))
                ?? AlgorithmTypes().FirstOrDefault(t => t.MatchesTypeName(typeName));
            if (type == null)
            {
                throw new AlgorithmSetupException($"Unable to find an algorithm named '{typeName}' in the loaded assemblies");
            }
            return (IAlgorithm)Activator.CreateInstance(type);
        }

        private static System.Collections.Generic.IEnumerable<Type> AlgorithmTypes()
        {
            foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies())
            {
                Type[] types;
                try { types = assembly.GetTypes(); }
                catch (System.Reflection.ReflectionTypeLoadException e) { types = e.Types.Where(t => t != null).ToArray(); }
                catch { continue; }
                foreach (var type in types)
                {
                    if (!type.IsAbstract && !type.IsInterface && typeof(IAlgorithm).IsAssignableFrom(type)) yield return type;
                }
            }
        }
    }
}
