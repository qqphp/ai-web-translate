import { mkdir, readFile, writeFile } from "node:fs/promises";
import { Resvg } from "@resvg/resvg-js";

const directory = new URL("../public/icons/", import.meta.url);
await mkdir(directory, { recursive: true });
const logo = await readFile(new URL("../src/brand.svg", import.meta.url));
const mini = await readFile(new URL("../src/brand-mini.svg", import.meta.url));

for (const size of [16, 32, 48, 128]) {
  const svg = new Resvg(size === 16 ? mini : logo, { fitTo: { mode: "width", value: size } });
  await writeFile(new URL(`icon-${size}.png`, directory), svg.render().asPng());
}
console.log("Generated extension icons.");
