ALTER TABLE public.playbooks DROP CONSTRAINT IF EXISTS playbooks_trigger_type_check;
ALTER TABLE public.playbooks ADD CONSTRAINT playbooks_trigger_type_check CHECK (trigger_type = ANY (ARRAY['health_drop','manual','health_score_below','event_trigger']));
