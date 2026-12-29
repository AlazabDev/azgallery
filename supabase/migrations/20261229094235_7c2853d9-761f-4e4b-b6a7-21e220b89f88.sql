DROP POLICY IF EXISTS "Anyone can post comments on public projects" ON public.image_comments;
CREATE POLICY "Anyone can post comments on matching public project images"
ON public.image_comments
FOR INSERT
TO public
WITH CHECK (
  EXISTS (
    SELECT 1
    FROM public.projects p
    JOIN public.project_images i ON i.project_id = p.id
    WHERE p.id = image_comments.project_id
      AND p.is_public = true
      AND i.id = image_comments.image_id
  )
);

DROP POLICY IF EXISTS "Open comments visible on public projects" ON public.image_comments;
CREATE POLICY "Open comments visible on matching public project images"
ON public.image_comments
FOR SELECT
TO public
USING (
  status = 'open'
  AND EXISTS (
    SELECT 1
    FROM public.projects p
    JOIN public.project_images i ON i.project_id = p.id
    WHERE p.id = image_comments.project_id
      AND p.is_public = true
      AND i.id = image_comments.image_id
  )
);

REVOKE INSERT ON public.image_comments FROM anon, authenticated;
GRANT INSERT (project_id, image_id, visitor_name, visitor_phone, text, position_x, position_y, session_id)
ON public.image_comments TO anon, authenticated;