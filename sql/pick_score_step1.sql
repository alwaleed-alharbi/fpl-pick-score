SELECT
    position,
    player,
    price,
    total_points,
    ROUND(total_points * 90.0 / minutes, 2) AS pts_per_90,
    ROUND(
        PERCENT_RANK() OVER (
            PARTITION BY position
            ORDER BY total_points * 90.0 / minutes
        ), 2
    ) AS pts_per_90_pct
FROM players
WHERE minutes > 450
ORDER BY position, pts_per_90_pct DESC