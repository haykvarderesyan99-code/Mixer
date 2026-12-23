import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";

const enabled = process.env.MIXER_CHAT_API_TEST === "1";

test(
  "Supabase Chat API persists member messages and denies non-member access",
  {
    skip: enabled ? false : "Set MIXER_CHAT_API_TEST=1 with disposable local Supabase credentials.",
    timeout: 20_000,
  },
  async (t) => {
    const baseUrl = process.env.MIXER_SUPABASE_URL;
    const anonKey = process.env.MIXER_SUPABASE_ANON_KEY;
    const serviceRoleKey = process.env.MIXER_SUPABASE_SERVICE_ROLE_KEY;
    assert.ok(baseUrl && anonKey && serviceRoleKey, "local Supabase URL and keys are required");

    const url = new URL(baseUrl);
    assert.ok(
      ["localhost", "127.0.0.1", "::1"].includes(url.hostname),
      "this opt-in integration test is restricted to loopback Supabase",
    );

    const password = `${randomUUID()}-Mixer-local-test!`;
    const suffix = randomUUID();
    const users = [];
    const chats = new Set();

    async function authRequest(path, token, init = {}) {
      return fetch(new URL(`/auth/v1${path}`, url), {
        ...init,
        headers: {
          apikey: anonKey,
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(init.body ? { "content-type": "application/json" } : {}),
          ...init.headers,
        },
      });
    }

    async function restRequest(path, token, init = {}) {
      return fetch(new URL(`/rest/v1/${path}`, url), {
        ...init,
        headers: {
          apikey: anonKey,
          authorization: `Bearer ${token}`,
          ...(init.body ? { "content-type": "application/json" } : {}),
          ...init.headers,
        },
      });
    }

    async function createUser(label) {
      const email = `mixer-chat-${label}-${suffix}@example.invalid`;
      const response = await authRequest("/signup", null, {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      assert.ok(response.ok, `local auth signup failed (HTTP ${response.status})`);
      const signup = await response.json();
      const user = signup.user ?? signup;
      assert.ok(user.id, "local auth signup did not return a user id");

      let accessToken = signup.access_token;
      if (!accessToken) {
        const loginResponse = await authRequest("/token?grant_type=password", null, {
          method: "POST",
          body: JSON.stringify({ email, password }),
        });
        assert.ok(loginResponse.ok, `local auth login failed (HTTP ${loginResponse.status})`);
        accessToken = (await loginResponse.json()).access_token;
      }
      assert.ok(accessToken, "local auth did not return an access token");
      const result = { id: user.id, accessToken };
      users.push(result);
      return result;
    }

    t.after(async () => {
      for (const chatId of chats) {
        await fetch(new URL(`/rest/v1/chats?id=eq.${chatId}`, url), {
          method: "DELETE",
          headers: {
            apikey: serviceRoleKey,
            authorization: `Bearer ${serviceRoleKey}`,
          },
        }).catch(() => {});
      }
      for (const user of users) {
        await fetch(new URL(`/auth/v1/admin/users/${user.id}`, url), {
          method: "DELETE",
          headers: {
            apikey: serviceRoleKey,
            authorization: `Bearer ${serviceRoleKey}`,
          },
        }).catch(() => {});
      }
    });

    const alice = await createUser("alice");
    const bob = await createUser("bob");
    const outsider = await createUser("outsider");

    const createChatResponse = await restRequest("rpc/create_direct_chat", alice.accessToken, {
      method: "POST",
      body: JSON.stringify({ partner_user_id: bob.id }),
    });
    assert.equal(createChatResponse.status, 200, "public profile can start a direct conversation");
    const chatId = await createChatResponse.json();
    assert.ok(chatId, "direct-chat RPC returns a chat id");
    chats.add(chatId);

    const repeatedChatResponse = await restRequest("rpc/create_direct_chat", alice.accessToken, {
      method: "POST",
      body: JSON.stringify({ partner_user_id: bob.id }),
    });
    assert.equal(await repeatedChatResponse.json(), chatId, "repeated creation returns the same chat");

    const insertResponse = await restRequest("messages", alice.accessToken, {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ chat_id: chatId, sender_id: alice.id, content: "persistent chat API test" }),
    });
    assert.equal(insertResponse.status, 201, "member can persist a message through the authenticated API");

    const memberRead = await restRequest(
      `messages?chat_id=eq.${chatId}&select=id,content,sender_id`,
      bob.accessToken,
    );
    assert.equal(memberRead.status, 200, "chat member can query messages");
    assert.equal((await memberRead.json()).length, 1, "chat member receives the stored message");

    const outsiderRead = await restRequest(
      `messages?chat_id=eq.${chatId}&select=id`,
      outsider.accessToken,
    );
    assert.equal(outsiderRead.status, 200);
    assert.deepEqual(await outsiderRead.json(), [], "non-member cannot read chat messages");

    const outsiderInsert = await restRequest("messages", outsider.accessToken, {
      method: "POST",
      body: JSON.stringify({ chat_id: chatId, sender_id: outsider.id, content: "unauthorized" }),
    });
    assert.ok(outsiderInsert.status >= 400, "non-member cannot insert a message");

    const hideProfileResponse = await restRequest(`profiles?id=eq.${bob.id}`, bob.accessToken, {
      method: "PATCH",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ is_private: true }),
    });
    assert.equal(hideProfileResponse.status, 204, "profile owner can enable privacy");

    const hiddenProfileRead = await restRequest(`profiles?id=eq.${bob.id}&select=id`, alice.accessToken);
    assert.deepEqual(await hiddenProfileRead.json(), [], "chat membership does not expose a private profile");

    const privateChatAttempt = await restRequest("rpc/create_direct_chat", outsider.accessToken, {
      method: "POST",
      body: JSON.stringify({ partner_user_id: bob.id }),
    });
    assert.ok(privateChatAttempt.status >= 400, "known private profile ID cannot start a new conversation");

    const existingChatResponse = await restRequest("rpc/create_direct_chat", alice.accessToken, {
      method: "POST",
      body: JSON.stringify({ partner_user_id: bob.id }),
    });
    assert.equal(await existingChatResponse.json(), chatId, "existing member can reopen a private-profile conversation");
  },
);
