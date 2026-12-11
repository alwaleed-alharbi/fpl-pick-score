WITH base AS (
    SELECT
        player_id,
        player_code,
        team_id,
        position,
        player,
        price,
        total_points,
        status,
        COALESCE(chance_next_round, 100) / 100.0 AS availability,
        total_points * 90.0 / minutes AS pts_per_90,
        (xg + xa) * 90.0 / minutes AS xgi_per_90,
        total_points / price AS pts_per_m
    FROM players
    WHERE minutes > 450
),
ranked AS (
    SELECT
        *,
        PERCENT_RANK() OVER (PARTITION BY position ORDER BY pts_per_90) AS pts90_pct,
        PERCENT_RANK() OVER (PARTITION BY position ORDER BY xgi_per_90) AS xgi_pct,
        PERCENT_RANK() OVER (PARTITION BY position ORDER BY pts_per_m) AS value_pct
    FROM base
),
scored AS (
    SELECT
        *,
        100 * (
            CASE position
                WHEN 'GKP' THEN 0.5 * pts90_pct + 0.0 * xgi_pct + 0.5 * value_pct
                WHEN 'DEF' THEN 0.4 * pts90_pct + 0.2 * xgi_pct + 0.4 * value_pct
                WHEN 'MID' THEN 0.4 * pts90_pct + 0.4 * xgi_pct + 0.2 * value_pct
                WHEN 'FWD' THEN 0.4 * pts90_pct + 0.5 * xgi_pct + 0.1 * value_pct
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