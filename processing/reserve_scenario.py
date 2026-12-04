"""Build an explicit reserve scenario without changing observed funding.

SQL prepares recipient-year totals, floor gaps, and contribution ledgers.
Python allocates integer cents, checks the accounting, and prepares map assets.
The website reads these outputs; it never calculates financial allocations.
"""
import json
import re
from pathlib import Path

import pandas as pd

HERE = Path(__file__).resolve().parent


def require(condition, message):
    if not condition:
        raise ValueError(message)


def allocate_topups(needs, pool_cents):
    # Each need is an (identifier, shortfall in cents) pair.
    # Give everyone the same fraction of their shortfall.
    require(pool_cents >= 0 and all(need >= 0 for identifier, need in needs),
            'Pools and modeled shortfalls cannot be negative.')
    require(len({identifier for identifier, need in needs}) == len(needs),
            'A recipient occurs more than once in an allocation group.')
    total_need = sum(need for identifier, need in needs)
    available = min(pool_cents, total_need)
    if total_need == 0:
        return {identifier: 0 for identifier, need in needs}
    transfers = {
        identifier: available * need // total_need
        for identifier, need in needs
    }
    # Largest remainders assign the final pennies deterministically.
    # The identifier breaks exact ties, so re-running gives identical results.
    remainders = sorted(
        [(available * need % total_need, identifier)
         for identifier, need in needs if need > 0],
        key=lambda item: (-item[0], item[1])
    )
    pennies_left = available - sum(transfers.values())
    for remainder, identifier in remainders[:pennies_left]:
        transfers[identifier] += 1
    require(sum(transfers.values()) == available, 'Transfer total differs from available reserve.')
    return transfers


def records(connection, query):
    columns = connection.execute(query).description
    names = [column[0] for column in columns]
    return [dict(zip(names, row)) for row in connection.fetchall()]


def feature(geometry, properties):
    return {'type': 'Feature', 'geometry': geometry, 'properties': properties}


def points(rows):
    return {
        'type': 'FeatureCollection',
        'features': [
            feature({'type': 'Point', 'coordinates': row['coordinates']},
                    {k: v for k, v in row.items() if k != 'coordinates'})
            for row in rows if row['coordinates']
        ]
    }


