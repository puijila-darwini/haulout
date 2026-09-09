// Local dev server: like python -m http.server but sends no-cache,
// because heuristic browser caching served stale JS during development.
const http = require("http"), fs = require("fs"), path = require("path");
const root = __dirname + "/src";
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };
http.createServer((req, res) => {
  const p = path.join(root, req.url === "/" ? "index.html" : req.url.split("?")[0]);
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); res.end("nope"); return; }
    res.writeHead(200, { "Content-Type": mime[path.extname(p)] || "application/octet-stream", "Cache-Control": "no-cache" });
    res.end(data);
  });
}).listen(8138, "127.0.0.1", () => console.log("serving src/ on 8138, no-cache"));
