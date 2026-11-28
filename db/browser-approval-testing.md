# Kay Command browser approval rollout

This keeps existing sessions, passkeys and recovery unchanged. The new API
remains disabled unless `KAY_DEVICE_APPROVAL_ORIGIN` specifies the exact HTTPS
origin. Never point a preview at the real owner's authentication account or data
to test session issuance. For a test build, point both the browser's Supabase
configuration in index.html and the Vercel server to an isolated Supabase
project, set its synthetic owner's UUID, set the exact isolated preview origin,
and run browser-approval.sql there. Do not install with the feature enabled
before validating privileges and sign-in.

1. Check that public, anon and authenticated cannot SELECT/INSERT/UPDATE/DELETE
   approval records or execute the start RPC. The server service role can.
2. In a clean browser, select Request Dashboard Approval. In a second browser,
   sign into the test owner's dashboard. Select Approve a Browser and choose
   Approve only beside the exact label shown by the clean browser. Verify that
   the clean browser opens the dashboard, still opens after reload, and the
   original signed-in dashboard never signs out.
3. Repeat with Decline, with an expired request, and with a second clean
   browser: no session should be issued. Verify the unapproved browser cannot
   read private data or list requests.
4. Review with a second person before production activation. Apply the additive
   SQL in production, and only then set the origin to the production hostname
   and deploy. To roll back, disable the new API and revert the UI deployment.
   Disabling approval stops new sessions; already signed-in browsers use the
   normal session/sign-out behavior.

Operational limits: pending approvals expire after five minutes. The database
keeps at most 30 unexpired records per origin, with up to four from one network
key; starting a new request deletes expired records for that origin. A full
queue does not affect the current dashboard or other sign-in methods. Approving
grants the browser the same access as Kay, so never approve an unexpected
request. Approval never emails or displays a sign-in credential.
