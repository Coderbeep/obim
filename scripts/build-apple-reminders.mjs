import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";

if (process.platform === "darwin") {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const output = path.join(root, "out/native");
  mkdirSync(output, { recursive: true });
  const plist = path.join(output, "apple-reminders-info.plist");
  writeFileSync(
    plist,
    `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>io.github.coderbeep.obim.reminders</string><key>CFBundleName</key><string>Obim Reminders</string><key>NSRemindersFullAccessUsageDescription</key><string>Obim syncs your tasks with the Reminders lists you choose for each project.</string><key>NSRemindersUsageDescription</key><string>Obim syncs your tasks with the Reminders lists you choose for each project.</string></dict></plist>`,
  );
  const architectures = process.argv.includes("--universal")
    ? ["arm64", "x86_64"]
    : [process.arch === "arm64" ? "arm64" : "x86_64"];
  const binaries = architectures.map((architecture) => {
    const binary = path.join(output, `apple-reminders-${architecture}`);
    execFileSync(
      "xcrun",
      [
        "swiftc",
        "-parse-as-library",
        "-swift-version",
        "5",
        "-O",
        "-target",
        `${architecture}-apple-macosx12.0`,
        "-module-cache-path",
        path.join(tmpdir(), "obim-reminders-swift-cache"),
        "-framework",
        "EventKit",
        "-Xlinker",
        "-sectcreate",
        "-Xlinker",
        "__TEXT",
        "-Xlinker",
        "__info_plist",
        "-Xlinker",
        plist,
        path.join(root, "native/apple-reminders.swift"),
        "-o",
        binary,
      ],
      { stdio: "inherit" },
    );
    return binary;
  });
  execFileSync("xcrun", ["lipo", "-create", ...binaries, "-output", path.join(output, "apple-reminders")], {
    stdio: "inherit",
  });
  if (process.argv.includes("--test"))
    execFileSync(path.join(output, "apple-reminders"), ["--self-test"], { stdio: "inherit" });
}
