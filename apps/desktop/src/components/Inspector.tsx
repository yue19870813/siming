import { RichTextEditor } from "./RichTextEditor";
import { SpeakerSelect } from "./SpeakerSelect";
import { confirmDiscardHostDraft } from "../lib/hostDraftGuard";
import { HostEventsEditor } from "./HostEventsEditor";
import { Copy, LocateFixed, Plus, Trash2 } from "lucide-react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { createConditionLeaf } from "../model/conditions";
import { createId } from "../model/demo";
import type {
  ComparisonOperator,
  ConditionExpression,
  DialogueDocument,
  DialogueNode,
  ProjectSnapshot,
  VariableDefinition,
} from "../model/types";
import { useEditorStore } from "../store/editorStore";

export function Inspector({
  width,
  onResizeStart,
  onResizeBy,
}: {
  width: number;
  onResizeStart: (event: ReactPointerEvent<HTMLElement>) => void;
  onResizeBy: (delta: number) => void;
}) {
  const project = useEditorStore((state) => state.project);
  const dialogueId = useEditorStore((state) => state.selectedDialogueId);
  const nodeId = useEditorStore((state) => state.selectedNodeId);
  const locale = useEditorStore((state) => state.previewLocale);
  const commit = useEditorStore((state) => state.commit);
  const setSelectedNode = useEditorStore((state) => state.setSelectedNode);
  const setViewMode = useEditorStore((state) => state.setViewMode);
  const requestCanvasNodeFocus = useEditorStore(
    (state) => state.requestCanvasNodeFocus,
  );
  const setActivity = useEditorStore((state) => state.setActivity);
  const dialogue = project.dialogues.find((item) => item.id === dialogueId);
  const node = dialogue?.nodes.find((item) => item.id === nodeId);

  if (!dialogue) return <aside className="inspector" />;

  const updateDialogue = (
    recipe: (draft: DialogueDocument, project: ProjectSnapshot) => void,
    label = "修改对话属性",
  ) =>
    commit(label, (draft) => {
      const target = draft.dialogues.find((item) => item.id === dialogueId);
      if (target) recipe(target, draft);
    });
  const updateNode = (
    recipe: (draft: DialogueNode, dialogue: DialogueDocument) => void,
    label = "修改节点属性",
  ) =>
    updateDialogue((dialogueDraft) => {
      const target = dialogueDraft.nodes.find((item) => item.id === nodeId);
      if (target) recipe(target, dialogueDraft);
    }, label);

  return (
    <aside className="inspector">
      <div
        className="panel-resize-handle panel-resize-handle--right"
        role="separator"
        aria-label="调整右侧面板宽度"
        aria-orientation="vertical"
        aria-valuemin={260}
        aria-valuemax={520}
        aria-valuenow={Math.round(width)}
        tabIndex={0}
        onPointerDown={onResizeStart}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") onResizeBy(12);
          if (event.key === "ArrowRight") onResizeBy(-12);
        }}
      />
      <header className="inspector-heading">
        <div>
          <small>{node ? "节点属性" : "对话文件属性"}</small>
          <strong>
            {node ? node.alias?.trim() || node.key : dialogue.name}
          </strong>
        </div>
        <button
          title="复制 UUID"
          onClick={() => navigator.clipboard.writeText(node?.id ?? dialogue.id)}
        >
          <Copy size={14} />
        </button>
      </header>
      <div className="inspector-content">
        {node ? (
          <NodeInspector
            key={node.id}
            node={node}
            project={project}
            locale={locale}
            update={updateNode}
            onLocate={() => {
              setViewMode("canvas");
              setSelectedNode(node.id);
              requestCanvasNodeFocus(dialogue.id, node.id);
            }}
            onManageTags={() => setActivity("tags")}
            onDelete={() => {
              if (!confirmDiscardHostDraft()) return;
              if (node.id === dialogue.entryNodeId) {
                useEditorStore
                  .getState()
                  .setNotice("入口节点不能直接删除，请先修改对话入口。");
                return;
              }
              updateDialogue((draft) => {
                draft.nodes = draft.nodes.filter((item) => item.id !== node.id);
                draft.edges = draft.edges.filter(
                  (edge) =>
                    edge.sourceNodeId !== node.id &&
                    edge.targetNodeId !== node.id,
                );
              }, "删除节点");
              setSelectedNode(null);
            }}
          />
        ) : (
          <DialogueInspector
            dialogue={dialogue}
            project={project}
            update={updateDialogue}
          />
        )}
      </div>
    </aside>
  );
}

