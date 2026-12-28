# backtest-cached-sentiment-api

A paid REST API that answers one news sentiment z-score per request, behind a disk cache, as a custom data type. Every
request is billed, so `modules/sentiment.ts` keeps each date in its own small CSV in the object store
(`storage/sentiment/SPY/<date>.csv` of the workspace, kept between runs): a date is requested once, the next backtest reads
the files and makes no request, and paper trading uses the same class and the same files, adding the day's file when the
API publishes the row.

How the pieces fit (see the comments in `modules/sentiment.ts`):

- `SentimentScore extends JsData`: `getSource()` asks `SentimentFeed` for the date's file and returns it with
  `SubscriptionTransportMedium.ObjectStore`, or `null` when the API has no row yet (LEAN: no data this time, in a backtest
  the day is skipped, in live mode the next refresh asks again); `reader()` parses one line. LEAN calls `getSource()` once
  per trading day in a backtest and at every refresh of the subscription in live mode (its resolution, hourly here), so a
  row the API publishes during the day arrives within the hour, and rows already delivered are not delivered twice.
- `SentimentFeed`: the object store file per ticker and date, `algorithm.download()` with the API key header for a missing
  one. One file per date rather than one growing CSV because in live mode LEAN reads an ObjectStore source like a REST
  answer and stops at the first row it has already delivered.
- `scripts/mock-api.mjs`: a stand-in for the paid API so the example runs offline. It counts every request (`/stats`),
  refuses a wrong key, and answers 404 for dates after its "today", which `POST /admin/today` moves.

What LEAN itself caches: a `RemoteFile` source (one URL for the whole series) is downloaded once per URL into
`storage/cache/remote-files` of the workspace (the file is named by the MD5 of the URL) and reused by later backtests, so a URL
without the date in it is never refreshed until that file is deleted; a `Rest` source and `download()` are not cached, every call is a request.
The pattern here is for an API billed per request where the rows must be assembled date by date.

## Run

```bash
npm install
npx quantlean init --language typescript
```

Start the mock API in the background (`SENTIMENT_API_URL` and `SENTIMENT_API_KEY` tell the strategy where it is; the
defaults are this server and the key `demo`):

<!-- test: expect /"requests":0/ -->
```bash
node scripts/mock-api.mjs > api.log 2>&1 & echo $! > api.pid
sleep 1
curl -s http://127.0.0.1:8787/stats
```

The first backtest (2013-10-04 .. 2013-10-07) fetches three dates, one request each, and trades on the z-score. Three,
not two: the rows are dated at UTC midnight, which is 20:00 New York of the day before, so the 8th's row still falls
inside the 7th's trading day of the algorithm (weekend dates are never requested):

<!-- test: expect /sentiment 2013-10-04 z=-?\d/ -->
<!-- test: expect /sentiment 2013-10-07 z=-?\d/ -->
<!-- test: expect /sentiment 2013-10-08 z=-?\d/ -->
<!-- test: expect /apiRequestsThisRun=3 / -->
<!-- test: expect /"requests":3,"served":3/ -->
```bash
npx quantlean backtest . --backtest-name first
curl -s http://127.0.0.1:8787/stats
```

The second backtest reads the three dates from `storage/sentiment/SPY/`: the same points, no request:

<!-- test: expect /apiRequestsThisRun=0 / -->
<!-- test: expect /"requests":3,"served":3/ -->
```bash
npx quantlean backtest . --backtest-name second
curl -s http://127.0.0.1:8787/stats
ls storage/sentiment/SPY
cat storage/sentiment/SPY/2013-10-07.csv
```

Paper trading with the same class on replayed bars (`modules/replay.data.ts` replays 2013-10-08 .. 2013-10-09 on a manual
clock, in seconds). The API's "today" is first moved back to 2013-10-08 and the mock is told to publish a later date once
it has been asked for three times: the cached row of the 8th is delivered when the replayed clock reaches its end time, the
row of the 9th does not exist yet, the hourly refreshes of the 9th ask for it and get 404 three times (each attempt is a
request, so a paid API wants a coarse resolution here), the fourth gets the row, which is written to its cache file and
delivered. The very first refresh happens before the replay sets the clock and asks for the real today, as a real
deployment would:

<!-- test: expect /Successfully started live trading/ -->
<!-- test: expect /sentiment 2013-10-08 z=.*\(live\)/ -->
<!-- test: expect /sentiment 2013-10-09 z=.*\(live\)/ -->
<!-- test: expect /"served":4/ -->
```bash
curl -s -X POST "http://127.0.0.1:8787/admin/today?date=2013-10-08"
curl -s -X POST "http://127.0.0.1:8787/admin/publish-after?misses=3"
REPLAY_HOLD=1 REPLAY_START=2013-10-08T00:00:00Z REPLAY_END=2013-10-09T00:00:00Z npx quantlean live deploy . --brokerage "Paper Trading" --data-provider-live replay --live-cash-balance USD:100000 --output live/demo -d
for i in $(seq 1 150); do grep -q "sentiment 2013-10-09" live/demo/log.txt 2>/dev/null && break; sleep 2; done
grep "sentiment 2013-10-0[89]" live/demo/log.txt
grep -c "HTTP 404" live/demo/log.txt
curl -s http://127.0.0.1:8787/stats
```

Stop the deployment and the mock API. The object store flushes to disk periodically and when the deployment stops, so
the 9th's file is read after the stop:

<!-- test: expect /Successfully executed QuitCommand/ -->
<!-- test: expect /2013-10-09,-?\d/ -->
```bash
npx quantlean live stop .
for i in $(seq 1 60); do [ -f live/demo/pid ] || break; sleep 1; done
cat storage/sentiment/SPY/2013-10-09.csv
kill "$(cat api.pid)"
```

## A generic cache for any GET

`modules/http-cache.ts` is the same idea without the custom data type: `CachedHttp` keeps every answer of `download()` in the object
store under its URL with the algorithm's UTC time, and serves it again until it is older than the time-to-live (`ttl: null` keeps it for
good, `TimeSpan.Zero` caches nothing). The clock is the algorithm's, so a backtest asks each URL once and a later backtest over the same
dates asks nothing, while in live trading the time-to-live is a real age. An empty answer (an HTTP error, logged by the engine) is not
stored, so a row the API does not have yet is asked again next time.

```ts
import { CachedHttp } from './modules/http-cache';
const api = new CachedHttp(this, { ttl: TimeSpan.fromHours(6), headers: { 'X-Api-Key': this.getParameter('api-key', '') } });
const quote = api.getJson<{ price: number }>(`${base}/quote/SPY/${this.time.toISOString().slice(0, 10)}`);
this.debug(`requests=${api.requests} hits=${api.hits}`);
```

## Against a real API

Point `SENTIMENT_API_URL`/`SENTIMENT_API_KEY` at the vendor (a `.env` in the project is loaded by the CLI), adapt the URL
and the JSON field in `SentimentFeed.fetch`, and keep the subscription resolution as coarse as the data: `Resolution.Daily`
means one refresh a day in live mode, `Resolution.Hour` one an hour, each refresh being at most one request per missing
date. The cache files are plain CSV, one per date: they can be inspected, edited, or seeded from a bulk export with
`quantlean object-store set`.
