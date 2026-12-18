-- Allergens feature (additive): per-item allergen declarations and per-profile
-- dietary allergen preferences. Both nullable so existing rows read as
-- "not declared" rather than "contains none".
ALTER TABLE "cafe_menu_items" ADD COLUMN "allergens" text[];
ALTER TABLE "profiles" ADD COLUMN "dietary_allergens" text[];
