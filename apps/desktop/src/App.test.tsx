import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { check, type Update } from "@tauri-apps/plugin-updater";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import { WelcomeView } from "./components/WelcomeView";
import { createDemoProject, createNode } from "./model/demo";
import { useEditorStore } from "./store/editorStore";

const { openUrl } = vi.hoisted(() => ({
  openUrl: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl,
}));

vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));

beforeEach(() => {
  vi.mocked(invoke).mockReset();
  vi.mocked(open).mockReset();
  vi.mocked(check).mockReset();
  openUrl.mockReset();
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  localStorage.clear();
  useEditorStore.getState().closeProject();
});

function openTestProject() {
  useEditorStore.getState().setProject(createDemoProject());
}

test("starts on the welcome page without a demo project", async () => {
  render(<App />);

  expect(
    screen.getByRole("heading", { name: "让每一条剧情分支清晰可见" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "新建项目" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "打开项目" })).toBeInTheDocument();
  expect(screen.queryByText("版本与更新")).not.toBeInTheDocument();
  const repositoryLink = screen.getByRole("link", {
    name: "欢迎使用司命。",
  });
  expect(repositoryLink).toHaveAttribute(
    "href",
    "https://github.com/yue19870813/siming",
  );
  fireEvent.click(repositoryLink);
  expect(openUrl).toHaveBeenCalledWith("https://github.com/yue19870813/siming");
  expect(screen.queryByText("司命演示项目")).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "画布" }),
  ).not.toBeInTheDocument();
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );
});

test("uses dark as the default browser theme", async () => {
  render(<App />);

  await screen.findByRole("heading", { name: "让每一条剧情分支清晰可见" });
  expect(document.documentElement.dataset.theme).toBe("dark");
});

test("restores the last project on startup", async () => {
  const project = createDemoProject();
  project.rootPath = "/tmp/last-siming-project";
  const second = structuredClone(project.dialogues[0]);
  second.id = "dialogue-second";
  second.key = "second";
  second.name = "第二段对话";
  project.dialogues.push(second);
  project.manifest.dialogues.push({
    id: second.id,
    key: second.key,
    path: "dialogues/second.json",
  });
  let resolveOpenProject!: (snapshot: typeof project) => void;
  const pendingOpenProject = new Promise<typeof project>((resolve) => {
    resolveOpenProject = resolve;
  });
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {},
  });
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "read_system_settings") {
      return {
        schemaVersion: 1,
        theme: "dark",
        defaultProjectDirectory: null,
        interfaceLocale: "zh-CN",
        uiFontSize: "medium",
        editorFontSize: 13,
        keymap: "system",
        autoSaveDelaySeconds: 30,
        recoverySnapshotIntervalSeconds: 60,
        restoreLastProject: true,
        lastProjectPath: project.rootPath,
        lastDialogueId: second.id,
        projectExportDirectories: {},
      } as never;
    }
    if (command === "open_project") return (await pendingOpenProject) as never;
    if (command === "read_recovery_snapshot") return null as never;
    return undefined as never;
  });

  render(<App />);

  expect(
    screen.getByRole("status", { name: "正在启动司命" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "让每一条剧情分支清晰可见" }),
  ).not.toBeInTheDocument();
  await act(async () => resolveOpenProject(project));

  await waitFor(() =>
    expect(screen.getByRole("button", { name: /司命演示项目/ })).toBeVisible(),
  );
  expect(invoke).toHaveBeenCalledWith("open_project", {
    rootPath: project.rootPath,
  });
  expect(useEditorStore.getState().project.rootPath).toBe(project.rootPath);
  expect(useEditorStore.getState().selectedDialogueId).toBe(second.id);

  act(() =>
    useEditorStore.getState().setSelectedDialogue(project.dialogues[0].id),
  );
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "write_system_settings",
      expect.objectContaining({
        settings: expect.objectContaining({
          lastProjectPath: project.rootPath,
          lastDialogueId: project.dialogues[0].id,
        }),
      }),
    ),
  );
});

test("offers recovery snapshots based on an older disk fingerprint", async () => {
  const project = createDemoProject();
  project.rootPath = "/tmp/latest-siming-project";
  project.savedFingerprint = "disk-current";
  const staleProject = structuredClone(project);
  staleProject.savedFingerprint = "disk-older";
  staleProject.dialogues[0].nodes[0].data.text = { "zh-CN": "旧内容" };
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {},
  });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "read_system_settings") {
      return {
        schemaVersion: 1,
        theme: "dark",
        defaultProjectDirectory: null,
        interfaceLocale: "zh-CN",
        uiFontSize: "medium",
        editorFontSize: 13,
        keymap: "system",
        autoSaveDelaySeconds: 30,
        recoverySnapshotIntervalSeconds: 60,
        restoreLastProject: true,
        lastProjectPath: project.rootPath,
        lastDialogueId: null,
        projectExportDirectories: {},
      } as never;
    }
    if (command === "open_project") return project as never;
    if (command === "read_recovery_snapshot")
      return {
        schemaVersion: 1,
        projectId: project.manifest.projectId,
        projectRoot: project.rootPath,
        savedFingerprint: "recovery-integrity",
        project: staleProject,
        isSaved: false,
        createdAtUnixMs: Date.now(),
        appVersion: "test",
      } as never;
    return undefined as never;
  });

  render(<App />);

  await waitFor(() =>
    expect(
      useEditorStore.getState().project.dialogues[0].nodes[0].data.text,
    ).toEqual({ "zh-CN": "旧内容" }),
  );
  expect(window.confirm).toHaveBeenCalledWith(
    expect.stringContaining("基于不同的磁盘版本"),
  );
  expect(useEditorStore.getState().dirty).toBe(true);
  expect(invoke).toHaveBeenCalledWith("write_recovery_snapshot", {
    project: expect.objectContaining({ savedFingerprint: "disk-current" }),
    sourceDraft: null,
    isSaved: true,
  });
});

