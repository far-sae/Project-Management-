// The task window's Attachments: "Attach" there puts the files on the task
// itself. It never posts them as a comment (that is what Attach in the comment
// box is for).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const startMeeting = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
const callState = vi.hoisted(() => ({ status: 'idle' as string }));
const org = vi.hoisted(() => ({ isViewer: false, isAdmin: true }));
// Stable identities: the modal's effects depend on these references.
const authValue = vi.hoisted(() => ({
  user: { userId: 'u1', email: 'a@b.co', displayName: 'Ana', photoURL: '', organizationId: 'o1' },
}));
const organization = vi.hoisted(() => ({ organizationId: 'o1', name: 'Acme', ownerId: 'u1', members: [] }));
const toast = vi.hoisted(() =>
  Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    loading: vi.fn(() => 'toast-id'),
  }),
);

vi.mock('sonner', () => ({ toast }));
vi.mock('@/hooks/useCall', () => ({
  useCall: () => ({ actions: { startMeeting }, state: callState }),
}));
vi.mock('@/services/webrtc/mediaUtils', () => ({ isMediaSupported: () => true }));
vi.mock('@/context/AuthContext', () => ({
  useAuth: () => authValue,
}));
vi.mock('@/context/OrganizationContext', () => ({
  useOrganization: () => ({
    organization,
    isAdmin: org.isAdmin,
    isViewer: org.isViewer,
  }),
}));
vi.mock('@/services/supabase', () => {
  const chain: Record<string, unknown> = {};
  for (const k of ['from', 'select', 'eq', 'in']) chain[k] = () => chain;
  chain.maybeSingle = () => Promise.resolve({ data: null });
  chain.then = (r: (v: unknown) => unknown) => Promise.resolve({ data: [] }).then(r);
  return { supabase: chain };
});
const db = vi.hoisted(() => ({ addComment: vi.fn(), updateTask: vi.fn().mockResolvedValue(undefined) }));
const upload = vi.hoisted(() => vi.fn());
const comments = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock('@/services/supabase/database', () => ({
  addCommentWithGlobalSync: db.addComment,
  updateTask: db.updateTask,
  deleteComment: vi.fn(),
  deleteCommentDraft: vi.fn(),
  getCommentDraft: vi.fn().mockResolvedValue(''),
  getTaskComments: vi.fn(async () => comments.list),
  markNotificationsReadByTask: vi.fn().mockResolvedValue(undefined),
  notifyTaskCommentMentions: vi.fn(),
  subscribeToComments: (_t: string, _o: string, cb: (c: unknown[]) => void) => {
    cb(comments.list);
    return () => undefined;
  },
  upsertCommentDraft: vi.fn(),
  verifyTaskLockPin: vi.fn(),
  createNotification: vi.fn(),
}));
vi.mock('@/services/supabase/storage', () => ({ uploadCommentAttachment: upload }));
vi.mock('@/hooks/useActivity', () => ({ useTaskActivity: () => ({ events: [], loading: false }) }));
vi.mock('@/services/ai', () => ({
  isAIEnabled: () => false,
  expandDescription: vi.fn(),
  refineDescription: vi.fn(),
  suggestPriorityAndDueDate: vi.fn(),
  generateTitle: vi.fn(),
  summarizeCommentThread: vi.fn(),
  decomposeTask: vi.fn(),
  AIError: class extends Error {},
}));
vi.mock('@/components/onboarding/OnboardingChecklist', () => ({ markOnboardingAi: vi.fn() }));
vi.mock('@/components/expenses/TaskExpensesPanel', () => ({ TaskExpensesPanel: () => null }));
vi.mock('@/components/kanban/MoveTaskDialog', () => ({ MoveTaskDialogWithProjects: () => null }));

import { TaskModal } from '@/components/kanban/TaskModal';
import type { Task } from '@/types';

afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  comments.list = [];
  db.updateTask.mockResolvedValue(undefined);
  upload.mockImplementation(async (file: File) => ({ fileId: `id-${file.name}`, fileName: file.name, fileUrl: `https://files.example/${file.name}`, fileType: file.type }));
});

