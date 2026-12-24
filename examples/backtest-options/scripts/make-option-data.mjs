
// Writes a small synthetic option dataset in LEAN's layout (no .NET, no network): the underlying SPY minute bars, the
// contracts' minute quote/trade bars, open interest and the daily universe files the option chain provider reads.
// Prices are a deterministic random walk; option prices are intrinsic value plus a simple time value.
//   data/equity/usa/minute/spy/<yyyyMMdd>_trade.zip, _quote.zip
//   data/option/usa/minute/spy/<yyyyMMdd>_quote_american.zip, _trade_american.zip, _openinterest_american.zip
//     entries: <yyyyMMdd>_spy_minute_<quote|trade|openinterest>_american_<call|put>_<strike*10000>_<expiry yyyyMMdd>.csv
//   data/option/usa/universes/spy/<yyyyMMdd>.csv (#expiry,strike,right,open,high,low,close,volume,open_interest,implied_volatility,delta,gamma,vega,theta,rho)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const days = ['20240102', '20240103', '20240104', '20240105'];
const expiry = '20240119';
const strikes = [460, 465, 470, 475, 480];
const openMs = 9.5 * 3600_000, closeMs = 16 * 3600_000, minute = 60_000;
let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const dc = (price) => Math.round(price * 10000); // LEAN stores equity/option prices in deci-cents

// ---- a minimal zip writer (stored with deflate), enough for LEAN's zip reader
const crcTable = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (buf) => { let c = -1; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function writeZip(file, entries) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const data = Buffer.from(text), packed = zlib.deflateRawSync(data), nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10); local.writeUInt16LE(0x5021, 12); local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0, 8); dir.writeUInt16LE(8, 10);
    dir.writeUInt16LE(0, 12); dir.writeUInt16LE(0x5021, 14); dir.writeUInt32LE(crc32(data), 16); dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(nameBuf.length, 28); dir.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([dir, nameBuf]));
    parts.push(local, nameBuf, packed);
    offset += local.length + nameBuf.length + packed.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(centralBuf.length, 12); end.writeUInt32LE(offset, 16);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([...parts, centralBuf, end]));
}

// ---- underlying and contract prices
const optionPrice = (spot, strike, right, daysLeft) => {
  const intrinsic = right === 'call' ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
  const timeValue = 0.9 * Math.sqrt(daysLeft / 252) * spot * 0.12 * Math.exp(-Math.abs(spot - strike) / 8);
  return Math.max(0.01, intrinsic + timeValue);
};
let spot = 470;
for (const [i, day] of days.entries()) {
  const daysLeft = 13 - i;
  const equityTrade = [], equityQuote = [];
  const quote = {}, trade = {}, oi = {};
  const contracts = strikes.flatMap((k) => ['call', 'put'].map((right) => ({ k, right, name: `${day}_spy_minute_%T_american_${right}_${dc(k)}_${expiry}.csv`, trade: [], quote: [], first: null, high: 0, low: Infinity, last: 0, volume: 0 })));
  for (let t = openMs; t < closeMs; t += minute) {
    const open = spot;
    spot = +(spot * (1 + (rnd() - 0.5) * 0.0012)).toFixed(2);
    const high = Math.max(open, spot) + 0.05, low = Math.min(open, spot) - 0.05, volume = Math.round(20000 + rnd() * 80000);
    equityTrade.push(`${t},${dc(open)},${dc(high)},${dc(low)},${dc(spot)},${volume}`);
    equityQuote.push(`${t},${dc(open - 0.01)},${dc(high - 0.01)},${dc(low - 0.01)},${dc(spot - 0.01)},300,${dc(open + 0.01)},${dc(high + 0.01)},${dc(low + 0.01)},${dc(spot + 0.01)},300`);
    for (const c of contracts) {
      const px = +optionPrice(spot, c.k, c.right, daysLeft).toFixed(2);
      const spread = Math.max(0.02, px * 0.01);
      const bid = +(px - spread / 2).toFixed(2), ask = +(px + spread / 2).toFixed(2);
      c.quote.push(`${t},${dc(bid)},${dc(bid)},${dc(bid)},${dc(bid)},25,${dc(ask)},${dc(ask)},${dc(ask)},${dc(ask)},25`);
      if (t % (5 * minute) === 0) { const qty = Math.round(1 + rnd() * 20); c.trade.push(`${t},${dc(px)},${dc(px)},${dc(px)},${dc(px)},${qty}`); c.volume += qty; }
      c.first ??= px; c.high = Math.max(c.high, px); c.low = Math.min(c.low, px); c.last = px;
    }
  }
  writeZip(`data/equity/usa/minute/spy/${day}_trade.zip`, { [`${day}_spy_minute_trade.csv`]: equityTrade.join('\n') + '\n' });
  writeZip(`data/equity/usa/minute/spy/${day}_quote.zip`, { [`${day}_spy_minute_quote.csv`]: equityQuote.join('\n') + '\n' });
  const universe = ['#expiry,strike,right,open,high,low,close,volume,open_interest,implied_volatility,delta,gamma,vega,theta,rho', `,,,${equityTrade[0].split(',')[1] / 10000},${spot + 1},${spot - 1},${spot},${equityTrade.length * 50000},,,,,,,`];
  for (const c of contracts) {
    quote[c.name.replace('%T', 'quote')] = c.quote.join('\n') + '\n';
    trade[c.name.replace('%T', 'trade')] = c.trade.join('\n') + '\n';
    const openInterest = 500 + Math.round(rnd() * 5000);
    oi[c.name.replace('%T', 'openinterest')] = `${openMs},${openInterest}\n`;
    const moneyness = (spot - c.k) / spot;
    const delta = c.right === 'call' ? +(0.5 + moneyness * 8).toFixed(3) : +(-0.5 + moneyness * 8).toFixed(3);
    universe.push(`${expiry},${c.k},${c.right === 'call' ? 'C' : 'P'},${c.first},${c.high},${c.low},${c.last},${c.volume},${openInterest},0.18,${Math.max(-1, Math.min(1, delta))},0.02,0.3,-0.05,0.01`);
  }
  writeZip(`data/option/usa/minute/spy/${day}_quote_american.zip`, quote);
  writeZip(`data/option/usa/minute/spy/${day}_trade_american.zip`, trade);
  writeZip(`data/option/usa/minute/spy/${day}_openinterest_american.zip`, oi);
  fs.mkdirSync('data/option/usa/universes/spy', { recursive: true });
  fs.writeFileSync(`data/option/usa/universes/spy/${day}.csv`, universe.join('\n') + '\n');
}
console.log(`option data written for ${days.length} days, ${strikes.length * 2} contracts expiring ${expiry}`);
