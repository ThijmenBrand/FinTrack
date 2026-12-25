import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STARTUP_IMAGES } from "./splash-screens";
import { PAGE_COLOR, STATUS_BAR_COLOR } from "./theme-color";

const css = readFileSync("src/app/globals.css", "utf8");
const sw = readFileSync("public/sw.js", "utf8");
const manifest = JSON.parse(readFileSync("public/manifest.json", "utf8"));

describe("status bar colour", () => {
  it.each(["light", "dark", "pink"] as const)("is the same everywhere for %s", (theme) => {
    expect(css).toContain(`--status-bar: ${STATUS_BAR_COLOR[theme]};`);
    expect(sw).toContain(`--bar: ${STATUS_BAR_COLOR[theme]}; --page: ${PAGE_COLOR[theme]};`);
    expect(sw).toContain(`${theme}: '${STATUS_BAR_COLOR[theme]}'`);
  });

  it("matches the manifest", () => {
    expect(manifest.theme_color).toBe(STATUS_BAR_COLOR.light);
    expect(manifest.background_color).toBe(PAGE_COLOR.light);
  });
});

it("has a file for every launch image", () => {
  expect(STARTUP_IMAGES.filter(({ url }) => !existsSync(`public${url}`))).toEqual([]);
});