function DialogueInspector({
  dialogue,
  project,
  update,
}: {
  dialogue: DialogueDocument;
  project: ProjectSnapshot;
  update: (
    recipe: (draft: DialogueDocument, project: ProjectSnapshot) => void,
    label?: string,
  ) => void;
}) {
  const entry = project.manifest.dialogues.find(
    (item) => item.id === dialogue.id,
  )!;
  return (
    <>
      <Section title="基础信息">
        <Field label="名称">
          <input
            value={dialogue.name}
            onChange={(event) =>
              update((draft) => {
                draft.name = event.target.value;
              })
            }
          />
        </Field>
        <Field label="Key">
          <input
            value={dialogue.key}
            onChange={(event) =>
              update((draft, projectDraft) => {
                draft.key = event.target.value;
                const index = projectDraft.manifest.dialogues.find(
                  (item) => item.id === draft.id,
                );
                if (index) index.key = event.target.value;
              })
            }
          />
        </Field>
        <Field label="描述">
          <textarea
            rows={4}
            value={dialogue.description}
            onChange={(event) =>
              update((draft) => {
                draft.description = event.target.value;
              })
            }
          />
        </Field>
        <Field label="标签">
          <div className="tag-picker">
            {project.resources.tags.map((tag) => (
              <button
                key={tag.id}
                className={dialogue.tags.includes(tag.key) ? "is-active" : ""}
                onClick={() =>
                  update((draft) => {
                    draft.tags = draft.tags.includes(tag.key)
                      ? draft.tags.filter((item) => item !== tag.key)
                      : [...draft.tags, tag.key];
                  })
                }
              >
                <i style={{ background: tag.color }} />
                {tag.name}
              </button>
            ))}
          </div>
        </Field>
      </Section>
      <Section title="文件">
        <Field label="相对路径">
          <input
            value={entry.path}
            onChange={(event) =>
              update((_draft, projectDraft) => {
                const index = projectDraft.manifest.dialogues.find(
                  (item) => item.id === dialogue.id,
                );
                if (index)
                  index.path = event.target.value.replaceAll("\\", "/");
              }, "移动对话文件")
            }
          />
        </Field>
        <Field label="入口节点">
          <select
            value={dialogue.entryNodeId}
            onChange={(event) =>
              update((draft) => {
                draft.entryNodeId = event.target.value;
              })
            }
          >
            {dialogue.nodes.map((node) => (
              <option key={node.id} value={node.id}>
                {node.key}
              </option>
            ))}
          </select>
        </Field>
        <div className="stats-row">
          <span>{dialogue.nodes.length} 节点</span>
          <span>{dialogue.edges.length} 连线</span>
          <span>{dialogue.id.slice(0, 8)}</span>
        </div>
      </Section>
    </>
  );
}

