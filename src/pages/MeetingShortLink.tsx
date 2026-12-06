// A meeting's short link, taskcalendar.co.uk/m/abc-defg-hij (like a Google Meet link):
// the database gives the meeting's own join link for that code, and the guest goes there.
// Public: the person opening it is usually not signed in.
import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Loader2, VideoOff } from 'lucide-react';
import { supabase } from '@/services/supabase/config';

const CODE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
/** Only this app's own join page, so a short link can never send anybody to another site. */
const JOIN = /^https:\/\/taskcalendar\.co\.uk(\/join\/[A-Za-z0-9_.-]{20,4096})$/;

export const MeetingShortLinkPage: React.FC = () => {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!CODE.test(code)) { setFailed(true); return; }
    let alive = true;
    void (async () => {
      try {
        const { data, error } = await supabase.rpc('meeting_join_link', { p_code: code });
        const path = !error && typeof data === 'string' ? JOIN.exec(data)?.[1] : undefined;
        if (!alive) return;
        if (path) navigate(path, { replace: true });
        else setFailed(true);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => { alive = false; };
  }, [code, navigate]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      {failed ? (
        <div className="flex max-w-sm flex-col items-center gap-3 text-center">
          <VideoOff className="h-8 w-8 text-muted-foreground" aria-hidden />
          <h1 className="text-lg font-semibold text-foreground">This meeting link does not work any more</h1>
          <p className="text-sm text-muted-foreground">
            The meeting may have ended or been cancelled, or the link was copied wrong. Ask the person who invited you for a new link.
          </p>
        </div>
      ) : (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Opening the meeting
        </p>
      )}
    </main>
  );
};

export default MeetingShortLinkPage;
