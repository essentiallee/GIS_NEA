-- Keep the observed ledger separate from the modeled support column.
-- A zero with transaction_count=0 means no transaction in this extract,
-- not proof of no other income or an institution's closure.
CREATE TABLE recipient_years AS
WITH totals AS (
    SELECT id, fiscal_year, sum(cents)::BIGINT AS net_cents,
           count(*) AS transaction_count
    FROM transactions
    WHERE fiscal_year BETWEEN 2022 AND 2025
    GROUP BY id, fiscal_year
)
SELECT r.id, r.name, r.nta, r.longitude, r.latitude,
       y.fiscal_year,
       coalesce(t.net_cents, 0)::BIGINT AS observed_net_cents,
       greatest(coalesce(t.net_cents, 0), 0)::BIGINT AS modeled_support_cents,
       coalesce(t.transaction_count, 0) AS transaction_count
FROM recipients r
CROSS JOIN (VALUES (2022), (2023), (2024), (2025)) y(fiscal_year)
LEFT JOIN totals t ON r.id=t.id AND y.fiscal_year=t.fiscal_year;
