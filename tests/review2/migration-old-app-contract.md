# Old mobile app (v1.0.x, `git show main:Mobile-app/lib/api.ts`) vs new server

Old app calls with NO Authorization header (api.ts lines ~361/381/403 on main), relying on
`?email=`/`?phone=` lookups that the new server removed (security fix):
- GET /api/orders?email=..      -> new: 401 (lib orders route uses resolveRequester only)  => empty order history
- GET /api/orders/:id?email=..  -> new: 401/404 (needs session/bearer or guest accessToken) => order detail/tracking broken
- GET /api/user/tokens?email=.. -> new: 401                                               => coin balance shows 0
- POST /api/orders/:id/cancel {email,phone} guests -> new: needs bearer/accessToken
Old app has no ForceUpdateGate / minAppVersion handling (added in 1.1.0), so MIN_APP_VERSION cannot force v1.0.x.
Verify: `git diff main...HEAD -- app/api/orders app/api/user/tokens`.
