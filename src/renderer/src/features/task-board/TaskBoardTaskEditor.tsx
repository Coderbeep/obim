import { IconCalendar, IconChevron, IconFlagFill, IconGear, IconCheck, IconPlus, IconTag } from "@pierre/icons";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useMemo,
  useCallback,
  type Dispatch,
  type SetStateAction,
} from "react";
import { cn } from "@renderer/shared/classNames";
import {
  assistDateInput,
  dateInputToStorage,
  formatDueDate,
  parseDueDate,
  toDateInputValue,
} from "@renderer/shared/date";
import { Button } from "@renderer/shared/ui/button";
import { Calendar } from "@renderer/shared/ui/calendar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@renderer/shared/ui/dropdown-menu";
import { Input } from "@renderer/shared/ui/input";
import { Field, FieldGroup, FieldLabel, FieldError } from "@renderer/shared/ui/field";
import { InputGroup, InputGroupInput, InputGroupAddon, InputGroupButton } from "@renderer/shared/ui/input-group";
import { RadioGroup, RadioGroupItem } from "@renderer/shared/ui/radio-group";
import { MenuOption } from "@renderer/shared/ui/MenuOption";
import { Popover, PopoverContent, PopoverTrigger } from "@renderer/shared/ui/popover";
import {
  TASK_PRIORITIES,
  getTaskProject,
  taskBoardProjectNameKey,
  type TaskBoardProject,
} from "@renderer/shared/taskBoard";
import {
  getTaskBoardProjectColorTheme,
  getTaskNameValidationMessage,
  TASK_PRIORITY_PRESENTATION,
  type CreateTaskInput,
  type DraftTaskState,
  normalizeTaskTag,
  normalizeTaskTags,
  taskTagKey,
} from "./taskBoardModel";
import { focusListboxOption } from "@renderer/shared/ui/menu-navigation";
import { useAtomValue, useSetAtom } from "jotai";
import { taskEditorAtom, createTaskEditorSessionAtom } from "@renderer/store/taskBoardEditorStore";

