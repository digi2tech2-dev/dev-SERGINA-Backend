'use strict';
const jwt = require('jsonwebtoken');
const { User } = require('../modules/users/user.model');
const auth = require('../modules/auth/auth.service');
const email = require('../services/email.service');
const session = require('../shared/utils/sessionControl');
const { connectTestDB, disconnectTestDB, clearCollections, createGroup, createCustomer } = require('./testHelpers');

beforeAll(connectTestDB);
afterAll(disconnectTestDB);
beforeEach(clearCollections);
afterEach(() => jest.restoreAllMocks());

test.each(['CUSTOMER', 'SUPERVISOR', 'ADMIN'])('legacy %s accounts must verify email OTP before receiving access', async role => {
    const group = await createGroup();
    const user = await createCustomer({ groupId: group._id, role, password: 'MandatoryPassword123!', isTwoFactorEnabled: false });
    const sent = jest.spyOn(email, 'sendTwoFactorOtpEmail').mockResolvedValue();
    const challenge = await auth.login({ email: user.email, password: 'MandatoryPassword123!' });
    expect(challenge).toMatchObject({ requires2FA: true, email: user.email });
    expect(challenge.token).toBeUndefined();
    expect(challenge.user).toBeUndefined();
    expect(sent).toHaveBeenCalledTimes(1);
    const updated = await User.findById(user._id);
    expect(updated.isTwoFactorEnabled).toBe(true);
    expect(updated.sessionVersion).not.toBe(user.sessionVersion);
    const pending = jwt.verify(challenge.tempToken, process.env.JWT_SECRET);
    expect(() => session.validate(pending, updated)).toThrow();
    const result = await auth.verify2FA(challenge.tempToken, sent.mock.calls[0][1]);
    const access = jwt.verify(result.token, process.env.JWT_SECRET);
    expect(access).toMatchObject({ purpose: 'access', mfa: true, id: String(user._id) });
    expect(() => session.validate(access, updated)).not.toThrow();
    await expect(auth.verify2FA(challenge.tempToken, sent.mock.calls[0][1])).rejects.toThrow();
});

test('legacy disabled flags cannot permit a session without MFA', async () => {
    const group = await createGroup();
    const user = await createCustomer({ groupId: group._id, isTwoFactorEnabled: false });
    await expect(session.issue(user._id)).rejects.toThrow();
    expect(() => session.validate({ purpose: 'access', sv: user.sessionVersion, mfa: false }, user)).toThrow();
});

test('mail delivery failure never returns an authenticated session', async () => {
    const group = await createGroup();
    const user = await createCustomer({ groupId: group._id, password: 'MandatoryPassword123!' });
    jest.spyOn(email, 'sendTwoFactorOtpEmail').mockRejectedValue(new Error('SMTP unavailable'));
    await expect(auth.login({ email: user.email, password: 'MandatoryPassword123!' })).rejects.toThrow('SMTP unavailable');
    await expect(session.issue(user._id)).rejects.toThrow();
});

test('legacy accounts missing the MFA field persist the enabled flag before OTP verification', async () => {
    const group = await createGroup();
    const user = await createCustomer({ groupId: group._id, password: 'MandatoryPassword123!' });
    await User.collection.updateOne({ _id: user._id }, { $unset: { isTwoFactorEnabled: '' } });
    const sent = jest.spyOn(email, 'sendTwoFactorOtpEmail').mockResolvedValue();
    const challenge = await auth.login({ email: user.email, password: 'MandatoryPassword123!' });
    expect((await User.collection.findOne({ _id: user._id })).isTwoFactorEnabled).toBe(true);
    expect((await auth.verify2FA(challenge.tempToken, sent.mock.calls[0][1])).token).toBeDefined();
});
