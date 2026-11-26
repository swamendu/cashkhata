// Generates apps-script/Code.gs: the tested money module inlined into the Apps Script code,
// so the maths deployed to Google is the maths the tests prove.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const moneyPath = join(here, "..", "server", "src", "money.js");
const templatePath = join(here, "template.gs");
const outPath = join(here, "Code.gs");

const money = readFileSync(moneyPath, "utf8")
  .replace(/^export\s+/gm, "")      // Apps Script has no modules
  .replace(/^\/\/.*$/gm, (m) => m)  // keep comments
  .trim();

const template = readFileSync(templatePath, "utf8");
if (!template.includes("//__MONEY__")) throw new Error("template is missing the //__MONEY__ marker");

const out = template.replace("//__MONEY__", money);
writeFileSync(outPath, out);

const lines = out.split("\n").length;
console.log(JSON.stringify({ wrote: "apps-script/Code.gs", lines, bytes: out.length }));
