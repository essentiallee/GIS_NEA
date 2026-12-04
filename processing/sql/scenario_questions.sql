-- Compare complete NTA scenarios without changing the database.
SELECT n.name AS nta,
       b.pool_cents/100.0 AS reserve_usd,
       b.need_cents/100.0 AS floor_gap_usd,
       b.available_cents/100.0 AS transferred_usd,
       (b.pool_cents-b.available_cents)/100.0 AS remaining_usd,
       (b.need_cents-b.available_cents)/100.0 AS uncovered_usd,
       b.eligible_count,b.below_count
FROM nta_scenario_budget b JOIN ntas n ON b.nta=n.id
WHERE b.nta IN ('BK0203','BK0601','MN0502','BK1401')
ORDER BY b.pool_cents DESC;
