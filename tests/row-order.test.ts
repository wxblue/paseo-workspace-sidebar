import test from "node:test";
import assert from "node:assert/strict";
import { arrangeRows, moveRow, rowPreferences } from "../client/row-order";

const rows = (...keys: string[]) => keys.map((key) => ({ key }));
const groups = [
  { key: "host/workspace/one", items: rows("a", "b", "c", "d") },
  { key: "other/workspace/one", items: rows("e", "f") },
];
const order = arrangeRows(groups, rows("a", "b"), {});

test("orders stay inside the parent, host and pin section, even after serialization", () => {
  const group = order.siblings.get("d")!;
  assert.deepEqual(group.keys, ["c", "d"]);
  assert.equal(moveRow(group.keys, "d", { key: "a", after: false }), null);
  assert.equal(moveRow(group.keys, "c", { key: "e", after: false }), null);
  const moved = moveRow(group.keys, "d", { key: "c", after: false });
  const data = JSON.parse(JSON.stringify({ groups: { [group.id]: moved } }));
  const saved = rowPreferences.schema.parse(data);
  const next = arrangeRows(groups, rows("a", "b"), saved.groups);
  assert.deepEqual(next.ordered.get(groups[0].key), rows("a", "b", "d", "c"));
  assert.deepEqual(next.ordered.get(groups[1].key), groups[1].items);
  assert.deepEqual(order.ordered.get(groups[0].key), groups[0].items);
  assert.equal(next.siblings.get("a")!.custom, false);
});

test("new and missing rows keep natural slots, old IDs neither duplicate nor resurrect rows", () => {
  const group = { key: "host/project/a", items: rows("new", "a", "b", "c") };
  const id = arrangeRows([group], [], {}).siblings.get("a")!.id;
  const saved = { [id]: ["c", "missing", "c", "b", "a"] };
  const next = arrangeRows([group], [], saved);
  assert.deepEqual(next.ordered.get(group.key), rows("new", "c", "b", "a"));
  assert.deepEqual(arrangeRows([group], rows("a"), saved).ordered.get(group.key), rows("a", "new", "c", "b"));
  assert.deepEqual(arrangeRows([group], [], {}).ordered.get(group.key), group.items);
});

test("drop on either edge, ignore self, adjacent no-op and unknown rows", () => {
  const keys = ["a", "b", "c", "d"];
  const move = (source: string, key: string, after: boolean) => moveRow(keys, source, { key, after });
  assert.deepEqual(move("a", "d", true), ["b", "c", "d", "a"]);
  assert.deepEqual(move("d", "a", false), ["d", "a", "b", "c"]);
  assert.deepEqual(move("a", "d", false), ["b", "c", "a", "d"]);
  assert.deepEqual(move("d", "a", true), ["a", "d", "b", "c"]);
  assert.equal(move("a", "b", false), null);
  assert.equal(move("b", "a", true), null);
  assert.equal(move("c", "c", true), null);
  assert.equal(move("gone", "d", false), null);
  assert.deepEqual(keys, ["a", "b", "c", "d"]);
});
