import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { createDemoProject, createNode } from "../model/demo";
import { nodeDropEvent } from "../lib/nodeDrag";
import { useEditorStore } from "../store/editorStore";
import { CanvasView } from "./CanvasView";
import { Inspector } from "./Inspector";
import { Sidebar } from "./Sidebar";
import { centeredNodePosition, nodePositionAtPoint } from "./canvasGeometry";

test("shows feedback before mounting a large canvas and cancels it on file switch", () => {
  const project = createDemoProject();
  const large = structuredClone(project.dialogues[0]);
  large.id = "large-dialogue";
  large.nodes = Array.from({ length: 80 }, (_, index) =>
    createNode("dialogue", { x: index * 250, y: 0 }),
  );
  large.edges = [];
  large.entryNodeId = large.nodes[0].id;
  project.dialogues.push(large);
  useEditorStore.getState().setProject(project, false, large.id);
  const { container } = render(<CanvasView />);
  expect(screen.getByRole("status")).toHaveTextContent("正在初始化 80 个节点");
  expect(container.querySelector(".react-flow")).toBeNull();

  act(() =>
    useEditorStore.getState().setSelectedDialogue(project.dialogues[0].id),
  );
  expect(screen.queryByRole("status")).toBeNull();
  expect(container.querySelector(".react-flow")).not.toBeNull();
});

describe("centeredNodePosition", () => {
  test("accounts for the current pan and zoom", () => {
    expect(
      centeredNodePosition(
        { x: -200, y: 100, zoom: 2 },
        { width: 1200, height: 800 },
      ),
    ).toEqual({ x: 295, y: 107 });
  });

  test("centers a dropped node on the pointer position", () => {
    expect(nodePositionAtPoint({ x: 500, y: 300 })).toEqual({
      x: 395,
      y: 257,
    });
  });
});

