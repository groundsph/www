CREATE TYPE public.badge_category AS ENUM (
    'achievement',
    'monetary',
    'social'
);

CREATE TYPE public.badge_rarity AS ENUM (
    'common',
    'rare',
    'legendary'
);

CREATE TYPE public.coffee_style AS ENUM (
    'classic',
    'artisan'
);

CREATE TYPE public.crawl_status AS ENUM (
    'draft',
    'published',
    'archived'
);

CREATE TYPE public.discount_campaign_status AS ENUM (
    'draft',
    'active',
    'paused',
    'expired',
    'archived'
);

CREATE TYPE public.discount_type AS ENUM (
    'percentage',
    'fixed_amount',
    'free_item'
);

CREATE TYPE public.interaction_type AS ENUM (
    'like',
    'report'
);

CREATE TYPE public.mall_verification_status AS ENUM (
    'pending',
    'verified',
    'rejected'
);

CREATE TYPE public.price_level AS ENUM (
    'budget',
    'mid',
    'premium',
    'luxury'
);

CREATE TYPE public.review_status AS ENUM (
    'published',
    'hidden',
    'flagged'
);

CREATE TYPE public.voucher_status AS ENUM (
    'available',
    'claimed',
    'redeemed',
    'expired',
    'cancelled'
);

CREATE FUNCTION public.update_cafe_subscriptions_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_owner_review_responses() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF OLD.response IS DISTINCT FROM NEW.response THEN
        NEW.is_edited = TRUE;
    END IF;
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

CREATE FUNCTION public.update_updated_at_column() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

CREATE TABLE public.cafes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    description text,
    thumbnail text,
    gallery text[],
    address_display text NOT NULL,
    area text,
    city_municipality text NOT NULL,
    province text NOT NULL,
    region text NOT NULL,
    lat real,
    lng real,
    price_level public.price_level NOT NULL,
    coffee_style public.coffee_style,
    roaster text,
    brew_methods text[],
    specialty text[],
    milk_options text[],
    tags text[],
    operating_hours jsonb,
    socials jsonb,
    phone text,
    email text,
    website_url text,
    payment_methods text,
    has_wifi boolean,
    has_sockets boolean,
    has_aircon boolean,
    has_parking boolean,
    has_outdoor_seating boolean,
    has_indoor_seating boolean,
    has_restroom boolean,
    has_bidet boolean,
    has_non_dairy boolean,
    is_pet_friendly boolean,
    is_work_friendly boolean,
    serves_food boolean,
    is_active boolean DEFAULT true,
    is_published boolean DEFAULT true,
    is_verified boolean DEFAULT false,
    is_claimed boolean DEFAULT false,
    owner_ids uuid[],
    contributor_id uuid,
    featured_until timestamp with time zone,
    search_vector tsvector,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    has_decaf boolean,
    is_hidden_gem boolean DEFAULT false,
    finding_hint text,
    has_smoking boolean,
    is_chain boolean DEFAULT false,
    hidden_gem_since timestamp with time zone,
    hidden_gem_last_evaluated_period text,
    hidden_gem_graduated_at timestamp with time zone,
    badge_stamp_url text,
    is_halal_certified boolean,
    straw_type text,
    straw_type_other text,
    is_mall_cafe boolean DEFAULT false,
    mall_verification_status public.mall_verification_status DEFAULT 'pending'::public.mall_verification_status,
    is_test boolean DEFAULT false NOT NULL
);

CREATE TABLE public.apikey (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text,
    start text,
    prefix text,
    key text NOT NULL,
    user_id uuid NOT NULL,
    refill_interval integer,
    refill_amount integer,
    last_refill_at timestamp without time zone,
    enabled boolean DEFAULT true,
    rate_limit_enabled boolean DEFAULT true,
    rate_limit_time_window integer DEFAULT 86400000,
    rate_limit_max integer DEFAULT 10,
    request_count integer DEFAULT 0,
    remaining integer,
    last_request timestamp without time zone,
    expires_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    permissions text,
    metadata text
);

