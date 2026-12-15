// Vygeneruje statický index.html pre Capacitor z buildu TanStack Startu.
// TanStack Start je SSR aplikácia: build nevyrába žiadny index.html,
// len JS a CSS v .output/public/assets/. Shell kopíruje kostru dokumentu
// zo src/routes/__root.tsx (lang="sk", tmavá téma, Manrope, manifest).
// Vstupný bod je chunk index-*.js (najväčší z nich), CSS je styles-*.css.
// Klient hydratuje dokument a potom beží ako SPA (dáta sú zo Supabase).
import fs from "node:fs";

// SPA mode (vite.config.ts) prerenders the real start shell to
// .output/public/_shell.html, including the hydration data the client
// entry expects. That shell IS the app entry point: copy it to
// index.html for Capacitor. The hand-written shell below is only a
// fallback for builds without SPA mode (it hydrates an empty document
// and stays black, which is why SPA mode is enabled).
if (fs.existsSync(".output/public/_shell.html")) {
  fs.copyFileSync(".output/public/_shell.html", ".output/public/index.html");
  console.log("index.html copied from _shell.html (SPA shell)");
  process.exit(0);
}
console.warn("WARNING: _shell.html not found, falling back to hand-written shell");

const dir = ".output/public/assets";
const files = fs.readdirSync(dir);

const entries = files.filter((f) => /^index-[A-Za-z0-9_-]+\.js$/.test(f));
entries.sort((a, b) => fs.statSync(dir + "/" + b).size - fs.statSync(dir + "/" + a).size);
const entry = entries[0];

const css = files.filter((f) => /^styles-[A-Za-z0-9_-]+\.css$/.test(f)).sort()[0];

if (!entry || !css) {
  console.error("ERROR: entry or css not found");
  console.error(files.join("\n"));
  process.exit(1);
}

console.log("entry candidates:", entries.join(", "));
console.log("entry head:", fs.readFileSync(dir + "/" + entry, "utf8").slice(0, 300));

// Rovnaká inicializácia témy ako v __root.tsx, aby tmavá/svetlá voľba
// neblikala ani v natívnej aplikácii.
const themeInit = `(function(){try{var t=localStorage.getItem('vega-theme')||'dark';var d=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);}catch(e){}})();`;

const html = `<!doctype html>
<html lang="sk" class="dark">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="#1c1e24" />
<meta name="mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-title" content="Tatra banka" />
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
<title>Tatra banka – mobilné bankovníctvo</title>
<link rel="stylesheet" href="./assets/${css}" />
<link rel="manifest" href="./site.webmanifest" />
<link rel="icon" href="./favicon.ico" type="image/x-icon" />
<link rel="apple-touch-icon" href="./apple-touch-icon.png" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap" />
<script>${themeInit}</script>
</head>
<body>
<script type="module" src="./assets/${entry}"></script>
</body>
</html>
`;

fs.writeFileSync(".output/public/index.html", html);
console.log("index.html written, entry:", entry, "css:", css);
