/*
 * Entry points of the wasm NUnit app: Node boots the runtime (scripts/run-nunit.mjs) and calls Run with NUnitLite's arguments.
 */

using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices.JavaScript;
using NUnit.Common;
using NUnit.Framework;
using NUnit.Framework.Api;
using NUnit.Framework.Interfaces;
using NUnit.Framework.Internal;
using NUnit.Framework.Internal.Filters;
using NUnitLite;
using QuantConnect.Configuration;
using QuantConnect.Logging;
using QuantConnect.Tests;

namespace QuantConnect.Node.Tests
{
    public static partial class Entry
    {
        public static int Main(string[] args) => 0;

        /// <summary>
        /// Runs the suite with NUnitLite's arguments (--where, --result, --labels, ...) and returns the number of failed tests
        /// (negative on a runner error, as NUnitLite does). configFile is the LEAN config.json to read (data folder and providers);
        /// the working directory is set by the Node runner.
        /// </summary>
        [JSExport]
        public static int Run(string configFile, string[] args)
        {
            Config.SetConfigurationFile(configFile);
            Config.Reset();
            // --progress=<file>: the name of every test appended to the file as it starts, synchronously (a test that never
            // returns, waiting on a thread that cannot exist here, is then the last line; stdout is buffered and lost)
            string progressFile = null;
            var rest = new List<string>();
            foreach (var arg in args)
            {
                if (arg.StartsWith("--progress=", StringComparison.Ordinal)) progressFile = arg.Substring("--progress=".Length);
                else rest.Add(arg);
            }
            args = rest.ToArray();
            var options = new NUnitLiteOptions(args);
            var writer = new ExtendedTextWrapper(Console.Out);
            var textUI = new TextUI(writer, TextReader.Null, options);
            if (options.ErrorMessages.Count > 0)
            {
                foreach (var message in options.ErrorMessages) writer.WriteLine(message);
                return -1;
            }

            // NUnitLite's TextRunner would build the suite from Assembly.Location, which is empty in wasm (TestAssembly refuses an
            // empty name): the same runner with a builder that names the assembly itself.
            var assembly = typeof(Entry).Assembly;
            var runner = new NUnitTestAssemblyRunner(new NamedAssemblyBuilder("QuantConnect.Tests.dll"));
            // the keys of NUnit's FrameworkPackageSettings (internal in NUnit 4)
            var settings = new Dictionary<string, object>
            {
                ["NumberOfTestWorkers"] = 0,
                // no threads in this runtime: the work items run on the calling thread (NUnit's dispatcher for platforms without threads)
                ["RunOnMainThread"] = true,
                ["SynchronousEvents"] = true,
                ["StopOnError"] = options.StopOnError,
                ["DefaultTestNamePattern"] = options.DefaultTestNamePattern ?? "{m}{a}",
            };
            if (options.DefaultTimeout >= 0) settings["DefaultTimeout"] = options.DefaultTimeout;
            runner.Load(assembly, settings);

            var filter = TestFilter.Empty;
            if (options.WhereClauseSpecified)
            {
                var xml = new TestSelectionParser().Parse(options.WhereClause);
                filter = TestFilter.FromXml(TNode.FromXml(xml));
            }
            if (options.Explore)
            {
                // --explore[=file]: the test tree as NUnit3 XML, nothing run
                var tree = runner.ExploreTests(filter).ToXml(true);
                var target = options.ExploreOutputSpecifications.Count > 0 ? options.ExploreOutputSpecifications[0].OutputPath : null;
                if (target != null) File.WriteAllText(target, tree.OuterXml);
                else writer.WriteLine(tree.OuterXml);
                return 0;
            }
            var started = DateTime.UtcNow;
            var result = runner.Run(new Listener(textUI, options, progressFile), filter);
            var summary = new ResultSummary(result);
            // the result file first: the reports below go to stdout, and a long error listing into a pipe the host is
            // not draining fast enough can throw (the file would then never be written)
            if (options.ResultOutputSpecifications.Count > 0)
            {
                foreach (var spec in options.ResultOutputSpecifications)
                {
                    new NUnit3XmlOutputWriter().WriteResultFile(result, spec.OutputPath, settings, filter);
                }
            }
            textUI.DisplayRunSettings();
            textUI.DisplaySummaryReport(summary);
            if (summary.ExplicitCount + summary.SkipCount + summary.IgnoreCount > 0) textUI.DisplayNotRunReport(result);
            if (result.ResultState.Status == TestStatus.Failed || result.ResultState.Status == TestStatus.Warning) textUI.DisplayErrorsFailuresAndWarningsReport(result);
            foreach (var spec in options.ResultOutputSpecifications)
            {
                writer.WriteLine($"Results ({spec.Format}) saved as {spec.OutputPath}");
            }
            writer.WriteLine($"Run time {(DateTime.UtcNow - started).TotalSeconds:F1}s");
            return summary.FailureCount + summary.ErrorCount + summary.InvalidCount;
        }
    }

