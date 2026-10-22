# Brand One Card

Create a provider with these settings (keep the token in the provider record):

```json
{
  "name": "Brand One Card",
  "slug": "brand-one-card",
  "baseUrl": "https://api.brand-one-card.com",
  "apiToken": "YOUR_API_TOKEN"
}
```

The factory resolves `brand-one-card`, `brand one card`, and `brandonecard`.
The existing `brand1-card` registration remains on its original adapter.
The provider API requires the server's outbound IP to be allowed in the account.

The adapter supports the product catalog, category content (`getContent`),
profile/balance, order placement, and single/batch order checks. It retains
product params, currency and product type in `rawPayload`. A null `qty_values`
sets both quantity limits to 1. Prices are passed through without multiplying
by quantity. Configure the platform product's provider mapping to send the
exact query keys in the catalog's `params` / `params_info`.

Pass a stable `order_uuid`, `orderUuid`, or `referenceId` when retrying a
placement. Without one the adapter generates UUIDv4. Documented `ERROR`
responses are failures; transport failures and malformed placement responses
remain pending with the UUID as the polling reference. Batch checks split
numeric order IDs and UUID references into the appropriate API requests and
preserve the reference in each returned DTO for the existing polling engine.
An empty check result stays pending; it does not prove that no charge occurred.

Final status updates use the project's existing polling. This adapter does not
add an HTTP webhook receiver.

Unit tests mock HTTP and never spend provider funds:

```powershell
node -e "require('jest').run(['--runInBand','--config',JSON.stringify({testEnvironment:'node',testMatch:['**/src/tests/brandOneCard.test.js','**/src/tests/adapters.test.js','**/src/tests/providerParams.test.js']})])"
```
