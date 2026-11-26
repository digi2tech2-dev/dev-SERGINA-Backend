# Security update deployment

Deploy the matching frontend and backend revisions together. This update changes
Google OAuth callbacks to a single-use code exchanged with a proof kept in the
initiating browser tab; older frontends cannot complete the new flow.

## Runtime configuration

- Use Node.js 22.12.0 or newer and install from the committed lockfile with `npm ci`.
- Use a MongoDB replica set: manual wallet adjustments now commit the balance,
  ledger, audit record, daily budget and idempotency record in one transaction.
- Set `JWT_SECRET` to a random secret of at least 32 bytes in production.
- Set `ALLOWED_ORIGINS` to the frontend origins.
- Set `TRUSTED_PROXY_CIDRS` to the actual proxy IPs/CIDRs. An empty value ignores
  forwarded addresses and may group clients behind a proxy under one rate limit.
- Set `SUPPLIER_TRUSTED_ORIGINS` to the exact HTTPS origins of configured providers.
  Production supplier traffic is denied when its destination is absent.
- Review `MAX_DEPOSIT_USD`, `MAX_MANUAL_OPERATION_USD` and `MAX_MANUAL_DAILY_USD`
  in `.env.example`. Adjustments above the single-operation threshold are rejected
  with `SECOND_APPROVAL_REQUIRED`; there is no second-approval workflow yet.

## Compatibility and migration

- Email OTP is mandatory for every password and Google sign-in, including existing
  accounts. New accounts default to enabled; legacy disabled accounts are upgraded
  at their next login. Access tokens without an MFA claim are rejected immediately.
- SMTP delivery must be working before deployment: no authenticated session is
  returned when sending the login code fails. Codes expire after five minutes and
  are single-use, with five verification attempts per challenge.
- The password and Google MFA-disable endpoints now return `TWO_FACTOR_REQUIRED`
  (403). Account security settings show the mandatory policy without a disable control.
- Existing access tokens are invalidated by the new session claims. Users must
  sign in again. Access tokens expire after 15 minutes.
- Changing a password invalidates existing sessions; the frontend returns the
  user to sign-in afterwards. MFA cannot be disabled.
- Existing reseller keys without `apiTokenLookupHash` must be regenerated through
  the existing key-generation flow. A lookup hash cannot be recovered from a
  stored bcrypt hash. Distribute replacement keys through the normal secure channel.
- Allow Mongoose to create the new OAuth/OTP expiry indexes and API-token lookup
  index, or create them explicitly if automatic index creation is disabled.
- Old `order-fields` uploads without a `SecurityUploadAsset` owner record remain
  admin-only. Migrate ownership only from trusted upload records.
- Private evidence is fetched with a bearer token. Reverse proxies must forward
  `/uploads` and `/api/uploads` requests to Express, without publicly serving the
  protected directories or caching authenticated responses.
- If WhatsApp is enabled, provision the browser required by the updated Puppeteer
  dependency and verify startup in the deployment environment.

## Verification

Run `npm test` against the disposable MongoDB replica set, and run frontend
`npm run lint`, `npm run build`, and `node --test "src/utils/*.test.js"`.
Before routing live traffic, verify Google login, email MFA, private receipt
access, provider sandbox calls and a controlled wallet adjustment with the actual
deployment configuration. Local tests do not verify production configuration.
