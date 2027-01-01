// The browser loads all files of the page together, so two files can't use the same name at the top.
// The other tests load one file at a time and would not notice. Run with: node --test tests/*.test.js
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const WEB = path.join(__dirname, "..", "web");

test("page: every name at the top of a file is used in one file only", () => {
  const files = [...fs.readFileSync(path.join(WEB, "index.html"), "utf8").matchAll(/<script src="([\w.-]+\.js)"/g)].map((m) => m[1]);
  assert.ok(files.length > 5);
  const usedIn = new Map();
  for (const file of files) {
    const code = fs.readFileSync(path.join(WEB, file), "utf8");
    for (const [, name] of code.matchAll(/^(?:const|let|class|(?:async )?function) ([\w$]+)/gm)) {
      assert.ok(!usedIn.has(name), `${name} is in ${usedIn.get(name)} and in ${file}`);
      usedIn.set(name, file);
    }
  }
});
