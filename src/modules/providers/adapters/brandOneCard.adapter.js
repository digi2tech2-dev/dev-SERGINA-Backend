'use strict';

const axios = require('axios');
const crypto = require('crypto');
const { BaseProviderAdapter } = require('./base.adapter');

// Technorex-compatible API. Product-specific keys are forwarded unchanged.
const ORDER_KEYS = new Set([
    'productId', 'externalProductId', 'providerProductId', 'amount', 'quantity',
    'qty', 'referenceId', 'orderUuid', 'order_uuid', 'playerData',
]);

const normalizeStatus = (status) => {
    if (status === 'accept') return 'Completed';
    if (status === 'reject') return 'Cancelled';
    return 'Pending';
};

class BrandOneCardAdapter extends BaseProviderAdapter {
    constructor(provider, options = {}) {
        super(provider, options);
        const token = this._resolveToken();
        if (!token) throw new Error('[BrandOneCard] api token (apiToken / apiKey) is required');
        this._client = require('../../../shared/utils/safeProviderHttp').create({
            baseURL: provider.baseUrl || 'https://api.brand-one-card.com',
            timeout: options.timeoutMs ?? 180_000,
            headers: { 'api-token': token, Accept: 'application/json' },
        });
    }

    async _get(path, params) {
        const { data } = await this._client.get(path, { params });
        if (data?.status === 'ERROR') {
            const error = new Error(`[BrandOneCard] ${data.msg || 'Provider rejected the request'}`);
            error.errorCode = data.code;
            error.providerBody = data;
            throw error;
        }
        return data;
    }

    async getProducts() {
        const products = await this._get('/client/api/products');
        if (!Array.isArray(products)) throw new Error('[BrandOneCard] Invalid products response');
        return products.map((item) => this._validateDTO({
            externalProductId: item.id,
            rawName: item.name,
            rawPrice: item.price,
            minQty: Number(item.qty_values?.min ?? 1),
            maxQty: Number(item.qty_values?.max ?? 1),
            isActive: item.available !== false,
            rawPayload: item,
        }));
    }

    async getContent(categoryId = 0) {
        return this._get(`/client/api/content/${encodeURIComponent(categoryId)}`);
    }

    async getBalance() {
        return this._get('/client/api/profile');
    }

    async placeOrder(params = {}) {
        const productId = params.productId ?? params.externalProductId ?? params.providerProductId;
        const qty = params.qty ?? params.quantity ?? params.amount ?? 1;
        // Reuse the caller's reference on retries, rather than creating a second order.
        const orderUuid = String(params.order_uuid ?? params.orderUuid ?? params.referenceId ?? crypto.randomUUID());
        const fields = Object.fromEntries(Object.entries({ ...params.playerData, ...params })
            .filter(([key, value]) => !ORDER_KEYS.has(key) && value !== undefined && value !== null));

        try {
            if (productId == null || productId === '' || !Number.isInteger(Number(qty)) || Number(qty) < 1) {
                throw new Error('[BrandOneCard] Product ID and a positive integer quantity are required');
            }
            const data = await this._get(`/client/api/newOrder/${encodeURIComponent(productId)}/params`, {
                ...fields, qty, order_uuid: orderUuid,
            });
            if (data?.status !== 'OK' || !data.data?.order_id) {
                // A malformed success response does not prove that nothing was charged.
                return this._pendingOrder(orderUuid, data);
            }
            const providerStatus = normalizeStatus(data.data.status);
            return {
                success: providerStatus !== 'Cancelled',
                providerOrderId: String(data.data.order_id),
                providerStatus,
                rawResponse: data,
                errorMessage: providerStatus === 'Cancelled' ? 'Provider rejected the order' : null,
                price: data.data.price ?? null,
            };
        } catch (err) {
            // Only the documented ERROR body proves no order was created. Network
            // failures / HTTP 5xx may follow a charge: persist the UUID for polling.
            if ((err.isAxiosError || err.request || err.response) && !err.providerBody) {
                if (err.response?.data?.status !== 'ERROR') {
                    return this._pendingOrder(orderUuid, err.response?.data ?? { message: err.message });
                }
                err.providerBody = err.response.data;
                err.errorCode = err.providerBody.code;
            }
            return {
                success: false,
                providerOrderId: null,
                providerStatus: 'Cancelled',
                rawResponse: err.providerBody ?? { message: err.message },
                errorCode: err.errorCode ?? null,
                errorMessage: err.providerBody?.msg ?? err.message,
            };
        }
    }

    _pendingOrder(orderUuid, rawResponse) {
        return {
            success: true,
            providerOrderId: orderUuid,
            providerStatus: 'Pending',
            rawResponse,
            errorMessage: null,
        };
    }

    async checkOrder(orderId) {
        const [result] = await this.checkOrders([orderId]);
        return result ?? {
            providerOrderId: String(orderId),
            providerStatus: 'Pending',
            unifiedStatus: this.toUnifiedStatus('Pending'),
            rawResponse: null,
        };
    }

    async checkOrders(orderIds = []) {
        const ids = orderIds.map(String);
        const results = [];
        // Ambiguous placements store the UUID instead of a numeric provider ID.
        // Keep that same identifier in the DTO so existing polling can match it.
        for (const byUuid of [false, true]) {
            const group = ids.filter((id) => (/^\d+$/.test(id) !== byUuid));
            if (!group.length) continue;
            const params = { orders: JSON.stringify(group) };
            if (byUuid) params.uuid = 1;
            const data = await this._get('/client/api/check', params);
            if (data?.status !== 'OK' || !Array.isArray(data.data)) {
                throw new Error('[BrandOneCard] Invalid order status response');
            }
            for (const item of data.data) {
                const id = byUuid ? item.order_uuid : item.order_id;
                if (id == null || !group.includes(String(id))) continue;
                const providerStatus = normalizeStatus(item.status);
                results.push({
                    providerOrderId: String(id),
                    providerStatus,
                    unifiedStatus: this.toUnifiedStatus(providerStatus),
                    rawResponse: item,
                });
            }
        }
        return results;
    }
}

module.exports = { BrandOneCardAdapter };
