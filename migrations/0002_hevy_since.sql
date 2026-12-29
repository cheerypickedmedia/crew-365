-- When someone first connected Hevy during this challenge. Workouts saved before then don't count. Empty means no limit.
ALTER TABLE users ADD COLUMN hevy_since INTEGER;
