-- Which dataset revision a published version or a draft already contains. A newer one can then be offered for review.
ALTER TABLE revisions ADD COLUMN dataset_revision INTEGER;
ALTER TABLE drafts ADD COLUMN dataset_revision INTEGER;
UPDATE revisions SET dataset_revision = id WHERE kind = 'dataset';
-- Edited networks started from the last dataset before the first edit. Refreshes after that were stored but never merged.
UPDATE revisions SET dataset_revision = (
  SELECT MAX(d.id) FROM revisions d WHERE d.network_id = revisions.network_id AND d.kind = 'dataset'
    AND d.id < (SELECT MIN(e.id) FROM revisions e WHERE e.network_id = revisions.network_id AND e.kind = 'editor')
) WHERE kind = 'editor';
UPDATE drafts SET dataset_revision = (SELECT r.dataset_revision FROM revisions r WHERE r.id = drafts.base_revision);
-- Results of the network checks for the live version, for the data quality page.
CREATE TABLE quality (network_id TEXT PRIMARY KEY REFERENCES networks(id) ON DELETE CASCADE, revision INTEGER NOT NULL, report TEXT NOT NULL);
