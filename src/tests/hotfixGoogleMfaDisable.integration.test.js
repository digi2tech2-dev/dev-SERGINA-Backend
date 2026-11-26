'use strict';
const mongoose = require('mongoose');
const express = require('express');
const { User } = require('../modules/users/user.model');
const Group = require('../modules/groups/group.model');
const email = require('../services/email.service');
const session = require('../shared/utils/sessionControl');
let server, url, user, token;
beforeAll(async () => {
    await mongoose.connect(process.env.MONGO_TEST_URI);
    const group = await Group.create({ name: 'Mandatory MFA', percentage: 10, isActive: true });
    user = await User.create({ name: 'Google Owner', email: 'mandatory-mfa@example.test', googleId: 'mandatory-mfa-owner', role: 'CUSTOMER', status: 'ACTIVE', verified: true, groupId: group._id, country: 'EG', currency: 'USD', profileCompletedAt: new Date() });
    token = await session.issue(user._id, {}, true);
    const app = express(); app.use(express.json());
    app.use('/auth', require('../modules/auth/auth.routes'));
    app.use((error, req, res, next) => res.status(error.statusCode || 500).json({ code: error.code }));
    server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    url = `http://127.0.0.1:${server.address().port}/auth`;
});
afterAll(async () => { await new Promise(resolve => server.close(resolve)); await mongoose.disconnect(); });
afterEach(() => jest.restoreAllMocks());
test.each([
    ['/2fa/disable', { password: 'PreviouslyValidPassword123!' }],
    ['/2fa/disable-google/request', {}],
    ['/2fa/disable-google/confirm', { requestId: 'a'.repeat(64), otp: '123456' }],
])('authenticated clients cannot disable mandatory MFA through %s', async (path, body) => {
    const sent = jest.spyOn(email, 'sendEmail').mockResolvedValue();
    const response = await fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'TWO_FACTOR_REQUIRED' });
    expect((await User.findById(user._id)).isTwoFactorEnabled).toBe(true);
    expect(sent).not.toHaveBeenCalled();
});
