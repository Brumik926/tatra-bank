// Runs as the Capacitor "capacitor:sync:after" hook (see package.json),
// i.e. after `cap sync android` created the android/ project and before
// Gradle builds the APK. The android/ folder is generated in CI and is
// not in the repository, so the launcher icon and app name are applied
// here instead of being committed as native resources.
//
// Icon source is public/icon-512.png — the same black square with three
// white diagonal bars the official Tatra banka app uses on Google Play.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const SRC = "public/icon-512.png";
const RES = "android/app/src/main/res";
const APP_NAME = "Tatra banka";

if (!fs.existsSync(RES)) {
  console.log("android res folder not found, skipping icon generation");
  process.exit(0);
}

const densities = [
  ["mdpi", 48, 108],
  ["hdpi", 72, 162],
  ["xhdpi", 96, 216],
  ["xxhdpi", 144, 324],
  ["xxxhdpi", 192, 432],
];

for (const [density, launcher, foreground] of densities) {
  const dir = path.join(RES, `mipmap-${density}`);
  fs.mkdirSync(dir, { recursive: true });
  // Legacy launcher icons (pre-adaptive-icon Android versions).
  for (const name of ["ic_launcher.png", "ic_launcher_round.png"]) {
    await sharp(SRC).resize(launcher, launcher).png().toFile(path.join(dir, name));
  }
  // Adaptive icon foreground: artwork inside the 66% safe zone,
  // transparent around it, black background from ic_launcher_background.
  const inner = Math.round(foreground * 0.66);
  const art = await sharp(SRC).resize(inner, inner).png().toBuffer();
  await sharp({
    create: {
      width: foreground,
      height: foreground,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: art, gravity: "centre" }])
    .png()
    .toFile(path.join(dir, "ic_launcher_foreground.png"));
}

// Adaptive icon background: black, matching the icon artwork.
fs.mkdirSync(path.join(RES, "values"), { recursive: true });
fs.writeFileSync(
  path.join(RES, "values/ic_launcher_background.xml"),
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#000000</color>\n</resources>\n`,
);

// App name shown under the icon / in the installer.
const stringsPath = path.join(RES, "values/strings.xml");
if (fs.existsSync(stringsPath)) {
  let strings = fs.readFileSync(stringsPath, "utf8");
  strings = strings
    .replace(/(<string name="app_name">)[^<]*(<\/string>)/, `$1${APP_NAME}$2`)
    .replace(/(<string name="title_activity_main">)[^<]*(<\/string>)/, `$1${APP_NAME}$2`);
  fs.writeFileSync(stringsPath, strings);
}

// Name the built file "Tatra banka.apk". A copy named app-debug.apk is
// kept next to it because the CI workflow uploads that exact path.
const gradlePath = "android/app/build.gradle";
if (fs.existsSync(gradlePath)) {
  let gradle = fs.readFileSync(gradlePath, "utf8");
  if (!gradle.includes("Tatra banka.apk")) {
    gradle += `

// Added by scripts/make-android-icon.mjs (capacitor:sync:after hook).
androidComponents {
    onVariants(selector().all()) { variant ->
        variant.outputs.each { output -> output.outputFileName.set("Tatra banka.apk") }
    }
}
tasks.configureEach { task ->
    if (task.name == "assembleDebug") {
        task.doLast {
            def dir = layout.buildDirectory.dir("outputs/apk/debug").get().asFile
            new File(dir, "app-debug.apk").bytes = new File(dir, "Tatra banka.apk").bytes
        }
    }
}
`;
    fs.writeFileSync(gradlePath, gradle);
  }
}

console.log(`Android icon + app name "${APP_NAME}" applied`);
