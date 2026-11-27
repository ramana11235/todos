-- Whether a Task's steps show open under it in a list or are folded away.
-- Every Task starts open. The column has a default, so the Worker already
-- running ignores it.
ALTER TABLE tasks ADD COLUMN steps_shown TEXT NOT NULL DEFAULT 'open';
