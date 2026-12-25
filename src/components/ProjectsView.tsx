import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  FileText,
  FolderKanban,
  Link2,
  Pencil,
  Plus,
  SlidersHorizontal,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import type { ChatThread, ProjectItem } from '../types/hai';
import { useConnections } from '../data/hooks';

interface ProjectsViewProps {
  projects: ProjectItem[];
  selectedProjectId?: string | null;
  onSelectProjectId?: (projectId: string | null) => void;
  chats?: ChatThread[];
  currentUid?: string | null;
  onToggleTask: (projectId: string, taskId: string) => void;
  onAddTask: (
    projectId: string,
    payload: { text: string; who?: string | null; due?: string | null }
  ) => void;
  onUpdateTask?: (
    projectId: string,
    payload: { taskId: string; done?: boolean; who?: string | null; due?: string | null }
  ) => void;
  onDeleteTask?: (projectId: string, taskId: string) => void;
  onAddNote?: (projectId: string, payload: { title: string; body: string }) => void;
  onEditNote?: (
    projectId: string,
    payload: { noteId: string; title: string; body: string }
  ) => void;
  onDeleteNote?: (projectId: string, noteId: string) => void;
  onUpdateProject?: (
    projectId: string,
    patch: {
      name?: string;
      due?: string | null;
      rules?: { collectTasks: boolean; decisionsToNotes: boolean; saveFiles: boolean };
    }
  ) => void;
  onOpenChat: (chatId: string) => void;
  onOpenCreateProject: () => void;
}