test("opening a project remembers it for the next startup", async () => {
  const project = createDemoProject();
  project.rootPath = "/tmp/remembered-siming-project";
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {},
  });
  vi.mocked(open).mockResolvedValue(project.rootPath);
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "read_system_settings") {
      return {
        schemaVersion: 1,
        theme: "dark",
        defaultProjectDirectory: null,
        interfaceLocale: "zh-CN",
        uiFontSize: "medium",
        editorFontSize: 13,
        keymap: "system",
        autoSaveDelaySeconds: 30,
        recoverySnapshotIntervalSeconds: 60,
        restoreLastProject: true,
        lastProjectPath: null,
        projectExportDirectories: {},
      } as never;
    }
    if (command === "open_project") return project as never;
    if (command === "read_recovery_snapshot") return null as never;
    return undefined as never;
  });
  render(<App />);
  await act(async () => undefined);

  fireEvent.click(screen.getByRole("button", { name: "打开项目" }));

  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "write_system_settings",
      expect.objectContaining({
        settings: expect.objectContaining({
          lastProjectPath: project.rootPath,
        }),
      }),
    ),
  );
});

test.each(["manual", "startup"])(
  "offers a direct update when an incompatible project fails to open (%s)",
  async (entry) => {
    const rootPath = "/tmp/newer-siming-project";
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: {},
    });
    vi.mocked(open).mockResolvedValue(rootPath);
    vi.mocked(invoke).mockImplementation(async (command) => {
      if (command === "read_system_settings") {
        return {
          theme: "dark",
          interfaceLocale: "zh-CN",
          restoreLastProject: true,
          lastProjectPath: entry === "startup" ? rootPath : null,
        } as never;
      }
      if (command === "open_project") {
        throw { code: "PROJECT_CLIENT_TOO_OLD", message: "unknown node type" };
      }
      return undefined as never;
    });
    const download = vi.fn(async () => {});
    vi.mocked(check).mockResolvedValue({
      version: "9.0.0",
      close: vi.fn(async () => {}),
      download,
    } as unknown as Update);

    render(<App />);
    if (entry === "manual") {
      fireEvent.click(await screen.findByRole("button", { name: "打开项目" }));
    }
    expect(
      await screen.findByText("当前Siming客户端版本过低，无法打开当前项目"),
    ).toBeVisible();
    expect(useEditorStore.getState().projectLoaded).toBe(false);
    expect(invoke).not.toHaveBeenCalledWith(
      "write_system_settings",
      expect.anything(),
    );
    const shortcut = screen.getByRole("button", { name: "快捷更新" });
    fireEvent.click(shortcut);
    fireEvent.click(await screen.findByRole("button", { name: "下载更新" }));
    await screen.findByRole("button", { name: "安装并重启" });
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    fireEvent.click(shortcut);
    expect(screen.getByRole("button", { name: "安装并重启" })).toBeVisible();
    expect(check).toHaveBeenCalledOnce();
    expect(download).toHaveBeenCalledOnce();
  },
);

test("an ordinary project read error keeps its detail without offering an update", async () => {
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {},
  });
  vi.mocked(open).mockResolvedValue("/tmp/invalid-siming-project");
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "read_system_settings") {
      return {
        theme: "dark",
        interfaceLocale: "zh-CN",
        restoreLastProject: false,
      } as never;
    }
    if (command === "open_project") {
      throw {
        code: "PROJECT_STORAGE_ERROR",
        message: "project JSON is invalid",
      };
    }
    return undefined as never;
  });
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "打开项目" }));
  expect(await screen.findByText("project JSON is invalid")).toBeVisible();
  expect(screen.queryByRole("button", { name: "快捷更新" })).toBeNull();
});

test("new project details are confirmed in an in-app dialog", () => {
  const onCreateNew = vi.fn();

  render(
    <WelcomeView
      notice="请填写项目名称。"
      busy={false}
      onNew={vi.fn()}
      onOpen={vi.fn()}
      newProjectRootPath="/tmp/siming-story"
      onCreateNew={onCreateNew}
      onCancelNew={vi.fn()}
    />,
  );

  expect(screen.getByRole("form", { name: "新建项目" })).toBeInTheDocument();
  expect(screen.getByText("/tmp/siming-story")).toBeInTheDocument();

  const nameInput = screen.getByRole("textbox", { name: "项目名称" });
  fireEvent.change(nameInput, { target: { value: "长安夜话" } });
  fireEvent.click(screen.getByRole("button", { name: "创建项目" }));

  expect(onCreateNew).toHaveBeenCalledWith("长安夜话");
});

test("top-right actions open the matching workbench and export menu", async () => {
  openTestProject();
  const { container } = render(<App />);

  fireEvent.click(screen.getByRole("button", { name: "数据" }));

  fireEvent.click(screen.getByRole("button", { name: "命令行" }));
  expect(screen.getByRole("textbox", { name: "命令" })).toBeInTheDocument();
  expect(container.querySelector(".workspace")).toHaveStyle({
    "--workbench-height": "430px",
  });

  fireEvent.click(screen.getByRole("button", { name: /校验/ }));
  expect(screen.getByRole("region", { name: "工作面板" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "选择导出格式" }));
  expect(
    screen.getByRole("menuitem", { name: /运行时 JSON/ }),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );
});

