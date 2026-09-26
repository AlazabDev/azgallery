ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS project_type text,
  ADD COLUMN IF NOT EXISTS architectural_style text,
  ADD COLUMN IF NOT EXISTS unit_type text;

COMMENT ON COLUMN public.projects.project_type IS 'Project use classification such as residential or commercial';
COMMENT ON COLUMN public.projects.architectural_style IS 'Architectural style such as modern or classic';
COMMENT ON COLUMN public.projects.unit_type IS 'Unit type such as villa, apartment, or duplex';