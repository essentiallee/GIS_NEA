-- Integer-cent half-up rounding: save a percentage of each recipient-year.
-- Negative observations remain in recipient_years; they cannot create savings.
CREATE TABLE reserve_contributions AS
SELECT y.*,
       ((y.modeled_support_cents*s.savings_percent+50)//100)::BIGINT
           AS contribution_cents,
       (y.modeled_support_cents-
        ((y.modeled_support_cents*s.savings_percent+50)//100))::BIGINT
           AS retained_cents
FROM recipient_years y CROSS JOIN scenario_settings s
WHERE y.fiscal_year IN (2022, 2023, 2024);

-- Retain UNMAPPED in the ledger, but never mix it into a neighborhood pool.
CREATE TABLE nta_reserve_years AS
SELECT nta, fiscal_year,
       sum(modeled_support_cents)::BIGINT AS modeled_support_cents,
       sum(contribution_cents)::BIGINT AS contribution_cents,
       sum(retained_cents)::BIGINT AS retained_cents,
       count(*) FILTER (WHERE contribution_cents>0) AS contributors
FROM reserve_contributions
WHERE nta <> 'UNMAPPED'
GROUP BY nta, fiscal_year;

CREATE TABLE nta_reserve_history AS
SELECT *,
       sum(contribution_cents) OVER (
           PARTITION BY nta ORDER BY fiscal_year
           ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
       )::BIGINT AS cumulative_reserve_cents
FROM nta_reserve_years;

CREATE TABLE nta_scenario_budget AS
WITH pools AS (
    SELECT nta, sum(contribution_cents)::BIGINT AS pool_cents,
           count(DISTINCT id) FILTER (WHERE contribution_cents>0) AS contributors
    FROM reserve_contributions
    WHERE nta <> 'UNMAPPED'
    GROUP BY nta
), needs AS (
    SELECT nta, sum(shortfall_cents)::BIGINT AS need_cents,
           count(*) FILTER (WHERE eligible) AS eligible_count,
           count(*) FILTER (WHERE shortfall_cents>0) AS below_count
    FROM support_gaps WHERE nta <> 'UNMAPPED' GROUP BY nta
)
SELECT p.*, n.need_cents, n.eligible_count, n.below_count,
       least(p.pool_cents, n.need_cents)::BIGINT AS available_cents
FROM pools p JOIN needs n USING (nta);