test("project title opens the project menu", async () => {
  openTestProject();
  render(<App />);

  const trigger = screen.getByRole("button", { name: /司命演示项目/ });
  expect(trigger).toHaveAttribute("aria-expanded", "false");

  fireEvent.click(trigger);

  expect(trigger).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("button", { name: "新建项目" })).toBeVisible();
  expect(screen.getByRole("button", { name: "打开项目" })).toBeVisible();
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );
});

test("dialogues in the same directory share one folder in the explorer", async () => {
  openTestProject();
  useEditorStore.getState().addDialogue("dialogues/prologue");
  useEditorStore.getState().addDialogue("dialogues/prologue");
  useEditorStore.getState().markSaved();

  const { container } = render(<App />);

  expect(screen.getAllByText("prologue")).toHaveLength(1);
  expect(
    [...container.querySelectorAll(".tree-file strong")].map(
      (element) => element.textContent,
    ),
  ).toEqual(
    expect.arrayContaining(["序章 · 雨夜来客", "新对话 2", "新对话 3"]),
  );
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );
});

test("dialogue directories can be collapsed and search expands matches", async () => {
  openTestProject();
  useEditorStore.getState().addDialogue("dialogues/prologue");
  useEditorStore.getState().markSaved();
  render(<App />);

  const folder = screen.getByRole("button", { name: "prologue" });
  expect(folder).toHaveAttribute("aria-expanded", "true");
  expect(
    folder.closest(".tree-file-group")?.querySelectorAll(".tree-file"),
  ).toHaveLength(2);

  fireEvent.click(folder);
  expect(folder).toHaveAttribute("aria-expanded", "false");
  expect(
    folder.closest(".tree-file-group")?.querySelectorAll(".tree-file"),
  ).toHaveLength(0);

  fireEvent.change(screen.getByPlaceholderText("搜索对话、路径…"), {
    target: { value: "新对话 2" },
  });
  expect(folder).toHaveAttribute("aria-expanded", "true");
  expect(
    folder.closest(".tree-file-group")?.querySelectorAll(".tree-file"),
  ).toHaveLength(1);
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );
});

test("dialogue files default to natural name order and remember creation-time order", async () => {
  openTestProject();
  const store = useEditorStore.getState();
  store.addDialogue("dialogues/prologue", { name: "第 10 节" });
  store.addDialogue("dialogues/prologue", { name: "第 2 节" });
  store.addDialogue("dialogues/prologue", { name: "第 1 节" });
  store.addDialogue("dialogues/another", { name: "另一目录" });
  store.commit("设置测试时间", (project) => {
    project.manifest.dialogues[1].createdAtUnixMs = 200;
    project.manifest.dialogues[2].createdAtUnixMs = 100;
    project.manifest.dialogues[3].createdAtUnixMs = 100;
  });
  store.markSaved();
  const view = render(<App />);
  const sort = screen.getByRole("combobox", { name: "对话文件排序" });
  const namesInPrologue = () =>
    [
      ...screen
        .getByRole("button", { name: "prologue" })
        .closest(".tree-file-group")!
        .querySelectorAll(".tree-file strong"),
    ].map((element) => element.textContent);
  const numberedNames = () =>
    namesInPrologue().filter((name) => name?.startsWith("第"));
  expect(sort).toHaveValue("name");
  expect(numberedNames()).toEqual(["第 1 节", "第 2 节", "第 10 节"]);

  fireEvent.click(screen.getByRole("button", { name: "第 2 节 2 个节点" }));
  const beforeSort = useEditorStore.getState();
  fireEvent.change(sort, { target: { value: "created" } });
  expect(namesInPrologue()).toEqual([
    "第 10 节",
    "第 1 节",
    "第 2 节",
    "序章 · 雨夜来客",
  ]);
  expect(screen.getByRole("button", { name: "第 2 节 2 个节点" })).toHaveClass(
    "is-active",
  );
  expect(useEditorStore.getState().project).toBe(beforeSort.project);
  expect(useEditorStore.getState().dirty).toBe(false);
  expect(screen.getByRole("button", { name: "another" })).toBeVisible();

  fireEvent.change(screen.getByPlaceholderText("搜索对话、路径…"), {
    target: { value: "第" },
  });
  expect(namesInPrologue()).toEqual(["第 10 节", "第 1 节", "第 2 节"]);
  expect(
    screen.queryByRole("button", { name: "another" }),
  ).not.toBeInTheDocument();
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );
  view.unmount();
  render(<App />);
  expect(screen.getByRole("combobox", { name: "对话文件排序" })).toHaveValue(
    "created",
  );
  expect(numberedNames()).toEqual(["第 10 节", "第 1 节", "第 2 节"]);
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );
});