def build_scenario(connection, web_folder, palette, settings_path=None):
    settings_path = settings_path or HERE / 'scenario-settings.json'
    settings = json.loads(settings_path.read_text())
    require(settings['floor_usd'] > 0, 'The assumed floor must be positive.')
    require(type(settings['savings_percent']) is int and 0 <= settings['savings_percent'] <= 100,
            'Use an integer savings percentage between 0 and 100.')
    require(settings['contribution_years'] == [2022, 2023, 2024]
            and settings['baseline_year'] == 2024 and settings['shock_year'] == 2025,
            'This study uses FY2022–24 contributions, a FY2024 cohort and FY2025 shock.')
    require(0 < settings['duration_seconds'] <= 5, 'Animation must be at most five seconds.')
    floor = round(settings['floor_usd'] * 100)
    connection.execute('CREATE TABLE scenario_settings (floor_cents BIGINT, savings_percent INTEGER)')
    connection.execute('INSERT INTO scenario_settings VALUES (?, ?)', [floor, settings['savings_percent']])
    for name in ['03_recipient_years.sql', '04_support_gaps.sql', '05_reserve_contributions.sql']:
        connection.execute((HERE / 'sql' / name).read_text())

    observed = records(connection, 'SELECT * FROM support_gaps ORDER BY id')
    ledger = records(connection, 'SELECT * FROM reserve_contributions ORDER BY id,fiscal_year')
    histories = records(connection, 'SELECT * FROM nta_reserve_history ORDER BY nta,fiscal_year')
    budgets = records(connection, 'SELECT * FROM nta_scenario_budget ORDER BY nta')
    locations = {
        row[0]: json.loads(row[1]) for row in connection.execute("""
        SELECT id,ST_AsGeoJSON(ST_Transform(ST_PointOnSurface(geom),
        'EPSG:2263','EPSG:4326',always_xy:=true)) FROM ntas""").fetchall()
    }
    bounds = {
        row[0]: list(row[1:]) for row in connection.execute("""
        WITH shapes AS (
            SELECT id,ST_Transform(geom,'EPSG:2263','EPSG:4326',always_xy:=true) AS g
            FROM ntas
        )
        SELECT id,ST_XMin(g),ST_YMin(g),ST_XMax(g),ST_YMax(g) FROM shapes
        """).fetchall()
    }
    names = dict(connection.execute('SELECT id,name FROM ntas').fetchall())
    by_id = {}
    for row in observed:
        lon, lat = row.pop('longitude'), row.pop('latitude')
        row['coordinates'] = [lon, lat] if lon is not None else None
        row['nta_name'] = names.get(row['nta'], 'NTA unassigned')
        row['annual'] = {}
        row['contributions'] = {}
        row['transfer_cents'] = 0
        by_id[row['id']] = row
    for row in records(connection, 'SELECT id,fiscal_year,observed_net_cents FROM recipient_years'):
        by_id[row['id']]['annual'][str(row['fiscal_year'])] = row['observed_net_cents']
    for row in ledger:
        by_id[row['id']]['contributions'][str(row['fiscal_year'])] = row['contribution_cents']

    # Include every boundary NTA in exploration. Empty areas get explicit
    # zero-record cases; this is not evidence that cultural venues are absent.
    budget_ntas = {b['nta'] for b in budgets}
    for nta in names:
        if nta not in budget_ntas:
            budgets.append(dict(nta=nta, pool_cents=0, contributors=0,
                                need_cents=0, eligible_count=0,
                                below_count=0, available_cents=0))

    allocation_rows = []
    for budget in budgets:
        members = [r for r in by_id.values() if r['nta'] == budget['nta']]
        needs = [(r['id'], r['shortfall_cents']) for r in members]
        transfers = allocate_topups(needs, budget['pool_cents'])
        for row in members:
            row['transfer_cents'] = transfers[row['id']]
            require(0 <= row['transfer_cents'] <= row['shortfall_cents'],
                    'A transfer exceeds the recipient shortfall.')
    for row in by_id.values():
        row['contribution_total_cents'] = sum(row['contributions'].values())
        row['after_cents'] = row['modeled_support_cents'] + row['transfer_cents']
        row['remaining_shortfall_cents'] = max(0, row['shortfall_cents'] - row['transfer_cents'])
        allocation_rows.append({
            'id': row['id'], 'nta': row['nta'],
            'eligible': row['eligible'], 'shortfall_cents': row['shortfall_cents'],
            'support_cents': row['modeled_support_cents'],
            'transfer_cents': row['transfer_cents'], 'after_cents': row['after_cents']
        })
    allocation_frame = pd.DataFrame(allocation_rows)
    connection.register('prepared_allocations', allocation_frame)
    connection.execute('CREATE TABLE scenario_allocations AS SELECT * FROM prepared_allocations')
    connection.unregister('prepared_allocations')

    cases = []
    for budget in budgets:
        uid = budget['nta']
        members = [r for r in by_id.values() if r['nta'] == uid]
        assigned = [r for r in members if r['eligible']]
        needed = [r for r in assigned if r['shortfall_cents'] > 0]
        # Display the complete eligible cohort and every contributor.
        # These lists no longer sample a few illustrative cases.
        examples = sorted(assigned, key=lambda r: (-r['shortfall_cents'], r['name'], r['id']))
        donors = sorted(
            [r for r in members if sum(r['contributions'].values()) > 0],
            key=lambda r: (-sum(r['contributions'].values()), r['id'])
        )
        transferred = sum(r['transfer_cents'] for r in members)
        require(transferred == budget['available_cents'], 'NTA allocation does not reconcile.')
        require(transferred <= budget['pool_cents'], 'NTA reserve is overspent.')
        case = {
            **budget, 'id': uid, 'name': names[uid], 'color': palette.get(uid, '#b9bcb4'),
            'coordinates': locations[uid]['coordinates'], 'bounds': bounds[uid],
            'transferred_cents': transferred,
            'recipient_count': len(members),
            'before_support_cents': sum(r['modeled_support_cents'] for r in members),
            'after_support_cents': sum(r['after_cents'] for r in members),
            'remaining_cents': budget['pool_cents'] - transferred,
            'unmet_cents': budget['need_cents'] - transferred,
            'coverage': transferred / budget['need_cents'] if budget['need_cents'] else 1,
            'reached_count': sum(r['shortfall_cents'] > 0 and r['after_cents'] >= floor for r in assigned),
            'change_cents': sum(r['change_cents'] for r in members),
            'history': [h for h in histories if h['nta'] == uid] or [
                dict(nta=uid, fiscal_year=year, modeled_support_cents=0,
                     contribution_cents=0, retained_cents=0, contributors=0,
                     cumulative_reserve_cents=0)
                for year in settings['contribution_years']],
            'donors': [r['id'] for r in donors],
            'examples': [r['id'] for r in examples],
            'recipient_ids': [r['id'] for r in members]
        }
        cases.append(case)
    # One linear scale for the citywide paired NTA comparison. Include all
    # recorded recipients; transfers still follow the fixed FY2024 cohort.
    nta_domain = max([1] + [c['after_support_cents'] for c in cases])
    for case in cases:
        case['before_support_fraction'] = case['before_support_cents'] / nta_domain
        case['after_support_fraction'] = case['after_support_cents'] / nta_domain
        require(case['after_support_cents'] - case['before_support_cents'] == case['transferred_cents'],
                'NTA before/after support does not reconcile with transfers.')
    require(set(settings['case_ntas']) <= {c['id'] for c in cases}, 'A selected case is absent.')

    # Six linked examples: four largest signed declines, plus two partial-support cases.
    rose = [r for r in by_id.values() if r['eligible'] and r['shortfall_cents'] > 0 and r['coordinates']]
    rank = lambda r: (r['change_cents'], r['name'], r['id'])
    selected = sorted(rose, key=rank)[:4]
    selected += sorted([r for r in rose if r['modeled_support_cents'] > 0 and r not in selected], key=rank)[:2]
    cohort = [r for r in by_id.values() if r['eligible']]
    # Also report how saving would have affected earlier support; do not hide the cost.
    contribution_costs = []
    for year in settings['contribution_years']:
        positive = [r for r in ledger if r['fiscal_year'] == year and r['modeled_support_cents'] > 0]
        contribution_costs.append({
            'year': year,
            'positive_recipients': len(positive),
            'pushed_below_floor': sum(r['modeled_support_cents'] >= floor and r['retained_cents'] < floor for r in positive)
        })
    stats = {
        'eligible': len(cohort), 'mapped': sum(bool(r['coordinates']) for r in cohort),
        'below': sum(r['shortfall_cents'] > 0 for r in cohort), 'mapped_below': len(rose),
        'unassigned': sum(r['nta'] == 'UNMAPPED' for r in cohort),
        'unassigned_need_cents': sum(r['shortfall_cents'] for r in cohort if r['nta'] == 'UNMAPPED'),
        'unassigned_contribution_cents': sum(r['contribution_cents'] for r in ledger if r['nta'] == 'UNMAPPED'),
        'unmapped_coordinates': sum(not r['coordinates'] for r in cohort),
        'contribution_costs': contribution_costs
    }
    # Verify all four observed years independently of the older FY2024–25 pivot.
    differences = connection.execute("""
        SELECT count(*) FROM recipient_years r JOIN old_series o ON r.id=o.recipient_uei
        WHERE r.observed_net_cents <> CASE r.fiscal_year
          WHEN 2022 THEN o."2022" WHEN 2023 THEN o."2023"
          WHEN 2024 THEN o."2024" ELSE o."2025" END
    """).fetchone()[0]
    require(differences == 0, 'Scenario observed ledger differs from the accepted annual series.')
    require(all(r['modeled_support_cents'] == r['retained_cents'] + r['contribution_cents'] for r in ledger),
            'Saving does not reconcile with retained support.')
    require(all(r['transfer_cents'] == 0 for r in by_id.values() if not r['eligible'] or r['nta'] == 'UNMAPPED'),
            'An ineligible or unassigned recipient received a transfer.')

    # Prepare map geometry and normalized chart dimensions in Python.
    # JavaScript later interpolates only these prepared animation positions.
    def plan_links(case, ids, direction):
        result = []
        for uid in ids:
            recipient = by_id[uid]
            if not recipient['coordinates']:
                continue
            if direction == 'out' and recipient['transfer_cents'] == 0:
                continue
            result.append(feature(
                {'type': 'LineString', 'coordinates': [recipient['coordinates'], case['coordinates']]},
                {'id': uid, 'name': recipient['name'], 'nta': case['id'], 'direction': direction}
            ))
        return {'type': 'FeatureCollection', 'features': result}

    def motion_paths(case, ids):
        paths = {}
        pool = case['coordinates']
        for uid in ids:
            start = by_id[uid]['coordinates']
            if not start:
                continue
            paths[uid] = [
                [start[0] + (pool[0]-start[0])*step/40,
                 start[1] + (pool[1]-start[1])*step/40]
                for step in range(41)
            ]
        return paths

    # Common comparison scale includes every displayed observed amount.
    domain = max([floor] + [
        by_id[uid]['after_cents'] for c in cases
        for uid in c['examples']
    ])
    for row in by_id.values():
        # Reuse Chapter 5's NTA hue and its dark/light status treatment.
        base = palette.get(row['nta'], '#b9bcb4')
        channels = [int(base[i:i+2], 16) for i in (1, 3, 5)]
        row['nta_color'] = base
        row['floor_dark_color'] = '#' + ''.join(f'{round(v * .7):02x}' for v in channels)
        row['floor_light_color'] = '#' + ''.join(f'{round(v + (255-v) * .55):02x}' for v in channels)
        row['cohort_color'] = row['floor_dark_color'] if row['shortfall_cents'] else row['floor_light_color']
        row['baseline_support_cents'] = max(0, row['cents2024'])
        row['baseline_gap_cents'] = max(0, floor - row['baseline_support_cents'])
        row['baseline_support_fraction'] = min(row['baseline_support_cents'], floor) / floor
        row['baseline_gap_fraction'] = row['baseline_gap_cents'] / floor
        row['support_fraction'] = min(row['modeled_support_cents'], floor) / floor
        row['gap_fraction'] = row['shortfall_cents'] / floor
        row['chart_support_fraction'] = row['modeled_support_cents'] / domain
        row['chart_transfer_fraction'] = row['transfer_cents'] / domain
    def label_points(ids):
        # Group labels at shared coordinates without shifting any address.
        grouped = {}
        for number, uid in enumerate(ids, 1):
            coords = by_id[uid]['coordinates']
            if not coords:
                continue
            key = tuple(coords)
            grouped.setdefault(key, []).append(str(number))
        return {'type': 'FeatureCollection', 'features': [
            feature({'type': 'Point', 'coordinates': list(coords)}, {'label': ','.join(labels)})
            for coords, labels in grouped.items()
        ]}

    for case in cases:
        for h in case['history']:
            annual_max = max([r['modeled_support_cents'] for r in case['history']] + [1])
            h['retained_fraction'] = h['retained_cents'] / annual_max
            h['saved_fraction'] = h['contribution_cents'] / annual_max
            h['pushed_below_floor'] = sum(
                r['nta'] == case['id'] and r['fiscal_year'] == h['fiscal_year']
                and r['modeled_support_cents'] >= floor and r['retained_cents'] < floor
                for r in ledger
            )
        case['donor_labels'] = label_points(case['donors'])
        case['recipient_labels'] = label_points(case['examples'])
        case['contribution_paths'] = plan_links(case, case['donors'], 'in')
        case['redistribution_paths'] = plan_links(case, case['examples'], 'out')
        case['motion_paths'] = motion_paths(case, sorted(set(case['donors'] + case['examples'])))
        case['recipient_points'] = points([by_id[uid] for uid in case['recipient_ids']])
    cohort_points = points(cohort)
    # DuckDB groups the complete eligible cohort; no display cap or sample.
    group_counts = connection.execute("""
        SELECT nta, count(*) AS records,
               count(*) FILTER (WHERE shortfall_cents > 0) AS below
        FROM support_gaps WHERE eligible GROUP BY nta
    """).fetchall()
    cohort_groups = []
    for nta, count, below in group_counts:
        members = sorted([r for r in cohort if r['nta'] == nta],
                         key=lambda r: (-r['shortfall_cents'], r['name'], r['id']))
        first = members[0]
        cohort_groups.append({
            'id': nta, 'name': 'Unassigned NTA' if nta == 'UNMAPPED' else first['nta_name'],
            'color': first['nta_color'], 'dark_color': first['floor_dark_color'],
            'light_color': first['floor_light_color'], 'eligible_count': count,
            'below_count': below, 'sufficient_count': count - below,
            'recipient_ids': [r['id'] for r in members],
            # Fixed NTA grouping, not distance-based clustering. Use an interior
            # polygon point for the count marker and full boundaries for zoom.
            'coordinates': locations[nta]['coordinates'] if nta in locations else None,
            'bounds': bounds.get(nta),
            'cluster_radius': 12 + count ** .5 * 1.6
        })
    cohort_groups.sort(key=lambda g: (g['id'] == 'UNMAPPED', g['name'], g['id']))
    require(sum(g['eligible_count'] for g in cohort_groups) == stats['eligible'],
            'NTA chart groups do not include the complete cohort.')
    value = {
        'settings': settings, 'stats': stats, 'cases': cases,
        'nta_comparison_domain_cents': nta_domain,
        'recipients': list(by_id.values()),
        'cohort_groups': cohort_groups,
        'floor_examples': [r['id'] for r in selected],
        'chart_domain_cents': domain, 'floor_chart_fraction': floor / domain,
        'cohort_points': cohort_points,
        'floor_labels': label_points([r['id'] for r in selected]),
        'notes': {
            'scope': 'Observed NEA obligations are not cash, operating budgets, or verified survival.',
            'support': 'Only the scenario uses max(0, annual net). Signed observations remain intact.',
            'unassigned': 'Unassigned recipients remain in the ledger, outside NTA pooling.',
            'history': 'Historical NTA assignments are fixed; past donor status is not a verified operating-status history.',
            'rule': 'Proportional shortfall top-ups, capped at the floor; no cross-NTA transfers, interest, or earlier withdrawals.'
        }
    }
    chapter_path = web_folder / 'chapters.json'
    chapters = json.loads(chapter_path.read_text())
    for chapter in chapters[5:]:
        for key in ['lead','method','source','caption']:
            replacements = {
                '$25,000': f"${settings['floor_usd']:,}",
                '30%': f"{settings['savings_percent']}%",
                '70%': f"{100-settings['savings_percent']}%"
            }
            chapter[key] = re.sub(r'\$25,000|30%|70%',
                                  lambda match: replacements[match.group()], chapter[key])
    chapters[5]['metric'] = f"${settings['floor_usd']:,} / year"
    chapters[5]['caption'] = f"Assumed grant-support floor · {stats['below']} of {stats['eligible']} FY2024 recipients fall below it in FY2025"
    chapter_path.write_text(json.dumps(chapters, separators=(',', ':'), allow_nan=False))
    (web_folder / 'scenario.json').write_text(json.dumps(value, separators=(',', ':'), allow_nan=False))
    return stats