const task = {
  taskId: 't1', projectId: 'p1', title: 'Payroll papers', description: '', status: 'todo', priority: 'medium', dueDate: null,
  assignees: [], tags: [], subtasks: [], urgent: false, isLocked: false, position: 0,
  attachments: [{ fileId: 'old', fileName: 'contract.pdf', fileUrl: 'https://files.example/contract.pdf', fileType: 'application/pdf', uploadedBy: 'u1', uploadedAt: new Date(), size: 10 }],
  commentsCount: 0, createdBy: 'u1', createdAt: new Date(), updatedAt: new Date(), completedAt: null,
} as unknown as Task;

const open = () => render(<TaskModal open onClose={vi.fn()} task={task} projectId="p1" projectName="Website" onSave={vi.fn()} />);

describe('Attachments on a task', () => {
  it('puts the files on the task, keeps the ones there, and posts no comment', async () => {
    open();
    const input = (await screen.findByLabelText('Files for this task')) as HTMLInputElement;
    const files = [new File(['a'], 'p30-sam.pdf', { type: 'application/pdf' }), new File(['b'], 'p30-dana.pdf', { type: 'application/pdf' })];
    fireEvent.change(input, { target: { files } });
    await waitFor(() => expect(db.updateTask).toHaveBeenCalledTimes(1));
    expect(upload).toHaveBeenCalledTimes(2);
    const [taskId, change, orgId] = db.updateTask.mock.calls[0];
    expect([taskId, orgId]).toEqual(['t1', 'o1']);
    expect(change.attachments.map((a: { fileName: string }) => a.fileName)).toEqual(['contract.pdf', 'p30-sam.pdf', 'p30-dana.pdf']);
    expect(change.attachments[1]).toMatchObject({ uploadedBy: 'u1', size: 1, fileUrl: 'https://files.example/p30-sam.pdf' });
    expect(Object.keys(change)).toEqual(['attachments']);
    expect(db.addComment).not.toHaveBeenCalled();
    // Shown at once in the list.
    const list = screen.getByRole('region', { name: 'Attachments' });
    expect(list.textContent).toContain('p30-sam.pdf');
    expect(list.textContent).toContain('p30-dana.pdf');
  });

  it("the Attach button opens the task's own file picker, not the comment box", async () => {
    open();
    const picker = (await screen.findByLabelText('Files for this task')) as HTMLInputElement;
    const clicked = vi.spyOn(picker, 'click').mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Attach files to this task' }));
    expect(clicked).toHaveBeenCalled();
  });

  it('says so when a file could not be saved on the task, and keeps nothing half-done', async () => {
    db.updateTask.mockRejectedValue(new Error('permission denied for table tasks'));
    open();
    fireEvent.change(await screen.findByLabelText('Files for this task'), { target: { files: [new File(['a'], 'x.pdf', { type: 'application/pdf' })] } });
    await waitFor(() => expect(toast.error.mock.calls.map((c: unknown[]) => c[0])).toContain('The files could not be attached. Please try again.'));
    expect(screen.getByRole('region', { name: 'Attachments' }).textContent).not.toContain('x.pdf');
    expect(db.addComment).not.toHaveBeenCalled();
  });
});

describe('Attachments and comments stay apart', () => {
  it('a file sent with a comment stays in the comment, and is not listed under Attachments', async () => {
    comments.list = [{
      commentId: 'c1', taskId: 't1', projectId: 'p1', userId: 'u1', displayName: 'Ana', photoURL: '', text: 'Here are the payslips',
      createdAt: new Date(), attachments: [{ fileId: 'cf1', fileName: 'payslip-dana.pdf', fileUrl: 'https://files.example/payslip-dana.pdf', fileType: 'application/pdf' }],
    }];
    open();
    const list = await screen.findByRole('region', { name: 'Attachments' });
    await waitFor(() => expect(list.textContent).toContain('contract.pdf'));
    expect(list.textContent).not.toContain('payslip-dana.pdf');
    // The count is the task's own files only.
    expect(list.textContent).toMatch(/Attachments\s*1/);
  });
});