test.each([
  ["Macintosh", "在访达里打开"],
  ["Windows NT", "在文件夹里打开"],
])("opens the right-clicked project item on %s", async (userAgent, label) => {
  const userAgentMock = vi.spyOn(navigator, "userAgent", "get");
  userAgentMock.mockReturnValue(userAgent);
  try {
    const project = createDemoProject();
    project.rootPath = "/tmp/测试项目";
    useEditorStore.getState().setProject(project);
    render(<App />);
    await act(async () => undefined);

    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      configurable: true,
      value: {},
    });

    const folder = screen.getByRole("button", { name: "prologue" });
    fireEvent.contextMenu(folder);
    const menuItem = screen.getByRole("menuitem", { name: label });
    expect(menuItem).toHaveFocus();
    fireEvent.keyDown(menuItem, { key: "Escape" });
    expect(screen.queryByRole("menuitem", { name: label })).toBeNull();
    expect(folder).toHaveFocus();

    fireEvent.contextMenu(folder);
    const openFolder = screen.getByRole("menuitem", { name: label });
    fireEvent.pointerDown(openFolder);
    if (userAgent === "Macintosh") act(() => openFolder.blur());
    expect(openFolder).toBeInTheDocument();
    fireEvent.pointerUp(openFolder);
    fireEvent.click(openFolder);
    expect(invoke).toHaveBeenCalledWith("show_project_item", {
      rootPath: project.rootPath,
      relativePath: "dialogues/prologue",
    });
    expect(folder).toHaveAttribute("aria-expanded", "true");

    fireEvent.contextMenu(screen.getByText("对话目录", { selector: "small" }));
    fireEvent.click(screen.getByRole("menuitem", { name: label }));
    expect(invoke).toHaveBeenCalledWith("show_project_item", {
      rootPath: project.rootPath,
      relativePath: "dialogues",
    });

    const entry = project.manifest.dialogues[0];
    vi.mocked(invoke).mockRejectedValueOnce({
      message: "文件或目录还未保存到磁盘，或已被移除。",
    });
    fireEvent.contextMenu(
      screen.getByRole("button", { name: /^序章 · 雨夜来客 \d+ 个节点$/ }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: label }));
    expect(invoke).toHaveBeenCalledWith("show_project_item", {
      rootPath: project.rootPath,
      relativePath: entry.path,
    });
    expect(await screen.findByText(/无法打开文件位置.*还未保存/)).toBeVisible();
  } finally {
    userAgentMock.mockRestore();
  }
});

test("text and character find list matching nodes and keep canvas highlights active", async () => {
  openTestProject();
  useEditorStore.getState().setActivity("search");
  render(<App />);

  fireEvent.click(screen.getByRole("button", { name: "文本" }));
  fireEvent.change(screen.getByPlaceholderText("查找对话文本…"), {
    target: { value: "雨还没有停" },
  });
  expect(screen.getAllByText("line-welcome").length).toBeGreaterThan(0);
  expect(useEditorStore.getState().canvasFindMode).toBe("text");
  expect(document.querySelectorAll(".flow-node.is-find-match").length).toBe(1);
  const resultText = screen
    .getAllByText("line-welcome")
    .find((element) => element.closest(".search-results"));
  fireEvent.click(resultText!.closest("button")!);
  expect(useEditorStore.getState().activity).toBe("search");
  expect(useEditorStore.getState().selectedNodeId).toBe(
    useEditorStore
      .getState()
      .project.dialogues[0].nodes.find((node) => node.key === "line-welcome")
      ?.id,
  );

  fireEvent.click(screen.getAllByRole("button", { name: "角色" }).at(-1)!);
  fireEvent.change(screen.getByRole("combobox", { name: "按角色查找" }), {
    target: { value: "dur" },
  });
  expect(screen.getAllByText("line-welcome").length).toBeGreaterThan(0);
  expect(useEditorStore.getState().canvasFindSpeakerKey).toBe("dur");
  expect(document.querySelectorAll(".flow-node.is-find-match").length).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: "退出查找" }));
  expect(useEditorStore.getState().activity).toBe("project");
  expect(useEditorStore.getState().canvasFindMode).toBe("project");
  expect(useEditorStore.getState().canvasFindQuery).toBe("");
  expect(useEditorStore.getState().canvasFindSpeakerKey).toBeNull();
  expect(document.querySelectorAll(".flow-node.is-find-match")).toHaveLength(0);
  expect(document.querySelectorAll(".flow-node.is-find-dimmed")).toHaveLength(
    0,
  );
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );
});

test("message and event find highlights matching nodes and navigates across dialogues", async () => {
  const project = createDemoProject();
  const first = project.dialogues[0];
  const event = createNode("event", { x: 720, y: 360 });
  event.key = "advance-scene";
  first.nodes.push(event);
  first.nodes[0].data.hostEvents = [{ name: "story.prepare", payload: {} }];

  const other = createDemoProject().dialogues[0];
  other.key = "other";
  other.name = "另一段对话";
  other.nodes[0].data.hostEvents = [{ name: "story.sync", payload: {} }];
  project.dialogues.push(other);
  project.manifest.dialogues.push({
    id: other.id,
    key: other.key,
    path: "dialogues/other.json",
  });
  useEditorStore.getState().setProject(project);
  render(<App />);

  fireEvent.click(screen.getByRole("button", { name: "项目搜索" }));
  fireEvent.click(screen.getByRole("button", { name: "消息/事件" }));
  const input = screen.getByPlaceholderText("查找消息或事件名称…");
  const highlights = () =>
    document.querySelectorAll(".flow-node.is-find-match");

  fireEvent.change(input, { target: { value: "PORTRAIT" } });
  expect(highlights()).toHaveLength(1);
  expect(
    within(highlights()[0] as HTMLElement).getByText("line-welcome"),
  ).toBeInTheDocument();

  fireEvent.change(input, { target: { value: "推进剧情" } });
  expect(highlights()).toHaveLength(1);
  expect(
    within(highlights()[0] as HTMLElement).getByText("advance-scene"),
  ).toBeInTheDocument();

  fireEvent.change(input, { target: { value: "story." } });
  expect(highlights()).toHaveLength(2);
  const result = screen.getByRole("button", { name: /story\.sync/ });
  fireEvent.click(result);
  await waitFor(() => expect(highlights()).toHaveLength(1));
  expect(useEditorStore.getState().selectedDialogueId).toBe(other.id);
  expect(useEditorStore.getState().selectedNodeId).toBe(other.nodes[0].id);
  expect(
    within(highlights()[0] as HTMLElement).getByText("story.sync"),
  ).toBeInTheDocument();

  fireEvent.change(input, { target: { value: " " } });
  expect(highlights()).toHaveLength(0);
  expect(document.querySelectorAll(".flow-node.is-find-dimmed")).toHaveLength(
    0,
  );
});

