-- Pick Score v2: adds recent form, upcoming fixtures, creativity and defensive stats.
-- Every stat is ranked only against players in the same position (0 = worst, 1 = best).
WITH fixture_ease AS (
    -- average ease of a team's next games: 5 minus the average difficulty (higher = easier)
    SELECT team_id, 5 - AVG(difficulty) AS ease
    FROM upcoming_fixtures
    GROUP BY team_id
),
base AS (
    SELECT
        p.player_id,
        p.player_code,
        p.team_id,
        p.position,
        p.player,
        p.price,
        p.total_points,
        p.status,
        COALESCE(p.chance_next_round, 100) / 100.0 AS availability,
        p.total_points * 90.0 / p.minutes           AS pts_per_90,
        (p.xg + p.xa) * 90.0 / p.minutes            AS xgi_per_90,
        p.total_points / p.price                    AS pts_per_m,
        p.form                                      AS form,
        p.creativity * 90.0 / p.minutes             AS creativity_per_90,
        p.defensive_contribution * 90.0 / p.minutes AS defense_per_90,
        p.clean_sheets * 90.0 / p.minutes           AS cs_per_90,
        COALESCE(f.ease, 2.0)                       AS ease
    FROM players p
    LEFT JOIN fixture_ease f ON f.team_id = p.team_id
    WHERE p.minutes > 450
),
ranked AS (
    SELECT
        *,
        PERCENT_RANK() OVER (PARTITION BY position ORDER BY pts_per_90)        AS pts90_pct,
        PERCENT_RANK() OVER (PARTITION BY position ORDER BY xgi_per_90)        AS xgi_pct,
        PERCENT_RANK() OVER (PARTITION BY position ORDER BY pts_per_m)         AS value_pct,
        PERCENT_RANK() OVER (PARTITION BY position ORDER BY form)              AS form_pct,
        PERCENT_RANK() OVER (PARTITION BY position ORDER BY ease)              AS ease_pct,
        PERCENT_RANK() OVER (PARTITION BY position ORDER BY creativity_per_90) AS creativity_pct,
        PERCENT_RANK() OVER (PARTITION BY position ORDER BY defense_per_90)    AS defense_pct,
        PERCENT_RANK() OVER (PARTITION BY position ORDER BY cs_per_90)         AS cs_pct
    FROM base
),
scored AS (
    SELECT
        *,
        100 * (
            CASE position
                WHEN 'GKP' THEN 0.30 * pts90_pct + 0.20 * value_pct + 0.20 * form_pct
                              + 0.15 * ease_pct + 0.15 * cs_pct
                WHEN 'DEF' THEN 0.25 * pts90_pct + 0.10 * xgi_pct + 0.15 * value_pct
                              + 0.20 * form_pct + 0.10 * ease_pct + 0.20 * defense_pct
                WHEN 'MID' THEN 0.20 * pts90_pct + 0.25 * xgi_pct + 0.10 * value_pct
                              + 0.20 * form_pct + 0.10 * ease_pct + 0.15 * creativity_pct
                WHEN 'FWD' THEN 0.20 * pts90_pct + 0.30 * xgi_pct + 0.05 * value_pct
                              + 0.20 * form_pct + 0.10 * ease_pct + 0.15 * creativity_pct
            END
        ) AS raw_score
    FROM ranked
)
SELECT
    player_id,
    player_code,
    team_id,
    position,
    player,
    price,
    total_points,
    status,
    availability,
    ROUND(raw_score, 1) AS raw_score,
    ROUND(raw_score * availability, 1) AS pick_score
FROM scored
ORDER BY raw_score DESC
