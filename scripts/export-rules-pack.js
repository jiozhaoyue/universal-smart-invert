// Generate the ONE-FILE optional distributable rules pack (rules/svi-pack.import.json)
// from rules/official-site-rules.json (Dark Reader decoupled external config pattern).
// Core engine ships with ZERO hardcoded site rules; users opt in via Import / Subscribe URL.
const fs = require("fs");
const path = require("path");
const assert = require("assert");

const root = path.join(__dirname, "..");
const header = fs.readFileSync(path.join(root, "universal-smart-invert.user.js"), "utf8");
const version = (header.match(/\/\/\s*@version\s+(\S+)/) || [])[1];
assert.ok(version, "cannot read @version from userscript header");

const officialPath = path.join(root, "rules", "official-site-rules.json");
const official = JSON.parse(fs.readFileSync(officialPath, "utf8"));
assert.ok(Array.isArray(official.rules) && official.rules.length > 0, "official-site-rules.json must contain a non-empty rules array");

const compatPath = path.join(root, "rules", "dark-sites-compat.json");
let siteBlacklist = [];
if (fs.existsSync(compatPath)) {
  const compat = JSON.parse(fs.readFileSync(compatPath, "utf8"));
  siteBlacklist = (compat.darkSites || []).filter((s) => typeof s === "string" && s.trim());
}

const elementRules = [];
const siteOverrides = {};
let dupRules = 0;
for (const rule of official.rules) {
  if (!rule || typeof rule.pattern !== "string" || !rule.pattern) continue;
  assert.ok(!Array.isArray(rule.forceInvert) || rule.forceInvert.length === 0, "official pack forbids blind forceInvert: " + rule.pattern);
  for (const sel of (rule.protect || [])) {
    if (!sel || typeof sel !== "string") continue;
    if (elementRules.some((er) => er.pattern === rule.pattern && er.selector === sel)) { dupRules++; continue; }
    elementRules.push({ pattern: rule.pattern, action: "protect", selector: sel });
  }
  const ov = {};
  if (rule.bgReplace === true) ov.bgReplace = true;
  if (Array.isArray(rule.excludeSelectors) && rule.excludeSelectors.length) ov.excludeSelectors = rule.excludeSelectors.slice();
  if (Object.keys(ov).length) siteOverrides[rule.pattern] = ov;
}

const out = {
  kind: "svi-rules",
  schema: 1,
  version,
  generatedAt: new Date().toISOString(),
  generator: "scripts/export-rules-pack.js",
  note: "可选外置官方兼容规则包（仅含保护性选择器，零盲目强制反色；核心引擎默认不内置站点硬编码）。",
  rules: {
    siteBlacklist,
    siteOverrides,
    elementRules,
  },
};

const target = path.join(root, "rules", "svi-pack.import.json");
fs.writeFileSync(target, JSON.stringify(out, null, 2) + "\n");
console.log("[export-rules-pack] wrote", path.relative(root, target),
  "(siteBlacklist=" + siteBlacklist.length + ", siteOverrides=" + Object.keys(siteOverrides).length +
  ", elementRules=" + elementRules.length + ", dupSkipped=" + dupRules + ", v" + version + ")");
