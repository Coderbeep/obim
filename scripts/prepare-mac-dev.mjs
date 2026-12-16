import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import electron from "electron";
import { parse } from "yaml";

// Keep the signed app stable across edits, outside both the installed runtime and out/**.
const source = resolve(electron, "../../..");
const launcher = "native/launch-mac-dev.swift";
const entitlements = "build/entitlements.mac.beta.plist";
const { appId, mac } = parse(readFileSync("electron-builder.yml", "utf8"));
const info = {
  CFBundleIdentifier: `${appId}.dev`,
  CFBundleName: "Obim Dev",
  CFBundleDisplayName: "Obim Dev",
  ...mac.extendInfo,
};
const key = createHash("sha256")
  .update(process.arch)
  .update(readFileSync(join(source, "Contents/Info.plist")))
  .update(JSON.stringify(info))
  .update(readFileSync(entitlements))
  .update(readFileSync(launcher))
  .update(readFileSync(import.meta.filename))
  .digest("hex");
const cache = resolve("node_modules/.cache/obim-dev");
const target = join(cache, key);
const executable = join(target, "launch");

if (!existsSync(executable)) {
  mkdirSync(cache, { recursive: true });
  const stage = mkdtempSync(join(cache, "build-"));
  try {
    const bundle = join(stage, "Obim Dev.app");
    const plist = join(bundle, "Contents/Info.plist");
    execFileSync("ditto", [source, bundle]);
    for (const [name, value] of Object.entries(info)) {
      execFileSync("plutil", ["-replace", name, "-string", value, plist]);
    }
    // Electron's development distribution has linker signatures only. Seal the
    // nested bundles first, without granting Calendar access to renderer helpers.
    const frameworks = join(bundle, "Contents/Frameworks");
    for (const name of readdirSync(frameworks)) {
      if (name.endsWith(".framework") || name.endsWith(".app"))
        execFileSync("codesign", ["--force", "--sign", "-", join(frameworks, name)]);
    }
    execFileSync("codesign", [
      "--force",
      "--sign",
      "-",
      "--options",
      "runtime",
      "--entitlements",
      entitlements,
      bundle,
    ]);
    execFileSync("codesign", ["--verify", "--deep", "--strict", bundle]);
    execFileSync("xcrun", [
      "swiftc",
      "-swift-version",
      "5",
      "-module-cache-path",
      join(cache, "modules"),
      launcher,
      "-o",
      join(stage, "launch"),
    ]);
    renameSync(stage, target);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
process.stdout.write(executable);
