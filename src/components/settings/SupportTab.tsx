import React, { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { Loader2, Send } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ConfirmSend } from '@/components/common/ConfirmSend';
import { errorSentence, loadSupportInfo, sendSupportMessage } from '@/services/connectors';

/**
 * Settings → Contact us: a short message to the people who run TaskCalendar.
 * The person's name and email come from their account; the answer comes by
 * email. "Send" asks first, as every send in the app does.
 */

const SUBJECT_MAX = 150;
const MESSAGE_MAX = 5000;

export const SupportTab: React.FC<{ name: string; email: string; organization?: string }> = ({ name, email, organization }) => {
  const id = useId();
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [page, setPage] = useState('');
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [supportEmail, setSupportEmail] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    loadSupportInfo().then((info) => { if (live) setSupportEmail(info.email); }).catch(() => { /* the address is a nice extra */ });
    return () => { live = false; };
  }, []);

  const ready = subject.trim() !== '' && message.trim() !== '' && message.length <= MESSAGE_MAX;

  const send = async () => {
    setAsking(false);
    setSending(true);
    setProblem(null);
    try {
      const out = await sendSupportMessage({ subject: subject.trim(), message: message.trim(), page: page.trim() || undefined, name, organization });
      setDone(out.message || 'Thank you. We will reply by email.');
      setSubject('');
      setMessage('');
      setPage('');
    } catch (err) {
      setProblem(errorSentence(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Contact us</CardTitle>
          <CardDescription>Ask a question or tell us about a problem. We answer by email.</CardDescription>
        </CardHeader>
        <CardContent>
          {done ? (
            <div className="space-y-3">
              <p role="status" className="text-sm text-foreground">{done}</p>
              <Button variant="outline" onClick={() => setDone(null)}>Write another message</Button>
            </div>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (ready && !sending) setAsking(true);
              }}
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-name`}>Your name</Label>
                  <Input id={`${id}-name`} value={name} readOnly />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`${id}-email`}>We reply to</Label>
                  <Input id={`${id}-email`} value={email} readOnly />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-subject`}>Subject</Label>
                <Input id={`${id}-subject`} value={subject} maxLength={SUBJECT_MAX} onChange={(e) => setSubject(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-message`}>Message</Label>
                <Textarea id={`${id}-message`} rows={6} value={message} maxLength={MESSAGE_MAX} onChange={(e) => setMessage(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-page`}>What page were you on? (you can leave this empty)</Label>
                <Input id={`${id}-page`} value={page} maxLength={200} placeholder="For example: a project's board" onChange={(e) => setPage(e.target.value)} />
              </div>
              {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
              <Button type="submit" disabled={!ready || sending}>
                {sending ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}Send
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Other ways</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {supportEmail && (
            <p>Email us at <a className="font-medium text-foreground underline underline-offset-2" href={`mailto:${supportEmail}`}>{supportEmail}</a>.</p>
          )}
          <p className="flex flex-wrap gap-x-4 gap-y-1">
            <Link className="underline underline-offset-2" to="/terms">Terms</Link>
            <Link className="underline underline-offset-2" to="/privacy">Privacy</Link>
          </p>
        </CardContent>
      </Card>

      <ConfirmSend
        open={asking}
        onOpenChange={setAsking}
        title="Send this message?"
        to={supportEmail ?? 'TaskCalendar support'}
        what={subject.trim()}
        onYes={() => void send()}
      />
    </div>
  );
};

export default SupportTab;
