import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { invoke } from "@tauri-apps/api/core";
import { hasInvalidHostDraft } from "../lib/hostDraftGuard";
import { useEditorStore } from "../store/editorStore";
import { UpdateControl, UpdateProvider } from "./UpdateControl";

vi.mock("@tauri-apps/api/app", () => ({
  getVersion: vi.fn(async () => "0.1.2"),
}));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../lib/hostDraftGuard", () => ({
  hasInvalidHostDraft: vi.fn(() => false),
}));

let update: Update;
beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, "__TAURI_INTERNALS__", {
    configurable: true,
    value: {},
  });
  useEditorStore.setState({ dirty: false, sourceDraftDirty: false });
  vi.mocked(hasInvalidHostDraft).mockReturnValue(false);
  update = {
    version: "0.2.0",
    body: "修复与改进",
    close: vi.fn(async () => {}),
    download: vi.fn(async () => {}),
    install: vi.fn(async () => {}),
  } as unknown as Update;
  vi.mocked(check).mockResolvedValue(update);
});

function renderUpdateControl() {
  return render(<UpdateControl />, { wrapper: UpdateProvider });
}

async function findUpdate() {
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
  fireEvent.click(await screen.findByRole("button", { name: "查看更新" }));
}

async function downloadUpdate() {
  renderUpdateControl();
  await findUpdate();
  fireEvent.click(screen.getByRole("button", { name: "下载更新" }));
  await screen.findByRole("button", { name: "安装并重启" });
}

test("shows current version and no-update result", async () => {
  vi.mocked(check).mockResolvedValue(null);
  renderUpdateControl();
  expect(await screen.findByText("v0.1.2")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
  expect(await screen.findByText("当前已是最新版本。")).toBeInTheDocument();
});

test("keeps checking errors visible and permits retry", async () => {
  vi.mocked(check).mockRejectedValueOnce(new Error("network offline"));
  renderUpdateControl();
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
  expect(
    await screen.findByText(/检查失败.*network offline/),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
  expect(
    await screen.findByRole("button", { name: "查看更新" }),
  ).toBeInTheDocument();
});

test.each(["dirty", "sourceDraftDirty", "hostDraft"])(
  "blocks installation with unsaved %s",
  async (field) => {
    await downloadUpdate();
    if (field === "hostDraft")
      vi.mocked(hasInvalidHostDraft).mockReturnValue(true);
    else useEditorStore.setState({ [field]: true });
    fireEvent.click(screen.getByRole("button", { name: "安装并重启" }));
    expect(await screen.findByText(/存在未保存的项目/)).toBeInTheDocument();
    expect(update.install).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  },
);

test("downloads before installing and only relaunches after successful installation", async () => {
  let finishInstall!: () => void;
  vi.mocked(update.install).mockReturnValueOnce(
    new Promise((resolve) => {
      finishInstall = resolve;
    }),
  );
  await downloadUpdate();
  expect(update.install).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "安装并重启" }));
  expect(update.install).toHaveBeenCalledOnce();
  expect(invoke).not.toHaveBeenCalled();
  await act(async () => finishInstall());
  expect(invoke).toHaveBeenCalledExactlyOnceWith("restart_after_update");
});

test("reopens a downloaded update without discarding it or checking again", async () => {
  await downloadUpdate();
  fireEvent.click(screen.getByRole("button", { name: "关闭" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "检查更新" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "查看更新" }));

  expect(screen.queryByRole("button", { name: "下载更新" })).toBeNull();
  expect(check).toHaveBeenCalledOnce();
  expect(update.download).toHaveBeenCalledOnce();
  expect(update.close).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "安装并重启" }));
  await waitFor(() => expect(update.install).toHaveBeenCalledOnce());
});

test("keeps downloading after dismissal and retains the update when the view remounts", async () => {
  let finishDownload!: () => void;
  vi.mocked(update.download).mockReturnValueOnce(
    new Promise((resolve) => {
      finishDownload = resolve;
    }),
  );
  const view = renderUpdateControl();
  await findUpdate();
  fireEvent.click(screen.getByRole("button", { name: "下载更新" }));
  fireEvent.click(screen.getByRole("button", { name: "关闭" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByText("正在下载更新…")).toBeInTheDocument();

  view.rerender(<></>);
  await act(async () => finishDownload());
  view.rerender(<UpdateControl />);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "查看更新" }));
  expect(screen.getByRole("button", { name: "安装并重启" })).toBeEnabled();
  expect(update.download).toHaveBeenCalledOnce();
  expect(update.close).not.toHaveBeenCalled();

  view.unmount();
  expect(update.close).toHaveBeenCalledOnce();
});

test("signature failure never enables installation and allows retry", async () => {
  vi.mocked(update.download).mockRejectedValueOnce(
    new Error("invalid signature"),
  );
  renderUpdateControl();
  await findUpdate();
  fireEvent.click(screen.getByRole("button", { name: "下载更新" }));
  expect(
    await screen.findByText(/下载或签名校验失败.*invalid signature/),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "安装并重启" }),
  ).not.toBeInTheDocument();
  expect(update.install).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "下载更新" }));
  expect(
    await screen.findByRole("button", { name: "安装并重启" }),
  ).toBeInTheDocument();
});

test("install failure does not restart and can be retried", async () => {
  vi.mocked(update.install).mockRejectedValueOnce(
    new Error("permission denied"),
  );
  await downloadUpdate();
  fireEvent.click(screen.getByRole("button", { name: "安装并重启" }));
  expect(
    await screen.findByText(/安装或重启失败.*permission denied/),
  ).toBeInTheDocument();
  expect(invoke).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "安装并重启" }),
  ).toBeInTheDocument();
});

test("closes an update resource if checking completes after the provider unmounts", async () => {
  let resolve!: (value: Update) => void;
  vi.mocked(check).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const view = renderUpdateControl();
  fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
  await act(async () => {});
  view.unmount();
  await act(async () => {
    resolve(update);
  });
  expect(update.close).toHaveBeenCalledOnce();
});
