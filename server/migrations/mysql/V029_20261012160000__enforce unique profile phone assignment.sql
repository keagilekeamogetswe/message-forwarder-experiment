-- Phone ownership is already represented by user_profiles.phone_id. The
-- previous BEFORE INSERT/UPDATE triggers tried to clear another profile's
-- phone_id by updating user_profiles from a trigger on user_profiles. MySQL
-- rejects that self-update. Enforce the intended one-profile-per-phone rule
-- with a unique key instead.
DROP TRIGGER IF EXISTS trg_user_profiles_claim_phone_insert;
DROP TRIGGER IF EXISTS trg_user_profiles_claim_phone_update;

ALTER TABLE user_profiles
    ADD CONSTRAINT uq_user_profiles_phone_id UNIQUE (phone_id);