const projectMenuValue = (sectionName: string) => `project:${sectionName}`;
const ProjectColorDot = ({ colorId }: { colorId?: string }) => (
  <span
    aria-hidden="true"
    className="inline-block size-2 shrink-0 rounded-full"
    style={{ backgroundColor: getTaskBoardProjectColorTheme(colorId).accent }}
  />
);
interface TaskBoardEditorProps {
  draft: DraftTaskState;
  loadTags: (currentTags?: readonly string[]) => Promise<string[]>;
  mode?: "create" | "edit";
  showProjectChooser?: boolean;
  onFloatingMenuOpenChange?: (open: boolean) => void;
  onOpenManageProjects?: () => void;
  onSubmit: (task: CreateTaskInput) => Promise<boolean>;
  projects: TaskBoardProject[];
  setDraft: React.Dispatch<React.SetStateAction<DraftTaskState | null>>;
}
export const TaskBoardTaskEditor = ({
  draft,
  loadTags,
  mode = "create",
  showProjectChooser = false,
  onFloatingMenuOpenChange,
  onOpenManageProjects,
  onSubmit,
  projects,
  setDraft,
}: TaskBoardEditorProps) => {
  const [isSaving, setIsSaving] = useState(false);
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [tagsMenuOpen, setTagsMenuOpen] = useState(false);
  const [titleValidationRevealed, setTitleValidationRevealed] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const dateInputRef = useRef<HTMLInputElement>(null);
  const dateCaret = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (dateCaret.current === null) return;
    dateInputRef.current?.setSelectionRange(dateCaret.current, dateCaret.current);
    dateCaret.current = null;
  });
  const titleErrorId = useId();
  const dateErrorId = useId();
  const editing = mode === "edit";
  const creating = !editing;
  const submitLabel = editing ? "Save changes" : "Add task";
  const taskName = draft.taskName.trim();
  const parsedDueDate = parseDueDate(draft.dueDate);
  const titleValidationMessage = getTaskNameValidationMessage(draft.taskName);
  const titleError = titleValidationRevealed || draft.taskName.length > 0 ? titleValidationMessage : null;
  const dateError = draft.dueDate !== "" && !parsedDueDate ? "Enter a real date in DD-MM-YYYY format." : null;
  const submitDisabled = isSaving || Boolean(titleValidationMessage) || Boolean(dateError);
  useLayoutEffect(() => {
    const input = titleInputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
    input.scrollLeft = input.scrollWidth;
  }, []);
  useEffect(() => {
    onFloatingMenuOpenChange?.(datePickerOpen || projectMenuOpen || tagsMenuOpen);
    return () => onFloatingMenuOpenChange?.(false);
  }, [datePickerOpen, onFloatingMenuOpenChange, projectMenuOpen, tagsMenuOpen]);
  useEffect(() => {
    if (editing || !draft.project) return;
    const selected = projects.find(
      (project) => taskBoardProjectNameKey(project.name) === taskBoardProjectNameKey(getTaskProject(draft.project)),
    );
    if (selected?.name === draft.project) return;
    setDraft((current) => {
      if (!current || current.project !== draft.project) return current;
      return { ...current, project: selected?.name };
    });
  }, [draft.project, editing, projects, setDraft]);
  const closeDraft = () => setDraft(null);
  const updateDraft = (patch: Partial<DraftTaskState>) => {
    setDraft((current) => (current ? { ...current, ...patch } : current));
  };
  const updateTaskName = (nextTaskName: string) => {
    setTitleValidationRevealed(true);
    updateDraft({ taskName: nextTaskName });
  };
  const submitTask = async () => {
    setTitleValidationRevealed(true);
    if (submitDisabled) return;
    setIsSaving(true);
    const input: CreateTaskInput = {
      ...(draft.original ? { original: draft.original } : {}),
      taskName,
      initialBody: draft.initialBody,
      dueDate: draft.dueDate || undefined,
      priority: draft.priority,
      project: draft.project,
      stage: draft.stage,
      tags: draft.tags,
    };
    const success = await onSubmit(input);
    setIsSaving(false);
    if (success) closeDraft();
  };
  return (
    <div
      data-task-editor-layout="board"
      data-task-editor-mode={mode}
      className={cn(
        "task-board-composer grid min-w-0 items-start gap-x-2",
        "relative grid-cols-[minmax(0,1fr)]",
        !editing && "mb-3 rounded-xl border bg-card p-3 shadow-sm",
      )}
      onKeyDown={(event) => {
        if (event.defaultPrevented || event.nativeEvent.isComposing) return;
        const priorityFocused = event.target instanceof HTMLElement && Boolean(event.target.closest('[role="radio"]'));
        if (event.key === "Enter" && !event.shiftKey && (event.metaKey || event.ctrlKey || priorityFocused)) {
          event.preventDefault();
          void submitTask();
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          closeDraft();
        }
      }}
    >
      <FieldGroup className="col-start-1 min-w-0 flex-1 gap-3">
        <Field data-invalid={Boolean(titleError)} className="gap-1">
          <FieldLabel className="sr-only" htmlFor={titleErrorId + "-input"}>
            Task name
          </FieldLabel>
          <Input
            id={titleErrorId + "-input"}
            density="compact"
            ref={titleInputRef}
            value={draft.taskName}
            onChange={(event) => updateTaskName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void submitTask();
              }
              if (event.key === "Escape") {
                event.stopPropagation();
                closeDraft();
              }
            }}
            placeholder="Task name"
            aria-label="Task name"
            aria-invalid={Boolean(titleError)}
            aria-describedby={titleError ? titleErrorId : undefined}
            className="task-board-name-input"
          />
        </Field>
        <div className="task-board-composer-metadata grid grid-cols-[minmax(0,1fr)_8.5rem] gap-2">
          {showProjectChooser ? (
            <DropdownMenu modal={false} open={projectMenuOpen} onOpenChange={setProjectMenuOpen}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  aria-label="Choose project"
                  title={getTaskProject(draft.project)}
                  className={cn(
                    "task-board-project-trigger gap-0 overflow-hidden px-0 tabular-nums",
                    creating && "col-span-full row-start-3 w-full",
                  )}
                >
                  <span className={cn("inline-flex h-full min-w-0 items-center gap-1 px-2", creating && "flex-1")}>
                    <ProjectColorDot
                      colorId={
                        projects.find(
                          (project) =>
                            taskBoardProjectNameKey(project.name) ===
                            taskBoardProjectNameKey(getTaskProject(draft.project)),
                        )?.colorId
                      }
                    />
                    <span className="truncate">{getTaskProject(draft.project)}</span>
                  </span>
                  <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-secondary-foreground/20" />
                  <span aria-hidden="true" className="grid h-full w-6 shrink-0 place-items-center">
                    <IconChevron className="task-board-project-chevron" />
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-52">
                <DropdownMenuRadioGroup
                  value={projectMenuValue(
                    projects.find(
                      (project) =>
                        taskBoardProjectNameKey(project.name) ===
                        taskBoardProjectNameKey(getTaskProject(draft.project)),
                    )?.name ?? getTaskProject(draft.project),
                  )}
                  onValueChange={(value) => updateDraft({ project: value.slice("project:".length) })}
                >
                  {projects.map((project) => (
                    <DropdownMenuRadioItem
                      key={project.name.toLocaleLowerCase()}
                      value={projectMenuValue(project.name)}
                    >
                      <ProjectColorDot colorId={project.colorId} />
                      {project.name}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                {onOpenManageProjects ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={(event) => {
                        event.preventDefault();
                        setProjectMenuOpen(false);
                        window.requestAnimationFrame(onOpenManageProjects);
                      }}
                    >
                      <IconGear />
                      Projects
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}

          <div
            className={cn("flex min-w-0 flex-wrap items-center gap-1", "col-start-1 row-start-1 w-full flex-nowrap")}
          >
            <TaskTagSelector
              selected={draft.tags}
              onChange={(tags) => updateDraft({ tags })}
              loadTags={loadTags}
              onOpenChange={(open) => {
                setTagsMenuOpen(open);
              }}
              emptyLabel="Tags"
              className={cn("w-full min-w-0")}
            />
          </div>

          <div className={cn("flex flex-wrap items-center gap-1", "col-start-2 row-start-1 w-full")}>
            <Field data-invalid={Boolean(dateError)} className="gap-1">
              <InputGroup>
                <InputGroupInput
                  type="text"
                  inputMode="numeric"
                  ref={dateInputRef}
                  aria-label="Task date"
                  autoComplete="off"
                  placeholder="DD-MM-YYYY"
                  spellCheck={false}
                  value={formatDueDate(draft.dueDate)}
                  aria-invalid={draft.dueDate !== "" && !parsedDueDate}
                  aria-describedby={dateError ? dateErrorId : undefined}
                  onChange={(event) => {
                    const input = event.currentTarget;
                    const native = event.nativeEvent as InputEvent;
                    if (native.isComposing) return;
                    const next = assistDateInput(
                      input.value,
                      input.selectionStart ?? input.value.length,
                      native.inputType?.startsWith("delete"),
                    );
                    dateCaret.current = next.caret;
                    input.value = next.value;
                    input.setSelectionRange(next.caret, next.caret);
                    updateDraft({ dueDate: dateInputToStorage(next.value) });
                  }}
                  className="task-board-date-input min-w-0 tabular-nums"
                />
                <InputGroupAddon align="inline-end">
                  <Popover open={datePickerOpen} onOpenChange={setDatePickerOpen}>
                    <PopoverTrigger asChild>
                      <InputGroupButton size="icon-xs" aria-label="Choose date">
                        <IconCalendar aria-hidden="true" />
                      </InputGroupButton>
                    </PopoverTrigger>
                    <PopoverContent size="auto" padding="none" align="start">
                      <Calendar
                        autoFocus
                        mode="single"
                        selected={parsedDueDate}
                        defaultMonth={parsedDueDate}
                        onSelect={(date) => {
                          updateDraft({ dueDate: date ? toDateInputValue(date) : "" });
                          setDatePickerOpen(false);
                        }}
                      />
                    </PopoverContent>
                  </Popover>
                </InputGroupAddon>
              </InputGroup>
            </Field>
          </div>

          <RadioGroup
            aria-label="Choose priority"
            onKeyDownCapture={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void submitTask();
              }
            }}
            value={draft.priority ?? "none"}
            onValueChange={(value) => updateDraft({ priority: TASK_PRIORITIES.find((priority) => priority === value) })}
            className="col-span-2 grid-cols-2 gap-2"
          >
            {TASK_PRIORITIES.map((priority) => (
              <Field key={priority} orientation="horizontal" className="gap-2">
                <RadioGroupItem
                  id={titleErrorId + priority}
                  value={priority}
                  aria-label={TASK_PRIORITY_PRESENTATION[priority].label}
                />
                <FieldLabel htmlFor={titleErrorId + priority}>
                  <IconFlagFill
                    className={cn("size-3 fill-current", TASK_PRIORITY_PRESENTATION[priority].className)}
                    aria-hidden="true"
                  />
                  {TASK_PRIORITY_PRESENTATION[priority].label}
                </FieldLabel>
              </Field>
            ))}
            <Field orientation="horizontal" className="gap-2">
              <RadioGroupItem id={titleErrorId + "none"} value="none" aria-label="None" />
              <FieldLabel htmlFor={titleErrorId + "none"}>None</FieldLabel>
            </Field>
          </RadioGroup>
        </div>
      </FieldGroup>
      {titleError || dateError ? (
        <FieldError className="col-span-full mt-2">
          {titleError ? <p id={titleErrorId}>{titleError}</p> : null}
          {dateError ? <p id={dateErrorId}>{dateError}</p> : null}
        </FieldError>
      ) : null}
      <div
        className={cn(
          "flex items-center justify-end border-t border-[var(--border)]",
          "task-board-composer-actions col-span-full mt-2 pt-2",
        )}
      >
        <div className="flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={closeDraft}>
            Cancel
          </Button>
          <Button size="sm" aria-label={submitLabel} onClick={() => void submitTask()} disabled={submitDisabled}>
            {submitLabel}
            <span aria-hidden="true">↵</span>
          </Button>
        </div>
      </div>
    </div>
  );
};

const EMPTY_TAGS: readonly string[] = [];

export interface TaskTagSelectorProps {
  allowCreate?: boolean;
  ariaLabel?: string;
  className?: string;
  emptyLabel?: string;
  loadTags?: (currentTags?: readonly string[]) => Promise<string[]>;
  onChange: (selected: string[]) => void;
  onOpenChange?: (open: boolean) => void;
  options?: readonly string[];
  selected: readonly string[];
}

export const TaskTagSelector = ({
  allowCreate = true,
  ariaLabel = "Choose tags",
  className,
  emptyLabel = "Add tags",
  loadTags,
  onChange,
  onOpenChange,
  options = EMPTY_TAGS,
  selected,
}: TaskTagSelectorProps) => {
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [loadedOptions, setLoadedOptions] = useState(() => normalizeTaskTags(options));
  const selectedTags = useMemo(() => normalizeTaskTags(selected), [selected]);
  const allTags = useMemo(
    () => normalizeTaskTags([...loadedOptions, ...options, ...selectedTags]),
    [loadedOptions, options, selectedTags],
  );
  const normalizedSearch = normalizeTaskTag(search);
  const searchKey = taskTagKey(normalizedSearch);
  const visibleTags = searchKey ? allTags.filter((tag) => taskTagKey(tag).includes(searchKey)) : allTags;
  const canCreate = allowCreate && normalizedSearch.length > 0 && !allTags.some((tag) => taskTagKey(tag) === searchKey);
  const selectionCount = selectedTags.length;
  const selectedLabels = selectedTags;
  const summary = selectionCount ? selectedLabels.join(", ") : emptyLabel;

  useEffect(() => {
    setLoadedOptions(normalizeTaskTags(options));
  }, [options]);

  const setOpenState = (nextOpen: boolean) => {
    setOpen(nextOpen);
    onOpenChange?.(nextOpen);
    if (nextOpen) {
      if (loadTags) {
        void loadTags(selectedTags).then(
          (tags) => setLoadedOptions(normalizeTaskTags([...tags, ...selectedTags])),
          () => setLoadedOptions(normalizeTaskTags([...options, ...selectedTags])),
        );
      }
    } else {
      setSearch("");
    }
  };

  const toggleTag = (tag: string) => {
    const key = taskTagKey(tag);
    const isSelected = selectedTags.some((value) => taskTagKey(value) === key);
    onChange(
      isSelected ? selectedTags.filter((value) => taskTagKey(value) !== key) : [...selectedTags, normalizeTaskTag(tag)],
    );
  };

  const createTag = () => {
    if (!canCreate) return;
    onChange(normalizeTaskTags([...selectedTags, normalizedSearch]));
    setLoadedOptions((current) => normalizeTaskTags([...current, normalizedSearch]));
    setSearch("");
  };

  const optionKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    focusListboxOption(listRef.current, event.key === "ArrowDown" ? "next" : "previous", event.currentTarget);
  };

  return (
    <Popover open={open} onOpenChange={setOpenState}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className={cn("task-tag-selector-trigger", className)}
          aria-label={ariaLabel}
          aria-expanded={open}
          title={selectionCount ? selectedLabels.join(", ") : emptyLabel}
        >
          <IconTag size={13} aria-hidden="true" className="task-tag-selector-trigger-icon" />
          <span className="task-tag-selector-summary" data-placeholder={selectionCount ? "false" : "true"}>
            {summary}
          </span>
          {selectionCount > 1 ? <span className="task-tag-selector-count">{selectionCount}</span> : null}
          <IconChevron
            size={12}
            aria-hidden="true"
            className="task-tag-selector-chevron"
            data-open={open ? "true" : "false"}
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        size="auto"
        padding="none"
        className="task-tag-selector-popover"
        aria-label="Tag selector"
        onEscapeKeyDown={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="menu-search">
          <Input
            autoFocus
            value={search}
            aria-label="Search tags"
            placeholder="Search tags"
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && canCreate && !event.nativeEvent.isComposing) {
                event.preventDefault();
                createTag();
              }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                focusListboxOption(listRef.current, event.key === "ArrowDown" ? "first" : "last");
              }
            }}
          />
        </div>
        <div
          ref={listRef}
          className="menu-list task-tag-selector-list"
          role="listbox"
          aria-label="Tags"
          aria-multiselectable="true"
        >
          {visibleTags.map((tag) => {
            const isSelected = selectedTags.some((value) => taskTagKey(value) === taskTagKey(tag));
            return (
              <MenuOption
                key={taskTagKey(tag)}
                type="button"
                role="option"
                aria-selected={isSelected}
                className="task-tag-selector-option"
                selected={isSelected}
                selection="filled"
                onClick={() => toggleTag(tag)}
                onKeyDown={optionKeyDown}
              >
                <IconTag size={13} aria-hidden="true" />
                <span>{tag}</span>
                {isSelected ? <IconCheck size={14} aria-hidden="true" className="task-tag-selector-check" /> : null}
              </MenuOption>
            );
          })}
          {canCreate ? (
            <MenuOption
              type="button"
              role="option"
              aria-selected="false"
              className="task-tag-selector-option task-tag-selector-create"
              onClick={createTag}
              onKeyDown={optionKeyDown}
            >
              <IconPlus size={13} aria-hidden="true" />
              <span>
                Create <strong>{normalizedSearch}</strong>
              </span>
            </MenuOption>
          ) : null}
          {!visibleTags.length && !canCreate ? <div className="menu-empty">No matching tags</div> : null}
        </div>
      </PopoverContent>
    </Popover>
  );
};

