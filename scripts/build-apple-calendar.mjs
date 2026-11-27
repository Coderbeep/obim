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
  const plist = path.join(output, "apple-calendar-info.plist");
  writeFileSync(
    plist,
    `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>io.github.coderbeep.obim.calendar</string><key>CFBundleName</key><string>Obim Calendar</string><key>NSCalendarsFullAccessUsageDescription</key><string>Obim displays and manages events in the calendars you choose.</string><key>NSCalendarsUsageDescription</key><string>Obim displays and manages events in the calendars you choose.</string></dict></plist>`,
  );
  const architectures = process.argv.includes("--universal")
    ? ["arm64", "x86_64"]
    : [process.arch === "arm64" ? "arm64" : "x86_64"];
  const binaries = architectures.map((architecture) => {
    const binary = path.join(output, `apple-calendar-${architecture}`);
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
        path.join(tmpdir(), "obim-calendar-swift-cache"),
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
        path.join(root, "native/apple-calendar.swift"),
        "-o",
        binary,
      ],
      { stdio: "inherit" },
    );
    return binary;
  });
  execFileSync("xcrun", ["lipo", "-create", ...binaries, "-output", path.join(output, "apple-calendar")], {
    stdio: "inherit",
  });
  if (process.argv.includes("--test"))
    execFileSync(path.join(output, "apple-calendar"), ["--self-test"], { stdio: "inherit" });
}