CREATE TABLE public.badge_definitions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    description text NOT NULL,
    image_url text NOT NULL,
    category public.badge_category NOT NULL,
    rarity public.badge_rarity NOT NULL,
    metadata jsonb,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.cafe_crawl_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    crawl_id uuid NOT NULL,
    cafe_id uuid NOT NULL,
    sort_order integer DEFAULT 0,
    note text,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.cafe_crawl_likes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    crawl_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.cafe_crawl_saves (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    crawl_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.cafe_crawls (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    title text NOT NULL,
    slug text NOT NULL,
    description text,
    cover_image text,
    status public.crawl_status DEFAULT 'draft'::public.crawl_status,
    is_public boolean DEFAULT true,
    item_count integer DEFAULT 0,
    views_count integer DEFAULT 0,
    saves_count integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    likes_count integer DEFAULT 0
);

CREATE TABLE public.cafe_menu_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cafe_id uuid NOT NULL,
    name text NOT NULL,
    description text,
    category text NOT NULL,
    price real NOT NULL,
    image_url text,
    is_available boolean DEFAULT true,
    is_signature boolean DEFAULT false,
    sort_order integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    is_food boolean DEFAULT false,
    is_hot boolean DEFAULT false,
    is_cold boolean DEFAULT false,
    calories integer,
    is_vegan boolean DEFAULT false,
    is_vegetarian boolean DEFAULT false,
    size_options jsonb,
    last_updated_by uuid,
    community_submitted boolean DEFAULT false,
    allergens text[],
    is_showcased boolean DEFAULT false
);

CREATE TABLE public.cafe_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cafe_id uuid NOT NULL,
    user_id uuid NOT NULL,
    reason text NOT NULL,
    details text,
    status text DEFAULT 'pending'::text,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.cafe_visits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    cafe_id uuid NOT NULL,
    visited_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    companions uuid[]
);

CREATE TABLE public.chat_conversations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id text NOT NULL,
    user_id uuid,
    started_at timestamp with time zone DEFAULT now(),
    ended_at timestamp with time zone,
    metadata jsonb
);

CREATE TABLE public.chat_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    role text NOT NULL,
    content text,
    tool_calls jsonb,
    tool_call_id text,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.collection_likes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    collection_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.collection_saves (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    collection_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.collections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    title text NOT NULL,
    slug text NOT NULL,
    description text,
    cover_image text,
    items jsonb DEFAULT '[]'::jsonb,
    item_count integer DEFAULT 0,
    is_public boolean DEFAULT true,
    views_count integer DEFAULT 0,
    likes_count integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    saves_count integer DEFAULT 0
);

CREATE TABLE public.discount_campaigns (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cafe_id uuid NOT NULL,
    name text NOT NULL,
    description text,
    discount_type public.discount_type NOT NULL,
    discount_value real NOT NULL,
    free_item_name text,
    free_item_description text,
    max_redemptions integer NOT NULL,
    current_redemptions integer DEFAULT 0,
    max_per_user integer DEFAULT 1,
    min_purchase_amount real,
    code_prefix text DEFAULT 'GROUNDS'::text,
    start_date timestamp with time zone NOT NULL,
    end_date timestamp with time zone NOT NULL,
    status public.discount_campaign_status DEFAULT 'draft'::public.discount_campaign_status,
    is_public boolean DEFAULT true,
    qr_code_enabled boolean DEFAULT true,
    terms_and_conditions text,
    image_url text,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.discount_vouchers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    campaign_id uuid NOT NULL,
    code text NOT NULL,
    user_id uuid,
    status public.voucher_status DEFAULT 'available'::public.voucher_status,
    claimed_at timestamp with time zone,
    redeemed_at timestamp with time zone,
    redeemed_by_cafe_id uuid,
    redemption_notes text,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.inventory_restock_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    item_id uuid NOT NULL,
    date timestamp with time zone NOT NULL,
    quantity integer NOT NULL,
    unit_cost real,
    total_amount real,
    invoice_number text,
    proof_url text,
    supplier_name text,
    order_reference text,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.menu_item_suggestions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cafe_id uuid NOT NULL,
    user_id uuid NOT NULL,
    type text NOT NULL,
    target_item_id uuid,
    suggested_data jsonb NOT NULL,
    status text DEFAULT 'pending'::text,
    admin_notes text,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    batch_id uuid
);

