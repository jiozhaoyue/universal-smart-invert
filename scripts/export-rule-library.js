// Generate rules/svi-rule-library.json from the decoupled external pack (rules/official-site-rules.json).
// Core runtime BUILTIN_RULES is intentionally empty (Dark Reader decoupled config pattern).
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
for (const r of official.rules) {
  assert.ok(!Array.isArray(r.forceInvert) || r.forceInvert.length === 0, "official pack forbids blind forceInvert: " + r.pattern);
}

const out = {
  schema: 1,
  kind: "svi-rule-library",
  generatedAt: new Date().toISOString(),
  version,
  count: official.rules.length,
  builtinRules: JSON.parse(JSON.stringify(official.rules)),
};

const target = path.join(root, "rules", "svi-rule-library.json");
fs.writeFileSync(target, JSON.stringify(out, null, 2) + "\n");
console.log("[export-rule-library] wrote", path.relative(root, target), "(" + out.count + " optional official rules, v" + version + ")");
