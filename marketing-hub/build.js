// Builds dist/morefun-marketing-hub.html from src/template.html.
// Usage (from this folder):  node build.js
//
// Fills three placeholders in the template:
//   /*__DATA__*/   <- data/hub-data.json  (stores, campaigns, bookings, reminders, visit snapshot)
//   /*__PINS__*/   <- data/pins.json      (store PINs, hashed here; the plain PINs never ship)
//   /*__LOGOS__*/  <- logos/*.png         (embedded as data URIs)
const fs = require("fs");
const path = require("path");

const here = (...p) => path.join(__dirname, ...p);

// cyrb53 — must match hash() in src/template.html
function hash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

const pins = JSON.parse(fs.readFileSync(here("data", "pins.json"), "utf8"));
const hashes = Object.fromEntries(Object.entries(pins).map(([who, pin]) => [who, hash("morefun:" + who + ":" + pin)]));

// JSON inside <script>: escape "<" so the data can never close the tag
const data = fs.readFileSync(here("data", "hub-data.json"), "utf8").replace(/</g, "\\u003c");

const uri = f => "data:image/png;base64," + fs.readFileSync(here("logos", f)).toString("base64");
const logos = JSON.stringify({ mf: uri("mf.png"), mfDark: uri("mf_dark.png"), ch: uri("ch.png"), koko: uri("koko.png") });

let page = fs.readFileSync(here("src", "template.html"), "utf8");
for (const [token, value] of [["/*__DATA__*/", data], ["/*__PINS__*/", JSON.stringify(hashes)], ["/*__LOGOS__*/", logos]]) {
  if (!page.includes(token)) throw new Error("Template is missing " + token);
  page = page.replace(token, () => value);
}

// Syntax check of the page script before writing
new Function(page.split("<script>")[1].split("</script>")[0]);

fs.mkdirSync(here("dist"), { recursive: true });
fs.writeFileSync(here("dist", "morefun-marketing-hub.html"), page);
console.log("Built dist/morefun-marketing-hub.html (" + Math.round(page.length / 1024) + " KB)");
