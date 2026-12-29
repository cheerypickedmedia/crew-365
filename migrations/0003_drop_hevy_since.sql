-- No longer needed: workouts done in Hevy never count by themselves.
ALTER TABLE users DROP COLUMN hevy_since;
