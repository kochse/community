-- Optional markdown template pre-filled when creating a new thread in a board.
ALTER TABLE boards ADD COLUMN template TEXT NOT NULL DEFAULT '';
