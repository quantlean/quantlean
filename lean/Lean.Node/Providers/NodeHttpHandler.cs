using System;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using QuantConnect.Node.Bridge;

namespace QuantConnect.Node.Providers
{
    /// <summary>
    /// <see cref="HttpMessageHandler"/> that answers synchronously through the JavaScript host (<see cref="Host.HttpRequest"/>).
    /// LEAN blocks on HTTP (<c>HttpClient.SendAsync(...).Result</c> in the signal exports, <c>DownloadData</c>, the REST
    /// transport) and the wasm runtime is single threaded, so the platform handler, which is asynchronous only, would never
    /// complete: this one returns an already completed task. The host performs the request on a helper thread and parks the
    /// engine thread until the answer arrives. Installed by <see cref="Runtime.Initialize"/> as
    /// <see cref="QuantConnect.Util.HttpClientFactory.HandlerFactory"/>.
    /// </summary>
    public sealed class NodeHttpHandler : HttpMessageHandler
    {
        /// <summary>Headers that describe the wire encoding fetch already undid</summary>
        private static readonly string[] DroppedResponseHeaders = { "content-encoding", "transfer-encoding", "content-length" };

        protected override HttpResponseMessage Send(HttpRequestMessage request, CancellationToken cancellationToken) => SendCore(request);

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            try
            {
                return Task.FromResult(SendCore(request));
            }
            catch (Exception e)
            {
                return Task.FromException<HttpResponseMessage>(e);
            }
        }

        private static HttpResponseMessage SendCore(HttpRequestMessage request)
        {
            var headers = new JObject();
            foreach (var header in request.Headers)
            {
                headers[header.Key] = string.Join(", ", header.Value);
            }
            var body = Array.Empty<byte>();
            if (request.Content != null)
            {
                foreach (var header in request.Content.Headers)
                {
                    headers[header.Key] = string.Join(", ", header.Value);
                }
                var read = request.Content.ReadAsByteArrayAsync();
                if (!read.IsCompleted)
                {
                    throw new NotSupportedException("NodeHttpHandler: the request content must be buffered in memory, a stream cannot be awaited on the wasm thread");
                }
                body = read.GetAwaiter().GetResult();
            }

            var json = Host.HttpRequest(request.Method.Method, request.RequestUri?.ToString() ?? string.Empty, headers.ToString(Formatting.None), body);
            var reply = JObject.Parse(json);
            var error = reply.Value<string>("error");
            if (!string.IsNullOrEmpty(error))
            {
                throw new HttpRequestException(error);
            }

            var response = new HttpResponseMessage((HttpStatusCode)reply.Value<int>("status"))
            {
                RequestMessage = request,
                Content = new ByteArrayContent(Convert.FromBase64String(reply.Value<string>("body") ?? string.Empty))
            };
            var reason = reply.Value<string>("statusText");
            if (!string.IsNullOrEmpty(reason)) response.ReasonPhrase = reason;
            if (reply["headers"] is JObject responseHeaders)
            {
                foreach (var header in responseHeaders)
                {
                    if (Array.IndexOf(DroppedResponseHeaders, header.Key.ToLowerInvariant()) >= 0) continue;
                    var value = header.Value?.ToString() ?? string.Empty;
                    if (!response.Headers.TryAddWithoutValidation(header.Key, value))
                    {
                        response.Content.Headers.TryAddWithoutValidation(header.Key, value);
                    }
                }
            }
            return response;
        }
    }
}
