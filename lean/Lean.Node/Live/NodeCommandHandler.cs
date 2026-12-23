using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using QuantConnect.Commands;
using QuantConnect.Logging;
using QuantConnect.Node.Bridge;
using QuantConnect.Packets;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// Command handler fed by the host (<c>liveCommand(json)</c>): the same JSON as LEAN's command files
    /// (<c>{"$type": "QuantConnect.Commands.LiquidateCommand, QuantConnect.Common", ...}</c> or a user payload for
    /// <c>onCommand</c>). Results go back to the host as <c>CommandResult</c> packets carrying the command id, the host
    /// writes <c>result-&lt;id&gt;.json</c> next to the command file like <see cref="FileCommandHandler"/>.
    /// </summary>
    public class NodeCommandHandler : BaseCommandHandler
    {
        private static readonly ConcurrentQueue<string> Pending = new();

        /// <summary>Queues a command JSON for the next engine step</summary>
        public static void Enqueue(string json)
        {
            Pending.Enqueue(json);
        }

        /// <summary>Number of commands waiting to run</summary>
        public static int PendingCount => Pending.Count;

        protected override IEnumerable<ICommand> GetCommands()
        {
            while (Pending.TryDequeue(out var json))
            {
                foreach (var command in Parse(json))
                {
                    yield return command;
                }
            }
        }

        protected override void Acknowledge(ICommand command, CommandResultPacket commandResultPacket)
        {
            var packet = JObject.Parse(JsonConvert.SerializeObject(commandResultPacket));
            Host.OnPacket("CommandResult", new JObject
            {
                ["id"] = command.Id,
                ["command"] = command.GetType().Name,
                ["success"] = commandResultPacket.Success,
                ["result"] = packet,
            }.ToString(Formatting.None));
        }

        private IEnumerable<ICommand> Parse(string json)
        {
            object deserialized = null;
            Exception exception = null;
            try
            {
                deserialized = JsonConvert.DeserializeObject(json, Settings);
            }
            catch (Exception err)
            {
                exception = err;
            }

            if (deserialized is IEnumerable<ICommand> enumerable)
            {
                return enumerable;
            }
            if (deserialized is ICommand item)
            {
                return new[] { item };
            }
            var callbackCommand = TryGetCallbackCommand(json);
            if (callbackCommand != null)
            {
                return new ICommand[] { callbackCommand };
            }
            if (exception != null)
            {
                Log.Error(exception, $"NodeCommandHandler.Parse(): {json}");
            }
            return Array.Empty<ICommand>();
        }
    }
}
