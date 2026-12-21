# KrishiSethu implementation package

## Included in this package
- Existing AgriGo application retained; visible landing-page branding updated to KrishiSethu. Internal AgriGo JavaScript namespace and local-storage keys are intentionally retained for backward compatibility.
- Business-model overview added: Direct Marketplace, Managed Sourcing, Quality & Trust (subscription-oriented service concept).
- Farmer crop-photo selection, browser-side resize and preview. The first selected photo is stored as a data URL in the existing Product.imageUrl field. Up to three images can be previewed; only the first is persisted in this version. For production, migrate to object storage (S3/Cloudinary) and persist multiple image URLs rather than base64 in MongoDB.
- Terms & Conditions and Privacy Policy draft pages added. These are templates, not legal advice; complete company/grievance details and obtain legal review before launch.
- Existing chatSanitizer utility retained. It is not a complete NLP chat system and this package does not claim it is integrated into a production chat workflow. A chat API/UI, moderation queue, multilingual classifier and appeal/review flow remain future implementation work.
- Existing admin routes/dashboard retained. No new admin password is hardcoded or seeded.

## Important setup
1. Extract this ZIP. Copy the `AgriGo` folder contents over a backup of your working repository (do not overwrite your own `.env`).
2. In `backend`, run `npm install`.
3. Create `backend/.env` from `.env.example`; set `MONGODB_URI`, a unique strong `JWT_SECRET` (32+ chars), `PORT`, and production `ALLOWED_ORIGINS`. Never commit `.env`.
4. Existing admin account management must use the existing secure registration/administration flow. Do not use the demo seed script against Atlas: it can clear collections when forced and contains demo credentials. Configure a real administrator through a reviewed one-time provisioning process before production.
5. Start locally with `npm start`. Health check: `/api/health`.

## Production blockers to complete before public launch
- Replace base64 product image storage with object storage, add image malware/content validation and CDN. Current upload payload limit is 8 MB total; large/multiple image payloads can exceed it.
- Build and test full chat API/UI integration with `sanitizeMessage` plus NLP classification; current sanitizer is heuristic and can be bypassed. Do not promise prevention of all off-platform contact.
- Implement subscription billing, entitlement checks, invoices, renewals, cancellation/refunds and actual grading/logistics workflow. The model section currently describes the service proposition only.
- Finalise legal entity details, pricing, tax, service-level terms, grievance contact, privacy retention and legal review.
- Run full automated tests and manual role-based acceptance tests against a staging database before deployment.

## Security
This archive intentionally excludes `.env`, `.git`, and `node_modules`. Do not share database passwords, JWT secrets or admin credentials.
