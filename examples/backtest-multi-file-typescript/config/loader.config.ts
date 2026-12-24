// config/loader.config.* exports an async function the CLI awaits before loading the strategy (fetch settings, warm caches)
export default async function () {
  await new Promise((r) => setTimeout(r, 10));
}
