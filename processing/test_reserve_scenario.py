"""Small accounting tests for the reserve allocator."""
import unittest
from pathlib import Path
import duckdb
from reserve_scenario import allocate_topups


class ReserveAccountingTests(unittest.TestCase):
    def test_sufficient_pool_stops_at_the_floor(self):
        self.assertEqual(allocate_topups([('a', 2500000), ('b', 500000)], 4000000),
                         {'a': 2500000, 'b': 500000})

    def test_insufficient_pool_is_proportional(self):
        self.assertEqual(allocate_topups([('a', 2500000), ('b', 2500000)], 1500000),
                         {'a': 750000, 'b': 750000})

    def test_rounding_conserves_every_cent_and_breaks_ties_by_id(self):
        expected = {'a': 1, 'b': 1, 'c': 0}
        self.assertEqual(allocate_topups([('c', 1), ('a', 1), ('b', 1)], 2), expected)

    def test_zero_pool_and_zero_need(self):
        self.assertEqual(allocate_topups([('a', 100), ('b', 0)], 0), {'a': 0, 'b': 0})
        self.assertEqual(allocate_topups([('a', 0)], 100), {'a': 0})

    def test_different_pool_sizes_do_not_overspend_or_exceed_need(self):
        needs = [('a', 3), ('b', 7), ('c', 13)]
        for pool in range(30):
            transfers = allocate_topups(needs, pool)
            self.assertEqual(sum(transfers.values()), min(pool, 23))
            for identifier, need in needs:
                self.assertLessEqual(transfers[identifier], need)
                self.assertGreaterEqual(transfers[identifier], 0)


class ScenarioSQLTests(unittest.TestCase):
    def test_negative_observations_missing_years_and_unassigned_pools(self):
        # Run the actual SQL files against a tiny signed ledger.
        # This checks the boundary between observations and scenario support.
        con = duckdb.connect()
        con.execute("CREATE TABLE transactions (id VARCHAR, fiscal_year INTEGER, cents BIGINT)")
        con.executemany("INSERT INTO transactions VALUES (?,?,?)", [
            ('a', 2022, -100), ('a', 2024, 100), ('a', 2025, -500),
            ('b', 2022, 5), ('b', 2024, 100)
        ])
        con.execute("""
            CREATE TABLE recipients AS
            SELECT 'a' AS id, 'A' AS name, 'NTA1' AS nta,
                   NULL::DOUBLE AS longitude, NULL::DOUBLE AS latitude,
                   100::BIGINT AS cents2024, -500::BIGINT AS cents2025,
                   -600::BIGINT AS change_cents
            UNION ALL SELECT 'b','B','UNMAPPED',NULL,NULL,100,0,-100
        """)
        con.execute("CREATE TABLE scenario_settings AS SELECT 2500000::BIGINT AS floor_cents, 30 AS savings_percent")
        for name in ['03_recipient_years.sql','04_support_gaps.sql','05_reserve_contributions.sql']:
            con.execute((Path(__file__).parent / 'sql' / name).read_text())
        self.assertEqual(con.sql("SELECT observed_net_cents,modeled_support_cents FROM recipient_years WHERE id='a' AND fiscal_year=2022").fetchone(), (-100,0))
        self.assertEqual(con.sql("SELECT observed_net_cents,transaction_count FROM recipient_years WHERE id='a' AND fiscal_year=2023").fetchone(), (0,0))
        self.assertEqual(con.sql("SELECT cents2025,shortfall_cents FROM support_gaps WHERE id='a'").fetchone(), (-500,2500000))
        self.assertEqual(con.sql("SELECT contribution_cents FROM reserve_contributions WHERE id='b' AND fiscal_year=2022").fetchone()[0], 2)
        self.assertEqual(con.sql("SELECT count(*) FROM nta_scenario_budget WHERE nta='UNMAPPED'").fetchone()[0], 0)
        con.close()


if __name__ == '__main__':
    unittest.main()
