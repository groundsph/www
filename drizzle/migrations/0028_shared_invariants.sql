-- Shared database invariants (ADR 0006). Additive only: one CHECK constraint
-- plus triggers that own the counters both applications previously maintained
-- in TypeScript. Every statement is re-runnable so a failed rehearsal can be
-- retried without leaving a half-applied state.

-- Roles are a single column on the Better Auth user row: four values, default
-- 'user', never null. Existing nulls are folded into the default before the
-- NOT NULL constraint is applied.
ALTER TABLE "user" ALTER COLUMN "role" SET DEFAULT 'user';--> statement-breakpoint
UPDATE "user" SET "role" = 'user' WHERE "role" IS NULL;--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "role" SET NOT NULL;--> statement-breakpoint
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'user_role_check'
          AND conrelid = '"user"'::regclass
    ) THEN
        ALTER TABLE "user"
            ADD CONSTRAINT "user_role_check"
            CHECK ("role" IN ('user', 'writer', 'moderator', 'admin'));
    END IF;
END
$$;--> statement-breakpoint

-- cafes.price_level: derived from the average price of available menu items
-- once a cafe has at least five of them (utils/price-level.ts). Only the
-- database computes it now; the trigger fires on every menu write and only
-- touches the row when the computed level differs.
CREATE OR REPLACE FUNCTION public.recalculate_cafe_price_level(p_cafe_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_count integer;
    v_average double precision;
    v_level public.price_level;
BEGIN
    SELECT count(*), avg(i.price::double precision)
      INTO v_count, v_average
      FROM public.cafe_menu_items i
     WHERE i.cafe_id = p_cafe_id
       AND i.is_available IS TRUE;

    IF v_count < 5 THEN
        RETURN;
    END IF;

    v_level := CASE
        WHEN v_average >= 400 THEN 'luxury'::public.price_level
        WHEN v_average >= 250 THEN 'premium'::public.price_level
        WHEN v_average >= 150 THEN 'mid'::public.price_level
        WHEN v_average >= 0 THEN 'budget'::public.price_level
        ELSE 'luxury'::public.price_level
    END;

    UPDATE public.cafes
       SET price_level = v_level
     WHERE id = p_cafe_id
       AND price_level IS DISTINCT FROM v_level;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.trigger_recalculate_cafe_price_level()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        PERFORM public.recalculate_cafe_price_level(OLD.cafe_id);
        RETURN OLD;
    ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.cafe_id IS DISTINCT FROM OLD.cafe_id THEN
            PERFORM public.recalculate_cafe_price_level(OLD.cafe_id);
        END IF;
        PERFORM public.recalculate_cafe_price_level(NEW.cafe_id);
        RETURN NEW;
    ELSE
        PERFORM public.recalculate_cafe_price_level(NEW.cafe_id);
        RETURN NEW;
    END IF;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_cafe_menu_items_price_level ON public.cafe_menu_items;--> statement-breakpoint
CREATE TRIGGER trg_cafe_menu_items_price_level
    AFTER INSERT OR UPDATE OR DELETE ON public.cafe_menu_items
    FOR EACH ROW EXECUTE FUNCTION public.trigger_recalculate_cafe_price_level();--> statement-breakpoint

-- discount_campaigns.current_redemptions: the count of immutable redemption
-- logs linked to the campaign. Recomputing from the logs removes the read-
-- modify-write race that let campaigns oversell.
CREATE OR REPLACE FUNCTION public.recalculate_campaign_redemptions(p_campaign_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_count integer;
BEGIN
    SELECT count(*)
      INTO v_count
      FROM public.voucher_redemption_logs l
     WHERE l.campaign_id = p_campaign_id;

    UPDATE public.discount_campaigns
       SET current_redemptions = v_count
     WHERE id = p_campaign_id
       AND current_redemptions IS DISTINCT FROM v_count;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.trigger_recalculate_campaign_redemptions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        PERFORM public.recalculate_campaign_redemptions(OLD.campaign_id);
        RETURN OLD;
    ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.campaign_id IS DISTINCT FROM OLD.campaign_id THEN
            PERFORM public.recalculate_campaign_redemptions(OLD.campaign_id);
        END IF;
        PERFORM public.recalculate_campaign_redemptions(NEW.campaign_id);
        RETURN NEW;
    ELSE
        PERFORM public.recalculate_campaign_redemptions(NEW.campaign_id);
        RETURN NEW;
    END IF;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_voucher_redemption_logs_campaign_redemptions ON public.voucher_redemption_logs;--> statement-breakpoint
CREATE TRIGGER trg_voucher_redemption_logs_campaign_redemptions
    AFTER INSERT OR UPDATE OR DELETE ON public.voucher_redemption_logs
    FOR EACH ROW EXECUTE FUNCTION public.trigger_recalculate_campaign_redemptions();--> statement-breakpoint

-- reviews.likes_count: count of 'like' rows in review_interactions.
CREATE OR REPLACE FUNCTION public.recalculate_review_likes_count(p_review_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_count integer;
BEGIN
    SELECT count(*)
      INTO v_count
      FROM public.review_interactions i
     WHERE i.review_id = p_review_id
       AND i.interaction_type = 'like';

    UPDATE public.reviews
       SET likes_count = v_count
     WHERE id = p_review_id
       AND likes_count IS DISTINCT FROM v_count;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.trigger_recalculate_review_likes_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        PERFORM public.recalculate_review_likes_count(OLD.review_id);
        RETURN OLD;
    ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.review_id IS DISTINCT FROM OLD.review_id
           OR NEW.interaction_type IS DISTINCT FROM OLD.interaction_type THEN
            PERFORM public.recalculate_review_likes_count(OLD.review_id);
        END IF;
        PERFORM public.recalculate_review_likes_count(NEW.review_id);
        RETURN NEW;
    ELSE
        PERFORM public.recalculate_review_likes_count(NEW.review_id);
        RETURN NEW;
    END IF;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_review_interactions_review_likes ON public.review_interactions;--> statement-breakpoint
CREATE TRIGGER trg_review_interactions_review_likes
    AFTER INSERT OR UPDATE OR DELETE ON public.review_interactions
    FOR EACH ROW EXECUTE FUNCTION public.trigger_recalculate_review_likes_count();--> statement-breakpoint

-- collections.likes_count: count of collection_likes rows.
CREATE OR REPLACE FUNCTION public.recalculate_collection_likes_count(p_collection_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_count integer;
BEGIN
    SELECT count(*)
      INTO v_count
      FROM public.collection_likes l
     WHERE l.collection_id = p_collection_id;

    UPDATE public.collections
       SET likes_count = v_count
     WHERE id = p_collection_id
       AND likes_count IS DISTINCT FROM v_count;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.trigger_recalculate_collection_likes_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        PERFORM public.recalculate_collection_likes_count(OLD.collection_id);
        RETURN OLD;
    ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.collection_id IS DISTINCT FROM OLD.collection_id THEN
            PERFORM public.recalculate_collection_likes_count(OLD.collection_id);
        END IF;
        PERFORM public.recalculate_collection_likes_count(NEW.collection_id);
        RETURN NEW;
    ELSE
        PERFORM public.recalculate_collection_likes_count(NEW.collection_id);
        RETURN NEW;
    END IF;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_collection_likes_collection_likes ON public.collection_likes;--> statement-breakpoint
CREATE TRIGGER trg_collection_likes_collection_likes
    AFTER INSERT OR UPDATE OR DELETE ON public.collection_likes
    FOR EACH ROW EXECUTE FUNCTION public.trigger_recalculate_collection_likes_count();--> statement-breakpoint

-- cafe_crawls.likes_count: count of cafe_crawl_likes rows.
CREATE OR REPLACE FUNCTION public.recalculate_cafe_crawl_likes_count(p_crawl_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_count integer;
BEGIN
    SELECT count(*)
      INTO v_count
      FROM public.cafe_crawl_likes l
     WHERE l.crawl_id = p_crawl_id;

    UPDATE public.cafe_crawls
       SET likes_count = v_count
     WHERE id = p_crawl_id
       AND likes_count IS DISTINCT FROM v_count;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.trigger_recalculate_cafe_crawl_likes_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        PERFORM public.recalculate_cafe_crawl_likes_count(OLD.crawl_id);
        RETURN OLD;
    ELSIF TG_OP = 'UPDATE' THEN
        IF NEW.crawl_id IS DISTINCT FROM OLD.crawl_id THEN
            PERFORM public.recalculate_cafe_crawl_likes_count(OLD.crawl_id);
        END IF;
        PERFORM public.recalculate_cafe_crawl_likes_count(NEW.crawl_id);
        RETURN NEW;
    ELSE
        PERFORM public.recalculate_cafe_crawl_likes_count(NEW.crawl_id);
        RETURN NEW;
    END IF;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_cafe_crawl_likes_cafe_crawl_likes ON public.cafe_crawl_likes;--> statement-breakpoint
CREATE TRIGGER trg_cafe_crawl_likes_cafe_crawl_likes
    AFTER INSERT OR UPDATE OR DELETE ON public.cafe_crawl_likes
    FOR EACH ROW EXECUTE FUNCTION public.trigger_recalculate_cafe_crawl_likes_count();--> statement-breakpoint

-- Guards: the counter columns are trigger-owned, so a direct write that tries
-- to set them is rejected rather than silently drifting. Internal recomputes
-- run at trigger nesting depth >= 2 and pass.
CREATE OR REPLACE FUNCTION public.guard_reviews_likes_count()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.likes_count IS NOT NULL AND NEW.likes_count <> 0 THEN
            RAISE EXCEPTION 'reviews.likes_count is maintained by a database trigger'
                USING ERRCODE = 'check_violation';
        END IF;
    ELSIF NEW.likes_count IS DISTINCT FROM OLD.likes_count
          AND pg_trigger_depth() <= 1 THEN
        RAISE EXCEPTION 'reviews.likes_count is maintained by a database trigger'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_reviews_likes_count_guard ON public.reviews;--> statement-breakpoint
CREATE TRIGGER trg_reviews_likes_count_guard
    BEFORE INSERT OR UPDATE ON public.reviews
    FOR EACH ROW EXECUTE FUNCTION public.guard_reviews_likes_count();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.guard_collections_likes_count()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.likes_count IS NOT NULL AND NEW.likes_count <> 0 THEN
            RAISE EXCEPTION 'collections.likes_count is maintained by a database trigger'
                USING ERRCODE = 'check_violation';
        END IF;
    ELSIF NEW.likes_count IS DISTINCT FROM OLD.likes_count
          AND pg_trigger_depth() <= 1 THEN
        RAISE EXCEPTION 'collections.likes_count is maintained by a database trigger'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_collections_likes_count_guard ON public.collections;--> statement-breakpoint
CREATE TRIGGER trg_collections_likes_count_guard
    BEFORE INSERT OR UPDATE ON public.collections
    FOR EACH ROW EXECUTE FUNCTION public.guard_collections_likes_count();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.guard_cafe_crawls_likes_count()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.likes_count IS NOT NULL AND NEW.likes_count <> 0 THEN
            RAISE EXCEPTION 'cafe_crawls.likes_count is maintained by a database trigger'
                USING ERRCODE = 'check_violation';
        END IF;
    ELSIF NEW.likes_count IS DISTINCT FROM OLD.likes_count
          AND pg_trigger_depth() <= 1 THEN
        RAISE EXCEPTION 'cafe_crawls.likes_count is maintained by a database trigger'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_cafe_crawls_likes_count_guard ON public.cafe_crawls;--> statement-breakpoint
CREATE TRIGGER trg_cafe_crawls_likes_count_guard
    BEFORE INSERT OR UPDATE ON public.cafe_crawls
    FOR EACH ROW EXECUTE FUNCTION public.guard_cafe_crawls_likes_count();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.guard_campaign_redemptions()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.current_redemptions IS NOT NULL AND NEW.current_redemptions <> 0 THEN
            RAISE EXCEPTION 'discount_campaigns.current_redemptions is maintained by a database trigger'
                USING ERRCODE = 'check_violation';
        END IF;
    ELSIF NEW.current_redemptions IS DISTINCT FROM OLD.current_redemptions
          AND pg_trigger_depth() <= 1 THEN
        RAISE EXCEPTION 'discount_campaigns.current_redemptions is maintained by a database trigger'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_discount_campaigns_redemptions_guard ON public.discount_campaigns;--> statement-breakpoint
CREATE TRIGGER trg_discount_campaigns_redemptions_guard
    BEFORE INSERT OR UPDATE ON public.discount_campaigns
    FOR EACH ROW EXECUTE FUNCTION public.guard_campaign_redemptions();--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.guard_cafes_price_level()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
    v_count integer;
    v_average double precision;
    v_expected public.price_level;
BEGIN
    SELECT count(*), avg(i.price::double precision)
      INTO v_count, v_average
      FROM public.cafe_menu_items i
     WHERE i.cafe_id = NEW.id
       AND i.is_available IS TRUE;

    IF v_count >= 5 THEN
        v_expected := CASE
            WHEN v_average >= 400 THEN 'luxury'::public.price_level
            WHEN v_average >= 250 THEN 'premium'::public.price_level
            WHEN v_average >= 150 THEN 'mid'::public.price_level
            WHEN v_average >= 0 THEN 'budget'::public.price_level
            ELSE 'luxury'::public.price_level
        END;
        IF NEW.price_level IS DISTINCT FROM v_expected THEN
            RAISE EXCEPTION 'cafes.price_level is maintained by a database trigger'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_cafes_price_level_guard ON public.cafes;--> statement-breakpoint
CREATE TRIGGER trg_cafes_price_level_guard
    BEFORE INSERT OR UPDATE ON public.cafes
    FOR EACH ROW EXECUTE FUNCTION public.guard_cafes_price_level();
