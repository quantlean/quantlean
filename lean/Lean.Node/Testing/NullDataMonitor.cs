using QuantConnect.Data;
using QuantConnect.Interfaces;

namespace QuantConnect.Node.Testing
{
    /// <summary>
    /// Data monitor which records nothing (port of Tests/AlgorithmRunner.cs NullDataMonitor)
    /// </summary>
    public class NullDataMonitor : IDataMonitor
    {
        public DataMonitorReport Report => null;
        public void Dispose() { }
        public void Exit() { }
        public void OnNewDataRequest(object sender, DataProviderNewDataRequestEventArgs e) { }
    }
}
