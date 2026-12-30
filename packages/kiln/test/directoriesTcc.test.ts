import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveDefaultWorkspace } from "../src/config";
import { isMacOsProtectedFolder } from "../src/server/routes/directories";

describe("macOS TCC folder protection & default workspace creation", () => {
  test("isMacOsProtectedFolder flags TCC-protected $HOME folders on darwin only", () => {
    const home = "/Users/alice";
    expect(isMacOsProtectedFolder(home, "Music", "darwin", home)).toBe(true);
    expect(isMacOsProtectedFolder(home, "Pictures", "darwin", home)).toBe(true);
    expect(isMacOsProtectedFolder(home, "Desktop", "darwin", home)).toBe(true);
    expect(isMacOsProtectedFolder(home, "Documents", "darwin", home)).toBe(true);
    expect(isMacOsProtectedFolder(home, "Projects", "darwin", home)).toBe(false);
    expect(isMacOsProtectedFolder("/Users/alice/Projects", "Music", "darwin", home)).toBe(false);
    expect(isMacOsProtectedFolder(home, "Music", "linux", home)).toBe(false);
  });

  test("resolveDefaultWorkspace creates $HOME/workspace when missing and falls back cleanly if blocked by a file", () => {
    const fakeHome = mkdtempSync(join(tmpdir(), "kiln-home-"));
    try {
      const ws = resolveDefaultWorkspace("darwin", fakeHome);
      expect(ws).toBe(join(fakeHome, "workspace"));
      expect(existsSync(ws)).toBe(true);
    } finally {
      rmSync(fakeHome, { recursive: true, force: true });
    }

    const blockedHome = mkdtempSync(join(tmpdir(), "kiln-home-blocked-"));
    try {
      writeFileSync(join(blockedHome, "workspace"), "not a dir");
      expect(resolveDefaultWorkspace("darwin", blockedHome)).toBe(blockedHome);
    } finally {
      rmSync(blockedHome, { recursive: true, force: true });
    }
  });
});