test("a dialogue directory can be created from the project explorer", async () => {
  openTestProject();
  render(<App />);

  fireEvent.click(screen.getByRole("button", { name: "新建对话目录" }));
  const directoryPath = screen.getByRole("textbox", { name: "目录名称" });
  expect(directoryPath).toHaveValue("新目录");
  fireEvent.click(screen.getByRole("treeitem", { name: "dialogues" }));
  fireEvent.change(directoryPath, {
    target: { value: "chapter-2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "创建" }));

  expect(screen.getByText("chapter-2")).toBeInTheDocument();
  expect(screen.getAllByText("空目录").length).toBeGreaterThan(0);
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );
});

test("a dialogue can be created from the project explorer", async () => {
  openTestProject();
  useEditorStore.getState().addDialogue("dialogues/chapter-2");
  useEditorStore.getState().markSaved();
  const { container } = render(<App />);

  fireEvent.click(screen.getByRole("button", { name: "新建对话" }));
  expect(screen.getByRole("dialog", { name: "新建对话" })).toBeInTheDocument();
  expect(screen.getByRole("treeitem", { name: "chapter-2" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  fireEvent.click(screen.getByRole("button", { name: "创建" }));

  expect(
    [...container.querySelectorAll(".tree-file strong")].map(
      (element) => element.textContent,
    ),
  ).toContain("新对话 3");
  expect(
    useEditorStore.getState().project.manifest.dialogues.at(-1)?.path,
  ).toBe("dialogues/chapter-2/dialogue-3.json");
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );
});

test("project and system settings are separate pages", async () => {
  openTestProject();
  render(<App />);

  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  expect(screen.getByRole("heading", { name: "项目设置" })).toBeInTheDocument();
  expect(screen.queryByText("新项目保存位置")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "系统设置" }));
  expect(screen.getByRole("heading", { name: "系统设置" })).toBeInTheDocument();
  expect(screen.getByText("新项目保存位置")).toBeInTheDocument();
  expect(screen.queryByText("项目配置文件")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "关于" }));
  expect(screen.getByRole("heading", { name: "关于" })).toBeInTheDocument();
  expect(screen.getByText("司命 Siming")).toBeInTheDocument();
  expect(screen.getByText("应用版本")).toBeInTheDocument();
  expect(
    screen.getByText("应用版本").closest(".about-detail-row"),
  ).toContainElement(screen.getByRole("button", { name: "检查更新" }));
  expect(screen.getByRole("button", { name: "检查更新" })).toBeDisabled();
  expect(screen.getByText("请在桌面应用中检查更新。")).toBeInTheDocument();
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );
});

test("project language defaults include five supported locales", async () => {
  openTestProject();
  render(<App />);
  await act(async () => undefined);

  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  fireEvent.click(screen.getByRole("button", { name: "恢复默认" }));

  expect(screen.getByRole("textbox", { name: /支持语言/ })).toHaveValue(
    "zh-CN, zh-TW, en-US, ja-JP, ko-KR",
  );

  fireEvent.click(screen.getByRole("button", { name: "应用项目设置" }));
  expect(useEditorStore.getState().project.manifest.locales).toEqual([
    "zh-CN",
    "zh-TW",
    "en-US",
    "ja-JP",
    "ko-KR",
  ]);
});

test("project export path can switch between relative and absolute modes", async () => {
  openTestProject();
  render(<App />);
  await act(async () => undefined);
  const projectId = useEditorStore.getState().project.manifest.projectId;

  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  fireEvent.change(screen.getByRole("combobox", { name: /默认导出格式/ }), {
    target: { value: "binary" },
  });
  fireEvent.change(screen.getByRole("combobox", { name: /导出组织方式/ }), {
    target: { value: "bundled" },
  });
  fireEvent.click(screen.getByRole("button", { name: "绝对路径" }));
  const exportPath = screen.getByRole("textbox", {
    name: /导出文件位置/,
  });
  fireEvent.change(exportPath, {
    target: { value: "/tmp/siming-runtime" },
  });
  fireEvent.click(screen.getByRole("button", { name: "应用项目设置" }));
  expect(useEditorStore.getState().project.manifest.defaultExportFormat).toBe(
    "binary",
  );
  expect(useEditorStore.getState().project.manifest.exportLayout).toBe(
    "bundled",
  );

  await waitFor(() =>
    expect(
      JSON.parse(localStorage.getItem("siming.system-settings") ?? "{}")
        .projectExportDirectories,
    ).toEqual({ [projectId]: "/tmp/siming-runtime" }),
  );
  expect(
    screen.getByText("绝对路径仅保存在当前设备，不会写入项目配置。"),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "相对路径" }));
  expect(exportPath).toHaveValue("");
  fireEvent.click(screen.getByRole("button", { name: "应用项目设置" }));
  await waitFor(() =>
    expect(
      JSON.parse(localStorage.getItem("siming.system-settings") ?? "{}")
        .projectExportDirectories,
    ).toEqual({}),
  );
});

