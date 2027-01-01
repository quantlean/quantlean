using System;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using QuantConnect.Interfaces;
using QuantConnect.Node.Bridge;
using QuantConnect.Notifications;
using QuantConnect.Packets;

namespace QuantConnect.Node.Providers
{
    /// <summary>
    /// <see cref="IMessagingHandler"/> forwarding packets to the JavaScript host as JSON.
    /// Backtest result packets are reduced to progress and statistics: the full result is written to disk by the result handler.
    /// </summary>
    public sealed class NodeMessagingHandler : IMessagingHandler
    {
        public bool HasSubscribers { get; set; }

        /// <summary>
        /// True once a runtime error packet went through this handler (mirrors RegressionResultHandler.HasRuntimeError)
        /// </summary>
        public static bool HasRuntimeError { get; set; }

        public void Initialize(MessagingHandlerInitializeParameters initializeParameters) { }

        public void SetAuthentication(AlgorithmNodePacket job) { }

        public void Send(Packet packet)
        {
            try
            {
                string json;
                switch (packet)
                {
                    case BacktestResultPacket backtest:
                        json = new JObject
                        {
                            ["progress"] = backtest.Progress,
                            ["processingTime"] = backtest.ProcessingTime,
                            ["dateFinished"] = backtest.DateFinished,
                            ["statistics"] = backtest.Results?.Statistics == null ? null : JObject.FromObject(backtest.Results.Statistics),
                            ["runtimeStatistics"] = backtest.Results?.RuntimeStatistics == null ? null : JObject.FromObject(backtest.Results.RuntimeStatistics),
                            ["algorithmId"] = backtest.BacktestId,
                        }.ToString(Formatting.None);
                        break;
                    case LiveResultPacket live:
                        // charts stay on disk (result handler); orders, holdings, cash and order events are small enough to send
                        json = new JObject
                        {
                            ["statistics"] = live.Results?.Statistics == null ? null : JObject.FromObject(live.Results.Statistics),
                            ["runtimeStatistics"] = live.Results?.RuntimeStatistics == null ? null : JObject.FromObject(live.Results.RuntimeStatistics),
                            ["serverStatistics"] = live.Results?.ServerStatistics == null ? null : JObject.FromObject(live.Results.ServerStatistics),
                            ["orders"] = live.Results?.Orders == null ? null : JToken.Parse(JsonConvert.SerializeObject(live.Results.Orders)),
                            ["orderEvents"] = live.Results?.OrderEvents == null ? null : JToken.Parse(JsonConvert.SerializeObject(live.Results.OrderEvents)),
                            ["holdings"] = live.Results?.Holdings == null ? null : JToken.Parse(JsonConvert.SerializeObject(live.Results.Holdings)),
                            ["cash"] = live.Results?.Cash == null ? null : JToken.Parse(JsonConvert.SerializeObject(live.Results.Cash)),
                            ["state"] = live.Results?.State == null ? null : JToken.Parse(JsonConvert.SerializeObject(live.Results.State)),
                            ["deployId"] = live.DeployId,
                        }.ToString(Formatting.None);
                        break;
                    case RuntimeErrorPacket:
                        HasRuntimeError = true;
                        json = JsonConvert.SerializeObject(packet);
                        break;
                    default:
                        json = JsonConvert.SerializeObject(packet);
                        break;
                }
                Host.OnPacket(packet.Type.ToString(), json);
            }
            catch (Exception err)
            {
                Logging.Log.Error(err, "NodeMessagingHandler.Send()");
            }
        }

        /// <summary>
        /// A notification the live algorithm sent (<c>notify.email/sms/web/telegram/ftp</c>) goes to the host as a Notification
        /// packet: LEAN's fields of the notification, plus <c>type</c> naming its kind (email, sms, web, telegram, ftp), since the
        /// fields alone leave the host to tell an email from a web hook by which of them are present
        /// </summary>
        public void SendNotification(Notification notification)
        {
            try
            {
                var json = JObject.FromObject(notification);
                json["type"] = notification switch
                {
                    NotificationEmail => "email",
                    NotificationSms => "sms",
                    NotificationWeb => "web",
                    NotificationTelegram => "telegram",
                    NotificationFtp => "ftp",
                    _ => notification.GetType().Name,
                };
                Host.OnPacket("Notification", json.ToString(Formatting.None));
            }
            catch (Exception err)
            {
                Logging.Log.Error(err, "NodeMessagingHandler.SendNotification()");
            }
        }

        public void Dispose() { }
    }
}
