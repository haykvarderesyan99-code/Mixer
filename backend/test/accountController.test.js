import test from "node:test";
import assert from "node:assert/strict";
import { accountLimiter } from "../middlewares/rateLimiter.js";
import { accountRouter } from "../src/account/account.router.js";
import accountProvider from "../src/account/account.provider.js";
import { AccountController } from "../src/account/account.controller.js";

function createResponse() {
    return {
        statusCode: 200,
        body: undefined,
        status(code) {
            this.statusCode = code;
            return this;
        },
        send(body) {
            this.body = body;
            return this;
        },
    };
}

test("unimplemented account changes do not return success", async () => {
    const controller = new AccountController({});

    const emailResponse = createResponse();
    await controller.changeUserEmail({}, emailResponse);
    assert.equal(emailResponse.statusCode, 501);
    assert.equal(emailResponse.body.message, "Email changes are not implemented.");

    const passwordResponse = createResponse();
    await controller.changeUserPassword({}, passwordResponse);
    assert.equal(passwordResponse.statusCode, 501);
    assert.equal(passwordResponse.body.message, "Password changes are not implemented.");
});

test("unimplemented account deletion does not return success", async () => {
    const controller = new AccountController({});
    const response = createResponse();

    await controller.deleteAccount({}, response);

    assert.equal(response.statusCode, 501);
    assert.equal(response.body.message, "Account deletion is not implemented.");
});

test("disabled account-action routes do not run mutating validators", () => {
    const passwordRoute = accountRouter.stack.find(
        (layer) => layer.route?.path === "/settings/password",
    );
    const deleteRoute = accountRouter.stack.find(
        (layer) => layer.route?.path === "/",
    );

    assert.ok(passwordRoute);
    assert.ok(deleteRoute);
    assert.deepEqual(
        passwordRoute.route.stack.map((layer) => layer.handle),
        [accountLimiter, accountProvider.controllers.accountController.changeUserPassword],
    );
    assert.deepEqual(
        deleteRoute.route.stack.map((layer) => layer.handle),
        [accountLimiter, accountProvider.controllers.accountController.deleteAccount],
    );
});
