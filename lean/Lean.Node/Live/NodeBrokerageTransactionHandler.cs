using System;
using QuantConnect.Lean.Engine.TransactionHandlers;
using QuantConnect.Logging;
using QuantConnect.Orders;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// LEAN's live <see cref="BrokerageTransactionHandler"/> for the single threaded runtime: order requests are processed
    /// synchronously, right when they are submitted (no OrderRequestProcessingPool threads, no blocking wait for the
    /// submission), and the clock is the <see cref="LiveClock"/>. Used with <see cref="JsBrokerage"/>; the PaperBrokerage
    /// keeps <see cref="NodeLiveTransactionHandler"/> (fills on Scan).
    /// </summary>
    public class NodeBrokerageTransactionHandler : BrokerageTransactionHandler
    {
        protected override bool SynchronousProcessing => true;

        protected override DateTime CurrentTimeUtc => LiveClock.UtcNow;

        public override void ProcessSynchronousEvents()
        {
            // requests queued by the algorithm since the last step (the base processes them in its own thread otherwise)
            ProcessPendingRequests();
            base.ProcessSynchronousEvents();
        }

        protected override void WaitForOrderSubmission(OrderTicket ticket)
        {
            // like BacktestingTransactionHandler: submit the request now instead of waiting for a worker thread
            ProcessPendingRequests();
            if (!ticket.OrderSet.WaitOne(0))
            {
                Log.Error($"NodeBrokerageTransactionHandler.WaitForOrderSubmission(): The order request (Id={ticket.OrderId}) was not submitted. See the OrderRequest.Response for more information");
            }
        }
    }
}
