-- Fix eligibility using FY2024, before looking at the FY2025 result.
-- Changing this rule would change the hypothesis being tested.
CREATE TABLE support_gaps AS
SELECT r.id, r.name, r.nta, r.longitude, r.latitude,
       r.cents2024, r.cents2025,
       r.change_cents,
       r.cents2024 > 0 AS eligible,
       greatest(r.cents2025, 0)::BIGINT AS modeled_support_cents,
       CASE WHEN r.cents2024 > 0
            THEN greatest(s.floor_cents-greatest(r.cents2025, 0), 0)
            ELSE 0 END::BIGINT AS shortfall_cents,
       greatest(-r.change_cents, 0)::BIGINT AS decline_cents
FROM recipients r CROSS JOIN scenario_settings s;