describe("CanvasView palette drop", () => {
  beforeEach(() => {
    useEditorStore.getState().setProject(createDemoProject());
  });

  test("creates and selects a node at the pointer release position", () => {
    const initialCount =
      useEditorStore.getState().project.dialogues[0].nodes.length;
    const { container } = render(<CanvasView />);
    const canvas = container.querySelector(".canvas-view");
    expect(canvas).not.toBeNull();
    Object.defineProperty(canvas, "getBoundingClientRect", {
      value: () => ({
        left: 100,
        top: 50,
        right: 1100,
        bottom: 750,
        width: 1000,
        height: 700,
        x: 100,
        y: 50,
        toJSON: () => undefined,
      }),
    });

    act(() => {
      window.dispatchEvent(
        new CustomEvent(nodeDropEvent, {
          detail: {
            type: "condition",
            clientX: 600,
            clientY: 400,
          },
        }),
      );
    });

    const state = useEditorStore.getState();
    expect(state.project.dialogues[0].nodes).toHaveLength(initialCount + 1);
    const created = state.project.dialogues[0].nodes.find(
      (node) => node.id === state.selectedNodeId,
    );
    expect(created?.type).toBe("condition");
    expect(created?.position).toEqual({ x: 395, y: 307 });
  });

  test("adds empty nodes from the palette by click and drag with in and next handles", () => {
    const { container } = render(
      <>
        <Sidebar width={280} onResizeStart={vi.fn()} onResizeBy={vi.fn()} />
        <CanvasView />
      </>,
    );
    const palette = screen.getByRole("button", { name: /空节点/ });
    const canvas = container.querySelector(".canvas-view")!;
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(
      new DOMRect(100, 50, 1000, 700),
    );
    fireEvent.click(palette);
    expect(container.querySelectorAll(".flow-node--empty")).toHaveLength(1);
    fireEvent(
      palette,
      new MouseEvent("pointerdown", {
        bubbles: true,
        clientX: 35,
        clientY: 125,
      }),
    );
    fireEvent(
      window,
      new MouseEvent("pointermove", { clientX: 400, clientY: 350 }),
    );
    fireEvent(
      window,
      new MouseEvent("pointerup", { clientX: 600, clientY: 400 }),
    );
    fireEvent.click(palette);

    const cards = container.querySelectorAll(".flow-node--empty");
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      expect(card.querySelectorAll(".react-flow__handle")).toHaveLength(2);
      expect(card.querySelector('.target[data-handleid="in"]')).not.toBeNull();
      expect(
        card.querySelector('.source[data-handleid="next"]'),
      ).not.toBeNull();
    }
    const state = useEditorStore.getState();
    expect(state.project.dialogues[0].nodes.at(-1)).toMatchObject({
      id: state.selectedNodeId,
      type: "empty",
      position: { x: 395, y: 307 },
      data: { hostEvents: [] },
    });
  });

  test("shows the character name and portrait placeholder on dialogue nodes", () => {
    const { container } = render(<CanvasView />);

    expect(screen.getByText("杜尔")).toBeInTheDocument();
    expect(container.querySelector(".dialogue-node-avatar")).not.toBeNull();
  });

  test("keeps narrator dialogue content in the text column", () => {
    useEditorStore.getState().commit("改为旁白", (project) => {
      const dialogueNode = project.dialogues[0].nodes.find(
        (node) => node.type === "dialogue",
      );
      if (dialogueNode) dialogueNode.data.speakerId = undefined;
    });

    render(<CanvasView />);
    const narrator = screen.getByText("旁白");
    const content = narrator.closest(".dialogue-node-content");

    expect(content?.querySelector(".dialogue-node-avatar")).not.toBeNull();
    expect(narrator.parentElement).not.toHaveClass("dialogue-node-avatar");
  });

  test("shows an alias on the canvas while retaining the node key", () => {
    useEditorStore.getState().commit("设置节点别名", (project) => {
      const node = project.dialogues[0].nodes.find(
        (item) => item.type === "dialogue",
      );
      if (node) node.alias = "开场问候";
    });
    render(<CanvasView />);
    expect(screen.getByText("开场问候")).toHaveAttribute(
      "title",
      "line-welcome",
    );
  });

  test("shows and clears a multiline empty node comment from the inspector", () => {
    const state = useEditorStore.getState();
    state.addNode("empty", { x: 100, y: 100 });
    const { container } = render(
      <>
        <CanvasView />
        <Inspector width={320} onResizeBy={vi.fn()} onResizeStart={vi.fn()} />
      </>,
    );
    const input = screen.getByLabelText("注释");
    const content = container.querySelector(
      ".flow-node--empty .flow-node-content",
    );
    const comment = "等待宿主处理\n然后继续";

    fireEvent.change(input, { target: { value: comment } });
    expect(content?.textContent).toBe(comment);
    expect(
      useEditorStore.getState().project.dialogues[0].nodes.at(-1)?.comment,
    ).toBe(comment);

    fireEvent.change(input, { target: { value: "" } });
    expect(content?.textContent).toBe("");
    expect(
      useEditorStore.getState().project.dialogues[0].nodes.at(-1)?.comment,
    ).toBeUndefined();
  });

  test("shows variable target and value in variable event nodes", () => {
    const project = createDemoProject();
    const setNode = createNode("event", { x: 0, y: 0 });
    setNode.data.event = "variable.set";
    setNode.data.params = { key: "quest_started", value: true };
    const addNode = createNode("event", { x: 0, y: 0 });
    addNode.data.event = "variable.add";
    addNode.data.params = { key: "player_gold", value: 25 };
    project.dialogues[0].nodes.push(setNode, addNode);
    useEditorStore.getState().setProject(project);
    const { container } = render(<CanvasView />);

    const summaries = container.querySelectorAll(".event-node-summary");
    expect(summaries[0]).toHaveTextContent("variable.set");
    expect(summaries[0]).toHaveTextContent("quest_started");
    expect(summaries[0]).toHaveTextContent("设置为 true");
    expect(summaries[1]).toHaveTextContent("player_gold");
    expect(summaries[1]).toHaveTextContent("增加 25");
  });

  test("shows node tags as colored labels on the canvas", () => {
    const project = createDemoProject();
    const node = createNode("event", { x: 0, y: 0 });
    node.data.tags = ["main-story", "prologue"];
    project.dialogues[0].nodes.push(node);
    useEditorStore.getState().setProject(project);
    const { container } = render(<CanvasView />);

    const tagList = container.querySelector(".node-tag-list");
    expect(tagList).toHaveTextContent("主线");
    expect(tagList).not.toHaveTextContent("序章");
    expect(tagList?.querySelector("i")).toHaveStyle({
      backgroundColor: "rgb(139, 124, 246)",
    });
  });
});

test("host summaries show ordered names, overflow count and no payload", () => {
  const project = createDemoProject();
  project.dialogues[0].nodes.forEach((node) => {
    delete node.data.hostEvents;
  });
  project.dialogues[0].nodes[0].data.hostEvents = [
    { name: "ui.first", payload: { private: "body-must-not-appear" } },
    { name: "", payload: {} },
    { name: "ui.third", payload: {} },
  ];
  useEditorStore.getState().setProject(project);
  const { container } = render(<CanvasView />);
  const summary = container.querySelector(".host-event-summary")!;
  expect(summary).toHaveTextContent("ui.first");
  expect(summary).toHaveTextContent("未命名消息");
  expect(summary).toHaveTextContent("+1");
  expect(summary).toHaveAttribute("title", "ui.first\n未命名消息\nui.third");
  expect(summary.outerHTML).not.toContain("body-must-not-appear");
});

test("switch nodes render independent case handles plus a default handle", () => {
  const project = createDemoProject();
  const node = createNode("condition", { x: 0, y: 0 });
  delete node.data.condition;
  node.data.switch = {
    variable: "stage",
    cases: [
      { id: "ready", value: "ready" },
      { id: "done", value: "done" },
    ],
  };
  project.dialogues[0].nodes.push(node);
  useEditorStore.getState().setProject(project);
  const { container } = render(<CanvasView />);
  const card = container.querySelector(".flow-node--condition")!;
  expect(card).toHaveTextContent('case "ready"');
  expect(card).toHaveTextContent('case "done"');
  expect(card.querySelectorAll(".react-flow__handle.source")).toHaveLength(3);
  expect(card.querySelector('[data-handleid="default"]')).not.toBeNull();
  expect(card.querySelector('[data-handleid="true"]')).toBeNull();
});
