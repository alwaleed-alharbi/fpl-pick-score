WITH base AS (
    SELECT
        position,
        player,
        price,
        total_points,
        total_points * 90.0 / minutes AS pts_per_90,
        (xg + xa) * 90.0 / minutes AS xgi_per_90,
        total_points / price AS pts_per_m
    FROM players
    WHERE minutes > 450
)
SELECT
    position,
    player,
    price,
    total_points,
    ROUND(PERCENT_RANK() OVER (PARTITION BY position ORDER BY pts_per_90), 2) AS pts90_pct,
    ROUND(PERCENT_RANK() OVER (PARTITION BY position ORDER BY xgi_per_90), 2) AS xgi_pct,
    ROUND(PERCENT_RANK() OVER (PARTITION BY position ORDER BY pts_per_m), 2) AS value_pct
FROM base
ORDER BY position, pts90_pct DESC