    /// <summary>
    /// The default builder, told the assembly's name instead of asking Assembly.Location: the overload that takes the name is
    /// private in NUnit 4, so it is reached by reflection (the interpreter runtime allows it).
    /// </summary>
    internal sealed class NamedAssemblyBuilder : ITestAssemblyBuilder
    {
        private readonly DefaultTestAssemblyBuilder _inner = new DefaultTestAssemblyBuilder();
        private readonly MethodInfo _build;
        private readonly string _name;

        public NamedAssemblyBuilder(string name)
        {
            _name = name;
            _build = typeof(DefaultTestAssemblyBuilder).GetMethod("Build", BindingFlags.NonPublic | BindingFlags.Instance, null,
                new[] { typeof(Assembly), typeof(string), typeof(IDictionary<string, object>) }, null)
                ?? throw new MissingMethodException("DefaultTestAssemblyBuilder.Build(Assembly, string, IDictionary<string, object>) is not in this NUnit version");
        }

        public ITest Build(Assembly assembly, IDictionary<string, object> options) => (ITest)_build.Invoke(_inner, new object[] { assembly, _name, options });

        public ITest Build(string assemblyNameOrPath, IDictionary<string, object> options) => Build(typeof(Entry).Assembly, options);
    }

    /// <summary>Forwards the run's events to NUnitLite's text output (what TextRunner does as a listener)</summary>
    internal sealed class Listener : ITestListener
    {
        private readonly TextUI _textUI;
        private readonly NUnitLiteOptions _options;
        private readonly string _progressFile;

        public Listener(TextUI textUI, NUnitLiteOptions options, string progressFile) { _textUI = textUI; _options = options; _progressFile = progressFile; }

        public void TestStarted(ITest test)
        {
            if (test.IsSuite) return;
            if (_progressFile != null) File.AppendAllText(_progressFile, test.FullName + "\n");
            _textUI.TestStarted(test);
        }

        public void TestFinished(ITestResult result)
        {
            if (result.Test.IsSuite) return;
            if (_progressFile != null) File.AppendAllText(_progressFile, $"  {result.ResultState.Status} {result.Duration:F3}s\n");
            _textUI.TestFinished(result);
        }

        public void TestOutput(TestOutput output) => _textUI.TestOutput(output);

        public void SendMessage(TestMessage message) { }
    }

    /// <summary>
    /// Stands in for the upstream AssemblyInitialize (which needs Python): the working directory is the upstream Tests folder,
    /// set by the Node runner, so relative TestData paths resolve as they do under the upstream runner.
    /// </summary>
    [SetUpFixture]
    public class WasmAssemblyInitialize
    {
        [OneTimeSetUp]
        public void InitializeTestEnvironment()
        {
            Globals.Reset();
            Log.DebuggingEnabled = Config.GetBool("debug-mode");
            Log.LogHandler = new ConsoleLogHandler();
            TestGlobals.Initialize();
        }
    }
}

// imported by upstream files whose other needs are met elsewhere
namespace QuantConnect.Tests.Algorithm { }