function NodeInspector({
  node,
  project,
  locale,
  update,
  onLocate,
  onManageTags,
  onDelete,
}: {
  node: DialogueNode;
  project: ProjectSnapshot;
  locale: string;
  update: (
    recipe: (draft: DialogueNode, dialogue: DialogueDocument) => void,
    label?: string,
  ) => void;
  onLocate: () => void;
  onManageTags: () => void;
  onDelete: () => void;
}) {
  return (
    <>
      <Section title="基础信息">
        <Field label="节点类型">
          <input value={node.type} disabled />
        </Field>
        <Field label="Key">
          <input
            value={node.key}
            onChange={(event) =>
              update((draft) => {
                draft.key = event.target.value;
              })
            }
          />
        </Field>
        {(node.type === "dialogue" || node.type === "condition") && (
          <Field label="别名">
            <input
              value={node.alias ?? ""}
              onChange={(event) =>
                update((draft) => {
                  draft.alias = event.target.value || undefined;
                }, "修改节点别名")
              }
            />
          </Field>
        )}
        {node.type === "empty" && (
          <Field label="注释">
            <textarea
              rows={3}
              value={node.comment ?? ""}
              onChange={(event) =>
                update((draft) => {
                  draft.comment = event.target.value || undefined;
                }, "修改节点注释")
              }
            />
          </Field>
        )}
        <div className="inspector-field">
          <span>标签</span>
          <div className="tag-picker">
            {project.resources.tags
              .filter((tag) => tag.scopes.includes("node"))
              .map((tag) => {
                const active = node.data.tags?.includes(tag.key) ?? false;
                return (
                  <button
                    key={tag.id}
                    type="button"
                    className={active ? "is-active" : ""}
                    aria-pressed={active}
                    onClick={() =>
                      update((draft) => {
                        const tags = draft.data.tags ?? [];
                        draft.data.tags = active
                          ? tags.filter((key) => key !== tag.key)
                          : [...tags, tag.key];
                        if (draft.data.tags.length === 0)
                          delete draft.data.tags;
                      }, "修改节点标签")
                    }
                  >
                    <i style={{ background: tag.color }} />
                    {tag.name}
                  </button>
                );
              })}
            {project.resources.tags.every(
              (tag) => !tag.scopes.includes("node"),
            ) && (
              <button
                className="node-tags-empty"
                type="button"
                onClick={onManageTags}
              >
                暂无可用于节点的标签 · 管理标签范围
              </button>
            )}
          </div>
        </div>
        {node.type === "dialogue" && (
          <>
            <SpeakerSelect
              characters={project.resources.characters}
              locale={locale}
              value={node.data.speakerId ?? ""}
              onChange={(key) =>
                update((draft) => {
                  draft.data.speakerId = key || undefined;
                })
              }
            />
            <RichTextEditor
              key={locale}
              label={`正文 · ${locale}`}
              value={node.data.text?.[locale] ?? ""}
              onChange={(value, typing) =>
                update(
                  (draft) => {
                    draft.data.text ??= {};
                    draft.data.text[locale] = value;
                  },
                  `${typing ? "输入正文" : "设置正文格式"}:${node.id}:${locale}`,
                )
              }
            />
          </>
        )}
        {node.type === "condition" && (
          <ConditionNodeEditor
            node={node}
            variables={project.resources.variables}
            update={update}
          />
        )}
        {node.type === "event" && (
          <>
            <Field label="业务事件">
              <select
                value={node.data.event ?? ""}
                onChange={(event) =>
                  update((draft) => {
                    draft.data.event = event.target.value;
                  })
                }
              >
                <option value="">选择事件</option>
                <option value="variable.set">设置变量（variable.set）</option>
                <option value="variable.add">增加变量（variable.add）</option>
                {project.resources.events.map((event) => (
                  <option key={event.id} value={event.key}>
                    {event.name[locale] ??
                      Object.values(event.name)[0] ??
                      event.key}
                  </option>
                ))}
              </select>
            </Field>
            {node.data.event === "variable.set" ||
            node.data.event === "variable.add" ? (
              <>
                <Field label="变量">
                  <select
                    value={String(node.data.params?.key ?? "")}
                    onChange={(event) =>
                      update((draft) => {
                        const variable = project.resources.variables.find(
                          (item) => item.key === event.target.value,
                        );
                        draft.data.params = {
                          key: event.target.value,
                          value:
                            draft.data.event === "variable.add"
                              ? 1
                              : (variable?.defaultValue ?? true),
                        };
                      })
                    }
                  >
                    <option value="">选择变量</option>
                    {project.resources.variables
                      .filter(
                        (variable) =>
                          node.data.event !== "variable.add" ||
                          variable.type === "number",
                      )
                      .map((variable) => (
                        <option key={variable.id} value={variable.key}>
                          {variable.key}
                        </option>
                      ))}
                  </select>
                </Field>
                <Field label="值">
                  <ConditionValueEditor
                    variable={project.resources.variables.find(
                      (item) => item.key === node.data.params?.key,
                    )}
                    value={
                      (node.data.params?.value ?? true) as
                        boolean | number | string
                    }
                    onChange={(value) =>
                      update((draft) => {
                        draft.data.params = { ...draft.data.params, value };
                      })
                    }
                  />
                </Field>
              </>
            ) : (
              <Field label="JSON 参数">
                <textarea
                  rows={4}
                  value={JSON.stringify(node.data.params ?? {}, null, 2)}
                  onChange={(event) => {
                    try {
                      const params = JSON.parse(event.target.value);
                      update((draft) => {
                        draft.data.params = params;
                      });
                    } catch {
                      // Keep the last valid object. The source editor exposes diagnostics.
                    }
                  }}
                />
              </Field>
            )}
          </>
        )}
        {node.type === "choice" && (
          <ChoiceEditor
            node={node}
            locale={locale}
            variables={project.resources.variables}
            update={update}
          />
        )}
      </Section>
      <HostEventsEditor events={node.data.hostEvents ?? []} update={update} />
      <Section title="高级">
        <Field label="UUID">
          <input value={node.id} disabled />
        </Field>
        <div className="inspector-node-actions">
          <button className="button button--danger" onClick={onDelete}>
            <Trash2 size={14} /> 删除节点
          </button>
          <button
            className="button button--ghost"
            title="定位到画布节点"
            aria-label="定位到画布节点"
            onClick={onLocate}
          >
            <LocateFixed size={14} /> 定位节点
          </button>
        </div>
      </Section>
    </>
  );
}

