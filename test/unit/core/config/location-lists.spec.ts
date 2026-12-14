import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocationListsController } from "@core/config/providers.controller";
import { loadLocationLists } from "@core/config/location-lists";
import { LocationListsService } from "@core/config/location-lists.service";
import { ConfigError } from "@core/error";

function dirWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "le-loc-"));
  mkdirSync(join(dir, "locations"));
  for (const [f, text] of Object.entries(files)) writeFileSync(join(dir, "locations", f), text);
  return dir;
}

describe("location lists", () => {
  it("loads lists keyed by name and serves them", async () => {
    const dir = dirWith({
      "b_list.yaml": "version: 1\nname: b_list\ncountry: US\nlocations: [Houston, Dallas]\n",
      "a.yml": "version: 1\nname: a\ncountry: CA\nlocations: [Toronto]\n",
      "notes.txt": "ignored",
    });
    const lists = await loadLocationLists(dir);
    const svc = new LocationListsService(lists);
    expect(svc.names()).toEqual(["a", "b_list"]);
    expect(svc.resolve("b_list")).toEqual(["Houston", "Dallas"]);
    expect(() => svc.resolve("zz")).toThrow(/available: a, b_list/);
    expect(new LocationListsController(svc).list()).toEqual([
      { name: "a", count: 1 },
      { name: "b_list", count: 2 },
    ]);
    expect(() => new LocationListsService(new Map()).resolve("x")).toThrow(/\(none\)/);
  });

  it("rejects bad lists and tolerates a missing folder", async () => {
    await expect(
      loadLocationLists(dirWith({ "x.yaml": "version: 1\nname: y\ncountry: US\nlocations: [A]\n" })),
    ).rejects.toBeInstanceOf(ConfigError);
    await expect(
      loadLocationLists(dirWith({ "x.yaml": "version: 1\nname: x\ncountry: US\nlocations: [A, A]\n" })),
    ).rejects.toThrow(/unique/);
    expect((await loadLocationLists(mkdtempSync(join(tmpdir(), "le-none-")))).size).toBe(0);
  });
});