/** One visible editor; inactive drafts survive until their owning card unmounts. */
export function useTaskEditorDraft(): [DraftTaskState | null, Dispatch<SetStateAction<DraftTaskState | null>>] {
  const owner = useId();
  const ownEditorAtom = useMemo(() => createTaskEditorSessionAtom(owner), [owner]);
  const { active, session } = useAtomValue(ownEditorAtom);
  const setState = useSetAtom(taskEditorAtom);
  const token = session?.token;
  const setDraft = useCallback<Dispatch<SetStateAction<DraftTaskState | null>>>(
    (update) => {
      setState((current) => {
        const previous = current.sessions.get(owner);
        // A save finishing in an old editor must not dismiss a reopened draft.
        if (update === null && previous?.token !== token) return current;
        const draft = typeof update === "function" ? update(previous?.draft ?? null) : update;
        const sessions = new Map(current.sessions);
        if (!draft) {
          sessions.delete(owner);
          return { active: current.active === owner ? null : current.active, sessions };
        }
        sessions.set(owner, {
          token: current.active === owner && previous ? previous.token : Symbol(),
          draft,
        });
        return { active: owner, sessions };
      });
    },
    [owner, setState, token],
  );
  useEffect(
    () => () => {
      setState((current) => {
        if (!current.sessions.has(owner)) return current;
        const sessions = new Map(current.sessions);
        sessions.delete(owner);
        return { active: current.active === owner ? null : current.active, sessions };
      });
    },
    [owner, setState],
  );
  return [active ? (session?.draft ?? null) : null, setDraft];
}