test("first export asks for a directory and reuses it afterwards", async () => {
  const project = createDemoProject();
  project.rootPath = "/tmp/siming-project";
  useEditorStore.getState().setProject(project);
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {},
  });
  vi.mocked(open).mockResolvedValue("/tmp/siming-export");
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "read_system_settings") {
      return {
        schemaVersion: 1,
        theme: "dark",
        defaultProjectDirectory: null,
        interfaceLocale: "zh-CN",
        uiFontSize: "medium",
        editorFontSize: 13,
        keymap: "system",
        autoSaveDelaySeconds: 30,
        recoverySnapshotIntervalSeconds: 60,
        restoreLastProject: true,
        lastProjectPath: null,
        projectExportDirectories: {},
      } as never;
    }
    if (command === "export_project") {
      return {
        outputDirectory: "/tmp/siming-export",
        files: [],
      } as never;
    }
    return undefined as never;
  });
  render(<App />);
  await act(async () => undefined);

  fireEvent.click(screen.getByRole("button", { name: "导出 JSON" }));

  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "export_project",
      expect.objectContaining({
        format: "json",
        outputPath: "/tmp/siming-export",
      }),
    ),
  );
  expect(open).toHaveBeenCalledWith(
    expect.objectContaining({
      directory: true,
      title: "选择导出文件位置",
    }),
  );
  expect(invoke).toHaveBeenCalledWith(
    "write_system_settings",
    expect.objectContaining({
      settings: expect.objectContaining({
        projectExportDirectories: {
          [project.manifest.projectId]: "/tmp/siming-export",
        },
      }),
    }),
  );

  vi.mocked(open).mockClear();
  fireEvent.click(screen.getByRole("button", { name: "导出 JSON" }));
  await waitFor(() =>
    expect(
      vi
        .mocked(invoke)
        .mock.calls.filter(([command]) => command === "export_project"),
    ).toHaveLength(2),
  );
  expect(open).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "选择导出格式" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /XML/ }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "export_project",
      expect.objectContaining({ format: "xml" }),
    ),
  );
  expect(screen.getByRole("button", { name: "导出 XML" })).toBeInTheDocument();

  const exportCallsBeforeRepeat = vi
    .mocked(invoke)
    .mock.calls.filter(([command]) => command === "export_project").length;
  fireEvent.click(screen.getByRole("button", { name: "导出 XML" }));
  await waitFor(() =>
    expect(
      vi
        .mocked(invoke)
        .mock.calls.filter(([command]) => command === "export_project"),
    ).toHaveLength(exportCallsBeforeRepeat + 1),
  );
  expect(vi.mocked(invoke).mock.calls.at(-1)?.[1]).toEqual(
    expect.objectContaining({ format: "xml" }),
  );

  fireEvent.click(screen.getByRole("button", { name: "选择导出格式" }));
  fireEvent.click(screen.getByRole("menuitem", { name: /二进制包/ }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "export_project",
      expect.objectContaining({ format: "binary" }),
    ),
  );
  expect(
    screen.getByRole("button", { name: "导出 二进制" }),
  ).toBeInTheDocument();
  expect(open).not.toHaveBeenCalled();
});

