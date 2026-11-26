'use strict';

jest.mock('axios');
const axios = require('axios');
const { BrandOneCardAdapter } = require('../modules/providers/adapters/brandOneCard.adapter');
const { AlkasrVipAdapter } = require('../modules/providers/adapters/alkasr.adapter');
const { getAdapter, getProviderAdapter } = require('../modules/providers/adapters/adapter.factory');

const provider = {
    slug: 'brand-one-card', name: 'Brand One Card',
    baseUrl: 'https://api.brand-one-card.com', apiToken: 'test-token',
};
const uuid = 'a3f1c2d4-1234-4567-89ab-123456789abc';
let client;
let adapter;

beforeEach(() => {
    client = { get: jest.fn(), interceptors: { request: { use: jest.fn() } } };
    axios.create.mockReturnValue(client);
    adapter = new BrandOneCardAdapter(provider);
});

test.each(['brand-one-card', 'brand one card', 'brandonecard'])(
    'factory resolves %s by slug and display name', (key) => {
        expect(getAdapter({ ...provider, slug: key })).toBeInstanceOf(BrandOneCardAdapter);
        expect(getProviderAdapter({ ...provider, slug: '', name: key.toUpperCase() }, { strict: true }))
            .toBeInstanceOf(BrandOneCardAdapter);
    }
);

test('uses the api-token header, legacy token and configured timeout', () => {
    new BrandOneCardAdapter({ apiKey: 'legacy' }, { timeoutMs: 5000 });
    expect(axios.create).toHaveBeenLastCalledWith({
        baseURL: provider.baseUrl, timeout: 5000,
        headers: { 'api-token': 'legacy', Accept: 'application/json' },
    });
    expect(() => new BrandOneCardAdapter({})).toThrow('api token');
});

test('preserves the existing brand1-card provider registration', () => {
    client.interceptors.response = { use: jest.fn() };
    expect(getProviderAdapter({ ...provider, slug: 'brand1-card' })).toBeInstanceOf(AlkasrVipAdapter);
});

test('normalizes product quantity limits, availability and preserves parameter metadata', async () => {
    const product = {
        id: 365, name: 'UC 60', price: 0.104, params: ['playerId'],
        params_info: [{ key: 'playerId', required: true }],
        available: true, qty_values: { min: 1, max: 15000 }, product_type: 'amount',
    };
    client.get.mockResolvedValue({ data: [product, {
        id: 366, name: 'Card', price: '5.20', qty_values: null,
        product_type: 'package', available: false,
    }] });
    const result = await adapter.fetchProducts();
    expect(result[0]).toEqual({
        externalProductId: '365', rawName: 'UC 60', rawPrice: '0.104',
        minQty: 1, maxQty: 15000, isActive: true, rawPayload: product,
    });
    expect(result[1]).toMatchObject({ minQty: 1, maxQty: 1, isActive: false, rawPrice: '5.20' });
});

test.each([['accept', 'Completed', true], ['wait', 'Pending', true], ['reject', 'Cancelled', false]])(
    'maps new order status %s', async (status, expected, success) => {
        client.get.mockResolvedValue({ data: {
            status: 'OK', data: { order_id: '482913', status, price: 1.26 },
        } });
        expect(await adapter.placeOrder({ productId: 365, qty: 1, order_uuid: uuid }))
            .toMatchObject({ success, providerOrderId: '482913', providerStatus: expected, price: 1.26 });
    }
);

test('forwards dynamic product params, encodes the ID and reuses the reference on retry', async () => {
    client.get.mockResolvedValue({ data: { status: 'OK', data: { order_id: '1', status: 'wait' } } });
    const params = {
        externalProductId: 'pack/1', providerProductId: 'pack/1', quantity: 2,
        referenceId: uuid, playerId: '5123456789', serverId: 'eu', optional: undefined,
    };
    await adapter.placeOrder(params);
    await adapter.placeOrder(params);
    expect(client.get).toHaveBeenNthCalledWith(1, '/client/api/newOrder/pack%2F1/params', {
        params: { qty: 2, order_uuid: uuid, playerId: '5123456789', serverId: 'eu' },
    });
    expect(client.get.mock.calls[1]).toEqual(client.get.mock.calls[0]);
});

test('generates UUIDv4 for orders without a reference and allows products with no player params', async () => {
    client.get.mockResolvedValue({ data: { status: 'OK', data: { order_id: '1', status: 'accept' } } });
    await adapter.placeOrder({ productId: 365 });
    expect(client.get.mock.calls[0][1].params).toEqual({
        qty: 1, order_uuid: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
    });
});

test('forwards nested playerData used by the admin order caller', async () => {
    client.get.mockResolvedValue({ data: { status: 'OK', data: { order_id: '1', status: 'wait' } } });
    await adapter.placeOrder({ productId: 365, orderUuid: uuid, playerData: { playerId: '123', zoneId: '456' } });
    expect(client.get.mock.calls[0][1].params).toEqual({
        playerId: '123', zoneId: '456', qty: 1, order_uuid: uuid,
    });
});