function getCounts(proj: ProjectItem) {
  const tasksTotal = proj.counts?.tasksTotal ?? proj.tasks.length;
  const tasksDone = proj.counts?.tasksDone ?? proj.tasks.filter((t) => t.done).length;
  const notes = proj.counts?.notes ?? proj.notes.length;
  const files = proj.counts?.files ?? proj.files.length;
  return { tasksDone, tasksTotal, notes, files };
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  selectedProjectId,
  onSelectProjectId,
  chats = [],
  currentUid,
  onToggleTask,
  onAddTask,
  onUpdateTask,
  onDeleteTask,
  onAddNote,
  onEditNote,
  onDeleteNote,
  onUpdateProject,
  onOpenChat,
  onOpenCreateProject,
}) => {
  const { data: CONNECTIONS_LIST } = useConnections();
  const [filter, setFilter] = useState<'all' | 'tasks' | 'notes' | 'files'>('all');
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(
    selectedProjectId ?? projects[0]?.id ?? null
  );
  const [mobileDetailOpen, setMobileDetailOpen] = useState(false);
  const [detailTab, setDetailTab] = useState<'tasks' | 'notes' | 'files'>('tasks');

  // Task composer state
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDue, setNewTaskDue] = useState('');
  const [newTaskWho, setNewTaskWho] = useState<string>('');

  // Note composer & edit state
  const [newNoteTitle, setNewNoteTitle] = useState('');
  const [newNoteBody, setNewNoteBody] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editNoteTitle, setEditNoteTitle] = useState('');
  const [editNoteBody, setEditNoteBody] = useState('');

  // Project edit settings state
  const [editingProject, setEditingProject] = useState(false);
  const [editProjName, setEditProjName] = useState('');
  const [editProjDue, setEditProjDue] = useState('');
  const [editCollectTasks, setEditCollectTasks] = useState(true);
  const [editDecisionsToNotes, setEditDecisionsToNotes] = useState(true);
  const [editSaveFiles, setEditSaveFiles] = useState(false);

  const effectiveSelectedId = selectedProjectId ?? localSelectedId;
  const selectedProject =
    projects.find((p) => p.id === effectiveSelectedId) ?? projects[0] ?? null;

  useEffect(() => {
    const nextId = selectedProject?.id ?? null;
    if (nextId !== localSelectedId) {
      setLocalSelectedId(nextId);
    }
    onSelectProjectId?.(nextId);
  }, [selectedProject?.id]);

  useEffect(() => {
    setEditingProject(false);
    setEditingNoteId(null);
    setNewTaskTitle('');
    setNewTaskDue('');
    setNewTaskWho('');
    setNewNoteTitle('');
    setNewNoteBody('');
  }, [selectedProject?.id]);

  const openTasksCount = useMemo(
    () =>
      projects.reduce((sum, p) => {
        const c = getCounts(p);
        return sum + Math.max(0, c.tasksTotal - c.tasksDone);
      }, 0),
    [projects]
  );

  const linkedChat = useMemo(
    () => (selectedProject?.chatId ? chats.find((c) => c.id === selectedProject.chatId) : undefined),
    [chats, selectedProject?.chatId]
  );

  const assignableMembers = useMemo(() => {
    if (!linkedChat) return [];
    return linkedChat.members.filter((m) => !m.isAi);
  }, [linkedChat]);

  const canEditSelectedProject = useMemo(() => {
    if (!selectedProject || !onUpdateProject) return false;
    if (!currentUid) return true;
    if (!selectedProject.createdBy || selectedProject.createdBy === currentUid) return true;
    if (linkedChat && (linkedChat.myRole === 'owner' || linkedChat.myRole === 'admin')) {
      return true;
    }
    return false;
  }, [selectedProject, onUpdateProject, currentUid, linkedChat]);

  const handleSelectProject = (id: string) => {
    setLocalSelectedId(id);
    onSelectProjectId?.(id);
    setMobileDetailOpen(true);
  };

  const openEditPanel = () => {
    if (!selectedProject) return;
    setEditProjName(selectedProject.title);
    setEditProjDue(selectedProject.dueDate ?? '');
    setEditCollectTasks(selectedProject.rules?.collectTasks ?? true);
    setEditDecisionsToNotes(selectedProject.rules?.decisionsToNotes ?? true);
    setEditSaveFiles(selectedProject.rules?.saveFiles ?? false);
    setEditingProject(true);
  };

  const selectedCounts = selectedProject ? getCounts(selectedProject) : null;

  return (
    <div className="flex-1 flex h-full min-w-0 bg-[var(--surface)] overflow-hidden">
      {/* Left List Pane */}
      <section
        aria-label="Projects list"
        className={`${
          mobileDetailOpen ? 'hidden md:flex' : 'flex'
        } flex-col h-full w-full md:w-[340px] lg:w-[370px] shrink-0 bg-[var(--bg)] md:border-r border-[var(--line)] overflow-hidden`}
      >
        <header className="px-4 pt-3.5 pb-2.5 flex items-center justify-between shrink-0">
          <h1 className="text-[22px] font-bold tracking-tight text-[var(--fg)] leading-none">
            Projects
          </h1>
          <button
            type="button"
            onClick={onOpenCreateProject}
            aria-label="Create new project"
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-[10px] bg-[var(--fill)] hover:opacity-85 text-[13px] font-medium text-[var(--fg)] transition-opacity cursor-pointer"
          >
            <Plus className="w-4 h-4" strokeWidth={2} />
            <span>New</span>
          </button>
        </header>

        {/* Filter bar */}
        <div
          role="tablist"
          aria-label="Filter projects"
          className="flex items-center gap-4 px-4 border-b border-[var(--line)] overflow-x-auto no-scrollbar shrink-0"
        >
          {[
            { id: 'all' as const, label: 'All' },
            { id: 'tasks' as const, label: 'Tasks', count: openTasksCount },
            { id: 'notes' as const, label: 'Notes' },
            { id: 'files' as const, label: 'Files' },
          ].map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setFilter(tab.id);
                  if (tab.id !== 'all') setDetailTab(tab.id);
                }}
                className={`relative py-2.5 text-[13.5px] font-medium whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
                  active ? 'text-[var(--accent)]' : 'text-[var(--fg2)] hover:text-[var(--fg)]'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span className="text-[11px] font-semibold px-1.5 py-[1px] rounded-full bg-[var(--fill)] text-[var(--fg2)] tabular-nums">
                    {tab.count}
                  </span>
                )}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-[var(--accent)]" />
                )}
              </button>
            );
          })}
        </div>

        {/* Projects list + Connections */}
        <div className="flex-1 overflow-y-auto hai-scroll pb-20 md:pb-6">
          <div className="p-3 space-y-1.5">
            {projects.length === 0 ? (
              <div className="rounded-[14px] border border-[var(--line)] bg-[var(--surface)] p-5 text-center space-y-2">
                <p className="text-[14px] font-semibold text-[var(--fg)]">No projects yet</p>
                <p className="text-[12.5px] text-[var(--fg2)]">
                  Create a personal project or link one to any chat to collect tasks and decisions.
                </p>
                <button
                  type="button"
                  onClick={onOpenCreateProject}
                  className="mt-1 inline-flex items-center gap-1.5 h-8 px-3 rounded-[8px] bg-[var(--accent)] text-white text-[12.5px] font-semibold hover:opacity-90 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New project</span>
                </button>
              </div>
            ) : (
              projects.map((proj) => {
                const counts = getCounts(proj);
                const active = selectedProject?.id === proj.id;
                return (
                  <button
                    key={proj.id}
                    type="button"
                    onClick={() => handleSelectProject(proj.id)}
                    className={`w-full p-3.5 rounded-[14px] border text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--accent-soft)] border-[var(--accent)]/35'
                        : 'bg-[var(--bg)] border-[var(--line)] hover:bg-[var(--fill)]/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[15px] font-semibold text-[var(--fg)] truncate">
                          {proj.title}
                        </p>
                        <p className="text-[12.5px] text-[var(--fg2)] mt-0.5 truncate">
                          {proj.chatName} · {proj.updatedAt}
                        </p>
                      </div>
                      {proj.dueDate && (
                        <span className="text-[11.5px] font-medium text-[var(--fg2)] whitespace-nowrap shrink-0">
                          {proj.dueDate}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3.5 mt-2.5 text-[12px] text-[var(--fg2)] tabular-nums">
                      <span>
                        Tasks {counts.tasksDone}/{counts.tasksTotal}
                      </span>
                      <span>Notes {counts.notes}</span>
                      <span>Files {counts.files}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Connections (Visible & Disabled — Coming later) */}
          <div className="px-4 pt-4 pb-3" aria-label="Connections coming later">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11.5px] font-semibold tracking-wide text-[var(--fg2)]">
                Connections
              </span>
              <span className="text-[11.5px] text-[var(--fg3)]">Coming later</span>
            </div>
            <div
              aria-disabled="true"
              className="rounded-[14px] border border-[var(--line)] bg-[var(--bg)] divide-y divide-[var(--line)]/70 opacity-75 select-none"
            >
              {CONNECTIONS_LIST.map((conn) => (
                <div
                  key={conn.id}
                  aria-disabled="true"
                  className="px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-not-allowed"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-7 h-7 rounded-[8px] bg-[var(--fill)] flex items-center justify-center text-[var(--fg2)] shrink-0">
                      <Link2 className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-medium text-[var(--fg)] truncate">
                        {conn.name}
                      </p>
                      <p className="text-[11.5px] text-[var(--fg2)] truncate">{conn.description}</p>
                    </div>
                  </div>
                  <span className="text-[11.5px] text-[var(--fg3)] shrink-0">Coming later</span>
                </div>
              ))}
            </div>
            <p className="text-[12px] text-[var(--fg3)] mt-2.5 leading-relaxed">
              Connections will need consent from everyone in the linked chat, like AIs do.
            </p>
          </div>
        </div>
      </section>

      {/* Right Project Detail Pane */}
      <main
        aria-label="Project details"
        className={`${
          mobileDetailOpen ? 'flex' : 'hidden md:flex'
        } flex-1 flex-col h-full min-w-0 bg-[var(--surface)] overflow-hidden`}
      >
        {selectedProject && selectedCounts ? (
          <>
            <header className="bg-[var(--bg)] border-b border-[var(--line)] px-4 md:px-6 py-3.5 shrink-0">
              <div className="max-w-[720px] mx-auto flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobileDetailOpen(false)}
                    aria-label="Back to projects"
                    className="md:hidden w-9 h-9 -ml-1 rounded-[10px] flex items-center justify-center text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer shrink-0"
                  >
                    <ArrowLeft className="w-5 h-5" />
                  </button>
                  <div className="min-w-0">
                    <h2 className="text-[18px] font-semibold text-[var(--fg)] truncate">
                      {selectedProject.title}
                    </h2>
                    <p className="text-[13px] text-[var(--fg2)] tabular-nums mt-0.5">
                      {selectedCounts.tasksDone} of {selectedCounts.tasksTotal} tasks
                      {selectedProject.dueDate
                        ? ` · ${selectedProject.dueDate}`
                        : ''}{' '}
                      · {selectedProject.chatId ? `From ${selectedProject.chatName}` : 'Personal'} ·{' '}
                      {selectedProject.membersCount}{' '}
                      {selectedProject.membersCount === 1 ? 'person' : 'people'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {canEditSelectedProject && (
                    <button
                      type="button"
                      onClick={() => (editingProject ? setEditingProject(false) : openEditPanel())}
                      aria-label="Edit project settings"
                      aria-expanded={editingProject}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] text-[13px] font-medium transition-colors cursor-pointer ${
                        editingProject
                          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                          : 'bg-[var(--fill)] text-[var(--fg)] hover:opacity-85'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>Settings</span>
                    </button>
                  )}

                  {selectedProject.chatId && (
                    <button
                      type="button"
                      onClick={() => onOpenChat(selectedProject.chatId!)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[10px] bg-[var(--fill)] text-[13px] font-medium text-[var(--fg)] hover:opacity-85 shrink-0 cursor-pointer"
                    >
                      <span>Open chat</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="max-w-[720px] mx-auto mt-3 flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-1 p-1 rounded-[10px] bg-[var(--fill)] w-fit">
                  {(
                    [
                      { id: 'tasks' as const, label: `Tasks (${selectedCounts.tasksTotal})` },
                      { id: 'notes' as const, label: `Notes (${selectedCounts.notes})` },
                      { id: 'files' as const, label: `Files (${selectedCounts.files})` },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setDetailTab(t.id)}
                      className={`px-3.5 py-1.5 rounded-[8px] text-[13px] font-medium transition-colors cursor-pointer tabular-nums ${
                        detailTab === t.id
                          ? 'bg-[var(--bg)] text-[var(--fg)] shadow-xs'
                          : 'text-[var(--fg2)] hover:text-[var(--fg)]'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {selectedProject.rules && (
                  <p className="text-[12px] text-[var(--fg3)]">
                    {[
                      selectedProject.rules.collectTasks ? 'Collecting tasks' : null,
                      selectedProject.rules.decisionsToNotes ? 'Decisions → notes' : null,
                      selectedProject.rules.saveFiles ? 'Save files on' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Manual project rules'}
                  </p>
                )}
              </div>
            </header>

            <div className="flex-1 overflow-y-auto hai-scroll px-4 md:px-6 py-5 pb-20 md:pb-6">
              <div className="max-w-[720px] mx-auto space-y-4">
                {/* Inline Project Settings Panel */}
                {editingProject && onUpdateProject && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const trimmed = editProjName.trim();
                      if (!trimmed) return;
                      onUpdateProject(selectedProject.id, {
                        name: trimmed,
                        due: editProjDue.trim() || null,
                        rules: {
                          collectTasks: editCollectTasks,
                          decisionsToNotes: editDecisionsToNotes,
                          saveFiles: editSaveFiles,
                        },
                      });
                      setEditingProject(false);
                    }}
                    className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-[14px] font-semibold text-[var(--fg)]">
                        Project settings
                      </h3>
                      <button
                        type="button"
                        onClick={() => setEditingProject(false)}
                        aria-label="Close project settings"
                        className="w-7 h-7 rounded-[7px] flex items-center justify-center text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="edit-project-name"
                          className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
                        >
                          Project name
                        </label>
                        <input
                          id="edit-project-name"
                          type="text"
                          required
                          maxLength={80}
                          value={editProjName}
                          onChange={(e) => setEditProjName(e.target.value)}
                          className="w-full h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="edit-project-due"
                          className="block text-[12px] font-medium text-[var(--fg2)] mb-1"
                        >
                          Due date
                        </label>
                        <input
                          id="edit-project-due"
                          type="text"
                          maxLength={40}
                          value={editProjDue}
                          onChange={(e) => setEditProjDue(e.target.value)}
                          placeholder="Optional"
                          className="w-full h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)]"
                        />
                      </div>
                    </div>

                    <div className="space-y-2 pt-1">
                      <label className="flex items-center gap-2 text-[13px] text-[var(--fg)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={editCollectTasks}
                          onChange={(e) => setEditCollectTasks(e.target.checked)}
                          className="w-4 h-4 accent-[var(--accent)]"
                        />
                        <span>Collect tasks from linked chat</span>
                      </label>
                      <label className="flex items-center gap-2 text-[13px] text-[var(--fg)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={editDecisionsToNotes}
                          onChange={(e) => setEditDecisionsToNotes(e.target.checked)}
                          className="w-4 h-4 accent-[var(--accent)]"
                        />
                        <span>Save decided decision blocks as notes</span>
                      </label>
                      <label className="flex items-center gap-2 text-[13px] text-[var(--fg)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={editSaveFiles}
                          onChange={(e) => setEditSaveFiles(e.target.checked)}
                          className="w-4 h-4 accent-[var(--accent)]"
                        />
                        <span>Save shared files (activates when file sharing launches)</span>
                      </label>
                    </div>

                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setEditingProject(false)}
                        className="h-8 px-3 rounded-[8px] text-[12.5px] text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={!editProjName.trim()}
                        className="h-8 px-3.5 rounded-[8px] bg-[var(--accent)] text-white text-[12.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
                      >
                        Save changes
                      </button>
                    </div>
                  </form>
                )}

                {detailTab === 'tasks' && (
                  <>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const trimmed = newTaskTitle.trim();
                        if (!trimmed) return;
                        onAddTask(selectedProject.id, {
                          text: trimmed,
                          who: newTaskWho || null,
                          due: newTaskDue.trim() || null,
                        });
                        setNewTaskTitle('');
                        setNewTaskDue('');
                        setNewTaskWho('');
                      }}
                      className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-3 space-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          maxLength={120}
                          value={newTaskTitle}
                          onChange={(e) => setNewTaskTitle(e.target.value)}
                          placeholder="Add a task to this project…"
                          aria-label="New task title"
                          className="flex-1 h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[14px] text-[var(--fg)] placeholder:text-[var(--fg3)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
                        />
                        <button
                          type="submit"
                          disabled={!newTaskTitle.trim()}
                          className={`h-9 px-4 rounded-[9px] text-[13px] font-semibold transition-opacity ${
                            newTaskTitle.trim()
                              ? 'bg-[var(--accent)] text-white hover:opacity-90 cursor-pointer'
                              : 'bg-[var(--fill)] text-[var(--fg3)] cursor-not-allowed'
                          }`}
                        >
                          Add task
                        </button>
                      </div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <input
                          type="text"
                          maxLength={40}
                          value={newTaskDue}
                          onChange={(e) => setNewTaskDue(e.target.value)}
                          placeholder="Due (optional)"
                          aria-label="New task due date"
                          className="h-8 w-36 px-2.5 rounded-[8px] bg-[var(--fill)] text-[12.5px] text-[var(--fg)] placeholder:text-[var(--fg3)]"
                        />
                        {assignableMembers.length > 0 && (
                          <select
                            aria-label="Assign new task to member"
                            value={newTaskWho}
                            onChange={(e) => setNewTaskWho(e.target.value)}
                            className="h-8 px-2.5 rounded-[8px] bg-[var(--fill)] text-[12.5px] text-[var(--fg)]"
                          >
                            <option value="">Unassigned</option>
                            {assignableMembers.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name.replace(/\s*\(You\)$/, '')}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </form>

                    {selectedProject.tasks.length === 0 ? (
                      <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-7 text-center">
                        <p className="text-[14.5px] font-semibold text-[var(--fg)]">No tasks yet</p>
                        <p className="text-[13px] text-[var(--fg2)] mt-1">
                          Add a task above, or post a Task list block in the linked chat.
                        </p>
                      </div>
                    ) : (
                      <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] divide-y divide-[var(--line)]/70 overflow-hidden">
                        {selectedProject.tasks.map((task) => (
                          <div
                            key={task.id}
                            className="px-4 py-3 flex items-center gap-3 hover:bg-[var(--fill)]/45 transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => onToggleTask(selectedProject.id, task.id)}
                              aria-pressed={task.done}
                              aria-label={`Toggle task ${task.title}`}
                              className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                            >
                              <span
                                className={`w-[19px] h-[19px] rounded-[5px] border flex items-center justify-center shrink-0 transition-colors ${
                                  task.done
                                    ? 'bg-[var(--accent)] border-[var(--accent)] text-white'
                                    : 'border-[var(--fg3)]'
                                }`}
                              >
                                {task.done && <Check className="w-3 h-3" strokeWidth={3} />}
                              </span>
                              <div className="min-w-0 flex-1">
                                <p
                                  className={`text-[14.5px] ${
                                    task.done ? 'line-through text-[var(--fg2)]' : 'text-[var(--fg)]'
                                  }`}
                                >
                                  {task.title}
                                </p>
                                <p className="text-[12px] text-[var(--fg2)] mt-0.5">
                                  {task.assignee || 'Unassigned'}
                                  {task.due ? ` · ${task.due}` : ''}
                                  {task.ref ? ' · Synced with chat' : task.meta ? ` · ${task.meta}` : ''}
                                </p>
                              </div>
                            </button>

                            {onUpdateTask && assignableMembers.length > 0 && (
                              <select
                                aria-label={`Assign ${task.title}`}
                                value={task.who ?? ''}
                                onChange={(e) =>
                                  onUpdateTask(selectedProject.id, {
                                    taskId: task.id,
                                    who: e.target.value || null,
                                  })
                                }
                                className="h-7 max-w-[120px] px-2 rounded-[7px] bg-[var(--fill)] text-[11.5px] text-[var(--fg)] cursor-pointer shrink-0"
                              >
                                <option value="">Unassigned</option>
                                {assignableMembers.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.name.replace(/\s*\(You\)$/, '')}
                                  </option>
                                ))}
                              </select>
                            )}

                            {onDeleteTask && (
                              <button
                                type="button"
                                onClick={() => onDeleteTask(selectedProject.id, task.id)}
                                aria-label={`Delete task ${task.title}`}
                                className="w-8 h-8 rounded-[8px] flex items-center justify-center text-[var(--fg3)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] transition-colors cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                )}

                {detailTab === 'notes' && (
                  <div className="space-y-3">
                    {onAddNote && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const t = newNoteTitle.trim();
                          const b = newNoteBody.trim();
                          if (!t || !b) return;
                          onAddNote(selectedProject.id, { title: t, body: b });
                          setNewNoteTitle('');
                          setNewNoteBody('');
                        }}
                        className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-3.5 space-y-2.5"
                      >
                        <input
                          type="text"
                          maxLength={120}
                          value={newNoteTitle}
                          onChange={(e) => setNewNoteTitle(e.target.value)}
                          placeholder="Note title…"
                          aria-label="New note title"
                          className="w-full h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[14px] text-[var(--fg)] placeholder:text-[var(--fg3)]"
                        />
                        <textarea
                          rows={2}
                          maxLength={4000}
                          value={newNoteBody}
                          onChange={(e) => setNewNoteBody(e.target.value)}
                          placeholder="Write a project note…"
                          aria-label="New note body"
                          className="w-full p-3 rounded-[9px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)] placeholder:text-[var(--fg3)] resize-none"
                        />
                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={!newNoteTitle.trim() || !newNoteBody.trim()}
                            className={`h-8 px-3.5 rounded-[8px] text-[12.5px] font-semibold transition-opacity ${
                              newNoteTitle.trim() && newNoteBody.trim()
                                ? 'bg-[var(--accent)] text-white hover:opacity-90 cursor-pointer'
                                : 'bg-[var(--fill)] text-[var(--fg3)] cursor-not-allowed'
                            }`}
                          >
                            Add note
                          </button>
                        </div>
                      </form>
                    )}

                    {selectedProject.notes.length === 0 ? (
                      <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-7 text-center">
                        <p className="text-[14.5px] font-semibold text-[var(--fg)]">No notes yet</p>
                        <p className="text-[13px] text-[var(--fg2)] mt-1">
                          Add notes manually or let decided decisions save here automatically.
                        </p>
                      </div>
                    ) : (
                      selectedProject.notes.map((note) => {
                        const isEditing = editingNoteId === note.id;
                        return (
                          <div
                            key={note.id}
                            className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-4"
                          >
                            {isEditing && onEditNote ? (
                              <form
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  const t = editNoteTitle.trim();
                                  const b = editNoteBody.trim();
                                  if (!t || !b) return;
                                  onEditNote(selectedProject.id, {
                                    noteId: note.id,
                                    title: t,
                                    body: b,
                                  });
                                  setEditingNoteId(null);
                                }}
                                className="space-y-2.5"
                              >
                                <input
                                  type="text"
                                  maxLength={120}
                                  value={editNoteTitle}
                                  onChange={(e) => setEditNoteTitle(e.target.value)}
                                  aria-label="Edit note title"
                                  className="w-full h-9 px-3 rounded-[9px] bg-[var(--fill)] text-[14px] text-[var(--fg)]"
                                />
                                <textarea
                                  rows={3}
                                  maxLength={4000}
                                  value={editNoteBody}
                                  onChange={(e) => setEditNoteBody(e.target.value)}
                                  aria-label="Edit note body"
                                  className="w-full p-3 rounded-[9px] bg-[var(--fill)] text-[13.5px] text-[var(--fg)] resize-none"
                                />
                                <div className="flex justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditingNoteId(null)}
                                    className="h-8 px-3 rounded-[8px] text-[12.5px] text-[var(--fg2)] hover:bg-[var(--fill)] cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="submit"
                                    disabled={!editNoteTitle.trim() || !editNoteBody.trim()}
                                    className="h-8 px-3.5 rounded-[8px] bg-[var(--accent)] text-white text-[12.5px] font-semibold hover:opacity-90 cursor-pointer"
                                  >
                                    Save note
                                  </button>
                                </div>
                              </form>
                            ) : (
                              <>
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-center gap-2 text-[15px] font-semibold text-[var(--fg)] min-w-0">
                                    <StickyNote className="w-4 h-4 text-[var(--fg2)] shrink-0" />
                                    <span className="truncate">{note.title}</span>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    {onEditNote && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingNoteId(note.id);
                                          setEditNoteTitle(note.title);
                                          setEditNoteBody(note.body);
                                        }}
                                        aria-label={`Edit note ${note.title}`}
                                        className="w-7 h-7 rounded-[7px] flex items-center justify-center text-[var(--fg3)] hover:text-[var(--fg)] hover:bg-[var(--fill)] cursor-pointer"
                                      >
                                        <Pencil className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    {onDeleteNote && (
                                      <button
                                        type="button"
                                        onClick={() => onDeleteNote(selectedProject.id, note.id)}
                                        aria-label={`Delete note ${note.title}`}
                                        className="w-7 h-7 rounded-[7px] flex items-center justify-center text-[var(--fg3)] hover:text-[var(--danger)] hover:bg-[var(--danger-soft)] cursor-pointer"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <p className="text-[14px] text-[var(--fg2)] mt-1.5 leading-relaxed whitespace-pre-wrap">
                                  {note.body}
                                </p>
                                <p className="text-[12px] text-[var(--fg3)] mt-2.5">
                                  {note.author} · {note.updatedAt}
                                </p>
                              </>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                )}

                {detailTab === 'files' && (
                  selectedProject.files.length === 0 ? (
                    <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] p-7 text-center">
                      <FileText className="w-6 h-6 text-[var(--fg3)] mx-auto mb-2" />
                      <p className="text-[14.5px] font-semibold text-[var(--fg)]">No files yet</p>
                      <p className="text-[13px] text-[var(--fg2)] mt-1">
                        Shared project files will appear here once file uploads are enabled.
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-[14px] bg-[var(--bg)] border border-[var(--line)] divide-y divide-[var(--line)]/70">
                      {selectedProject.files.map((file) => (
                        <div key={file.id} className="px-4 py-3.5 flex items-center gap-3">
                          <div className="w-10 h-10 rounded-[10px] bg-[var(--fill)] flex items-center justify-center text-[var(--fg2)] shrink-0">
                            <FileText className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-[14.5px] font-medium text-[var(--fg)] truncate">
                              {file.name}
                            </p>
                            <p className="text-[12px] text-[var(--fg2)] tabular-nums">
                              {file.size} · {file.type}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <FolderKanban className="w-8 h-8 text-[var(--fg3)] mb-2" />
            <p className="text-[15px] font-semibold text-[var(--fg)]">Select a project</p>
            <p className="text-[13px] text-[var(--fg2)] mt-1">
              Or create a new project to track tasks and notes together.
            </p>
          </div>
        )}
      </main>
    </div>
  );
};