function nextCaseValue(
  variable: VariableDefinition | undefined,
  values: (string | number | boolean)[],
) {
  if (variable?.type === "boolean")
    return values.includes(false) ? true : false;
  let sequence = 0;
  while (
    values.includes(
      variable?.type === "number" ? sequence : `case-${sequence + 1}`,
    )
  )
    sequence++;
  return variable?.type === "number" ? sequence : `case-${sequence + 1}`;
}

function ConditionNodeEditor({
  node,
  variables,
  update,
}: {
  node: DialogueNode;
  variables: VariableDefinition[];
  update: (
    recipe: (draft: DialogueNode, dialogue: DialogueDocument) => void,
    label?: string,
  ) => void;
}) {
  const switchCondition = node.data.switch;
  const variable = variables.find(
    (item) => item.key === switchCondition?.variable,
  );
  const duplicateValues = switchCondition?.cases.some((item, index, cases) =>
    cases.slice(0, index).some((previous) => previous.value === item.value),
  );
  return (
    <>
      <Field label="分支模式">
        <select
          value={switchCondition ? "switch" : "boolean"}
          onChange={(event) => {
            const mode = event.target.value;
            const dialogue = useEditorStore
              .getState()
              .project.dialogues.find((item) =>
                item.nodes.some((entry) => entry.id === node.id),
              );
            if (
              dialogue?.edges.some((edge) => edge.sourceNodeId === node.id) &&
              !window.confirm(
                "切换分支模式会移除当前节点的出口连线，是否继续？",
              )
            )
              return;
            update((draft, dialogueDraft) => {
              dialogueDraft.edges = dialogueDraft.edges.filter(
                (edge) => edge.sourceNodeId !== draft.id,
              );
              if (mode === "switch") {
                delete draft.data.condition;
                draft.data.switch = {
                  variable: variables[0]?.key ?? "",
                  cases: [
                    { id: createId(), value: nextCaseValue(variables[0], []) },
                  ],
                };
              } else {
                delete draft.data.switch;
                draft.data.condition = createConditionLeaf(variables[0]);
              }
            }, "切换条件分支模式");
          }}
        >
          <option value="boolean">布尔判断（TRUE / FALSE）</option>
          <option value="switch">枚举分支（Switch / Case）</option>
        </select>
      </Field>
      {!switchCondition ? (
        <ConditionEditor
          expression={node.data.condition ?? createConditionLeaf(variables[0])}
          variables={variables}
          onChange={(expression) =>
            update((draft) => {
              draft.data.condition = expression;
            }, "修改条件表达式")
          }
        />
      ) : (
        <>
          <Field label="判断变量">
            <select
              value={switchCondition.variable}
              onChange={(event) =>
                update((draft) => {
                  const next = variables.find(
                    (item) => item.key === event.target.value,
                  );
                  const values: (string | number | boolean)[] = [];
                  draft.data.switch!.variable = event.target.value;
                  draft.data.switch!.cases = draft.data.switch!.cases.map(
                    (item) => {
                      const value =
                        typeof item.value === next?.type
                          ? item.value
                          : nextCaseValue(next, values);
                      values.push(value);
                      return { ...item, value };
                    },
                  );
                }, "修改枚举判断变量")
              }
            >
              <option value="">选择变量</option>
              {variables.map((item) => (
                <option key={item.id} value={item.key}>
                  {item.key}
                </option>
              ))}
            </select>
          </Field>
          <div className="switch-case-editor">
            {switchCondition.cases.map((item, index) => (
              <div className="switch-case-editor-row" key={item.id}>
                <div className="switch-case-editor-fields">
                  <Field label={`Case ${index + 1}`}>
                    <ConditionValueEditor
                      variable={variable}
                      value={item.value}
                      onChange={(value) =>
                        update((draft) => {
                          draft.data.switch!.cases[index].value = value;
                        }, "修改枚举分支值")
                      }
                    />
                  </Field>
                  <Field label={`Case ${index + 1} 注释`}>
                    <textarea
                      rows={2}
                      placeholder="说明此 Case 的含义（仅编辑器使用）"
                      value={item.comment ?? ""}
                      onChange={(event) =>
                        update((draft) => {
                          draft.data.switch!.cases[index].comment =
                            event.target.value || undefined;
                        }, "修改枚举分支注释")
                      }
                    />
                  </Field>
                </div>
                <button
                  title={`删除 Case ${index + 1}`}
                  disabled={switchCondition.cases.length <= 1}
                  onClick={() =>
                    update((draft, dialogue) => {
                      draft.data.switch!.cases =
                        draft.data.switch!.cases.filter(
                          (entry) => entry.id !== item.id,
                        );
                      dialogue.edges = dialogue.edges.filter(
                        (edge) =>
                          edge.sourceNodeId !== draft.id ||
                          edge.sourcePort !== item.id,
                      );
                    }, "删除枚举分支")
                  }
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            {duplicateValues && (
              <p className="form-error" role="alert">
                Case 值不能重复。
              </p>
            )}
            <button
              className="button button--ghost"
              disabled={
                !variable ||
                (variable.type === "boolean" &&
                  switchCondition.cases.length >= 2)
              }
              onClick={() =>
                update((draft) => {
                  const cases = draft.data.switch!.cases;
                  cases.push({
                    id: createId(),
                    value: nextCaseValue(
                      variable,
                      cases.map((item) => item.value),
                    ),
                  });
                }, "添加枚举分支")
              }
            >
              <Plus size={13} /> 添加 Case
            </button>
            <p className="switch-case-hint">未匹配任何 Case 时，走默认出口。</p>
          </div>
        </>
      )}
    </>
  );
}

function ConditionEditor({
  expression,
  variables,
  onChange,
  onDelete,
  depth = 0,
}: {
  expression: ConditionExpression;
  variables: VariableDefinition[];
  onChange: (expression: ConditionExpression) => void;
  onDelete?: () => void;
  depth?: number;
}) {
  const kind =
    "variable" in expression
      ? "compare"
      : "all" in expression
        ? "all"
        : "any" in expression
          ? "any"
          : "not";
  const convert = (next: string) => {
    if (next === "compare") {
      onChange(createConditionLeaf(variables[0]));
    } else if (next === "not") {
      onChange({ not: createConditionLeaf(variables[0]) });
    } else if (next === "all") {
      onChange({ all: [createConditionLeaf(variables[0])] });
    } else {
      onChange({ any: [createConditionLeaf(variables[0])] });
    }
  };

  if ("variable" in expression) {
    const variable = variables.find((item) => item.key === expression.variable);
    const operators: ComparisonOperator[] =
      variable?.type === "number"
        ? ["==", "!=", ">", ">=", "<", "<="]
        : ["==", "!="];
    return (
      <div className="condition-expression" data-depth={depth}>
        <div className="condition-expression-head">
          <select
            value={kind}
            onChange={(event) => convert(event.target.value)}
          >
            <option value="compare">比较</option>
            <option value="all">全部满足</option>
            <option value="any">任一满足</option>
            <option value="not">取反</option>
          </select>
          {onDelete && (
            <button onClick={onDelete} title="删除条件">
              <Trash2 size={12} />
            </button>
          )}
        </div>
        <div className="condition-grid">
          <select
            value={expression.variable}
            onChange={(event) => {
              const nextVariable = variables.find(
                (item) => item.key === event.target.value,
              );
              onChange(createConditionLeaf(nextVariable));
            }}
          >
            <option value="">选择变量</option>
            {variables.map((item) => (
              <option key={item.id} value={item.key}>
                {item.key}
              </option>
            ))}
          </select>
          <select
            value={expression.operator}
            onChange={(event) =>
              onChange({
                ...expression,
                operator: event.target.value as ComparisonOperator,
              })
            }
          >
            {operators.map((operator) => (
              <option key={operator}>{operator}</option>
            ))}
          </select>
          <ConditionValueEditor
            variable={variable}
            value={expression.value}
            onChange={(value) => onChange({ ...expression, value })}
          />
        </div>
      </div>
    );
  }

  const children =
    "all" in expression
      ? expression.all
      : "any" in expression
        ? expression.any
        : [expression.not];
  return (
    <div className="condition-expression condition-expression--group">
      <div className="condition-expression-head">
        <select value={kind} onChange={(event) => convert(event.target.value)}>
          <option value="compare">比较</option>
          <option value="all">全部满足</option>
          <option value="any">任一满足</option>
          <option value="not">取反</option>
        </select>
        {kind !== "not" && (
          <button
            onClick={() => {
              const next = [...children, createConditionLeaf(variables[0])];
              onChange(kind === "all" ? { all: next } : { any: next });
            }}
          >
            <Plus size={12} /> 条件
          </button>
        )}
        {onDelete && (
          <button onClick={onDelete} title="删除条件组">
            <Trash2 size={12} />
          </button>
        )}
      </div>
      <div className="condition-children">
        {children.map((child, index) => (
          <ConditionEditor
            key={index}
            expression={child}
            variables={variables}
            depth={depth + 1}
            onChange={(nextChild) => {
              if (kind === "not") {
                onChange({ not: nextChild });
                return;
              }
              const next = [...children];
              next[index] = nextChild;
              onChange(kind === "all" ? { all: next } : { any: next });
            }}
            onDelete={
              kind === "not"
                ? undefined
                : () => {
                    const next = children.filter(
                      (_item, childIndex) => childIndex !== index,
                    );
                    onChange(kind === "all" ? { all: next } : { any: next });
                  }
            }
          />
        ))}
      </div>
    </div>
  );
}

function ConditionValueEditor({
  variable,
  value,
  onChange,
}: {
  variable?: VariableDefinition;
  value: boolean | number | string;
  onChange: (value: boolean | number | string) => void;
}) {
  if (variable?.type === "boolean") {
    return (
      <select
        value={String(value)}
        onChange={(event) => onChange(event.target.value === "true")}
      >
        <option value="true">true</option>
        <option value="false">false</option>
      </select>
    );
  }
  return (
    <input
      type={variable?.type === "number" ? "number" : "text"}
      value={String(value)}
      onChange={(event) =>
        onChange(
          variable?.type === "number"
            ? Number(event.target.value)
            : event.target.value,
        )
      }
    />
  );
}

function ChoiceEditor({
  node,
  locale,
  variables,
  update,
}: {
  node: DialogueNode;
  locale: string;
  variables: VariableDefinition[];
  update: (
    recipe: (draft: DialogueNode, dialogue: DialogueDocument) => void,
    label?: string,
  ) => void;
}) {
  return (
    <div className="choice-editor">
      {(node.data.choices ?? []).map((choice, index) => (
        <div key={choice.id} className="choice-editor-option">
          <span>{String.fromCharCode(65 + index)}</span>
          <input
            value={choice.text[locale] ?? ""}
            onChange={(event) =>
              update((draft) => {
                const target = draft.data.choices?.find(
                  (item) => item.id === choice.id,
                );
                if (target) target.text[locale] = event.target.value;
              })
            }
          />
          <button
            onClick={() =>
              update((draft, dialogue) => {
                draft.data.choices = draft.data.choices?.filter(
                  (item) => item.id !== choice.id,
                );
                dialogue.edges = dialogue.edges.filter(
                  (edge) =>
                    !(
                      edge.sourceNodeId === draft.id &&
                      edge.sourcePort === choice.id
                    ),
                );
              }, "删除选项")
            }
          >
            <Trash2 size={13} />
          </button>
          <label className="choice-visibility-toggle">
            <input
              type="checkbox"
              checked={Boolean(choice.visibleWhen)}
              onChange={(event) =>
                update((draft) => {
                  const target = draft.data.choices?.find(
                    (item) => item.id === choice.id,
                  );
                  if (!target) return;
                  target.visibleWhen = event.target.checked
                    ? createConditionLeaf(variables[0])
                    : undefined;
                }, "修改选项显示条件")
              }
            />
            条件显示
          </label>
          {choice.visibleWhen && (
            <ConditionEditor
              expression={choice.visibleWhen}
              variables={variables}
              onChange={(expression) =>
                update((draft) => {
                  const target = draft.data.choices?.find(
                    (item) => item.id === choice.id,
                  );
                  if (target) target.visibleWhen = expression;
                }, "修改选项显示条件")
              }
            />
          )}
        </div>
      ))}
      <button
        className="button button--ghost"
        onClick={() =>
          update((draft) => {
            draft.data.choices ??= [];
            draft.data.choices.push({
              id: createId(),
              text: { [locale]: `选项 ${draft.data.choices.length + 1}` },
            });
          }, "新增选项")
        }
      >
        <Plus size={13} /> 新增选项
      </button>
    </div>
  );
}

function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="inspector-section">
      <header>
        <strong>{title}</strong>
        {action}
      </header>
      {children}
    </section>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="inspector-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
