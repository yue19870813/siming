import { expect, test } from "vitest";
import { createNode } from "../model/demo";
import { findMatchingNodeIds } from "./canvasFind";

test("text find matches normalized substrings across localized rich text", () => {
  const first = createNode("dialogue", { x: 0, y: 0 });
  first.data.text = {
    "zh-CN": "门口原有的守卫继续守着",
    en: { version: 1, runs: [{ text: "The guard remains at the gate." }] },
  };
  const second = createNode("dialogue", { x: 0, y: 0 });
  second.data.text = { "zh-CN": "离开庭院" };

  expect(
    findMatchingNodeIds([first, second], "text", "  GUARD remains ", null),
  ).toEqual(new Set([first.id]));
  expect(
    findMatchingNodeIds([first, second], "text", "原有的守卫", null),
  ).toEqual(new Set([first.id]));
});

test("speaker find matches character keys and narrator dialogue nodes", () => {
  const first = createNode("dialogue", { x: 0, y: 0 });
  first.data.speakerId = "actor-duer";
  const second = createNode("dialogue", { x: 0, y: 0 });
  const condition = createNode("condition", { x: 0, y: 0 });
  condition.data.speakerId = "actor-duer";

  expect(
    findMatchingNodeIds(
      [first, second, condition],
      "speaker",
      "",
      "actor-duer",
    ),
  ).toEqual(new Set([first.id]));
  expect(
    findMatchingNodeIds([first, second, condition], "speaker", "", ""),
  ).toEqual(new Set([second.id]));
});

test("event find checks every message name and event key without matching payloads", () => {
  const empty = createNode("empty", { x: 0, y: 0 });
  empty.data.hostEvents = [
    { name: "ui.show", payload: { label: "payload-only" } },
    { name: "ui.hide", payload: {} },
    { name: "inventory.refresh", payload: {} },
  ];
  const event = createNode("event", { x: 0, y: 0 });
  event.data.event = "variable.set";
  event.data.params = { key: "payload-only" };
  const nodes = [empty, event];

  expect(findMatchingNodeIds(nodes, "event", "  INVENTORY ", null)).toEqual(
    new Set([empty.id]),
  );
  expect(findMatchingNodeIds(nodes, "event", "variable.set", null)).toEqual(
    new Set([event.id]),
  );
  expect(findMatchingNodeIds(nodes, "event", "设置变量", null)).toEqual(
    new Set([event.id]),
  );
  expect(findMatchingNodeIds(nodes, "event", "payload-only", null).size).toBe(
    0,
  );
});
