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
            // a command that cannot be run still gets its answer (round 104): the CLI waits for result-<id>.json and, without
            // one, could only guess that the engine is blocked; the failed result names the reason instead
            Reject(json, exception?.Message ?? "the command is neither a LEAN command nor a payload for onCommand");
            return Array.Empty<ICommand>();
        }

        private static void Reject(string json, string error)
        {
            string id = null;
            string type = null;
            try
            {
                var token = JToken.Parse(json) as JObject;
                id = token?["Id"]?.Value<string>() ?? token?["id"]?.Value<string>();
                type = token?["$type"]?.Value<string>();
            }
            catch (Exception)
            {
                // not JSON at all: the id, if any, is taken by the host from the file name
            }
            var name = string.IsNullOrEmpty(type) ? "unknown command" : type.Split(',')[0].Split('.')[^1];
            Host.OnPacket("CommandResult", new JObject
            {
                ["id"] = id,
                ["command"] = name,
                ["success"] = false,
                ["error"] = error,
                ["result"] = new JObject { ["CommandName"] = name, ["Success"] = false, ["Error"] = error },
            }.ToString(Formatting.None));
        }
    }
}
