import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const apiKey = process.env.TRANSLATION_API_KEY;
if (!apiKey) throw new Error("Set TRANSLATION_API_KEY before running this benchmark.");

const baseUrl = (process.env.TRANSLATION_BASE_URL || "https://api.deepseek.com").replace(/\/$/, "");
const model = process.env.TRANSLATION_MODEL || "deepseek-v4-flash";
const sizes = (process.env.BENCHMARK_BATCH_SIZES || "1,10,25").split(",").map(Number).filter((value) => Number.isInteger(value) && value > 0);
const iterations = Math.max(1, Number(process.env.BENCHMARK_ITERATIONS || 1));

// Load the extension's request and validation code before timing any translations.
const server = await createServer({ root: fileURLToPath(new URL("../", import.meta.url)), server: { middlewareMode: true }, appType: "custom", logLevel: "silent" });
const { translateBatch } = await server.ssrLoadModule("/src/shared/api.ts").finally(() => server.close());
const profile = { model, baseUrl, apiKey, sourceLanguage: "en", targetLanguage: "zh-CN" };

const percentile = (values, fraction) => values.toSorted((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * fraction))];

async function benchmarkBatch(count) {
  const nodes = Array.from({ length: count }, (_, index) => ({
    id: `node-${index}`,
    text: `This is performance test sentence number ${index} for a browser translation extension.`
  }));
  const startedAt = performance.now();
  await translateBatch(profile, nodes);
  return performance.now() - startedAt;
}

const report = [];
for (const count of sizes) {
  const samples = [];
  for (let iteration = 0; iteration < iterations; iteration += 1) samples.push(await benchmarkBatch(count));
  report.push({
    count,
    samples: samples.length,
    p50Ms: Math.round(percentile(samples, 0.5)),
    p95Ms: Math.round(percentile(samples, 0.95)),
    segmentsPerSecond: Number((count / (percentile(samples, 0.5) / 1_000)).toFixed(2))
  });
}
console.table(report);
