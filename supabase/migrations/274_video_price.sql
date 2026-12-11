-- 274: AI video price, 20 → 25 credits a second.
--
-- Videos can now be up to 30 seconds long. The longer ones are made with a
-- dearer model, so the price a second goes up to keep the agreed margin
-- (decided by the owner on 2026-12-11). An 8-second video costs 200 credits,
-- a 30-second video 750.
--
-- Safe to run more than once.

update public.credit_costs set credits = 25 where action = 'social_video_second';
