-- 288_social_ad_views.sql
-- Views from ads against normal views, for the Analytics tab of the Social
-- page ("From ads vs normal").
--
--   social_feed_posts   ad_views, organic_views: of each post, the views that
--                       came from ads and the ones that came the normal way,
--                       only where the platform says which is which (today:
--                       Facebook videos, paid and organic 3-second views).
--                       Null: the platform did not say. Nothing is guessed.
--
-- Before this file is run the server keeps everything else as before, and the
-- tab works the split out of the raw numbers it already keeps (metrics).
--
-- Safe to run more than once. It changes nothing when the autopilot's tables
-- (207) are not there yet.

set search_path = public;

do $do$
begin
  if to_regclass('public.social_feed_posts') is null then
    raise notice 'The autopilot tables (207) are not there yet: nothing was changed. Run 207_social_autopilot.sql first, then this file again.';
    return;
  end if;

  execute 'alter table public.social_feed_posts add column if not exists ad_views bigint';
  execute 'alter table public.social_feed_posts add column if not exists organic_views bigint';
  execute 'alter table public.social_feed_posts drop constraint if exists social_feed_posts_ad_views_check';
  execute $q$alter table public.social_feed_posts add constraint social_feed_posts_ad_views_check
    check ((ad_views is null or ad_views >= 0) and (organic_views is null or organic_views >= 0))$q$;
end
$do$;

notify pgrst, 'reload schema';
