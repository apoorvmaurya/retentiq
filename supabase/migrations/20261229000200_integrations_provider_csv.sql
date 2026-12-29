ALTER TABLE public.integrations DROP CONSTRAINT IF EXISTS integrations_provider_check;
ALTER TABLE public.integrations ADD CONSTRAINT integrations_provider_check CHECK (provider = ANY (ARRAY['slack','stripe','intercom','mixpanel','segment','hubspot','salesforce','csv']));
