import { plainText } from "../model/richText";
import type { DialogueNode, EventDefinition } from "../model/types";

export type CanvasFindMode = "project" | "text" | "speaker" | "event";

const builtinEventNames = new Map([
  ["variable.set", ["设置变量", "Set variable"]],
  ["variable.add", ["增加变量", "Add variable"]],
]);

export function normalizeFindText(value: string) {
  return value.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

export function nodeSearchText(node: DialogueNode) {
  return Object.values(node.data.text ?? {})
    .map(plainText)
    .filter(Boolean)
    .join(" ");
}

export function matchingNodeEventNames(
  node: DialogueNode,
  needle: string,
  events: readonly EventDefinition[],
) {
  const names = (node.data.hostEvents ?? []).map(({ name }) => name.trim());
  const eventKey = node.type === "event" && node.data.event;
  if (eventKey) {
    const definition = events.find((event) => event.key === eventKey);
    names.push(
      eventKey,
      ...Object.values(definition?.name ?? {}),
      ...(builtinEventNames.get(eventKey) ?? []),
    );
  }
  return [...new Set(names)].filter((name) =>
    normalizeFindText(name).includes(needle),
  );
}

export function isCanvasFindActive(
  mode: CanvasFindMode,
  query: string,
  speakerKey: string | null,
) {
  return mode === "speaker"
    ? speakerKey !== null
    : (mode === "text" || mode === "event") && Boolean(query.trim());
}

export function findMatchingNodeIds(
  nodes: DialogueNode[],
  mode: CanvasFindMode,
  query: string,
  speakerKey: string | null,
  events: readonly EventDefinition[] = [],
) {
  if (mode === "text") {
    const needle = normalizeFindText(query);
    if (!needle) return new Set<string>();
    return new Set(
      nodes
        .filter((node) =>
          normalizeFindText(nodeSearchText(node)).includes(needle),
        )
        .map((node) => node.id),
    );
  }

  if (mode === "event") {
    const needle = normalizeFindText(query);
    if (!needle) return new Set<string>();
    return new Set(
      nodes
        .filter((node) => matchingNodeEventNames(node, needle, events).length)
        .map((node) => node.id),
    );
  }

  if (mode === "speaker" && speakerKey !== null) {
    return new Set(
      nodes
        .filter(
          (node) =>
            node.type === "dialogue" &&
            (speakerKey === ""
              ? !node.data.speakerId
              : node.data.speakerId === speakerKey),
        )
        .map((node) => node.id),
    );
  }

  return new Set<string>();
}
