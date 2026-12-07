import {
  confirmDiscardHostDraft,
  hasInvalidHostDraft,
} from "./lib/hostDraftGuard";
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { CanvasView } from "./components/CanvasView";
import { DataView } from "./components/DataView";
import { Inspector } from "./components/Inspector";
import { RecoveryHistoryView } from "./components/RecoveryHistoryView";
import { ResourceView } from "./components/ResourceView";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import { TableView } from "./components/TableView";
import { TopBar } from "./components/TopBar";
import { UpdateControl, UpdateProvider } from "./components/UpdateControl";
import { WelcomeView } from "./components/WelcomeView";
import {
  WorkbenchPanel,
  type WorkbenchPanelMode,
} from "./components/WorkbenchPanel";
import {
  chooseProjectDirectory,
  checkMigration,
  createProject,
  exportProject,
  isTauri,
  migrateProject,
  openProject,
  readRecoverySnapshot,
  readSystemSettings,
  saveProject,
  writeRecoverySnapshot,
  writeSystemSettings,
} from "./lib/projectApi";
import { InterfaceLocaleEffect } from "./lib/interfaceLocale";
import { nodePalette } from "./lib/nodePalette";
import { beginPanelResize, clampPanelSize } from "./lib/panelResize";
import type {
  ExportFormat,
  ProjectSnapshot,
  RecoverySnapshot,
  RecoverySourceDraft,
  SystemSettings,
} from "./model/types";
import { useEditorStore } from "./store/editorStore";

const defaultSettings: SystemSettings = {
  schemaVersion: 1,
  theme: "dark",
  defaultProjectDirectory: null,
  interfaceLocale: "zh-CN",
  uiFontSize: "medium",
  editorFontSize: 13,
  canvasEdgeStyle: "routed",
  keymap: "system",
  autoSaveDelaySeconds: 30,
  recoverySnapshotIntervalSeconds: 60,
  restoreLastProject: true,
  lastProjectPath: null,
  lastDialogueId: null,
  projectExportDirectories: {},
};

const projectClientTooOldNotice = "当前Siming客户端版本过低，无法打开当前项目";

type PanelLayoutStyle = CSSProperties & {
  "--sidebar-width": string;
  "--inspector-width": string;
};

type WorkspaceLayoutStyle = CSSProperties & {
  "--workbench-height": string;
};

export default function App() {
  return (
    <UpdateProvider>
      <AppContent />
    </UpdateProvider>
  );
}

