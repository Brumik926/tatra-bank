import { access, copyFile } from "node:fs/promises";
import { constants } from "node:fs";

const webDir = ".output/public";
const indexPath = `${webDir}/index.html`;
const shellPath = `${webDir}/_shell.html`;

try {
  await access(indexPath, constants.F_OK);
  console.log("Capacitor web entry point already exists.");
} catch {
  try {
    await access(shellPath, constants.F_OK);
    await copyFile(shellPath, indexPath);
    console.log("Prepared Capacitor index.html from TanStack Start SPA shell.");
  } catch {
    throw new Error(
      "Capacitor web entry point is missing. Build the app first and ensure .output/public/_shell.html exists.",
    );
  }
}
