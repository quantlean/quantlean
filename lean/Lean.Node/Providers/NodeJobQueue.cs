using QuantConnect.Interfaces;
using QuantConnect.Packets;
using QuantConnect.Queues;

namespace QuantConnect.Node.Providers
{
    /// <summary>
    /// Builds the job packet from the configuration like the local <see cref="JobQueue"/>, without waiting for a key press on completion
    /// </summary>
    public sealed class NodeJobQueue : IJobQueueHandler
    {
        private readonly JobQueue _inner = new();

        public void Initialize(IApi api, IMessagingHandler messagingHandler) => _inner.Initialize(api, messagingHandler);

        public AlgorithmNodePacket NextJob(out string algorithmPath) => _inner.NextJob(out algorithmPath);

        public void AcknowledgeJob(AlgorithmNodePacket job) { }
    }
}
