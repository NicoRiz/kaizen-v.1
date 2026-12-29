import test from "node:test";
import assert from "node:assert/strict";
import { archiveFolderId, saveEntry, saveFolder } from "../src/lib/archive.js";
import { parseAppRoute, primaryNavSection, routeForSection } from "../src/lib/navigation.js";
import { dataFromRecords, diffDataRecords, normalizeLegacyData, recordsFromData } from "../src/lib/syncCore.js";

const stamp = "2026-12-23T12:00:00.000Z";
const later = "2026-12-23T12:05:00.000Z";
const item = { id: "a", title: "Prova", content: "Test  ", attachments: [{ id: "file" }],
  sourceInboxItemId: "old", createdAt: stamp, updatedAt: stamp };
const folder = saveFolder([], { name: " Idee " }, "f", stamp)[0];

test("the archive shortcut and GTD share a reloadable route", () => {
  const route = parseAppRoute(routeForSection("archive"));
  assert.equal(route.canonicalHash, "#/gtd/archive");
  assert.equal(route.section, "archive");
  assert.equal(primaryNavSection(route.section), "gtd");
});

test("unassigned records and missing folder references stay visible in the general archive", () => {
  const legacy = normalizeLegacyData({ archiveItems: [item] }, stamp).data;
  assert.deepEqual(legacy.archiveFolders, []);
  assert.deepEqual(legacy.archiveItems, [item]);
  assert.equal(archiveFolderId(item, new Map()), "");
  assert.equal(archiveFolderId({ ...item, folderId: "late" }, new Map()), "");
  assert.equal(archiveFolderId({ ...item, folderId: "late" }, new Map([["late", folder]])), "late");
});

test("folder rename syncs one row and keeps empty folders, item identity and attachments across backup", () => {
  const input = { ...item, originalUpdatedAt: stamp, folderId: "f" };
  const items = saveEntry([item], [folder], input, item.id, [], later);
  assert.deepEqual(items, [{ ...item, updatedAt: later, folderId: "f" }]);
  const folders = saveFolder([folder], { name: "Libri" }, "empty", stamp);
  const before = recordsFromData({ archiveFolders: folders, archiveItems: items }, stamp);
  const renamed = saveFolder(folders, { id: "f", name: "Lavoro", originalName: "Idee" }, "f", later);
  const data = { archiveItems: items, archiveFolders: renamed };
  const diff = diffDataRecords(before, data, ["archiveItems", "archiveFolders"], later);
  assert.deepEqual(diff.map(row => [row.collection, row.id]), [["archiveFolders", "f"]]);
  const restored = dataFromRecords(JSON.parse(JSON.stringify(recordsFromData(data, later))));
  assert.equal(restored.archiveFolders.length, 2);
  assert.deepEqual(restored.archiveItems, items);
  assert.throws(() => saveFolder(folders, { name: " idee " }, "x", later), /già/);
  assert.throws(() => saveFolder(renamed, { id: "f", name: "Altro", originalName: "Idee" }, "f", later), /cambiata/);
  assert.throws(() => saveEntry(items, renamed, input, item.id, [], later), /cambiata/);
  assert.throws(() => saveEntry([], renamed, input, item.id, [], later), /cambiata/);
});

test("direct creation keeps uploaded metadata and creates no Inbox reference", () => {
  const [created] = saveEntry([], [folder], { title: " Prova ", content: " Test ", folderId: "f" }, "new", item.attachments, stamp);
  assert.deepEqual(created, { id: "new", title: "Prova", content: "Test", folderId: "f", attachments: item.attachments,
    createdAt: stamp, updatedAt: stamp, archivedAt: stamp });
});
