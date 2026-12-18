-- A stage a person set by hand in the CRM (lead page). It wins over the stage worked out from the desk for as long as it
-- is one of the stages in the stages note; NULL = automatic. The desk sync never writes these columns, and nothing here
-- reaches a desk: the lead keeps its desk status there.
ALTER TABLE leads ADD COLUMN stage_set TEXT;
ALTER TABLE leads ADD COLUMN stage_set_at TEXT;
ALTER TABLE leads ADD COLUMN stage_set_by TEXT;
