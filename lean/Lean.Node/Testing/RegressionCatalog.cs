using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using QuantConnect.Interfaces;
using QuantConnect.Util;

namespace QuantConnect.Node.Testing
{
    /// <summary>
    /// Enumerates the regression algorithms of QuantConnect.Algorithm.CSharp the same way Tests/RegressionTests.cs does
    /// (every non abstract <see cref="IRegressionAlgorithmDefinition"/> with a default constructor) and describes them as JSON.
    /// The JavaScript test harness uses this catalog to build its test cases.
    /// </summary>
    public static class RegressionCatalog
    {
        public static string Build()
        {
            // same as Tests/TestGlobals.Initialize(): the auxiliary providers must be ready, algorithms create symbols in their constructors
            var dataProvider = Composer.Instance.GetExportedValueByTypeName<IDataProvider>(Configuration.Config.Get("data-provider", "DefaultDataProvider"));
            var mapFileProvider = Composer.Instance.GetExportedValueByTypeName<IMapFileProvider>(Configuration.Config.Get("map-file-provider", "LocalDiskMapFileProvider"));
            var factorFileProvider = Composer.Instance.GetExportedValueByTypeName<IFactorFileProvider>(Configuration.Config.Get("factor-file-provider", "LocalDiskFactorFileProvider"));
            mapFileProvider.Initialize(dataProvider);
            factorFileProvider.Initialize(mapFileProvider, dataProvider);

            var entries = new JArray();
            var assembly = typeof(QuantConnect.Algorithm.CSharp.BasicTemplateAlgorithm).Assembly;
            foreach (var type in assembly.GetTypes().OrderBy(t => t.Name))
            {
                if (type.IsAbstract || !typeof(IRegressionAlgorithmDefinition).IsAssignableFrom(type) || type.GetConstructor(Type.EmptyTypes) == null)
                {
                    continue;
                }
                try
                {
                    var instance = (IRegressionAlgorithmDefinition)Activator.CreateInstance(type);
                    entries.Add(new JObject
                    {
                        ["name"] = type.Name,
                        ["fullName"] = type.FullName,
                        ["canRunLocally"] = instance.CanRunLocally,
                        ["languages"] = new JArray(instance.Languages.Select(l => l.ToString())),
                        ["algorithmStatus"] = instance.AlgorithmStatus.ToString(),
                        ["dataPoints"] = instance.DataPoints,
                        ["algorithmHistoryDataPoints"] = instance.AlgorithmHistoryDataPoints,
                        ["expectedStatistics"] = JObject.FromObject(instance.ExpectedStatistics),
                        ["customConfigurations"] = instance.CustomConfigurations == null ? null : JObject.FromObject(instance.CustomConfigurations),
                    });
                    (instance as IDisposable)?.Dispose();
                }
                catch (Exception err)
                {
                    var inner = err;
                    while (inner.InnerException != null) inner = inner.InnerException;
                    entries.Add(new JObject { ["name"] = type.Name, ["fullName"] = type.FullName, ["error"] = $"{inner.GetType().Name}: {inner.Message}", ["stack"] = inner.StackTrace });
                }
            }
            return entries.ToString(Formatting.None);
        }
    }
}
