import { Window } from "happy-dom";
import { expect, test } from "vitest";

const mountList = (rows: number) => {
  const window = new Window();
  const document = window.document;
  const parent = document.createElement("ul");
  const start = document.createComment("start");
  const end = document.createComment("end");
  const before = document.createElement("p");
  const after = document.createElement("p");
  parent.append(before, start);
  for (let index = 0; index < rows; index++) {
    const row = document.createElement("li");
    row.append(document.createElement("span"), document.createTextNode(`row ${index}`));
    parent.append(row);
  }
  parent.append(end, after);
  document.body.append(parent);
  const range = document.createRange();
  range.setStartAfter(start);
  range.setEndBefore(end);
  return { parent, start, end, before, after, range };
};

test("a range inside one parent removes exactly its children and collapses at the start", () => {
  const list = mountList(3);
  list.range.deleteContents();
  expect([...list.parent.childNodes]).toEqual([list.before, list.start, list.end, list.after]);
  expect(list.range.collapsed).toBe(true);
  expect(list.range.startContainer).toBe(list.parent);
  expect(list.range.startOffset).toBe(2);
});

test("clearing a long list stays linear in the number of removed nodes", () => {
  const list = mountList(2000);
  const started = performance.now();
  list.range.deleteContents();
  expect(list.parent.childNodes).toHaveLength(4);
  expect(performance.now() - started).toBeLessThan(500);
});
