// Loads src/js/data.js + src/js/engine.js into a fresh vm context,
// mirroring browser <script> semantics (shared global lexical scope).
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function createContext() {
  const ctx = {
    window: {},
    console,
    Math,
    Date,
    isFinite,
    parseFloat,
    parseInt,
    NaN,
    Infinity,
    JSON
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ["data.js", "engine.js", "omens.js"]) {
    const code = fs.readFileSync(path.join(__dirname, "..", "..", "src", "js", f), "utf8");
    vm.runInContext(code, ctx, { filename: f });
  }
  return ctx;
}

// Evaluate an expression inside the loaded context and return its value.
function evaluate(ctx, code) {
  return vm.runInContext(code, ctx, { filename: "<test>" });
}

module.exports = { createContext, evaluate };
