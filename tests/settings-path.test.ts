import assert from "node:assert/strict";
import { test } from "node:test";
import { DURATIONS_FILE, LEGACY_DURATIONS_FILE, LEGACY_SETTINGS_FILE, SETTINGS_FILE, readPath } from "../compact-tool-rows/settings-path.ts";

const among = (...present: string[]) => (path: string) => present.includes(path);

test("the settings file is pi-tatui.json, and compact-tool-rows.json is read only while pi-tatui.json is absent", () => {
  assert.equal(SETTINGS_FILE, "pi-tatui.json");
  assert.equal(readPath("/a", SETTINGS_FILE, LEGACY_SETTINGS_FILE, among()), "/a/pi-tatui.json");
  assert.equal(readPath("/a", SETTINGS_FILE, LEGACY_SETTINGS_FILE, among("/a/compact-tool-rows.json")), "/a/compact-tool-rows.json");
  assert.equal(readPath("/a", SETTINGS_FILE, LEGACY_SETTINGS_FILE, among("/a/pi-tatui.json", "/a/compact-tool-rows.json")), "/a/pi-tatui.json");
});

test("the durations file moves the same way", () => {
  assert.equal(readPath("/a", DURATIONS_FILE, LEGACY_DURATIONS_FILE, among()), "/a/pi-tatui-durations.json");
  assert.equal(readPath("/a", DURATIONS_FILE, LEGACY_DURATIONS_FILE, among("/a/compact-tool-rows-durations.json")), "/a/compact-tool-rows-durations.json");
  assert.equal(readPath("/a", DURATIONS_FILE, LEGACY_DURATIONS_FILE, among("/a/pi-tatui-durations.json", "/a/compact-tool-rows-durations.json")), "/a/pi-tatui-durations.json");
});
