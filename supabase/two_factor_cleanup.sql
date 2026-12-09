-- Optional, run once by the app owner in the Supabase SQL editor.
--
-- Two-factor is now kept by the login server itself (Supabase Auth MFA): the
-- secret of the authenticator app never touches our own tables.
--
-- The older home-made version kept each person's secret in public.user_mfa,
-- as plain text, and was never asked for at log-in. Those rows are of no use
-- any more and are better not kept. This removes them. Nobody is logged out
-- and nothing else changes; a person who had the old version switched on
-- sets two-factor up again in Settings -> Two-factor.
--
-- It only deletes rows of that one table. Run it when you are ready.

delete from public.user_mfa;