test('honors an explicit ERROR body even when HTTP status is 500', async () => {
    client.get.mockRejectedValue({ isAxiosError: true, response: {
        status: 500, data: { status: 'ERROR', code: 500, msg: 'Unknown error' },
    } });
    expect(await adapter.placeOrder({ productId: 365 })).toMatchObject({
        success: false, providerStatus: 'Cancelled', errorCode: 500, errorMessage: 'Unknown error',
    });
});

test.each([100, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 120, 121, 122, 123, 500])(
    'handles HTTP 200 error code %s as a rejected placement', async (code) => {
        const data = { status: 'ERROR', code, msg: 'Provider message', detail: 'More information' };
        client.get.mockResolvedValue({ data });
        expect(await adapter.placeOrder({ productId: 365 })).toMatchObject({
            success: false, providerOrderId: null, providerStatus: 'Cancelled',
            errorCode: code, errorMessage: data.msg, rawResponse: data,
        });
        await expect(adapter.getProducts()).rejects.toThrow(data.msg);
        await expect(adapter.checkOrder('1')).rejects.toThrow(data.msg);
        await expect(adapter.getBalance()).rejects.toThrow(data.msg);
    }
);

test.each([
    { isAxiosError: true, code: 'ECONNABORTED', message: 'timeout' },
    { isAxiosError: true, response: { status: 500, data: { message: 'Server failure' } } },
])('keeps uncertain placement pending and polls by UUID after transport failure', async (error) => {
    client.get.mockRejectedValueOnce(error).mockResolvedValueOnce({ data: {
        status: 'OK', data: [{ order_id: '482913', order_uuid: uuid, status: 'accept' }],
    } });
    const placed = await adapter.placeOrder({ productId: 365, order_uuid: uuid });
    expect(placed).toMatchObject({ success: true, providerStatus: 'Pending', providerOrderId: uuid });
    expect(await adapter.checkOrder(placed.providerOrderId)).toMatchObject({
        providerOrderId: uuid, providerStatus: 'Completed', unifiedStatus: 'COMPLETED',
    });
    expect(client.get).toHaveBeenLastCalledWith('/client/api/check', {
        params: { uuid: 1, orders: JSON.stringify([uuid]) },
    });
});

test('polls mixed IDs and UUIDs separately, preserving matching identifiers', async () => {
    client.get.mockResolvedValueOnce({ data: { status: 'OK', data: [
        { order_id: '482913', status: 'accept' }, { order_id: '482914', status: 'reject' },
    ] } }).mockResolvedValueOnce({ data: { status: 'OK', data: [
        { order_id: '482915', order_uuid: uuid, status: 'wait' },
    ] } });
    expect(await adapter.checkOrdersBatch([482913, 482914, uuid])).toMatchObject([
        { providerOrderId: '482913', unifiedStatus: 'COMPLETED' },
        { providerOrderId: '482914', unifiedStatus: 'FAILED' },
        { providerOrderId: uuid, unifiedStatus: 'PENDING' },
    ]);
    expect(client.get.mock.calls[0][1].params.orders).toBe('["482913","482914"]');
});

test('empty batch makes no request, missing status stays pending', async () => {
    expect(await adapter.checkOrders([])).toEqual([]);
    expect(client.get).not.toHaveBeenCalled();
    client.get.mockResolvedValue({ data: { status: 'OK', data: [] } });
    expect(await adapter.checkOrder('1')).toMatchObject({ providerStatus: 'Pending' });
});

test('profile and category requests use documented endpoints', async () => {
    const profile = { balance: '8788.68', currency: 'USD', email: 'user@example.com' };
    client.get.mockResolvedValueOnce({ data: profile }).mockResolvedValueOnce({ data: {
        status: 'OK', categories: [{ id: 12, name: 'PUBG' }], products: [],
    } });
    expect(await adapter.getMyInfo()).toEqual(profile);
    expect(await adapter.getContent()).toMatchObject({ categories: [{ id: 12 }] });
    expect(client.get.mock.calls.map(([path]) => path)).toEqual(['/client/api/profile', '/client/api/content/0']);
});

test('malformed responses never report a successful completed order or empty catalog', async () => {
    client.get.mockResolvedValue({ data: { status: 'OK' } });
    expect(await adapter.placeOrder({ productId: 365, order_uuid: uuid })).toMatchObject({
        success: true, providerStatus: 'Pending', providerOrderId: uuid,
    });
    await expect(adapter.getProducts()).rejects.toThrow('Invalid products');
    await expect(adapter.checkOrder('1')).rejects.toThrow('Invalid order status');
});

test('invalid order input is rejected before sending a request', async () => {
    expect(await adapter.placeOrder({})).toMatchObject({ success: false });
    expect(await adapter.placeOrder({ productId: 365, qty: 0 })).toMatchObject({ success: false });
    expect(client.get).not.toHaveBeenCalled();
});
