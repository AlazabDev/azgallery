DROP POLICY IF EXISTS "Public can read gallery settings" ON public.gallery_settings;
CREATE POLICY "Public can read gallery settings"
ON public.gallery_settings
FOR SELECT
TO public
USING (id = 'default');