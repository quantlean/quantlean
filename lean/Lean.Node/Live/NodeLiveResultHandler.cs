using QuantConnect.Lean.Engine.Results;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// <see cref="LiveTradingResultHandler"/> without the update thread: packets are drained and the periodic update runs
    /// from the engine loop (<see cref="ProcessSynchronousEvents"/>) and from the host step (<see cref="Pump"/>)
    /// </summary>
    public class NodeLiveResultHandler : LiveTradingResultHandler
    {
        public override void ProcessSynchronousEvents(bool forceProcess = false)
        {
            base.ProcessSynchronousEvents(forceProcess);
            Pump();
        }

        /// <summary>Sends the queued packets and runs the periodic live update (charts, status file, order events) when due</summary>
        public void Pump()
        {
            DrainMessages();
            if (!ExitTriggered && Algorithm != null && Algorithm.GetLocked() && TransactionHandler?.Orders != null)
            {
                Update();
                DrainMessages();
            }
        }

        public override void Exit()
        {
            base.Exit();
            DrainMessages();
        }
    }
}
