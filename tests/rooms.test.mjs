import assert from "node:assert/strict";
import test from "node:test";
import { getRoomNames } from "../lib/notion.mjs";

test("includes unbooked form options while excluding Room 4", () => {
  const options = Array.from({ length: 10 }, (_, index) => ({ name: `Room ${index + 1}` }));
  const schema = { type: "multi_select", multi_select: { options } };
  const pages = [{ properties: { Room: { type: "multi_select", multi_select: options.slice(0, 3) } } }];

  assert.deepEqual(getRoomNames(schema, pages, "Room"), [
    "Room 1", "Room 10", "Room 2", "Room 3", "Room 5", "Room 6", "Room 7", "Room 8", "Room 9"
  ]);
});

test("merges select options with existing bookings without excluding Room 40", () => {
  const schema = { type: "select", select: { options: [{ name: " Room 1 " }, { name: "Room 4 - Suite" }] } };
  const pages = [
    { properties: { Room: { type: "select", select: { name: "Room 1" } } } },
    { properties: { Room: { type: "select", select: { name: "Room 40" } } } }
  ];

  assert.deepEqual(getRoomNames(schema, pages, "Room"), ["Room 1", "Room 40"]);
});

test("continues discovering rooms from text properties without options", () => {
  const pages = [
    { properties: { Room: { type: "rich_text", rich_text: [{ plain_text: "Cabin" }] } } },
    { properties: { Room: { type: "title", title: [] } } },
    { properties: {} }
  ];

  assert.deepEqual(getRoomNames({ type: "rich_text" }, pages, "Room"), ["Cabin"]);
});

test("reflects options added to a refreshed schema without requiring bookings", () => {
  const schema = { type: "multi_select", multi_select: { options: [{ name: "Room 1" }] } };
  assert.deepEqual(getRoomNames(schema, [], "Room"), ["Room 1"]);

  schema.multi_select.options.push({ name: "Room 2" });
  assert.deepEqual(getRoomNames(schema, [], "Room"), ["Room 1", "Room 2"]);
});
