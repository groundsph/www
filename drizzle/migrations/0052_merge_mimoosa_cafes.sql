-- Merge the duplicate Mimoosa cafe record into the surviving record.
-- Non-destructive: association rows move to the survivor and the duplicate
-- cafe is kept, unpublished, with its own photos, menu and details. Safe to
-- run once on any database: if either slug is absent the block does nothing,
-- and every move is guarded so a rerun changes no association twice.
DO $$
DECLARE
    v_survivor uuid;
    v_duplicate uuid;
    v_collection_items jsonb;
    v_passport jsonb;
    v_average real;
    v_total integer;
    v_distribution jsonb;
    r record;
BEGIN
    SELECT id INTO v_survivor
      FROM public.cafes
     WHERE slug = 'mimosa-cat-cafe-surigao-city-surigao-del-norte';

    SELECT id INTO v_duplicate
      FROM public.cafes
     WHERE slug = 'mimoosa-cat-cafe-surigao-city-surigao-del-norte';

    IF v_survivor IS NULL OR v_duplicate IS NULL THEN
        RETURN;
    END IF;

    UPDATE public.cafes
       SET name = 'Mimoosa Cats Café',
           address_display = '2nd floor, Laugo Animal Hospital, 86 Borromeo St, Brgy. Taft, Surigao City, 8400 Surigao del Norte',
           lat = 9.789185,
           lng = 125.496947,
           email = 'mimoosacatscafe@gmail.com',
           operating_hours = '[
               {"day":"mon","open":"10:00","close":"18:30","is_closed":false,"is_24_hours":false},
               {"day":"tue","open":"10:00","close":"18:30","is_closed":false,"is_24_hours":false},
               {"day":"wed","open":"10:00","close":"18:30","is_closed":false,"is_24_hours":false},
               {"day":"thu","open":"10:00","close":"18:30","is_closed":false,"is_24_hours":false},
               {"day":"fri","open":"10:00","close":"18:30","is_closed":false,"is_24_hours":false},
               {"day":"sat","open":"10:00","close":"18:30","is_closed":false,"is_24_hours":false},
               {"day":"sun","open":"10:00","close":"18:30","is_closed":false,"is_24_hours":false}
           ]'::jsonb
     WHERE id = v_survivor;

    UPDATE public.cafes
       SET is_published = false
     WHERE id = v_duplicate;

    UPDATE public.ai_ocr_jobs
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;
    UPDATE public.ai_ocr_jobs
       SET cafe_slug = 'mimosa-cat-cafe-surigao-city-surigao-del-norte'
     WHERE cafe_slug = 'mimoosa-cat-cafe-surigao-city-surigao-del-norte';

    UPDATE public.blog_posts
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;
    UPDATE public.blog_posts
       SET tagged_cafe_ids = (
           SELECT ARRAY(
               SELECT CASE WHEN tag = v_duplicate THEN v_survivor ELSE tag END AS cafe_id
                 FROM unnest(tagged_cafe_ids) WITH ORDINALITY AS t(tag, ord)
                GROUP BY 1
                ORDER BY min(ord)
           )
       )
     WHERE tagged_cafe_ids @> ARRAY[v_duplicate];

    UPDATE public.cafe_claims
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;

    UPDATE public.cafe_crawl_items
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;

    UPDATE public.cafe_edit_suggestions
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;

    UPDATE public.cafe_page_views
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;

    UPDATE public.cafe_reports d
       SET cafe_id = v_survivor
     WHERE d.cafe_id = v_duplicate
       AND NOT EXISTS (
           SELECT 1
             FROM public.cafe_reports s
            WHERE s.cafe_id = v_survivor
              AND s.user_id = d.user_id
       );

    UPDATE public.cafe_visits d
       SET cafe_id = v_survivor
     WHERE d.cafe_id = v_duplicate
       AND NOT EXISTS (
           SELECT 1
             FROM public.cafe_visits s
            WHERE s.cafe_id = v_survivor
              AND s.user_id = d.user_id
              AND (s.visited_at AT TIME ZONE 'Asia/Manila')::date
                  = (d.visited_at AT TIME ZONE 'Asia/Manila')::date
       );

    UPDATE public.contribution_logs
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;

    UPDATE public.discount_campaigns
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;

    UPDATE public.discount_vouchers
       SET redeemed_by_cafe_id = v_survivor
     WHERE redeemed_by_cafe_id = v_duplicate;

    UPDATE public.events
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;

    UPDATE public.featured_schedules
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;

    UPDATE public.inventory_items
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;

    UPDATE public.mall_cafe_verifications
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;
    UPDATE public.mall_cafe_verifications
       SET linked_branch_id = v_survivor
     WHERE linked_branch_id = v_duplicate;

    UPDATE public.monthly_leaderboard_snapshots d
       SET cafe_id = v_survivor
     WHERE d.cafe_id = v_duplicate
       AND NOT EXISTS (
           SELECT 1
             FROM public.monthly_leaderboard_snapshots s
            WHERE s.cafe_id = v_survivor
              AND s.type = d.type
              AND s.year_month = d.year_month
              AND s.region IS NOT DISTINCT FROM d.region
              AND s.user_id IS NOT DISTINCT FROM d.user_id
       );

    UPDATE public.owner_verification_requests
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;

    UPDATE public.presence_sessions
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;

    UPDATE public.reviews
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;

    UPDATE public.visit_tokens
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;

    UPDATE public.voucher_redemption_logs
       SET cafe_id = v_survivor
     WHERE cafe_id = v_duplicate;

    FOR r IN
        SELECT id, items AS collection_items
          FROM public.collections
         WHERE items IS NOT NULL
           AND jsonb_typeof(items) = 'array'
           AND items @> jsonb_build_array(jsonb_build_object('cafeId', v_duplicate::text))
    LOOP
        WITH mapped AS (
            SELECT
                CASE
                    WHEN elem->>'cafeId' = v_duplicate::text
                    THEN jsonb_set(elem, '{cafeId}', to_jsonb(v_survivor::text))
                    ELSE elem
                END AS item,
                CASE
                    WHEN elem->>'cafeId' = v_duplicate::text THEN v_survivor::text
                    WHEN elem->>'cafeId' IS NOT NULL THEN elem->>'cafeId'
                    ELSE '__item_' || ord::text
                END AS cafe_key,
                (elem->>'cafeId' = v_survivor::text) AS was_survivor,
                ord
              FROM jsonb_array_elements(r.collection_items)
                   WITH ORDINALITY AS e(elem, ord)
        ),
        chosen AS (
            SELECT DISTINCT ON (cafe_key) item, ord
              FROM mapped
             ORDER BY cafe_key, was_survivor DESC, ord
        )
        SELECT COALESCE(jsonb_agg(item ORDER BY ord), '[]'::jsonb)
          INTO v_collection_items
          FROM chosen;

        UPDATE public.collections
           SET items = v_collection_items,
               item_count = jsonb_array_length(v_collection_items)
         WHERE id = r.id;
    END LOOP;

    FOR r IN
        SELECT id, passport AS user_passport
          FROM public."user"
         WHERE passport IS NOT NULL
    LOOP
        IF jsonb_typeof(r.user_passport) <> 'object' THEN
            CONTINUE;
        END IF;

        v_passport := r.user_passport;

        IF jsonb_typeof(v_passport->'favorite_ids') = 'array'
           AND (v_passport->'favorite_ids') ? (v_duplicate::text) THEN
            v_passport := jsonb_set(v_passport, '{favorite_ids}', (
                SELECT COALESCE(jsonb_agg(to_jsonb(entry) ORDER BY first_ord), '[]'::jsonb)
                  FROM (
                      SELECT
                          CASE
                              WHEN entry_value = v_duplicate::text THEN v_survivor::text
                              ELSE entry_value
                          END AS entry,
                          min(ord) AS first_ord
                        FROM jsonb_array_elements_text(v_passport->'favorite_ids')
                             WITH ORDINALITY AS e(entry_value, ord)
                       GROUP BY 1
                  ) deduped
            ));
        END IF;

        IF jsonb_typeof(v_passport->'wishlist_ids') = 'array'
           AND (v_passport->'wishlist_ids') ? (v_duplicate::text) THEN
            v_passport := jsonb_set(v_passport, '{wishlist_ids}', (
                SELECT COALESCE(jsonb_agg(to_jsonb(entry) ORDER BY first_ord), '[]'::jsonb)
                  FROM (
                      SELECT
                          CASE
                              WHEN entry_value = v_duplicate::text THEN v_survivor::text
                              ELSE entry_value
                          END AS entry,
                          min(ord) AS first_ord
                        FROM jsonb_array_elements_text(v_passport->'wishlist_ids')
                             WITH ORDINALITY AS e(entry_value, ord)
                       GROUP BY 1
                  ) deduped
            ));
        END IF;

        IF jsonb_typeof(v_passport->'visited_ids') = 'array'
           AND (v_passport->'visited_ids') ? (v_duplicate::text) THEN
            v_passport := jsonb_set(v_passport, '{visited_ids}', (
                SELECT COALESCE(jsonb_agg(to_jsonb(entry) ORDER BY first_ord), '[]'::jsonb)
                  FROM (
                      SELECT
                          CASE
                              WHEN entry_value = v_duplicate::text THEN v_survivor::text
                              ELSE entry_value
                          END AS entry,
                          min(ord) AS first_ord
                        FROM jsonb_array_elements_text(v_passport->'visited_ids')
                             WITH ORDINALITY AS e(entry_value, ord)
                       GROUP BY 1
                  ) deduped
            ));
        END IF;

        IF jsonb_typeof(v_passport->'visits') = 'array'
           AND EXISTS (
               SELECT 1
                 FROM jsonb_array_elements(v_passport->'visits') elem
                WHERE elem->>'cafe_id' = v_duplicate::text
           ) THEN
            v_passport := jsonb_set(v_passport, '{visits}', (
                SELECT COALESCE(jsonb_agg(
                    CASE
                        WHEN elem->>'cafe_id' = v_duplicate::text
                        THEN jsonb_set(elem, '{cafe_id}', to_jsonb(v_survivor::text))
                        ELSE elem
                    END ORDER BY ord
                ), '[]'::jsonb)
                  FROM jsonb_array_elements(v_passport->'visits')
                       WITH ORDINALITY AS e(elem, ord)
            ));
        END IF;

        IF v_passport IS DISTINCT FROM r.user_passport THEN
            UPDATE public."user"
               SET passport = v_passport
             WHERE id = r.id;
        END IF;
    END LOOP;

    SELECT
        round(avg(rating)::numeric, 2)::real,
        count(*)::integer,
        jsonb_build_object(
            '1', count(*) FILTER (WHERE rating = 1),
            '2', count(*) FILTER (WHERE rating = 2),
            '3', count(*) FILTER (WHERE rating = 3),
            '4', count(*) FILTER (WHERE rating = 4),
            '5', count(*) FILTER (WHERE rating = 5)
        )
      INTO v_average, v_total, v_distribution
      FROM public.reviews
     WHERE cafe_id = v_survivor
       AND status = 'published';

    INSERT INTO public.cafe_rating_stats
        (cafe_id, average_rating, total_reviews, rating_distribution, last_updated)
    VALUES
        (v_survivor, v_average, v_total, v_distribution, now())
    ON CONFLICT (cafe_id) DO UPDATE
       SET average_rating = EXCLUDED.average_rating,
           total_reviews = EXCLUDED.total_reviews,
           rating_distribution = EXCLUDED.rating_distribution,
           last_updated = EXCLUDED.last_updated;

    UPDATE public.cafe_rating_stats
       SET average_rating = NULL,
           total_reviews = 0,
           rating_distribution = jsonb_build_object('1', 0, '2', 0, '3', 0, '4', 0, '5', 0),
           last_updated = now()
     WHERE cafe_id = v_duplicate;
END
$$;
