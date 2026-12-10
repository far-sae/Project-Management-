import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import {
  CheckCircle2, ExternalLink, ListTodo, Loader2, Mail, Phone, RefreshCw, Send, SkipForward, Users,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { ConfirmSend } from '@/components/common/ConfirmSend';
import { CallDialog } from '@/components/crmHub/CallDialog';
import { useAuth } from '@/context/AuthContext';
import { useOrganization } from '@/context/OrganizationContext';
import { useCalling } from '@/hooks/useCalling';
import { publicMessage } from '@/lib/publicError';
import { stepKindLabel } from '@/lib/email/sequenceView';
import {
  completeTask, draftFor, linkedinLink, listOpenTasks, listUpcomingTasks, taskBuckets,
  type SequenceTask, type TaskKind, type TaskOutcome, type UpcomingTask,
} from '@/services/supabase/sequenceTasks';
import { RichTextEditor } from './RichTextEditor';
import { ActivityPaged } from '@/components/crmHub/ActivityPaged';
import { usePagedList } from '@/hooks/usePagedList';

interface TasksTabProps {
  orgId: string;
  workspaceId: string | null;
}

const KIND_ICON: Record<TaskKind, React.ReactNode> = {
  call: <Phone className="h-4 w-4" aria-hidden />,
  manual_email: <Mail className="h-4 w-4" aria-hidden />,
  todo: <ListTodo className="h-4 w-4" aria-hidden />,
  linkedin: <Users className="h-4 w-4" aria-hidden />,
};

/**
 * One part of the tasks (Overdue, Today, Later, Coming up), ten at a time.
 * Pages only: a task is due on a day still to come as often as not, and the
 * day box only goes up to today.
 */
function PagedPart<T>({ rows, label, resetKey, children }: {
  rows: T[];
  label: string;
  resetKey: string;
  children: (shown: T[]) => React.ReactNode;
}) {
  const pages = usePagedList(rows, { key: resetKey });
  return (
    <ActivityPaged pages={pages} what={{ pagesLabel: label, nothingOn: () => '' }} dayPicker={false} inset={false}>
      {children(pages.shown)}
    </ActivityPaged>
  );
}

/**
 * What the sequences hand to people: calls to make, emails to write and
 * check, to-dos and LinkedIn reminders. Doing one moves the lead on to the
 * next step of their sequence.
 */
export const TasksTab: React.FC<TasksTabProps> = ({ orgId, workspaceId }) => {
  const { user } = useAuth();
  const { isOwner } = useOrganization();
  const calling = useCalling();
  const userId = user?.userId ?? null;
  const [everyone, setEveryone] = useState(false);
  const [tasks, setTasks] = useState<SequenceTask[]>([]);
  const [coming, setComing] = useState<UpcomingTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [calling_, setCalling] = useState<SequenceTask | null>(null);
  const [writing, setWriting] = useState<SequenceTask | null>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [askSend, setAskSend] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!orgId) return;
    setLoading(true);
    try {
      const [open, later] = await Promise.all([
        listOpenTasks({ orgId, workspaceId, userId, everyone: isOwner && everyone }),
        listUpcomingTasks(orgId, workspaceId).catch(() => [] as UpcomingTask[]),
      ]);
      setTasks(open);
      setComing(later);
    } catch (err) {
      toast.error(publicMessage(err, 'Could not load the tasks'));
    } finally {
      setLoading(false);
    }
  }, [orgId, workspaceId, userId, isOwner, everyone]);

  useEffect(() => { void load(); }, [load]);

  const buckets = useMemo(() => taskBuckets(tasks), [tasks]);
  /** Another workspace, or Mine / Everyone's: every part starts again at its first page. */
  const pagesKey = `${orgId}|${workspaceId ?? ''}|${everyone ? 'all' : 'mine'}`;

  const finish = async (task: SequenceTask, outcome: TaskOutcome, words: { subject?: string; bodyHtml?: string } = {}) => {
    setBusy(task.id);
    try {
      await completeTask(task.id, outcome, { ...words, note: notes[task.id] ?? '' });
      toast.success(outcome === 'sent' ? 'Email is on its way' : outcome === 'skipped' ? 'Task skipped' : 'Task done');
      setTasks((prev) => prev.filter((t) => t.id !== task.id));
      setWriting(null);
    } catch (err) {
      toast.error(publicMessage(err, 'Could not finish the task'));
    } finally {
      setBusy(null);
    }
  };

  const startWriting = (task: SequenceTask) => {
    const draft = draftFor({ stepIndex: task.stepIndex, subject: task.stepSubject, bodyHtml: task.stepBody }, task.firstSubject, task.mergeData);
    setSubject(draft.subject);
    setBody(draft.bodyHtml);
    setWriting(task);
  };

  const callButton = (task: SequenceTask) => {
    if (!task.phone) {
      return <Button size="sm" variant="outline" disabled>No phone number</Button>;
    }
    if (calling.inApp) {
      return (
        <Button size="sm" aria-label={`Call ${task.personName}`} onClick={() => setCalling(task)}>
          <Phone className="mr-1.5 h-4 w-4" />Call
        </Button>
      );
    }
    // Calling from the app is not open to this person: the phone's own app rings the number.
    return (
      <Button size="sm" asChild>
        <a href={`tel:${task.phone}`} aria-label={`Call ${task.personName}`}><Phone className="mr-1.5 h-4 w-4" />Call</a>
      </Button>
    );
  };

  const row = (task: SequenceTask) => (
    <li key={task.id} className="rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="gap-1">{KIND_ICON[task.kind]}{stepKindLabel(task.kind)}</Badge>
            <p className="font-medium">{task.personName}</p>
            {task.personName !== task.personEmail && <p className="text-xs text-muted-foreground">{task.personEmail}</p>}
          </div>
          <p className="text-xs text-muted-foreground">
            {task.sequenceName} · Step {task.stepIndex + 1} · Due {format(task.dueAt, 'MMM d, HH:mm')}
          </p>
          {task.note && <p className="text-sm">{task.note}</p>}
          {task.kind === 'call' && task.phone && <p className="text-xs text-muted-foreground">{task.phone}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {task.kind === 'call' && callButton(task)}
          {task.kind === 'manual_email' && (
            <Button size="sm" onClick={() => startWriting(task)}><Mail className="mr-1.5 h-4 w-4" />Write &amp; send</Button>
          )}
          {task.kind === 'linkedin' && (
            <Button size="sm" variant="outline" asChild>
              <a href={linkedinLink(task.linkedinUrl, task.personName)} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="mr-1.5 h-4 w-4" />Open LinkedIn
              </a>
            </Button>
          )}
          {task.kind !== 'manual_email' && (
            <Button size="sm" variant="outline" disabled={busy === task.id} onClick={() => void finish(task, 'done')}>
              {busy === task.id ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-1.5 h-4 w-4" />}
              Mark done
            </Button>
          )}
          <Button size="sm" variant="ghost" disabled={busy === task.id} onClick={() => void finish(task, 'skipped')}>
            <SkipForward className="mr-1.5 h-4 w-4" />Skip
          </Button>
        </div>
      </div>
      {task.kind !== 'manual_email' && (
        <Input
          className="mt-2 h-8 text-sm"
          aria-label={`Note for ${task.personName}`}
          placeholder="Note (optional): what happened"
          value={notes[task.id] ?? ''}
          onChange={(e) => setNotes((prev) => ({ ...prev, [task.id]: e.target.value }))}
        />
      )}
    </li>
  );

  const section = (title: string, list: SequenceTask[], pagesLabel: string, tone?: string) => (
    <section className="space-y-2">
      <h3 className={`text-sm font-semibold ${tone ?? ''}`}>{title} ({list.length})</h3>
      {list.length === 0
        ? <p className="text-sm text-muted-foreground">Nothing here.</p>
        : (
          <PagedPart rows={list} label={pagesLabel} resetKey={pagesKey}>
            {(shown) => <ul className="space-y-2">{shown.map(row)}</ul>}
          </PagedPart>
        )}
    </section>
  );

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
        <div>
          <CardTitle>Tasks</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            Calls, emails to write, to-dos and LinkedIn reminders from your sequences. Doing one moves the person to the next step.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isOwner && (
            <div className="flex rounded-md border border-border p-0.5" role="group" aria-label="Whose tasks">
              <Button size="sm" variant={everyone ? 'ghost' : 'secondary'} onClick={() => setEveryone(false)}>Mine</Button>
              <Button size="sm" variant={everyone ? 'secondary' : 'ghost'} onClick={() => setEveryone(true)}>Everyone&apos;s</Button>
            </div>
          )}
          <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
            {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Refresh
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-6">
        {loading && tasks.length === 0 ? (
          <div className="py-12 text-center text-muted-foreground"><Loader2 className="mx-auto h-8 w-8 animate-spin" /></div>
        ) : (
          <>
            {buckets.overdue.length > 0 && section('Overdue', buckets.overdue, 'Pages of overdue tasks', 'text-destructive')}
            {section('Today', buckets.today, 'Pages of tasks for today')}
            {buckets.upcoming.length > 0 && section('Later', buckets.upcoming, 'Pages of later tasks')}
            <section className="space-y-2">
              <h3 className="text-sm font-semibold">Coming up ({coming.length})</h3>
              {coming.length === 0 ? (
                <p className="text-sm text-muted-foreground">No tasks are coming up.</p>
              ) : (
                <PagedPart rows={coming} label="Pages of tasks coming up" resetKey={pagesKey}>
                  {(shown) => (
                    <ul className="divide-y divide-border rounded-lg border border-border">
                      {shown.map((c) => (
                        <li key={`${c.enrollmentId}:${c.stepIndex}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                          <span className="flex items-center gap-2">{KIND_ICON[c.kind]}{stepKindLabel(c.kind)} · {c.personName}</span>
                          <span className="text-xs text-muted-foreground">{c.sequenceName} · {format(c.dueAt, 'MMM d, HH:mm')}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </PagedPart>
              )}
            </section>
          </>
        )}
      </CardContent>

      {calling_ && (
        <CallDialog
          open
          onOpenChange={(open) => { if (!open) setCalling(null); }}
          name={calling_.personName}
          phone={calling_.phone ?? ''}
          target={calling_.contactId ? { contactId: calling_.contactId } : { workspaceId: workspaceId ?? '' }}
          setup={calling.setup}
        />
      )}

      <Dialog open={writing !== null} onOpenChange={(open) => { if (!open) setWriting(null); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Email to {writing?.personName}</DialogTitle>
            <DialogDescription>
              Check the words, change what you like, then send. It goes from the same mailbox as the emails before it, in the same thread.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="task-email-subject">Subject</Label>
              <Input id="task-email-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Message</Label>
              <RichTextEditor value={body} onChange={setBody} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setWriting(null)}>Back</Button>
            <Button
              disabled={!subject.trim() || !body.replace(/<[^>]*>/g, '').trim() || busy === writing?.id}
              onClick={() => setAskSend(true)}
            >
              {busy === writing?.id ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}Send
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmSend
        open={askSend}
        onOpenChange={setAskSend}
        to={writing ? `${writing.personName} (${writing.personEmail})` : ''}
        what={subject}
        onYes={() => { if (writing) void finish(writing, 'sent', { subject, bodyHtml: body }); }}
      />
    </Card>
  );
};

export default TasksTab;
