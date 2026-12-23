using QuantConnect.Lean.Engine.TransactionHandlers;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// <see cref="BacktestingTransactionHandler"/> for the live paper brokerage on the single threaded runtime: order requests are
    /// processed synchronously (the upstream class would start the order processing thread pool in live mode)
    /// </summary>
    public class NodeLiveTransactionHandler : BacktestingTransactionHandler
    {
        protected override bool SynchronousProcessing => true;
    }
}
