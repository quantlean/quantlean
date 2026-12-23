using System;
using System.Runtime.InteropServices.JavaScript;

namespace QuantConnect.Node
{
    public static partial class Program
    {
        public static void Main() { }
    }

    public static partial class Probe
    {
        [JSExport]
        public static string Ping() => "pong";

        [JSExport]
        public static string Types()
        {
            return string.Join(",",
                typeof(QuantConnect.Algorithm.QCAlgorithm).FullName,
                typeof(QuantConnect.Lean.Engine.Engine).FullName,
                typeof(QuantConnect.Brokerages.Brokerage).FullName,
                typeof(QuantConnect.Indicators.SimpleMovingAverage).FullName);
        }
    }
}
