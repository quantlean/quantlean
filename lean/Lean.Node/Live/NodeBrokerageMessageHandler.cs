using System;
using System.Linq;
using QuantConnect.Brokerages;
using QuantConnect.Data;
using QuantConnect.Util;
using QuantConnect.Interfaces;
using QuantConnect.Logging;

namespace QuantConnect.Node.Live
{
    /// <summary>
    /// <see cref="DefaultBrokerageMessageHandler"/> for the single threaded runtime: the "still disconnected?" check is a
    /// deadline evaluated by the host on every step (<see cref="CheckDeadlines"/>) instead of a sleeping task
    /// </summary>
    public class NodeBrokerageMessageHandler : IBrokerageMessageHandler
    {
        private static readonly TimeSpan DefaultOpenThreshold = TimeSpan.FromMinutes(5);
        private static readonly TimeSpan DefaultInitialDelay = TimeSpan.FromMinutes(15);

        private readonly IAlgorithm _algorithm;
        private readonly TimeSpan _openThreshold;
        private readonly TimeSpan _initialDelay;
        private bool _connected = true;
        private bool _outsideLeanOrderWarningEmitted;
        private DateTime? _reconnectDeadlineUtc;
        private BrokerageMessageEvent _disconnectMessage;

        public NodeBrokerageMessageHandler(IAlgorithm algorithm, TimeSpan? initialDelay = null, TimeSpan? openThreshold = null)
        {
            _algorithm = algorithm;
            _openThreshold = openThreshold ?? DefaultOpenThreshold;
            _initialDelay = initialDelay ?? DefaultInitialDelay;
        }

        /// <summary>UTC time by which the brokerage must have reconnected, if a disconnect is pending</summary>
        public DateTime? ReconnectDeadlineUtc => _reconnectDeadlineUtc;

        public void HandleMessage(BrokerageMessageEvent message)
        {
            switch (message.Type)
            {
                case BrokerageMessageType.Information:
                    _algorithm.Debug(Messages.DefaultBrokerageMessageHandler.BrokerageInfo(message));
                    break;

                case BrokerageMessageType.Warning:
                    _algorithm.Error(Messages.DefaultBrokerageMessageHandler.BrokerageWarning(message));
                    break;

                case BrokerageMessageType.Error:
                    _algorithm.SetRuntimeError(new Exception(message.Message), Messages.DefaultBrokerageMessageHandler.BrokerageErrorContext);
                    break;

                case BrokerageMessageType.Disconnect:
                    _connected = false;
                    _disconnectMessage = message;
                    Log.Trace(Messages.DefaultBrokerageMessageHandler.Disconnected);
                    var now = LiveClock.UtcNow;
                    var open = _algorithm.Securities.Values.Where(security => security.Type != SecurityType.Base).Any(security =>
                    {
                        var localTime = now.ConvertFromUtc(security.Exchange.TimeZone);
                        return security.Exchange.IsOpenDuringBar(localTime, localTime + _openThreshold,
                            _algorithm.SubscriptionManager.SubscriptionDataConfigService.GetSubscriptionDataConfigs(security.Symbol).IsExtendedMarketHours());
                    });
                    if (open)
                    {
                        Log.Trace(Messages.DefaultBrokerageMessageHandler.DisconnectedWhenExchangesAreOpen(_initialDelay));
                        _reconnectDeadlineUtc = now + _initialDelay;
                    }
                    else
                    {
                        Log.Trace(Messages.DefaultBrokerageMessageHandler.DisconnectedWhenExchangesAreClosed);
                        var securities = _algorithm.Securities.Values.Where(security => security.Type != SecurityType.Base).ToList();
                        var nextMarketOpenUtc = securities.Count != 0
                            ? securities.Min(security =>
                            {
                                var localTime = now.ConvertFromUtc(security.Exchange.TimeZone);
                                var marketOpen = security.Exchange.Hours.GetNextMarketOpen(localTime,
                                    _algorithm.SubscriptionManager.SubscriptionDataConfigService.GetSubscriptionDataConfigs(security.Symbol).IsExtendedMarketHours());
                                return marketOpen.ConvertToUtc(security.Exchange.TimeZone);
                            })
                            : now.AddHours(1);
                        var timeUntilNextMarketOpen = nextMarketOpenUtc - now - _openThreshold;
                        Log.Trace(Messages.DefaultBrokerageMessageHandler.TimeUntilNextMarketOpen(timeUntilNextMarketOpen));
                        _reconnectDeadlineUtc = now + (timeUntilNextMarketOpen < TimeSpan.Zero ? TimeSpan.Zero : timeUntilNextMarketOpen);
                    }
                    break;

                case BrokerageMessageType.Reconnect:
                    _connected = true;
                    _reconnectDeadlineUtc = null;
                    Log.Trace(Messages.DefaultBrokerageMessageHandler.Reconnected);
                    break;

                case BrokerageMessageType.ActionRequired:
                    _algorithm.SetRuntimeError(new Exception("Brokerage requires user action"), Messages.DefaultBrokerageMessageHandler.BrokerageDisconnectedShutDownContext);
                    break;
            }
        }

        public virtual bool HandleOrder(NewBrokerageOrderNotificationEventArgs eventArgs)
        {
            if (!_outsideLeanOrderWarningEmitted)
            {
                _outsideLeanOrderWarningEmitted = true;
                _algorithm.Error(Messages.DefaultBrokerageMessageHandler.IgnoreUnrecognizedOrder(eventArgs.Order.BrokerId.FirstOrDefault()));
            }
            return false;
        }

        /// <summary>Called by the host on every step: a brokerage still disconnected past its deadline ends the algorithm</summary>
        public void CheckDeadlines(DateTime utcNow)
        {
            if (_reconnectDeadlineUtc == null || utcNow < _reconnectDeadlineUtc.Value) return;
            _reconnectDeadlineUtc = null;
            if (!_connected)
            {
                Log.Error(Messages.DefaultBrokerageMessageHandler.StillDisconnected);
                _algorithm.SetRuntimeError(new Exception(_disconnectMessage?.Message ?? "Brokerage disconnected"),
                    Messages.DefaultBrokerageMessageHandler.BrokerageDisconnectedShutDownContext);
            }
        }
    }
}