CREATE TABLE public.owner_review_responses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    review_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    response text NOT NULL,
    is_edited boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.review_interactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    review_id uuid NOT NULL,
    user_id uuid NOT NULL,
    interaction_type public.interaction_type NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cafe_id uuid NOT NULL,
    user_id uuid NOT NULL,
    rating integer NOT NULL,
    comment text NOT NULL,
    images text[],
    status public.review_status DEFAULT 'published'::public.review_status,
    is_edited boolean DEFAULT false,
    is_verified_visit boolean DEFAULT false,
    is_pinned_by_owner boolean DEFAULT false,
    pinned_at timestamp with time zone,
    likes_count integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.session (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    token text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone NOT NULL,
    ip_address text,
    user_agent text,
    user_id uuid NOT NULL,
    impersonated_by text
);

CREATE TABLE public.supporter_subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    kofi_transaction_id text NOT NULL,
    email text NOT NULL,
    from_name text NOT NULL,
    amount real NOT NULL,
    currency text DEFAULT 'USD'::text,
    message text,
    is_subscription boolean DEFAULT false,
    is_first_subscription boolean DEFAULT false,
    tier_name text,
    created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public."user" (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    email_verified boolean DEFAULT false NOT NULL,
    image text,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    role text,
    banned boolean DEFAULT false,
    ban_reason text,
    ban_expires timestamp without time zone,
    is_anonymous boolean DEFAULT false,
    phone_number text,
    phone_number_verified boolean,
    user_metadata jsonb,
    app_metadata jsonb,
    invited_at timestamp without time zone,
    last_sign_in_at timestamp without time zone,
    username text,
    bio text,
    is_supporter boolean DEFAULT false,
    support_since timestamp with time zone,
    supporter_expires_at timestamp with time zone,
    total_contribution real DEFAULT 0,
    profile_completed boolean DEFAULT false,
    is_private boolean DEFAULT false,
    passport jsonb,
    stats jsonb,
    moderator_regions text[],
    dietary_allergens text[]
);

CREATE TABLE public.user_badges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    badge_id uuid NOT NULL,
    awarded_at timestamp with time zone DEFAULT now(),
    evidence_url text
);

CREATE TABLE public.voucher_redemption_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    voucher_id uuid NOT NULL,
    campaign_id uuid NOT NULL,
    user_id uuid,
    cafe_id uuid NOT NULL,
    redeemed_by uuid NOT NULL,
    code text NOT NULL,
    discount_type public.discount_type NOT NULL,
    discount_value real NOT NULL,
    free_item_name text,
    redemption_method text NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now()
);

ALTER TABLE ONLY public.cafe_visits
    ADD CONSTRAINT cafe_visits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cafes
    ADD CONSTRAINT cafes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.chat_messages
    ADD CONSTRAINT chat_messages_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.session
    ADD CONSTRAINT session_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public."user"
    ADD CONSTRAINT user_pkey PRIMARY KEY (id);

CREATE TRIGGER set_updated_at_cafes BEFORE UPDATE ON public.cafes FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER set_updated_at_reviews BEFORE UPDATE ON public.reviews FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TRIGGER trigger_cafe_menu_items_updated_at BEFORE UPDATE ON public.cafe_menu_items FOR EACH ROW EXECUTE FUNCTION public.update_cafe_subscriptions_updated_at();

CREATE TRIGGER trigger_owner_review_responses_update BEFORE UPDATE ON public.owner_review_responses FOR EACH ROW EXECUTE FUNCTION public.update_owner_review_responses();
