-- Best value players: points per million, per position
-- Only players with more than 450 minutes (about 5 full games)
SELECT
    position,
    player,
    price,
    total_points,
    ROUND(total_points / price, 1) AS pts_per_m
FROM players
WHERE minutes > 450
ORDER BY position, pts_per_m DESC;