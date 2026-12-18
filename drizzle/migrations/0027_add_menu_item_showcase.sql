-- Owner-chosen showcase item (additive): leads the cafe page menu preview
-- and takes priority in the Surprise Me roll. Only one item per cafe is kept
-- true by the menu actions.
ALTER TABLE "cafe_menu_items" ADD COLUMN "is_showcased" boolean DEFAULT false;
