-- Contract step of the identity migration (ticket 18):
-- drop `profiles` and the triggers/functions that managed it, the empty
-- Supabase `auth.users` table, the two dead Supabase statistics functions,
-- and the unused `vector` extension.
--
-- Reviewed destructive SQL. Run inside a transaction with ON_ERROR_STOP.
-- Apply to the DEV database only through scripts/contract-drop-profiles.ts
-- (which refuses any database whose pathname is not exactly `dev`).
-- Production execution is deferred until after the website cutover is deployed.

-- Surviving invariant trigger on reviews: write user.stats instead of the
-- removed profiles.stats. Present on production/rehearsal, absent on dev.
DO $update_user_stats$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname = 'update_user_stats'
    ) THEN
        EXECUTE $fn$
CREATE OR REPLACE FUNCTION public.update_user_stats()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $body$
DECLARE
    target_user_id UUID;
    new_total_photos INTEGER;
    new_total_reviews INTEGER;
BEGIN
    -- Determine the user_id to update (handle INSERT, UPDATE, DELETE)
    target_user_id := COALESCE(NEW.user_id, OLD.user_id);

    -- Calculate total photos (sum of images array length)
    SELECT COALESCE(SUM(jsonb_array_length(to_jsonb(images))), 0)
    INTO new_total_photos
    FROM public.reviews
    WHERE user_id = target_user_id
    AND status = 'published'
    AND images IS NOT NULL;

    -- Calculate total reviews (count of reviews)
    SELECT COUNT(*)
    INTO new_total_reviews
    FROM public.reviews
    WHERE user_id = target_user_id
    AND status = 'published';

    -- Update the authentication table's profile stats column.
    UPDATE public."user"
    SET stats = COALESCE(stats, '{}'::jsonb) || jsonb_build_object(
        'total_photos', new_total_photos,
        'total_reviews', new_total_reviews
    )
    WHERE id = target_user_id;

    RETURN NULL;
END;
$body$;
$fn$;
    END IF;
END
$update_user_stats$;

-- The two triggers that kept the shadow table in step, and their functions.
DROP TRIGGER IF EXISTS on_auth_user_created ON public."user";
DROP TRIGGER IF EXISTS on_auth_user_deleted ON public."user";
DROP FUNCTION IF EXISTS public.handle_new_user();
DROP FUNCTION IF EXISTS public.handle_user_deleted();

-- The shadow table itself. Its own constraints, indexes and the triggers
-- set_updated_at_profiles and trigger_queue_avatar_deletion drop with it.
DROP TABLE IF EXISTS public.profiles;

-- Dead Supabase-era admin statistics functions that read auth.users and
-- storage.objects.
DROP FUNCTION IF EXISTS public.admin_get_stats();
DROP FUNCTION IF EXISTS public.get_admin_stats();

-- Empty Supabase authentication table.
DROP TABLE IF EXISTS auth.users;

-- Unused pgvector extension (no vector columns, indexes or non-extension
-- dependants verified on the target).
DROP EXTENSION IF EXISTS vector;