test("system language and editor font size settings are applied", async () => {
  openTestProject();
  render(<App />);
  await act(async () => undefined);

  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  fireEvent.click(screen.getByRole("button", { name: "系统设置" }));
  fireEvent.change(screen.getByRole("combobox", { name: /界面语言/ }), {
    target: { value: "en-US" },
  });
  fireEvent.change(screen.getByRole("combobox", { name: /^编辑器字号/ }), {
    target: { value: "large" },
  });
  fireEvent.change(screen.getByRole("combobox", { name: /数据编辑器字号/ }), {
    target: { value: "18" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存系统设置" }));

  await waitFor(() => {
    expect(screen.getByRole("button", { name: "已保存" })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("en-US");
    expect(document.documentElement.dataset.uiFontSize).toBe("large");
    expect(
      document.documentElement.style.getPropertyValue("--editor-font-size"),
    ).toBe("18px");
    expect(
      screen.getByRole("heading", { name: "System Settings" }),
    ).toBeInTheDocument();
  });
  expect(
    JSON.parse(localStorage.getItem("siming.system-settings") ?? "{}"),
  ).toMatchObject({
    interfaceLocale: "en-US",
    uiFontSize: "large",
    editorFontSize: 18,
  });
});

test("an open project can visit the welcome page and return", async () => {
  openTestProject();
  render(<App />);
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );

  fireEvent.click(screen.getByRole("button", { name: "欢迎页" }));
  expect(
    screen.getByRole("heading", { name: "让每一条剧情分支清晰可见" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: /返回“司命演示项目”/ }),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: /返回“司命演示项目”/ }));
  expect(screen.getByRole("button", { name: "画布" })).toBeInTheDocument();
});

test("command copy and paste duplicates the selected canvas node", async () => {
  openTestProject();
  render(<App />);
  const initial = useEditorStore.getState();
  const dialogue = initial.project.dialogues[0];
  const selected = dialogue.nodes[1];
  act(() => initial.setSelectedNode(selected.id));
  const initialCount = dialogue.nodes.length;

  fireEvent.keyDown(window, { key: "c", metaKey: true });
  fireEvent.keyDown(window, { key: "v", metaKey: true });

  await waitFor(() =>
    expect(useEditorStore.getState().project.dialogues[0].nodes).toHaveLength(
      initialCount + 1,
    ),
  );
  const state = useEditorStore.getState();
  expect(state.selectedNodeId).not.toBe(selected.id);
  expect(state.notice).toMatch(/^已粘贴节点：/);
});

test("Alt and Option number shortcuts add canvas nodes in palette order", async () => {
  openTestProject();
  const insertionPosition = { x: 400, y: 260 };
  useEditorStore.getState().setCanvasInsertionPosition(insertionPosition);
  render(<App />);
  await act(async () => {});
  const initialCount =
    useEditorStore.getState().project.dialogues[0].nodes.length;
  const types = [
    "dialogue",
    "choice",
    "condition",
    "event",
    "empty",
    "start",
    "end",
  ];

  fireEvent.keyDown(window, { key: "¡", code: "Digit1", altKey: true });
  const added = useEditorStore.getState();
  const dialogueNode = added.project.dialogues[0].nodes.at(-1)!;
  expect(dialogueNode).toMatchObject({
    type: "dialogue",
    position: insertionPosition,
  });
  expect(added.selectedNodeId).toBe(dialogueNode.id);
  expect(added.selectedNodeIds).toEqual([dialogueNode.id]);
  expect(
    screen.getByRole("button", { name: "对话 角色或旁白" }),
  ).toHaveAttribute("aria-keyshortcuts", "Alt+1");
  fireEvent.keyDown(window, {
    key: "¡",
    code: "Digit1",
    altKey: true,
    repeat: true,
  });
  expect(useEditorStore.getState().project.dialogues[0].nodes).toHaveLength(
    initialCount + 1,
  );
  fireEvent.keyDown(window, { key: "z", metaKey: true });
  expect(useEditorStore.getState().project.dialogues[0].nodes).toHaveLength(
    initialCount,
  );

  fireEvent.click(screen.getByRole("button", { name: "项目搜索" }));
  for (let digit = 1; digit <= types.length; digit += 1) {
    fireEvent.keyDown(window, {
      key: String(digit),
      code: `Digit${digit}`,
      altKey: true,
    });
  }
  expect(
    useEditorStore
      .getState()
      .project.dialogues[0].nodes.slice(initialCount)
      .map(({ type }) => type),
  ).toEqual(types);
});

test("node shortcuts are ignored while editing, in dialogs, and outside the canvas", async () => {
  openTestProject();
  const { container } = render(
    <>
      <App />
      <div role="textbox" contentEditable />
      <select aria-label="Test select" />
    </>,
  );
  await act(async () => {});
  const initialCount =
    useEditorStore.getState().project.dialogues[0].nodes.length;
  const shortcut = { key: "1", code: "Digit1", altKey: true };

  fireEvent.keyDown(screen.getByPlaceholderText("搜索对话、路径…"), shortcut);
  fireEvent.keyDown(
    screen.getByRole("combobox", { name: "Test select" }),
    shortcut,
  );
  fireEvent.keyDown(
    container.querySelector('[contenteditable="true"]')!,
    shortcut,
  );
  fireEvent.keyDown(window, { ...shortcut, isComposing: true });
  fireEvent.keyDown(window, { ...shortcut, ctrlKey: true });
  fireEvent.keyDown(window, { ...shortcut, code: "Numpad1" });

  const modal = document.createElement("div");
  modal.setAttribute("role", "dialog");
  modal.setAttribute("aria-modal", "true");
  document.body.append(modal);
  try {
    fireEvent.keyDown(window, shortcut);
  } finally {
    modal.remove();
  }

  fireEvent.click(screen.getByRole("button", { name: "表格" }));
  fireEvent.keyDown(window, shortcut);
  fireEvent.click(screen.getByRole("button", { name: "画布" }));
  fireEvent.click(screen.getByRole("button", { name: "欢迎页" }));
  fireEvent.keyDown(window, shortcut);
  expect(useEditorStore.getState().project.dialogues[0].nodes).toHaveLength(
    initialCount,
  );
});

test("command save keeps the second dialogue and edit history selected", async () => {
  const project = createDemoProject();
  project.rootPath = "/tmp/save-selected-dialogue";
  const second = structuredClone(project.dialogues[0]);
  second.id = "dialogue-002";
  second.key = "002";
  second.name = "002-命案消息传来";
  project.dialogues.push(second);
  project.manifest.dialogues.push({
    id: second.id,
    key: second.key,
    path: "dialogues/prologue/002.json",
  });
  useEditorStore.getState().setProject(project);
  useEditorStore.getState().setSelectedDialogue(second.id);
  useEditorStore.getState().setSelectedNode(second.nodes[0].id);
  useEditorStore.getState().commit("编辑 002", (draft) => {
    draft.dialogues[1].name = "002-已编辑";
  });
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {},
  });
  const historyLength = useEditorStore.getState().past.length;
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "read_system_settings") {
      return {
        schemaVersion: 1,
        theme: "dark",
        defaultProjectDirectory: null,
        interfaceLocale: "zh-CN",
        uiFontSize: "medium",
        editorFontSize: 13,
        keymap: "system",
        autoSaveDelaySeconds: 30,
        recoverySnapshotIntervalSeconds: 60,
        restoreLastProject: false,
        lastProjectPath: null,
        lastDialogueId: null,
        projectExportDirectories: {},
      } as never;
    }
    if (command === "save_project") return "saved-disk-fingerprint" as never;
    return undefined as never;
  });

  render(<App />);
  fireEvent.keyDown(window, { key: "s", metaKey: true });

  await waitFor(() => expect(useEditorStore.getState().dirty).toBe(false));
  const saved = useEditorStore.getState();
  expect(saved.selectedDialogueId).toBe(second.id);
  expect(saved.selectedNodeId).toBe(second.nodes[0].id);
  expect(saved.past).toHaveLength(historyLength);
  expect(saved.project.savedFingerprint).toBe("saved-disk-fingerprint");
  expect(invoke).toHaveBeenCalledWith("save_project", {
    snapshot: expect.objectContaining({
      dialogues: expect.arrayContaining([
        expect.objectContaining({ id: second.id, name: "002-已编辑" }),
      ]),
    }),
  });
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("write_recovery_snapshot", {
      project: expect.objectContaining({
        savedFingerprint: "saved-disk-fingerprint",
      }),
      sourceDraft: null,
      isSaved: true,
    }),
  );
});