function AppContent() {
  const project = useEditorStore((state) => state.project);
  const projectLoaded = useEditorStore((state) => state.projectLoaded);
  const selectedDialogueId = useEditorStore(
    (state) => state.selectedDialogueId,
  );
  const activity = useEditorStore((state) => state.activity);
  const viewMode = useEditorStore((state) => state.viewMode);
  const dirty = useEditorStore((state) => state.dirty);
  const sourceDraftDirty = useEditorStore((state) => state.sourceDraftDirty);
  const sourceDraftDialogueId = useEditorStore(
    (state) => state.sourceDraftDialogueId,
  );
  const sourceDraft = useEditorStore((state) => state.sourceDraft);
  const notice = useEditorStore((state) => state.notice);
  const updateRequired = notice === projectClientTooOldNotice;
  const setProject = useEditorStore((state) => state.setProject);
  const setActivity = useEditorStore((state) => state.setActivity);
  const busy = useEditorStore((state) => state.busy);
  const setBusy = useEditorStore((state) => state.setBusy);
  const setNotice = useEditorStore((state) => state.setNotice);
  const markSaved = useEditorStore((state) => state.markSaved);
  const setSourceDraft = useEditorStore((state) => state.setSourceDraft);
  const undo = useEditorStore((state) => state.undo);
  const redo = useEditorStore((state) => state.redo);
  const copySelectedNode = useEditorStore((state) => state.copySelectedNode);
  const pasteCopiedNode = useEditorStore((state) => state.pasteCopiedNode);
  const [settings, setSettings] = useState(defaultSettings);
  const [newProjectRootPath, setNewProjectRootPath] = useState<string | null>(
    null,
  );
  const [sidebarWidth, setSidebarWidth] = useState(306);
  const [inspectorWidth, setInspectorWidth] = useState(314);
  const [workbenchHeight, setWorkbenchHeight] = useState(430);
  const [workbenchPanel, setWorkbenchPanel] =
    useState<WorkbenchPanelMode | null>(null);
  const [startupReady, setStartupReady] = useState(() => !isTauri());
  const appBodyRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef<HTMLElement>(null);
  const startupInitialized = useRef(false);
  const settingsRef = useRef(defaultSettings);
  const recoveryState = useRef({
    project,
    dirty,
    sourceDraftDirty,
    sourceDraftDialogueId,
    sourceDraft,
  });

  useEffect(() => {
    if (startupInitialized.current) return;
    startupInitialized.current = true;
    void (async () => {
      let loadedSettings = defaultSettings;
      try {
        loadedSettings = await readSystemSettings();
        settingsRef.current = loadedSettings;
        setSettings(loadedSettings);
      } catch {
        settingsRef.current = defaultSettings;
        setSettings(defaultSettings);
        setStartupReady(true);
        return;
      }
      if (
        !isTauri() ||
        !loadedSettings.restoreLastProject ||
        !loadedSettings.lastProjectPath
      ) {
        setStartupReady(true);
        return;
      }
      try {
        setBusy(true);
        const snapshot = await openProject(loadedSettings.lastProjectPath);
        const recovery = await readRecoverySnapshot(
          snapshot.manifest.projectId,
        );
        if (
          recovery &&
          recovery.projectRoot === snapshot.rootPath &&
          (!recovery.isSaved ||
            recovery.project.savedFingerprint !== snapshot.savedFingerprint) &&
          window.confirm(recoveryPrompt(recovery, snapshot))
        ) {
          const restored = await stageRecovery(snapshot, recovery);
          setProject(restored, true, loadedSettings.lastDialogueId);
          if (recovery.sourceDraft) {
            setSourceDraft(
              recovery.sourceDraft.dialogueId,
              recovery.sourceDraft.source,
              true,
            );
          }
          setNotice("已恢复上次未保存的编辑状态。");
        } else {
          setProject(snapshot, false, loadedSettings.lastDialogueId);
          setNotice(`已恢复上次项目：${snapshot.rootPath}`);
        }
        if (snapshot.rootPath !== loadedSettings.lastProjectPath) {
          const nextSettings = {
            ...loadedSettings,
            lastProjectPath: snapshot.rootPath,
          };
          settingsRef.current = nextSettings;
          setSettings(nextSettings);
          await writeSystemSettings(nextSettings);
        }
      } catch (error) {
        if (errorCode(error) === "PROJECT_CLIENT_TOO_OLD") {
          setNotice(projectClientTooOldNotice);
        } else {
          const nextSettings = { ...loadedSettings, lastProjectPath: null };
          settingsRef.current = nextSettings;
          setSettings(nextSettings);
          await writeSystemSettings(nextSettings).catch(() => undefined);
          setNotice(`无法打开上次项目：${errorMessage(error)}`);
        }
      } finally {
        setBusy(false);
        setStartupReady(true);
      }
    })();
  }, [setBusy, setNotice, setProject, setSourceDraft]);

  useEffect(() => {
    if (!startupReady || !projectLoaded || !project.rootPath) return;
    const currentSettings = settingsRef.current;
    if (
      currentSettings.lastProjectPath === project.rootPath &&
      currentSettings.lastDialogueId === selectedDialogueId
    )
      return;
    const nextSettings = {
      ...currentSettings,
      lastProjectPath: project.rootPath,
      lastDialogueId: selectedDialogueId || null,
    };
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    void writeSystemSettings(nextSettings).catch(() => undefined);
  }, [project.rootPath, projectLoaded, selectedDialogueId, startupReady]);

  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    document.documentElement.dataset.uiFontSize = settings.uiFontSize;
    document.documentElement.lang = settings.interfaceLocale;
    document.documentElement.style.setProperty(
      "--editor-font-size",
      `${settings.editorFontSize}px`,
    );
  }, [
    settings.editorFontSize,
    settings.interfaceLocale,
    settings.theme,
    settings.uiFontSize,
  ]);

  useEffect(() => {
    recoveryState.current = {
      project,
      dirty,
      sourceDraftDirty,
      sourceDraftDialogueId,
      sourceDraft,
    };
  }, [dirty, project, sourceDraft, sourceDraftDialogueId, sourceDraftDirty]);

  useEffect(() => {
    if (!projectLoaded || !isTauri() || !project.rootPath) return;
    const interval = window.setInterval(() => {
      const state = recoveryState.current;
      void writeRecoverySnapshot(
        state.project,
        state.sourceDraftDirty && state.sourceDraftDialogueId
          ? {
              dialogueId: state.sourceDraftDialogueId,
              source: state.sourceDraft,
            }
          : undefined,
        !state.dirty && !state.sourceDraftDirty,
      ).catch(() => undefined);
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [project.manifest.projectId, project.rootPath, projectLoaded]);

  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirty && !sourceDraftDirty && !hasInvalidHostDraft()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const keydown = (event: KeyboardEvent) => {
      const command = event.metaKey || event.ctrlKey;
      if (event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof Element && target.closest('[role="dialog"]'))
        return;
      const editingText =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable);
      if (event.altKey && !command && !event.shiftKey) {
        const item = nodePalette.find(
          ({ shortcut }) => event.code === `Digit${shortcut}`,
        );
        if (
          !item ||
          editingText ||
          event.isComposing ||
          (target instanceof Element &&
            target.closest('select, [role="textbox"]')) ||
          document.querySelector('[aria-modal="true"]')
        )
          return;
        const state = useEditorStore.getState();
        if (
          !state.projectLoaded ||
          state.viewMode !== "canvas" ||
          (state.activity !== "project" && state.activity !== "search") ||
          !state.project.dialogues.some(
            (dialogue) => dialogue.id === state.selectedDialogueId,
          )
        )
          return;
        event.preventDefault();
        if (!event.repeat) state.addNode(item.type);
        return;
      }
      if (!command) return;
      if (!editingText && event.key.toLowerCase() === "c" && projectLoaded) {
        event.preventDefault();
        copySelectedNode();
      }
      if (
        !editingText &&
        event.key.toLowerCase() === "v" &&
        !event.shiftKey &&
        projectLoaded
      ) {
        event.preventDefault();
        pasteCopiedNode();
      }
      if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (projectLoaded) void handleSave();
      }
      if (event.key.toLowerCase() === "z" && !event.shiftKey) {
        event.preventDefault();
        if (projectLoaded) undo();
      }
      if (
        (event.key.toLowerCase() === "z" && event.shiftKey) ||
        event.key.toLowerCase() === "y"
      ) {
        event.preventDefault();
        if (projectLoaded) redo();
      }
      if (!editingText && event.key.toLowerCase() === "v" && event.shiftKey) {
        event.preventDefault();
        if (projectLoaded) setWorkbenchPanel("problems");
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("keydown", keydown);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("keydown", keydown);
    };
  });

  async function handleNew() {
    if (!confirmDiscardHostDraft()) return;
    if (
      projectLoaded &&
      (dirty || sourceDraftDirty) &&
      !window.confirm("当前项目有未保存修改或源数据草稿，仍要新建项目吗？")
    )
      return;
    try {
      const rootPath = await chooseProjectDirectory();
      if (!rootPath) return;
      setNewProjectRootPath(rootPath);
      setNotice("请填写项目名称。");
    } catch (error) {
      setNotice(`选择项目目录失败：${errorMessage(error)}`);
    }
  }

  async function handleCreateNew(name: string) {
    if (!newProjectRootPath) return;
    try {
      setBusy(true);
      const snapshot = await createProject(newProjectRootPath, name, "zh-CN");
      setNewProjectRootPath(null);
      setProject(snapshot);
      await rememberLastProject(snapshot.rootPath);
      setNotice(`已创建项目：${snapshot.rootPath}`);
    } catch (error) {
      setNotice(`新建项目失败：${errorMessage(error)}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleOpen() {
    if (!confirmDiscardHostDraft()) return;
    if (
      projectLoaded &&
      (dirty || sourceDraftDirty) &&
      !window.confirm("当前项目有未保存修改或源数据草稿，仍要打开其他项目吗？")
    )
      return;
    try {
      const rootPath = await chooseProjectDirectory(
        "选择包含 .siming 文件的司命项目目录",
      );
      if (!rootPath) return;
      setBusy(true);
      const snapshot = await openProject(rootPath);
      const recovery = await readRecoverySnapshot(snapshot.manifest.projectId);
      if (
        recovery &&
        recovery.projectRoot === snapshot.rootPath &&
        (!recovery.isSaved ||
          recovery.project.savedFingerprint !== snapshot.savedFingerprint) &&
        window.confirm(recoveryPrompt(recovery, snapshot))
      ) {
        const restored = await stageRecovery(snapshot, recovery);
        setProject(restored, true);
        if (recovery.sourceDraft) {
          setSourceDraft(
            recovery.sourceDraft.dialogueId,
            recovery.sourceDraft.source,
            true,
          );
        }
        setNotice("已恢复上次未保存的编辑状态。");
      } else {
        setProject(snapshot);
        setNotice(`已打开：${snapshot.rootPath}`);
      }
      await rememberLastProject(snapshot.rootPath);
    } catch (error) {
      setNotice(
        errorCode(error) === "PROJECT_CLIENT_TOO_OLD"
          ? projectClientTooOldNotice
          : errorMessage(error),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleSave() {
    if (!confirmDiscardHostDraft()) return;
    if (!projectLoaded) {
      setNotice("请先新建或打开项目。");
      return;
    }
    if (sourceDraftDirty) {
      setNotice("请先应用或放弃源 JSON 草稿，再保存项目。");
      return;
    }
    if (!project.rootPath) {
      setNotice("当前项目缺少有效的项目目录。");
      return;
    }
    try {
      setBusy(true);
      const savedFingerprint = await saveProject(project);
      markSaved(savedFingerprint, project);
      try {
        await writeRecoverySnapshot(
          { ...project, savedFingerprint },
          undefined,
          true,
        );
      } catch (error) {
        setNotice(`项目已保存，但恢复快照创建失败：${errorMessage(error)}`);
      }
    } catch (error) {
      setNotice(
        errorCode(error) === "PROJECT_EXTERNAL_CHANGE"
          ? "保存冲突：项目文件已在外部修改。请重新打开项目或先另存当前版本。"
          : `保存失败：${errorMessage(error)}`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRestoreSnapshot(
    recovery: RecoverySnapshot,
    file: string,
  ) {
    if (!confirmDiscardHostDraft()) return;
    if (!project.rootPath || recovery.projectRoot !== project.rootPath) {
      setNotice("快照所属项目与当前项目不一致，无法恢复。");
      return;
    }
    if (
      !window.confirm(
        `恢复会将文件「${file}」载入编辑器，不会覆盖其他项目文件。当前内存状态和磁盘版本都会先保留为恢复点；恢复结果不会立即写入项目文件。继续吗？`,
      )
    )
      return;
    try {
      setBusy(true);
      const disk = await openProject(project.rootPath);
      await writeRecoverySnapshot(
        project,
        sourceDraftDirty && sourceDraftDialogueId
          ? { dialogueId: sourceDraftDialogueId, source: sourceDraft }
          : undefined,
        !dirty && !sourceDraftDirty,
      );
      await stageRecovery(disk, recovery);
      const restored = restoreProjectFile(project, recovery.project, file);
      setProject(restored, true);
      if (recovery.sourceDraft) {
        setSourceDraft(
          recovery.sourceDraft.dialogueId,
          recovery.sourceDraft.source,
          true,
        );
      }
      setActivity("project");
      setNotice("已恢复所选快照，检查内容后按 ⌘S 保存。");
    } catch (error) {
      setNotice(`恢复快照失败：${errorMessage(error)}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleExport(format: ExportFormat) {
    if (!confirmDiscardHostDraft()) return;
    if (!projectLoaded) {
      setNotice("请先新建或打开项目，再导出运行时数据。");
      return;
    }
    if (sourceDraftDirty) {
      setNotice("请先应用或放弃源 JSON 草稿，再导出运行时数据。");
      return;
    }
    if (!project.rootPath) {
      setNotice("当前项目缺少有效的项目目录，无法导出。");
      return;
    }
    if (
      dirty &&
      !window.confirm("项目有未保存修改，是否导出当前内存中的版本？")
    )
      return;
    try {
      let configuredPath =
        settings.projectExportDirectories[project.manifest.projectId]?.trim() ??
        "";
      let nextSettings = settings;
      if (!configuredPath) {
        const selected = await chooseProjectDirectory("选择导出文件位置");
        if (!selected) return;
        configuredPath = selected;
        nextSettings = {
          ...settings,
          projectExportDirectories: {
            ...settings.projectExportDirectories,
            [project.manifest.projectId]: selected,
          },
        };
        await handleSettingsChange(nextSettings, false);
      }
      setBusy(true);
      const result = await exportProject(
        project,
        format,
        isAbsolutePath(configuredPath) ? configuredPath : undefined,
      );
      const formatLabel =
        format === "xml" ? "XML" : format === "binary" ? "二进制" : "JSON";
      setNotice(
        `已导出${formatLabel}（${result.files.length} 个文件）：${result.outputDirectory}`,
      );
    } catch (error) {
      setNotice(`导出失败：${errorMessage(error)}`);
      setWorkbenchPanel("problems");
    } finally {
      setBusy(false);
    }
  }

  async function handleMigration() {
    if (!projectLoaded) {
      setNotice("请先打开需要检查的项目。");
      return;
    }
    if (!project.rootPath) {
      setNotice("当前项目缺少有效的项目目录。");
      return;
    }
    if (
      (dirty || sourceDraftDirty) &&
      !window.confirm("迁移将重新读取磁盘项目并放弃未保存修改，是否继续？")
    )
      return;
    try {
      setBusy(true);
      const report = await checkMigration(project.rootPath);
      if (!report.required) {
        setNotice("项目已是最新 Schema，无需迁移。");
        return;
      }
      const details = report.changes
        .map((change) => `${change.file}：${change.description}`)
        .join("\n");
      if (
        !window.confirm(
          `检测到 ${report.changes.length} 项迁移：\n${details}\n\n执行前会自动备份，是否继续？`,
        )
      )
        return;
      const migrated = await migrateProject(project.rootPath);
      const reopened = await openProject(project.rootPath);
      setProject(reopened);
      await rememberLastProject(reopened.rootPath);
      setNotice(`迁移完成，备份：${migrated.backupDirectory ?? "已生成"}`);
    } catch (error) {
      setNotice(`迁移失败：${errorMessage(error)}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleSettingsChange(
    next: SystemSettings,
    showNotice = true,
  ): Promise<boolean> {
    settingsRef.current = next;
    setSettings(next);
    try {
      await writeSystemSettings(next);
      if (showNotice) setNotice("系统设置已保存在本机。");
      return true;
    } catch (error) {
      setNotice(`系统设置保存失败：${errorMessage(error)}`);
      return false;
    }
  }

  async function rememberLastProject(rootPath: string) {
    const currentSettings = settingsRef.current;
    const lastDialogueId = useEditorStore.getState().selectedDialogueId || null;
    if (
      !rootPath ||
      (currentSettings.lastProjectPath === rootPath &&
        currentSettings.lastDialogueId === lastDialogueId)
    )
      return;
    const nextSettings = {
      ...currentSettings,
      lastProjectPath: rootPath,
      lastDialogueId,
    };
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    await writeSystemSettings(nextSettings);
  }

  const editorActivity = activity === "project" || activity === "search";
  const recoveryActivity = activity === "recovery";
  const resourceActivity = [
    "characters",
    "variables",
    "events",
    "tags",
  ].includes(activity);

  if (!startupReady && !projectLoaded) {
    return (
      <main className="startup-shell">
        <div
          className="startup-indicator"
          role="status"
          aria-label="正在启动司命"
        >
          <span>命</span>
          <strong>正在恢复上次项目…</strong>
        </div>
      </main>
    );
  }

  if (!projectLoaded) {
    return (
      <main className="welcome-shell">
        <InterfaceLocaleEffect locale={settings.interfaceLocale} />
        <WelcomeView
          notice={notice}
          noticeAction={updateRequired && <UpdateControl shortcut />}
          busy={busy}
          onNew={handleNew}
          onOpen={handleOpen}
          newProjectRootPath={newProjectRootPath}
          onCreateNew={handleCreateNew}
          onCancelNew={() => {
            setNewProjectRootPath(null);
            setNotice("欢迎使用司命。");
          }}
        />
      </main>
    );
  }

  return (
    <main
      className={`app-shell ${
        activity === "welcome" ? "app-shell--welcome" : ""
      }`}
    >
      <InterfaceLocaleEffect locale={settings.interfaceLocale} />
      {activity !== "welcome" && (
        <TopBar
          onNew={handleNew}
          onOpen={handleOpen}
          onSave={handleSave}
          onExport={handleExport}
          onMigration={handleMigration}
          onPanelOpen={setWorkbenchPanel}
        />
      )}
      <div
        ref={appBodyRef}
        className={`app-body ${
          activity === "welcome" ? "app-body--welcome" : ""
        }`}
        style={
          {
            "--sidebar-width": `${sidebarWidth}px`,
            "--inspector-width": editorActivity ? `${inspectorWidth}px` : "0px",
          } as PanelLayoutStyle
        }
      >
        <Sidebar
          width={sidebarWidth}
          onResizeStart={(event) => {
            const bodyWidth =
              appBodyRef.current?.clientWidth ?? window.innerWidth;
            beginPanelResize(event, {
              axis: "x",
              initialSize: sidebarWidth,
              direction: 1,
              min: 220,
              max: bodyWidth - inspectorWidth - 420,
              onResize: setSidebarWidth,
            });
          }}
          onResizeBy={(delta) =>
            setSidebarWidth((width) => clampPanelSize(width + delta, 220, 480))
          }
        />
        <section
          ref={workspaceRef}
          className={`workspace ${editorActivity ? "workspace--editor" : ""} ${resourceActivity || recoveryActivity ? "workspace--resources" : ""}`}
          style={
            {
              "--workbench-height": workbenchPanel
                ? `${workbenchHeight}px`
                : "0px",
            } as WorkspaceLayoutStyle
          }
        >
          {editorActivity &&
            (viewMode === "canvas" ? (
              <CanvasView edgeStyle={settings.canvasEdgeStyle} />
            ) : viewMode === "table" ? (
              <TableView />
            ) : (
              <DataView />
            ))}
          {resourceActivity && <ResourceView activity={activity} />}
          {recoveryActivity && (
            <RecoveryHistoryView
              project={project}
              onRestore={(snapshot, file) =>
                void handleRestoreSnapshot(snapshot, file)
              }
            />
          )}
          {activity === "settings" && (
            <SettingsView
              settings={settings}
              onSettingsChange={handleSettingsChange}
            />
          )}
          {activity === "welcome" && (
            <WelcomeView
              projectName={project.manifest.name}
              notice={notice}
              noticeAction={updateRequired && <UpdateControl shortcut />}
              busy={busy}
              onNew={handleNew}
              onOpen={handleOpen}
              newProjectRootPath={newProjectRootPath}
              onCreateNew={handleCreateNew}
              onCancelNew={() => {
                setNewProjectRootPath(null);
                setNotice("欢迎使用司命。");
              }}
              onReturn={() => setActivity("project")}
            />
          )}
          {activity !== "welcome" && workbenchPanel && (
            <WorkbenchPanel
              mode={workbenchPanel}
              height={workbenchHeight}
              onModeChange={setWorkbenchPanel}
              onClose={() => setWorkbenchPanel(null)}
              onResizeStart={(event) => {
                const workspaceHeight =
                  workspaceRef.current?.clientHeight ?? window.innerHeight;
                beginPanelResize(event, {
                  axis: "y",
                  initialSize: workbenchHeight,
                  direction: -1,
                  min: 120,
                  max: workspaceHeight - 120,
                  onResize: setWorkbenchHeight,
                });
              }}
              onResizeBy={(delta) => {
                const workspaceHeight =
                  workspaceRef.current?.clientHeight ?? window.innerHeight;
                setWorkbenchHeight((height) =>
                  clampPanelSize(height + delta, 120, workspaceHeight - 120),
                );
              }}
            />
          )}
        </section>
        {editorActivity && (
          <Inspector
            width={inspectorWidth}
            onResizeStart={(event: ReactPointerEvent<HTMLElement>) => {
              const bodyWidth =
                appBodyRef.current?.clientWidth ?? window.innerWidth;
              beginPanelResize(event, {
                axis: "x",
                initialSize: inspectorWidth,
                direction: -1,
                min: 260,
                max: bodyWidth - sidebarWidth - 420,
                onResize: setInspectorWidth,
              });
            }}
            onResizeBy={(delta) =>
              setInspectorWidth((width) =>
                clampPanelSize(width + delta, 260, 520),
              )
            }
          />
        )}
      </div>
      <footer className="statusbar">
        <div className="statusbar-notice">
          <span>{notice}</span>
          {activity !== "welcome" && updateRequired && (
            <UpdateControl shortcut />
          )}
        </div>
        <span>
          {project.rootPath || "IN-MEMORY"} · Schema v
          {project.manifest.schemaVersion}
        </span>
      </footer>
    </main>
  );
}

function errorMessage(error: unknown) {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    return String(error.message);
  }
  return "发生未知错误";
}

function recoveryPrompt(recovery: RecoverySnapshot, disk: ProjectSnapshot) {
  const mismatch = recovery.project.savedFingerprint !== disk.savedFingerprint;
  const timestamp = new Date(recovery.createdAtUnixMs).toLocaleString();
  const draft = recovery.sourceDraft ? "（包含源 JSON 草稿）" : "";
  const warning = mismatch
    ? "\n该快照基于不同的磁盘版本。恢复会先保留当前磁盘版本，再将快照载入编辑器；确认保存后才会覆盖项目文件。"
    : "";
  return `检测到 ${timestamp} 的恢复快照${draft}。是否恢复？${warning}`;
}

async function stageRecovery(
  disk: ProjectSnapshot,
  recovery: RecoverySnapshot,
) {
  await writeRecoverySnapshot(disk, undefined, true);
  const restored = {
    ...recovery.project,
    savedFingerprint: disk.savedFingerprint,
  };
  const sourceDraft: RecoverySourceDraft | undefined = recovery.sourceDraft;
  await writeRecoverySnapshot(restored, sourceDraft);
  return restored;
}

function restoreProjectFile(
  current: ProjectSnapshot,
  historical: ProjectSnapshot,
  file: string,
): ProjectSnapshot {
  if (file === ".siming/project.json") {
    return { ...current, manifest: structuredClone(historical.manifest) };
  }
  const dialogueIndex = historical.manifest.dialogues.findIndex(
    (entry) => entry.path === file,
  );
  if (dialogueIndex >= 0) {
    const historicalDialogue = historical.dialogues.find(
      (dialogue) =>
        dialogue.id === historical.manifest.dialogues[dialogueIndex].id,
    );
    if (!historicalDialogue) return current;
    const currentIndex = current.dialogues.findIndex(
      (dialogue) => dialogue.id === historicalDialogue.id,
    );
    const dialogues = [...current.dialogues];
    if (currentIndex >= 0)
      dialogues[currentIndex] = structuredClone(historicalDialogue);
    else dialogues.push(structuredClone(historicalDialogue));
    return { ...current, dialogues };
  }
  const resourceKey = file.match(
    /^definitions\/(characters|variables|events|tags)\.json$/,
  )?.[1];
  if (!resourceKey) return current;
  return {
    ...current,
    resources: {
      ...current.resources,
      [resourceKey]: structuredClone(
        historical.resources[resourceKey as keyof ProjectSnapshot["resources"]],
      ),
    },
  };
}

function errorCode(error: unknown) {
  if (error && typeof error === "object" && "code" in error) {
    return String(error.code);
  }
  return "";
}

function isAbsolutePath(value: string) {
  const normalized = value.trim().replaceAll("\\", "/");
  return (
    normalized.startsWith("/") ||
    normalized.startsWith("//") ||
    /^[A-Za-z]:\//.test(normalized)
  );
}