test("save and export protect invalid host drafts without writing files", async () => {
  openTestProject();
  const state = useEditorStore.getState();
  const node = state.project.dialogues[0].nodes[0];
  state.commit("test host event", (draft) => {
    draft.dialogues[0].nodes[0].data.hostEvents = [
      { name: "ui.test", payload: {} },
    ];
  });
  state.setSelectedNode(node.id);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<App />);
  fireEvent.change(screen.getByLabelText("消息体 1"), {
    target: { value: "{" },
  });
  fireEvent.keyDown(window, { key: "s", metaKey: true });
  fireEvent.click(screen.getByRole("button", { name: "导出 JSON" }));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(
    vi
      .mocked(invoke)
      .mock.calls.some(
        ([command]) =>
          command === "save_project" || command === "export_project",
      ),
  ).toBe(false);
  expect(screen.getByLabelText("消息体 1")).toHaveValue("{");
  fireEvent.click(screen.getByText("还原"));
  confirm.mockRestore();
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );
});

test.each([true, false])(
  "changing the dialogue root asks whether to migrate (%s)",
  async (migrate) => {
    openTestProject();
    const original = structuredClone(useEditorStore.getState().project);
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    fireEvent.change(screen.getByRole("textbox", { name: /对话文件目录/ }), {
      target: { value: "stories" },
    });
    fireEvent.click(screen.getByRole("button", { name: "应用项目设置" }));
    expect(
      screen.getByRole("dialog", { name: "修改对话目录" }),
    ).toBeInTheDocument();
    expect(useEditorStore.getState().project.manifest.paths.dialogues).toBe(
      original.manifest.paths.dialogues,
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: migrate ? "迁移并保留原文件" : "不迁移，仅修改目录",
      }),
    );
    expect(useEditorStore.getState().project.manifest.dialogues[0].path).toBe(
      migrate
        ? "stories/prologue/rainy-night.json"
        : original.manifest.dialogues[0].path,
    );
    fireEvent.click(screen.getByRole("button", { name: "项目内容" }));
    expect(
      screen.queryByRole("button", { name: "dialogues/prologue" }),
    ).not.toBeInTheDocument();
    if (migrate)
      expect(
        screen.getByRole("button", { name: "prologue" }),
      ).toBeInTheDocument();
    else
      expect(
        screen.queryByRole("button", { name: /序章 · 雨夜来客 5 个节点/ }),
      ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(document.documentElement.dataset.theme).toBe("dark"),
    );
  },
);

test("cancelling root migration leaves project untouched", async () => {
  openTestProject();
  const original = useEditorStore.getState().project;
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  fireEvent.change(screen.getByRole("textbox", { name: /对话文件目录/ }), {
    target: { value: "stories" },
  });
  fireEvent.click(screen.getByRole("button", { name: "应用项目设置" }));
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(useEditorStore.getState().project).toBe(original);
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );
});

test("directory tree hides the configured root and shows root dialogues directly", async () => {
  openTestProject();
  useEditorStore.getState().addDialogue("dialogues", { name: "根目录对话" });
  render(<App />);
  expect(
    screen.queryByRole("button", { name: "dialogues" }),
  ).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "prologue" })).toBeInTheDocument();
  const file = screen.getByRole("button", { name: "根目录对话 2 个节点" });
  expect(
    file.closest(".tree-file-group")?.querySelector(".tree-folder"),
  ).toBeNull();
  expect(
    useEditorStore.getState().project.manifest.dialogues.at(-1)?.path,
  ).toBe("dialogues/dialogue-2.json");
  await waitFor(() =>
    expect(document.documentElement.dataset.theme).toBe("dark"),
  );
});

test("canvas style is saved and restored in system settings", async () => {
  openTestProject();
  const view = render(<App />);
  await act(async () => undefined);
  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  fireEvent.click(screen.getByRole("button", { name: "系统设置" }));
  expect(screen.getByRole("combobox", { name: "画布连线样式" })).toHaveValue(
    "routed",
  );
  fireEvent.change(screen.getByRole("combobox", { name: "画布连线样式" }), {
    target: { value: "bezier" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存系统设置" }));
  await waitFor(() =>
    expect(
      JSON.parse(localStorage.getItem("siming.system-settings") ?? "{}")
        .canvasEdgeStyle,
    ).toBe("bezier"),
  );
  view.unmount();
  render(<App />);
  await act(async () => undefined);
  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  fireEvent.click(screen.getByRole("button", { name: "系统设置" }));
  expect(screen.getByRole("combobox", { name: "画布连线样式" })).toHaveValue(
    "bezier",
  );
});
